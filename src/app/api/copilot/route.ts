import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  askRepairCopilot,
  type RepairCopilotResponse,
} from '@/lib/integrations/gemini';
import type { IfixitGuideStep } from '@/lib/integrations/ifixit';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { DEMO_USER_ID, type IfixitToolRef } from '@/lib/types/domain';

const copilotRequestSchema = z.object({
  repairId: z.string().uuid(),
  question: z.string().trim().min(1).max(2000),
  photo: z
    .object({
      base64: z.string().min(1).max(250000),
      mimeType: z.enum(['image/webp', 'image/jpeg', 'image/png']),
    })
    .nullable()
    .optional(),
});

export interface CopilotHistoryEntry {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  photoPath?: string | null;
  llmModelId?: string;
  structured?: RepairCopilotResponse;
  createdAt: string;
}

export interface BenchPhotoEntry {
  storagePath: string;
  mimeType: string;
  uploadedAt: string;
}

function getStepText(step: IfixitGuideStep): string {
  return (step.lines ?? [])
    .map((line) => line.text_raw ?? line.text_rendered ?? '')
    .filter(Boolean)
    .join(' ');
}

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

  const parsed = copilotRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Invalid copilot request payload.',
      },
      { status: 400 },
    );
  }

  const { repairId, question, photo } = parsed.data;

  const { data: repairRow, error: repairErr } = await supabase
    .from('repairs')
    .select(
      `
      id,
      listing_id,
      ifixit_guide_id,
      completed_step_ids,
      bench_photos,
      copilot_chat_history,
      listings (
        title,
        diagnoses (
          normalized_model,
          fault_summary
        )
      ),
      ifixit_guide_cache (
        guide_id,
        title,
        guide_url,
        tools,
        steps
      )
    `,
    )
    .eq('id', repairId)
    .eq('user_id', user.id)
    .eq('is_demo', false)
    .maybeSingle();

  if (repairErr || !repairRow) {
    return NextResponse.json(
      { error: repairErr?.message ?? 'Repair workbench item not found.' },
      { status: 404 },
    );
  }

  const typed = repairRow as unknown as {
    id: string;
    completed_step_ids: number[] | null;
    bench_photos: BenchPhotoEntry[] | null;
    copilot_chat_history: CopilotHistoryEntry[] | null;
    listings: {
      title: string;
      diagnoses?:
        | { normalized_model: string; fault_summary: string }
        | Array<{ normalized_model: string; fault_summary: string }>
        | null;
    } | null;
    ifixit_guide_cache: {
      guide_id: number;
      title: string;
      guide_url: string;
      tools: IfixitToolRef[] | null;
      steps: IfixitGuideStep[] | null;
    } | null;
  };

  const diag = Array.isArray(typed.listings?.diagnoses)
    ? typed.listings?.diagnoses[0]
    : typed.listings?.diagnoses;

  let uploadedPhotoPath: string | null = null;
  let signedPhotoUrl: string | null = null;
  const benchPhotos = Array.isArray(typed.bench_photos)
    ? [...typed.bench_photos]
    : [];

  if (photo && photo.base64) {
    const admin = createAdminClient();
    const ext =
      photo.mimeType === 'image/webp'
        ? 'webp'
        : photo.mimeType === 'image/png'
          ? 'png'
          : 'jpg';
    const storagePath = `${user.id}/${repairId}/${Date.now()}.${ext}`;
    const buffer = Buffer.from(photo.base64, 'base64');

    const { error: uploadErr } = await admin.storage
      .from('bench-photos')
      .upload(storagePath, buffer, {
        contentType: photo.mimeType,
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json(
        { error: `Failed to store bench photo: ${uploadErr.message}` },
        { status: 500 },
      );
    }

    uploadedPhotoPath = storagePath;
    benchPhotos.push({
      storagePath,
      mimeType: photo.mimeType,
      uploadedAt: new Date().toISOString(),
    });

    const { data: signed } = await admin.storage
      .from('bench-photos')
      .createSignedUrl(storagePath, 3600);
    signedPhotoUrl = signed?.signedUrl ?? null;
  }

  const guide = typed.ifixit_guide_cache;
  const completedSet = new Set(typed.completed_step_ids ?? []);
  const steps = Array.isArray(guide?.steps) ? guide.steps : [];
  const completedStepNumbers = steps
    .map((s, idx) => ({
      stepid: s.stepid,
      num: s.orderby || idx + 1,
    }))
    .filter((s) => completedSet.has(s.stepid))
    .map((s) => s.num);

  const prevHistory = Array.isArray(typed.copilot_chat_history)
    ? typed.copilot_chat_history
    : [];
  const recentTurns = prevHistory.slice(-4).map((entry) => ({
    role: entry.role,
    text:
      entry.role === 'user'
        ? entry.text ?? ''
        : entry.structured?.visual_observation ?? entry.text ?? '',
  }));

  try {
    const copilotResult = await askRepairCopilot({
      deviceModel:
        diag?.normalized_model ?? typed.listings?.title ?? 'Hardware Device',
      faultSummary: diag?.fault_summary ?? 'Hardware troubleshooting on bench.',
      userQuestion: question,
      ifixitContext: guide
        ? {
            guideTitle: guide.title,
            guideUrl: guide.guide_url,
            tools: (guide.tools ?? []).map((t) => t.text).filter(Boolean),
            steps: steps.map((s, idx) => ({
              stepNumber: s.orderby || idx + 1,
              title: s.title ?? `Step ${idx + 1}`,
              text: getStepText(s),
            })),
            completedStepNumbers,
          }
        : null,
      recentTurns,
      benchPhoto: photo ?? null,
    });

    const nowIso = new Date().toISOString();
    const nextHistory: CopilotHistoryEntry[] = [
      ...prevHistory,
      {
        id: `usr-${Date.now()}`,
        role: 'user',
        text: question,
        photoPath: uploadedPhotoPath,
        createdAt: nowIso,
      },
      {
        id: `ast-${Date.now() + 1}`,
        role: 'assistant',
        llmModelId: copilotResult.llmModelId,
        structured: copilotResult.reply,
        createdAt: nowIso,
      },
    ];

    const { error: saveErr } = await supabase
      .from('repairs')
      .update({
        bench_photos: benchPhotos,
        copilot_chat_history: nextHistory,
      })
      .eq('id', repairId)
      .eq('user_id', user.id)
      .eq('is_demo', false);

    if (saveErr) {
      return NextResponse.json(
        { error: `Failed to save copilot response: ${saveErr.message}` },
        { status: 500 },
      );
    }

    revalidatePath(`/bench/${repairId}`);

    return NextResponse.json(
      {
        reply: copilotResult.reply,
        llmModelId: copilotResult.llmModelId,
        photoPath: uploadedPhotoPath,
        signedPhotoUrl,
        copilotChatHistory: nextHistory,
      },
      { status: 200 },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to run Repair Copilot.',
      },
      { status: 500 },
    );
  }
}
