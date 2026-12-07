import {
  DEMO_USER_ID,
  type DeviceCategory,
  type ExitChannel,
  type RepairTier,
  type UserGuardrailSettings,
} from '../types/domain';

const EPSILON = 1e-9;

export const DEFAULT_SALVAGE_GROSS_RATIO = 0.35;
export const DEFAULT_SALVAGE_PARCEL_COUNT = 2;
export const MIN_REPAIR_HOURS = 0.25;

/**
 * Default outbound working-unit shipping and salvage part-out shipping estimates (USD)
 * by device category when listing or comp inputs omit shipping overrides.
 */
export const CATEGORY_SHIPPING_DEFAULTS: Record<
  DeviceCategory,
  { outbound: number; salvage: number }
> = {
  phone_tablet: { outbound: 8, salvage: 6 },
  pc_gpu: { outbound: 14, salvage: 10 },
  camera: { outbound: 14, salvage: 10 },
  audio: { outbound: 14, salvage: 10 },
  laptop: { outbound: 15, salvage: 12 },
  console: { outbound: 15, salvage: 12 },
};

export const DEFAULT_GUARDRAIL_SETTINGS: UserGuardrailSettings = {
  userId: DEMO_USER_ID,
  maxBuyInBudget: 200.0,
  categoryBudgetOverrides: {},
  maxTotalCostRatio: 0.4,
  minExpectedProfitEv: 45.0,
  enforceSalvageFloor: true,
  targetExitChannel: 'ebay',
  ebayFvfRate: 0.136,
  ebayPerOrderFee: 0.4,
  jawaFeeRate: 0.12,
  swappaSellerFeeRate: 0.03,
  swappaPpRate: 0.0349,
  swappaPpFixed: 0.49,
  estBuyerSalesTaxRate: 0.075,
  minHourlyRateTarget: 35.0,
  zipCode: '90620',
};

export const STAGE3_TIER_PFIX_PRIORS: Record<RepairTier, number> = {
  tier_1_modular: 0.8,
  tier_2_board_level: 0.25,
  unfixable: 0.05,
};

export type BindingConstraint =
  | 'budget'
  | 'cost_ratio'
  | 'salvage_floor'
  | 'min_ev';

export interface UnitEconomicsInput {
  category: DeviceCategory;
  askPrice: number;
  inboundShipping: number;
  estPartsCostTotal: number;
  estRepairHours: number;
  workingMedianPrice: number;
  predictedExitPrice: number;
  pFixCalibrated: number;
  partOutFloorEst?: number | null;
  outboundShippingOverride?: number | null;
  salvageOutboundShippingOverride?: number | null;
  salvageParcelCount?: number;
  channelOverride?: ExitChannel;
  hardDisqualifiers?: string[];
  repairTier?: RepairTier;
}

export interface UnitEconomicsResult {
  targetChannel: ExitChannel;
  totalAcquisitionCost: number;
  totalFixCost: number;
  costToMedianRatio: number;
  estChannelFee: number;
  estOutboundShipping: number;
  netPayoutWorking: number;
  salvageGrossEst: number;
  salvageOutboundShipping: number;
  salvageNetFloor: number;
  profitIfFixed: number;
  profitIfFailed: number;
  expectedProfitEv: number;
  effectiveHourlyEv: number;
  maxSafeBid: number;
  bindingConstraint: BindingConstraint;
  bidConstraints: {
    budget: number;
    costRatio: number;
    salvageFloor: number;
    minEv: number;
  };
  passesAllGuardrails: boolean;
  failedGuardrails: string[];
}

/**
 * Rounds currency values cleanly at output boundaries without -0 artifacts.
 */
