import { DEFAULT_GUARDRAIL_SETTINGS } from './engine';
import {
  DEMO_USER_ID,
  type DeviceCategory,
  type ExitChannel,
  type UserGuardrailSettings,
} from '../types/domain';

export const USER_SETTINGS_SELECT =
  'user_id, max_buy_in_budget, category_budget_overrides, max_total_cost_ratio, min_expected_profit_ev, enforce_salvage_floor, target_exit_channel, ebay_fvf_rate, ebay_per_order_fee, jawa_fee_rate, swappa_seller_fee_rate, swappa_pp_rate, swappa_pp_fixed, est_buyer_sales_tax_rate, min_hourly_rate_target, zip_code';

export interface UserSettingsRow {
  user_id: string;
  max_buy_in_budget: number | string | null;
  category_budget_overrides: Record<string, number | string> | null;
  max_total_cost_ratio: number | string | null;
  min_expected_profit_ev: number | string | null;
  enforce_salvage_floor: boolean | null;
  target_exit_channel: ExitChannel | null;
  ebay_fvf_rate: number | string | null;
  ebay_per_order_fee: number | string | null;
  jawa_fee_rate: number | string | null;
  swappa_seller_fee_rate: number | string | null;
  swappa_pp_rate: number | string | null;
  swappa_pp_fixed: number | string | null;
  est_buyer_sales_tax_rate: number | string | null;
  min_hourly_rate_target: number | string | null;
  zip_code: string | null;
}

const VALID_CATEGORIES = new Set<DeviceCategory>([
  'pc_gpu',
  'laptop',
  'phone_tablet',
  'console',
  'camera',
  'audio',
]);

const VALID_CHANNELS = new Set<ExitChannel>([
  'ebay',
  'ebay_store_pc',
  'jawa',
  'swappa',
  'local_cash',
]);

function toFiniteNumber(
  value: number | string | null | undefined,
  fallback: number,
): number {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function parseCategoryOverrides(
  raw: Record<string, number | string> | null | undefined,
): Partial<Record<DeviceCategory, number>> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const result: Partial<Record<DeviceCategory, number>> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (VALID_CATEGORIES.has(key as DeviceCategory)) {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed >= 0) {
        result[key as DeviceCategory] = parsed;
      }
    }
  }
  return result;
}

export function mapUserSettingsRow(
  row: Partial<UserSettingsRow> | null | undefined,
  fallbackUserId = DEMO_USER_ID,
): UserGuardrailSettings {
  if (!row) {
    return {
      ...DEFAULT_GUARDRAIL_SETTINGS,
      userId: fallbackUserId,
    };
  }

  const targetChannel =
    row.target_exit_channel && VALID_CHANNELS.has(row.target_exit_channel)
      ? row.target_exit_channel
      : DEFAULT_GUARDRAIL_SETTINGS.targetExitChannel;

  return {
    userId: row.user_id ?? fallbackUserId,
    maxBuyInBudget: toFiniteNumber(
      row.max_buy_in_budget,
      DEFAULT_GUARDRAIL_SETTINGS.maxBuyInBudget,
    ),
    categoryBudgetOverrides: parseCategoryOverrides(
      row.category_budget_overrides,
    ),
    maxTotalCostRatio: toFiniteNumber(
      row.max_total_cost_ratio,
      DEFAULT_GUARDRAIL_SETTINGS.maxTotalCostRatio,
    ),
    minExpectedProfitEv: toFiniteNumber(
      row.min_expected_profit_ev,
      DEFAULT_GUARDRAIL_SETTINGS.minExpectedProfitEv,
    ),
    enforceSalvageFloor:
      typeof row.enforce_salvage_floor === 'boolean'
        ? row.enforce_salvage_floor
        : DEFAULT_GUARDRAIL_SETTINGS.enforceSalvageFloor,
    targetExitChannel: targetChannel,
    ebayFvfRate: toFiniteNumber(
      row.ebay_fvf_rate,
      DEFAULT_GUARDRAIL_SETTINGS.ebayFvfRate,
    ),
    ebayPerOrderFee: toFiniteNumber(
      row.ebay_per_order_fee,
      DEFAULT_GUARDRAIL_SETTINGS.ebayPerOrderFee,
    ),
    jawaFeeRate: toFiniteNumber(
      row.jawa_fee_rate,
      DEFAULT_GUARDRAIL_SETTINGS.jawaFeeRate,
    ),
    swappaSellerFeeRate: toFiniteNumber(
      row.swappa_seller_fee_rate,
      DEFAULT_GUARDRAIL_SETTINGS.swappaSellerFeeRate,
    ),
    swappaPpRate: toFiniteNumber(
      row.swappa_pp_rate,
      DEFAULT_GUARDRAIL_SETTINGS.swappaPpRate,
    ),
    swappaPpFixed: toFiniteNumber(
      row.swappa_pp_fixed,
      DEFAULT_GUARDRAIL_SETTINGS.swappaPpFixed,
    ),
    estBuyerSalesTaxRate: toFiniteNumber(
      row.est_buyer_sales_tax_rate,
      DEFAULT_GUARDRAIL_SETTINGS.estBuyerSalesTaxRate,
    ),
    minHourlyRateTarget: toFiniteNumber(
      row.min_hourly_rate_target,
      DEFAULT_GUARDRAIL_SETTINGS.minHourlyRateTarget,
    ),
    zipCode:
      typeof row.zip_code === 'string' && row.zip_code.trim().length > 0
        ? row.zip_code.trim()
        : (DEFAULT_GUARDRAIL_SETTINGS.zipCode ?? '90620'),
  };
}

export const EXIT_CHANNEL_OPTIONS: Array<{
  value: ExitChannel;
  label: string;
  feeNote: string;
}> = [
  { value: 'ebay', label: 'eBay Standard', feeNote: '13.6% + tax + $0.40' },
  {
    value: 'ebay_store_pc',
    label: 'eBay Basic Store (PC/GPU)',
    feeNote: '7.35% up to $2.5k + $0.40',
  },
  { value: 'jawa', label: 'Jawa', feeNote: '12.0% flat' },
  { value: 'swappa', label: 'Swappa', feeNote: '3.0% + PayPal 3.49% + $0.49' },
  {
    value: 'local_cash',
    label: 'Local Cash',
    feeNote: '$0 fee · $0 outbound shipping',
  },
];
