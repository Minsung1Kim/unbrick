import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { generateResaleListingCopy } from '@/lib/integrations/gemini';
import { createClient } from '@/lib/supabase/server';
import {
  DEMO_USER_ID,
  type DeviceCategory,
  type ExitChannel,
} from '@/lib/types/domain';

const resaleCopyRequestSchema = z.object({
  repairId: z.string().uuid(),
  targetChannel: z
    .enum(['ebay', 'ebay_store_pc', 'jawa', 'swappa', 'local_cash'])
    .optional(),
  repairSucceeded: z.boolean().optional(),
  notesOverride: z.string().max(4000).optional(),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401 },
    );
  }

  if (user.id === DEMO_USER_ID) {
    return NextResponse.json(
      { error: 'Recruiter Demo Mode is read-only.' },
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

  const parsed = resaleCopyRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          'Invalid resale copy request payload.',
      },
      { status: 400 },
    );
  }

  const { repairId, targetChannel, repairSucceeded, notesOverride } = parsed.data;

  const { data: repairRow, error: repairErr } = await supabase
    .from('repairs')
    .select(
      `
      id,
      status,
      repair_succeeded,
      actual_exit_channel,
      notes,
      listings (
        title,
        category,
        diagnoses (
          normalized_model,
          fault_summary,
          est_parts_needed
        ),
        valuations (
          target_channel,
          predicted_exit_price,
          salvage_gross_est
        )
      )
    `,
    )
    .eq('id', repairId)
    .eq('user_id', user.id)
    .eq('is_demo', false)
    .maybeSingle();

  if (repairErr || !repairRow) {
    return NextResponse.json(
      { error: repairErr?.message ?? 'Repair item not found.' },
      { status: 404 },
    );
  }

  const typed = repairRow as unknown as {
    id: string;
    status: string;
    repair_succeeded: boolean | null;
    actual_exit_channel: ExitChannel | null;
    notes: string | null;
    listings: {
      title: string;
      category: DeviceCategory;
      diagnoses?:
        | {
            normalized_model: string;
            fault_summary: string;
            est_parts_needed: Array<{ part_name?: string }> | null;
          }
        | Array<{
            normalized_model: string;
            fault_summary: string;
            est_parts_needed: Array<{ part_name?: string }> | null;
          }>
        | null;
      valuations?:
        | {
            target_channel: ExitChannel;
            predicted_exit_price: number | string;
            salvage_gross_est: number | string;
          }
        | Array<{
            target_channel: ExitChannel;
            predicted_exit_price: number | string;
            salvage_gross_est: number | string;
          }>
        | null;
    } | null;
  };

  const diag = Array.isArray(typed.listings?.diagnoses)
    ? typed.listings?.diagnoses[0]
    : typed.listings?.diagnoses;
  const val = Array.isArray(typed.listings?.valuations)
    ? typed.listings?.valuations[0]
    : typed.listings?.valuations;

  const resolvedChannel: ExitChannel =
    targetChannel ??
    typed.actual_exit_channel ??
    val?.target_channel ??
    'ebay';

  const resolvedSuccess =
    repairSucceeded ??
    typed.repair_succeeded ??
    (typed.status !== 'failed_parted_out' && typed.status !== 'abandoned');

  const anchorPrice = resolvedSuccess
    ? Number(val?.predicted_exit_price ?? 250)
    : Number(val?.salvage_gross_est ?? 90);

  const partsReplaced = (diag?.est_parts_needed ?? [])
    .map((p) => p.part_name?.trim() ?? '')
    .filter(Boolean);

  try {
    const generated = await generateResaleListingCopy({
      deviceModel:
        diag?.normalized_model ?? typed.listings?.title ?? 'Refurbished Device',
      category: typed.listings?.category ?? 'laptop',
      targetChannel: resolvedChannel,
      faultSummary: diag?.fault_summary ?? 'Refurbished and tested.',
      repairSucceeded: resolvedSuccess,
      partsReplaced,
      notes: notesOverride ?? typed.notes,
      suggestedPriceUsd: anchorPrice > 0 ? anchorPrice : 150,
    });

    const persistedCopy = {
      ...generated.copy,
      llmModelId: generated.llmModelId,
      generatedAt: new Date().toISOString(),
    };

    const { error: saveErr } = await supabase
      .from('repairs')
      .update({ generated_resale_copy: persistedCopy })
      .eq('id', repairId)
      .eq('user_id', user.id)
      .eq('is_demo', false);

    if (saveErr) {
      return NextResponse.json(
        { error: `Failed to store generated copy: ${saveErr.message}` },
        { status: 500 },
      );
    }

    revalidatePath('/bench');
    revalidatePath(`/bench/${repairId}`);

    return NextResponse.json(persistedCopy, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to generate resale copy.',
      },
      { status: 500 },
    );
  }
}
