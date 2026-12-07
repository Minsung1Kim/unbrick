import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { runVerticalSlice } from '@/lib/pipeline/vertical-slice';
import { createClient } from '@/lib/supabase/server';
import { DEMO_USER_ID } from '@/lib/types/domain';

const ingestSliceBodySchema = z.object({
  limit: z.number().int().min(1).max(25).optional(),
  maxSoldCompsCalls: z.number().int().min(0).max(10).optional(),
  sourceMode: z.enum(['auto', 'fixture', 'live']).optional(),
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
      {
        error:
          'Recruiter Demo Mode is read-only. Sign in as an operator to run ingestion.',
      },
      { status: 403 },
    );
  }

  let rawBody: unknown = {};
  try {
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      rawBody = JSON.parse(rawText);
    }
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400 },
    );
  }

  const parsed = ingestSliceBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? 'Invalid slice request payload.',
      },
      { status: 400 },
    );
  }

  try {
    const summary = await runVerticalSlice({
      userId: user.id,
      limit: parsed.data.limit,
      maxSoldCompsCalls: parsed.data.maxSoldCompsCalls,
      sourceMode: parsed.data.sourceMode,
    });

    revalidatePath('/deals');
    return NextResponse.json(summary);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Vertical slice execution failed.',
      },
      { status: 500 },
    );
  }
}
