'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { DEMO_USER_ID } from '@/lib/types/domain';

const updateListingStatusSchema = z.object({
  listingId: z.string().uuid(),
  nextStatus: z.enum(['watching', 'archived', 'purchased']),
});

export type UpdateListingStatusInput = z.infer<typeof updateListingStatusSchema>;

export async function updateListingStatusAction(
  input: UpdateListingStatusInput,
): Promise<{ ok: true; nextStatus: string } | { ok: false; error: string }> {
  const parsed = updateListingStatusSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid listing status update.',
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: 'Authentication required.' };
  }
  if (user.id === DEMO_USER_ID) {
    return {
      ok: false,
      error:
        'Recruiter Demo Mode is read-only. Sign in as an operator to update deal status.',
    };
  }

  const { data: listingRow, error: fetchErr } = await supabase
    .from('listings')
    .select('id, ask_price, inbound_shipping, diagnoses ( ifixit_guide_id )')
    .eq('id', parsed.data.listingId)
    .eq('user_id', user.id)
    .eq('is_demo', false)
    .maybeSingle();

  if (fetchErr || !listingRow) {
    return {
      ok: false,
      error: fetchErr?.message ?? 'Listing not found for operator.',
    };
  }

  const { error: updateErr } = await supabase
    .from('listings')
    .update({ status: parsed.data.nextStatus })
    .eq('id', parsed.data.listingId)
    .eq('user_id', user.id)
    .eq('is_demo', false);

  if (updateErr) {
    return { ok: false, error: updateErr.message };
  }

  if (parsed.data.nextStatus === 'purchased') {
    const diagRaw = (
      listingRow as {
        diagnoses?:
          | { ifixit_guide_id?: number | null }
          | Array<{ ifixit_guide_id?: number | null }>
          | null;
      }
    ).diagnoses;
    const diag = Array.isArray(diagRaw) ? diagRaw[0] : diagRaw;

    const { error: repairErr } = await supabase.from('repairs').upsert(
      {
        listing_id: parsed.data.listingId,
        user_id: user.id,
        ifixit_guide_id: diag?.ifixit_guide_id ?? null,
        status: 'awaiting_item',
        actual_buy_cost: Number(
          (listingRow as { ask_price: number | string }).ask_price,
        ),
        actual_inbound_shipping: Number(
          (listingRow as { inbound_shipping: number | string })
            .inbound_shipping,
        ),
        is_demo: false,
      },
      { onConflict: 'listing_id' },
    );

    if (repairErr) {
      return {
        ok: false,
        error: `Listing marked purchased, but failed to initialize repair bench row: ${repairErr.message}`,
      };
    }
  }

  revalidatePath('/deals');
  return { ok: true, nextStatus: parsed.data.nextStatus };
}