export function round2(value: number): number {
  if (!Number.isFinite(value)) return value;
  const rounded = Math.round((Math.abs(value) + 1e-12) * 100) / 100;
  if (rounded === 0) return 0;
  return value < 0 ? -rounded : rounded;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function computeRawChannelFee(
  predictedExitPrice: number,
  channel: ExitChannel,
  settings: UserGuardrailSettings,
): number {
  if (predictedExitPrice <= 0) {
    return 0;
  }

  const taxMultiplier = 1 + settings.estBuyerSalesTaxRate;

  switch (channel) {
    case 'ebay': {
      const fvf = settings.ebayFvfRate * predictedExitPrice * taxMultiplier;
      return predictedExitPrice > 10 ? fvf + settings.ebayPerOrderFee : fvf;
    }
    case 'ebay_store_pc': {
      // 2026 eBay Basic Store Computer/GPU/Console tier: 7.35% up to $2,500, 2.35% above $2,500.
      const baseTierFee =
        0.0735 * Math.min(predictedExitPrice, 2500) * taxMultiplier;
      const aboveCapFee =
        predictedExitPrice > 2500
          ? 0.0235 * (predictedExitPrice - 2500) * taxMultiplier
          : 0;
      const perOrderFee =
        predictedExitPrice > 10 ? settings.ebayPerOrderFee : 0;
      return baseTierFee + aboveCapFee + perOrderFee;
    }
    case 'jawa': {
      return settings.jawaFeeRate * predictedExitPrice;
    }
    case 'swappa': {
      const sellerFee = settings.swappaSellerFeeRate * predictedExitPrice;
      const paypalFee =
        settings.swappaPpRate * (1.03 * predictedExitPrice * taxMultiplier) +
        settings.swappaPpFixed;
      return sellerFee + paypalFee;
    }
    case 'local_cash': {
      return 0;
    }
  }
}

/**
 * Computes the 2026 marketplace fee for a predicted working exit price.
 */
export function computeChannelFee(
  predictedExitPrice: number,
  channel: ExitChannel,
  settings: UserGuardrailSettings = DEFAULT_GUARDRAIL_SETTINGS,
): number {
  return round2(computeRawChannelFee(predictedExitPrice, channel, settings));
}

/**
 * Stage 3 bootstrap prior before closed-loop repair calibration accumulates outcomes.
 */
export function STAGE3_HEURISTIC_V0(
  repairTier: RepairTier,
  workingMedianPrice: number,
): {
  modelVersion: 'heuristic_v0';
  pFixCalibrated: number;
  predictedExitPrice: number;
} {
  return {
    modelVersion: 'heuristic_v0',
    pFixCalibrated: STAGE3_TIER_PFIX_PRIORS[repairTier],
    predictedExitPrice: round2(0.95 * workingMedianPrice),
  };
}

/**
 * Pure deterministic unit-economics evaluator implementing sunk-parts two-branch EV,
 * binding max-safe-bid constraints, and guardrail checks.
 */
export function evaluateUnitEconomics(
  input: UnitEconomicsInput,
  settings: UserGuardrailSettings = DEFAULT_GUARDRAIL_SETTINGS,
): UnitEconomicsResult {
  const targetChannel = input.channelOverride ?? settings.targetExitChannel;
  const pFix = clamp(input.pFixCalibrated, 0, 1);
  const repairHours = Math.max(MIN_REPAIR_HOURS, input.estRepairHours);
  const categoryShipping = CATEGORY_SHIPPING_DEFAULTS[input.category];

  const estOutboundShipping =
    targetChannel === 'local_cash'
      ? 0
      : (input.outboundShippingOverride ?? categoryShipping.outbound);

  const salvageOutboundShipping =
    input.salvageOutboundShippingOverride ?? categoryShipping.salvage;

  const salvageParcelCount = Math.max(
    0,
    input.salvageParcelCount ?? DEFAULT_SALVAGE_PARCEL_COUNT,
  );

  const salvageGrossEst =
    input.partOutFloorEst !== null && input.partOutFloorEst !== undefined
      ? input.partOutFloorEst
      : DEFAULT_SALVAGE_GROSS_RATIO * input.workingMedianPrice;

  const totalAcquisitionCost = input.askPrice + input.inboundShipping;
  const totalFixCost = totalAcquisitionCost + input.estPartsCostTotal;
  const costToMedianRatio =
    input.workingMedianPrice > 0
      ? totalFixCost / input.workingMedianPrice
      : Infinity;

  const rawChannelFee = computeRawChannelFee(
    input.predictedExitPrice,
    targetChannel,
    settings,
  );
  const netPayoutWorking =
    input.predictedExitPrice - rawChannelFee - estOutboundShipping;

  const salvageChannelFee =
    salvageGrossEst > 0
      ? 0.136 * salvageGrossEst * (1 + settings.estBuyerSalesTaxRate) +
        0.4 * salvageParcelCount
      : 0;
  const salvageNetFloor =
    salvageGrossEst - salvageChannelFee - salvageOutboundShipping;

  // Sunk-parts rule: parts purchased during diagnosis/repair are sunk if repair fails.
  const profitIfFixed = netPayoutWorking - totalFixCost;
  const profitIfFailed = salvageNetFloor - totalFixCost;
  const expectedProfitEv =
    pFix * profitIfFixed + (1 - pFix) * profitIfFailed;
  const effectiveHourlyEv = expectedProfitEv / repairHours;

  const effectiveBuyInCap =
    settings.categoryBudgetOverrides[input.category] ?? settings.maxBuyInBudget;
  const bBudget = effectiveBuyInCap - input.inboundShipping;
  const bRatio =
    settings.maxTotalCostRatio * input.workingMedianPrice -
    input.inboundShipping -
    input.estPartsCostTotal;
  const bSalvage = settings.enforceSalvageFloor
    ? salvageNetFloor - input.inboundShipping
    : Infinity;
  const bEv =
    pFix * netPayoutWorking +
    (1 - pFix) * salvageNetFloor -
    input.estPartsCostTotal -
    input.inboundShipping -
    settings.minExpectedProfitEv;

  const constraints: Array<{ key: BindingConstraint; value: number }> = [
    { key: 'budget', value: bBudget },
    { key: 'cost_ratio', value: bRatio },
    { key: 'salvage_floor', value: bSalvage },
    { key: 'min_ev', value: bEv },
  ];
  let binding = constraints[0];
  for (let i = 1; i < constraints.length; i += 1) {
    if (constraints[i].value < binding.value) {
      binding = constraints[i];
    }
  }

  const failedGuardrails: string[] = [];
  if (input.hardDisqualifiers && input.hardDisqualifiers.length > 0) {
    failedGuardrails.push('hard_disqualifier');
  }
  if (input.repairTier === 'unfixable') {
    failedGuardrails.push('unfixable_tier');
  }
  if (input.askPrice > bBudget + EPSILON) {
    failedGuardrails.push('max_buy_in_budget');
  }
  if (costToMedianRatio > settings.maxTotalCostRatio + EPSILON) {
    failedGuardrails.push('max_total_cost_ratio');
  }
  if (
    settings.enforceSalvageFloor &&
    salvageNetFloor + EPSILON < totalAcquisitionCost
  ) {
    failedGuardrails.push('salvage_floor');
  }
  if (expectedProfitEv + EPSILON < settings.minExpectedProfitEv) {
    failedGuardrails.push('min_expected_profit_ev');
  }
  if (effectiveHourlyEv + EPSILON < settings.minHourlyRateTarget) {
    failedGuardrails.push('min_hourly_rate_target');
  }

  return {
    targetChannel,
    totalAcquisitionCost: round2(totalAcquisitionCost),
    totalFixCost: round2(totalFixCost),
    costToMedianRatio,
    estChannelFee: round2(rawChannelFee),
    estOutboundShipping: round2(estOutboundShipping),
    netPayoutWorking: round2(netPayoutWorking),
    salvageGrossEst: round2(salvageGrossEst),
    salvageOutboundShipping: round2(salvageOutboundShipping),
    salvageNetFloor: round2(salvageNetFloor),
    profitIfFixed: round2(profitIfFixed),
    profitIfFailed: round2(profitIfFailed),
    expectedProfitEv: round2(expectedProfitEv),
    effectiveHourlyEv: round2(effectiveHourlyEv),
    maxSafeBid: round2(binding.value),
    bindingConstraint: binding.key,
    bidConstraints: {
      budget: round2(bBudget),
      costRatio: round2(bRatio),
      salvageFloor: round2(bSalvage),
      minEv: round2(bEv),
    },
    passesAllGuardrails: failedGuardrails.length === 0,
    failedGuardrails,
  };
}
