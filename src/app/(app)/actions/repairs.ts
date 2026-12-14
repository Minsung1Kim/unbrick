'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { DEMO_USER_ID } from '@/lib/types/domain';

const REPAIR_STATUS_VALUES = [
  'awaiting_item',
  'awaiting_parts',
  'in_progress',
  'testing',
  'fixed_listed',
  'fixed_sold',
  'failed_parted_out',
  'abandoned',
] as const;

const updateRepairStatusSchema = z.object({
  repairId: z.string().uuid(),
  nextStatus: z.enum(REPAIR_STATUS_VALUES),
});

export async function updateRepairStatusAction(input: {
  repairId: string;
  nextStatus: (typeof REPAIR_STATUS_VALUES)[number];
}): Promise<{ ok: true; nextStatus: string } | { ok: false; error: string }> {
  const parsed = updateRepairStatusSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid repair status update.',
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { ok: false, error: 'Authentication required.' };
  if (user.id === DEMO_USER_ID) {
    return { ok: false, error: 'Recruiter Demo Mode is read-only.' };
  }

  const { error } = await supabase
    .from('repairs')
    .update({ status: parsed.data.nextStatus })
    .eq('id', parsed.data.repairId)
    .eq('user_id', user.id)
    .eq('is_demo', false);

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath('/bench');
  revalidatePath(`/bench/${parsed.data.repairId}`);
  revalidatePath('/analytics');
  return { ok: true, nextStatus: parsed.data.nextStatus };
}

const toggleStepsSchema = z.object({
  repairId: z.string().uuid(),
  completedStepIds: z.array(z.number().int()).max(200),
});

export async function toggleRepairStepAction(input: {
  repairId: string;
  completedStepIds: number[];
}): Promise<
  { ok: true; completedStepIds: number[] } | { ok: false; error: string }
> {
  const parsed = toggleStepsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid completed steps payload.',
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { ok: false, error: 'Authentication required.' };
  if (user.id === DEMO_USER_ID) {
    return { ok: false, error: 'Recruiter Demo Mode is read-only.' };
  }

  const uniqueSteps = Array.from(new Set(parsed.data.completedStepIds)).sort(
    (a, b) => a - b,
  );

  const { error } = await supabase
    .from('repairs')
    .update({ completed_step_ids: uniqueSteps })
    .eq('id', parsed.data.repairId)
    .eq('user_id', user.id)
    .eq('is_demo', false);

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath(`/bench/${parsed.data.repairId}`);
  return { ok: true, completedStepIds: uniqueSteps };
}

const closeRepairSchema = z.object({
  repairId: z.string().uuid(),
  finalStatus: z.enum(['fixed_sold', 'failed_parted_out', 'abandoned']),
  actualBuyCost: z.number().finite().nonnegative(),
  actualInboundShipping: z.number().finite().nonnegative(),
  actualPartsCost: z.number().finite().nonnegative(),
  actualRepairHours: z.number().finite().nonnegative().max(100),
  repairSucceeded: z.boolean(),
  actualExitChannel: z.enum([
    'ebay',
    'ebay_store_pc',
    'jawa',
    'swappa',
    'local_cash',
  ]),
  actualGrossSale: z.number().finite().nonnegative(),
  actualPlatformFees: z.number().finite().nonnegative(),
  actualOutboundShipping: z.number().finite().nonnegative(),
  notes: z.string().max(4000).optional(),
});

export type CloseRepairInput = z.infer<typeof closeRepairSchema>;

export async function closeRepairAction(
  input: CloseRepairInput,
): Promise<{ ok: true; realizedNetProfit: number } | { ok: false; error: string }> {
  const parsed = closeRepairSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid close-out P&L form.',
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { ok: false, error: 'Authentication required.' };
  if (user.id === DEMO_USER_ID) {
    return { ok: false, error: 'Recruiter Demo Mode is read-only.' };
  }

  const d = parsed.data;
  const nowIso = new Date().toISOString();

  const { data: repairRow, error: fetchErr } = await supabase
    .from('repairs')
    .select('id, listing_id')
    .eq('id', d.repairId)
    .eq('user_id', user.id)
    .eq('is_demo', false)
    .maybeSingle();

  if (fetchErr || !repairRow) {
    return {
      ok: false,
      error: fetchErr?.message ?? 'Repair record not found.',
    };
  }

  const { data: updatedRepair, error: updateErr } = await supabase
    .from('repairs')
    .update({
      status: d.finalStatus,
      actual_buy_cost: d.actualBuyCost,
      actual_inbound_shipping: d.actualInboundShipping,
      actual_parts_cost: d.actualPartsCost,
      actual_repair_hours: d.actualRepairHours,
      repair_succeeded: d.repairSucceeded,
      actual_exit_channel: d.actualExitChannel,
      actual_gross_sale: d.actualGrossSale,
      actual_platform_fees: d.actualPlatformFees,
      actual_outbound_shipping: d.actualOutboundShipping,
      notes: d.notes?.trim() || null,
      closed_at: nowIso,
    })
    .eq('id', d.repairId)
    .eq('user_id', user.id)
    .eq('is_demo', false)
    .select('realized_net_profit')
    .single();

  if (updateErr) {
    return { ok: false, error: updateErr.message };
  }

  const listingId = (repairRow as { listing_id: string }).listing_id;

  // Closed-loop calibration feedback: resolve linked model_predictions rows.
  if (d.finalStatus === 'fixed_sold' || d.finalStatus === 'failed_parted_out') {
    const fixOutcome = d.repairSucceeded ? 1.0 : 0.0;

    const { error: fixPredErr } = await supabase
      .from('model_predictions')
      .update({
        repair_id: d.repairId,
        resolved_at: nowIso,
        actual_value: fixOutcome,
      })
      .eq('listing_id', listingId)
      .eq('user_id', user.id)
      .eq('is_demo', false)
      .eq('model_name', 'fix_prob');

    if (fixPredErr) {
      return {
        ok: false,
        error: `Repair saved, but failed updating fix_prob telemetry: ${fixPredErr.message}`,
      };
    }

    const { error: exitPredErr } = await supabase
      .from('model_predictions')
      .update({
        repair_id: d.repairId,
        resolved_at: nowIso,
        actual_value: d.actualGrossSale,
      })
      .eq('listing_id', listingId)
      .eq('user_id', user.id)
      .eq('is_demo', false)
      .eq('model_name', 'exit_price');

    if (exitPredErr) {
      return {
        ok: false,
        error: `Repair saved, but failed updating exit_price telemetry: ${exitPredErr.message}`,
      };
    }
  }

  revalidatePath('/bench');
  revalidatePath(`/bench/${d.repairId}`);
  revalidatePath('/analytics');

  const computedNet = Number(
    (updatedRepair as { realized_net_profit?: number | string } | null)
      ?.realized_net_profit ??
      d.actualGrossSale -
        d.actualPlatformFees -
        d.actualOutboundShipping -
        d.actualBuyCost -
        d.actualInboundShipping -
        d.actualPartsCost,
  );

  return { ok: true, realizedNetProfit: Number(computedNet.toFixed(2)) };
}
