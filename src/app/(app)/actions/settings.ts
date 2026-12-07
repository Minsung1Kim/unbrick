'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import {
  USER_SETTINGS_SELECT,
  mapUserSettingsRow,
  type UserSettingsRow,
} from '@/lib/economics/settings';
import { DEMO_USER_ID, type UserGuardrailSettings } from '@/lib/types/domain';

const updateGuardrailsSchema = z.object({
  maxBuyInBudget: z.number().finite().min(10).max(10000),
  maxTotalCostRatio: z.number().finite().min(0.05).max(0.95),
  minExpectedProfitEv: z.number().finite().min(0).max(5000),
  minHourlyRateTarget: z.number().finite().min(0).max(1000),
  enforceSalvageFloor: z.boolean(),
  targetExitChannel: z.enum([
    'ebay',
    'ebay_store_pc',
    'jawa',
    'swappa',
    'local_cash',
  ]),
  zipCode: z
    .string()
    .trim()
    .regex(/^\d{5}(-\d{4})?$/, 'Enter a valid 5-digit US ZIP code'),
  ebayFvfRate: z.number().finite().min(0).max(0.5),
  jawaFeeRate: z.number().finite().min(0).max(0.5),
  estBuyerSalesTaxRate: z.number().finite().min(0).max(0.25),
});

export type UpdateGuardrailsInput = z.infer<typeof updateGuardrailsSchema>;

export type SaveGuardrailsResult =
  | { ok: true; settings: UserGuardrailSettings }
  | { ok: false; error: string };

export async function saveGuardrailSettings(
  input: UpdateGuardrailsInput,
): Promise<SaveGuardrailsResult> {
  const parsed = updateGuardrailsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid guardrail settings.',
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || user.id === DEMO_USER_ID) {
    return {
      ok: false,
      error:
        'Recruiter Demo Mode is read-only. Sign in as an operator to persist guardrails.',
    };
  }

  const payload = {
    max_buy_in_budget: parsed.data.maxBuyInBudget,
    max_total_cost_ratio: parsed.data.maxTotalCostRatio,
    min_expected_profit_ev: parsed.data.minExpectedProfitEv,
    min_hourly_rate_target: parsed.data.minHourlyRateTarget,
    enforce_salvage_floor: parsed.data.enforceSalvageFloor,
    target_exit_channel: parsed.data.targetExitChannel,
    zip_code: parsed.data.zipCode,
    ebay_fvf_rate: parsed.data.ebayFvfRate,
    jawa_fee_rate: parsed.data.jawaFeeRate,
    est_buyer_sales_tax_rate: parsed.data.estBuyerSalesTaxRate,
    updated_at: new Date().toISOString(),
  };

  const { data: updated, error: updateError } = await supabase
    .from('user_settings')
    .update(payload)
    .eq('user_id', user.id)
    .eq('is_demo', false)
    .select(USER_SETTINGS_SELECT)
    .maybeSingle();

  if (updateError) {
    return { ok: false, error: updateError.message };
  }

  let savedRow = updated as UserSettingsRow | null;

  if (!savedRow) {
    const { data: inserted, error: insertError } = await supabase
      .from('user_settings')
      .insert({
        user_id: user.id,
        is_demo: false,
        ...payload,
      })
      .select(USER_SETTINGS_SELECT)
      .single();

    if (insertError) {
      return { ok: false, error: insertError.message };
    }
    savedRow = inserted as UserSettingsRow;
  }

  revalidatePath('/deals');
  revalidatePath('/', 'layout');

  return {
    ok: true,
    settings: mapUserSettingsRow(savedRow, user.id),
  };
}
