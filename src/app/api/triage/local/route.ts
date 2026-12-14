import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  USER_SETTINGS_SELECT,
  mapUserSettingsRow,
  type UserSettingsRow,
} from '@/lib/economics/settings';
import { extractLocalListingFromPaste } from '@/lib/integrations/gemini';
import type { PipelineListingCandidate } from '@/lib/pipeline/ebay-fixtures';
import { evaluateAndPersistCandidate } from '@/lib/pipeline/vertical-slice';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { DEMO_USER_ID } from '@/lib/types/domain';

const localTriageSchema = z.object({
  pastedText: z.string().max(12000).optional(),
  images: z
    .array(
      z.object({
        base64: z.string().min(1).max(350000),
        mimeType: z.enum(['image/webp', 'image/jpeg', 'image/png']),
      }),
    )
    .max(4)
    .optional(),
  askPriceOverride: z.number().finite().nonnegative().nullable().optional(),
  inboundShipping: z.number().finite().nonnegative().max(500).optional(),
  channelOverride: z
    .enum(['ebay', 'ebay_store_pc', 'jawa', 'swappa', 'local_cash'])
    .optional(),
});

export async function POST(request: Request) {
  const supabaseAuth = await createClient();
  const {
    data: { user },
  } = await supabaseAuth.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401 },
    );
  }

  if (user.id === DEMO_USER_ID) {
    return NextResponse.json(
      {
        error:
          'Recruiter Demo Mode is read-only. Sign in as an operator to triage local deals.',
      },
      { status: 403 },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400 },
    );
  }

  const parsed = localTriageSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Invalid quick-paste payload.',
      },
      { status: 400 },
    );
  }

  const pastedText = parsed.data.pastedText?.trim() ?? '';
  const images = parsed.data.images ?? [];
  if (!pastedText && images.length === 0) {
    return NextResponse.json(
      { error: 'Paste listing text or upload at least 1 screenshot.' },
      { status: 400 },
    );
  }

  try {
    const promptB = await extractLocalListingFromPaste({
      pastedText,
      images,
      askPriceOverride: parsed.data.askPriceOverride,
    });

    const resolvedAskPrice =
      parsed.data.askPriceOverride ?? promptB.extraction.ask_price;

    if (
      resolvedAskPrice === null ||
      resolvedAskPrice === undefined ||
      !Number.isFinite(resolvedAskPrice)
    ) {
      return NextResponse.json(
        {
          status: 'needs_price',
          extraction: promptB.extraction,
          llmModelId: promptB.llmModelId,
        },
        { status: 200 },
      );
    }

    const admin = createAdminClient();
    const { data: settingsRow } = await admin
      .from('user_settings')
      .select(USER_SETTINGS_SELECT)
      .eq('user_id', user.id)
      .maybeSingle();

    const userSettings = mapUserSettingsRow(
      settingsRow as Partial<UserSettingsRow> | null,
      user.id,
    );

    const inboundShipping = parsed.data.inboundShipping ?? 0;
    const targetChannel = parsed.data.channelOverride ?? 'local_cash';
    const externalId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const candidate: PipelineListingCandidate = {
      source: promptB.extraction.source_detected,
      externalId,
      sourceUrl: 'https://unbrick.local/quick-paste',
      category: promptB.extraction.category_hint ?? 'laptop',
      title: promptB.extraction.title,
      conditionLabel: promptB.extraction.is_local_pickup_only
        ? 'Local Pickup · Used/Broken'
        : 'Used/Broken',
      buyingFormat: 'LOCAL_CLASSIFIEDS',
      askPrice: resolvedAskPrice,
      inboundShipping,
      bidCount: 0,
      endsAt: null,
      sellerUsername: promptB.extraction.seller_name,
      sellerFeedbackScore: null,
      sellerFeedbackPct: null,
      imageUrls: [],
      shortDescription: promptB.extraction.location_text,
      descriptionText: promptB.extraction.description_clean,
      returnsAccepted: false,
    };

    const result = await evaluateAndPersistCandidate({
      supabase: admin,
      userId: user.id,
      userSettings,
      candidate,
      canCallSoldComps: true,
      inlineImages: images,
      channelOverride: targetChannel,
    });

    revalidatePath('/deals');
    revalidatePath('/analytics');

    return NextResponse.json(
      {
        status: 'evaluated',
        extraction: promptB.extraction,
        deal: {
          listingId: result.listingId,
          listingStatus: result.nextStatus,
          askPrice: resolvedAskPrice,
          inboundShipping,
          targetChannel,
          diagnosis: result.diagnosis,
          estPartsCostTotal: result.estPartsCostTotal,
          valuation: result.valuation,
          pFixCalibrated: result.pFixCalibrated,
          predictedExitP20: result.predictedExitP20,
          predictedExitP80: result.predictedExitP80,
          modelVersion: result.modelVersion,
          ifixitGuide: result.ifixitGuide
            ? {
                guideId: result.ifixitGuide.guideId,
                title: result.ifixitGuide.title,
                guideUrl: result.ifixitGuide.guideUrl,
                difficulty: result.ifixitGuide.difficulty,
                tools: result.ifixitGuide.tools,
              }
            : null,
          warnings: result.warnings,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to analyze pasted listing.',
      },
      { status: 500 },
    );
  }
}
