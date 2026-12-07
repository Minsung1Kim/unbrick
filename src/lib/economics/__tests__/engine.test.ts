import { describe, expect, it } from 'vitest';
import {
  CATEGORY_SHIPPING_DEFAULTS,
  DEFAULT_GUARDRAIL_SETTINGS,
  STAGE3_HEURISTIC_V0,
  computeChannelFee,
  evaluateUnitEconomics,
} from '../engine';
import type { UserGuardrailSettings } from '../../types/domain';

describe('Unit-Economics Engine', () => {
  describe('Worked Example 1: ThinkPad T14 Gen 2 (eBay)', () => {
    // Solve G_salvage for salvageNetFloor = 89.92 under laptop salvage shipping ($12), k=2, tau=0.075:
    // G_salvage * (1 - 0.136 * 1.075) - 0.80 - 12 = 89.92 => G_salvage = 102.72 / 0.8538 ≈ 120.3092
    const thinkpadBase = {
      category: 'laptop' as const,
      askPrice: 68,
      inboundShipping: 14,
      estPartsCostTotal: 42,
      estRepairHours: 1.25,
      workingMedianPrice: 320,
      predictedExitPrice: 305,
      pFixCalibrated: 0.84,
      outboundShippingOverride: 14,
      partOutFloorEst: 120.3092,
      repairTier: 'tier_1_modular' as const,
    };

    it('matches exact fee, payout, two-branch EV, hourly EV, maxSafeBid, and guardrails', () => {
      const result = evaluateUnitEconomics(
        thinkpadBase,
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(result.salvageNetFloor).toBe(89.92);
      expect(result.estChannelFee).toBe(44.99);
      expect(result.netPayoutWorking).toBe(246.01);
      expect(result.totalAcquisitionCost).toBe(82.0);
      expect(result.totalFixCost).toBe(124.0);
      expect(result.costToMedianRatio).toBe(0.3875);
      expect(result.profitIfFixed).toBe(122.01);
      expect(result.profitIfFailed).toBe(-34.08);
      // Unrounded EV = 97.03476 -> 97.03 (within 0.01 of 97.04 presented with rounded branches)
      expect(result.expectedProfitEv).toBeCloseTo(97.04, 1);
      expect(result.effectiveHourlyEv).toBe(77.63);
      expect(result.maxSafeBid).toBe(72.0);
      expect(result.bindingConstraint).toBe('cost_ratio');
      expect(result.passesAllGuardrails).toBe(true);
      expect(result.failedGuardrails).toEqual([]);
    });

    it('verifies channel arbitrage across ebay_store_pc, swappa, and local_cash', () => {
      const storePc = evaluateUnitEconomics(
        { ...thinkpadBase, channelOverride: 'ebay_store_pc' },
        DEFAULT_GUARDRAIL_SETTINGS,
      );
      expect(storePc.estChannelFee).toBe(24.5);
      expect(storePc.netPayoutWorking).toBe(266.5);

      const swappa = evaluateUnitEconomics(
        { ...thinkpadBase, channelOverride: 'swappa' },
        DEFAULT_GUARDRAIL_SETTINGS,
      );
      expect(swappa.estChannelFee).toBe(21.43);
      expect(swappa.netPayoutWorking).toBe(269.57);

      const localCash = evaluateUnitEconomics(
        { ...thinkpadBase, channelOverride: 'local_cash' },
        DEFAULT_GUARDRAIL_SETTINGS,
      );
      expect(localCash.estChannelFee).toBe(0);
      expect(localCash.estOutboundShipping).toBe(0);
      expect(localCash.netPayoutWorking).toBe(305.0);
    });
  });

  describe('Worked Example 2: ROG Strix RTX 3080 10GB (Jawa vs eBay)', () => {
    // Solve G_salvage for salvageNetFloor = 130.62 under pc_gpu salvage shipping ($10), k=2, tau=0.075:
    // G_salvage * 0.8538 - 0.80 - 10 = 130.62 => G_salvage = 141.42 / 0.8538 ≈ 165.636
    const gpuBase = {
      category: 'pc_gpu' as const,
      askPrice: 110,
      inboundShipping: 14,
      estPartsCostTotal: 35,
      estRepairHours: 1.5,
      workingMedianPrice: 410,
      predictedExitPrice: 395,
      pFixCalibrated: 0.76,
      outboundShippingOverride: 15,
      partOutFloorEst: 165.636,
      repairTier: 'tier_1_modular' as const,
    };

    it('computes Jawa economics accurately', () => {
      const result = evaluateUnitEconomics(
        { ...gpuBase, channelOverride: 'jawa' },
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(result.salvageNetFloor).toBe(130.62);
      expect(result.estChannelFee).toBe(47.4);
      expect(result.netPayoutWorking).toBe(332.6);
      expect(result.totalFixCost).toBe(159.0);
      expect(result.profitIfFixed).toBe(173.6);
      expect(result.profitIfFailed).toBe(-28.38);
      expect(result.expectedProfitEv).toBe(125.12);
      expect(result.effectiveHourlyEv).toBe(83.42);
      expect(result.maxSafeBid).toBe(115.0);
      expect(result.bindingConstraint).toBe('cost_ratio');
      expect(result.passesAllGuardrails).toBe(true);
    });

    it('computes eBay economics accurately for the same RTX 3080', () => {
      const result = evaluateUnitEconomics(
        { ...gpuBase, channelOverride: 'ebay' },
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(result.estChannelFee).toBe(58.15);
      expect(result.netPayoutWorking).toBe(321.85);
      expect(result.expectedProfitEv).toBeCloseTo(116.95, 1);
      expect(result.effectiveHourlyEv).toBe(77.97);
    });
  });

  describe('Channel Fee Schedule Edge Cases', () => {
    it('omits eBay per-order fee when predictedExitPrice <= 10 and applies Basic Store cap > $2,500', () => {
      expect(
        computeChannelFee(10, 'ebay', DEFAULT_GUARDRAIL_SETTINGS),
      ).toBeCloseTo(0.136 * 10 * 1.075, 2);

      expect(
        computeChannelFee(10.01, 'ebay', DEFAULT_GUARDRAIL_SETTINGS),
      ).toBeCloseTo(0.136 * 10.01 * 1.075 + 0.4, 2);

      // Basic Store PC tier: 7.35% up to $2,500, 2.35% on amount above $2,500, + $0.40
      const expectedHighStoreFee =
        (0.0735 * 2500 + 0.0235 * 500) * 1.075 + 0.4;
      expect(
        computeChannelFee(3000, 'ebay_store_pc', DEFAULT_GUARDRAIL_SETTINGS),
      ).toBeCloseTo(expectedHighStoreFee, 2);
    });
  });

  describe('Fallbacks, Overrides, Guardrails, and Stage 3 Priors', () => {
    it('falls back to 0.35 * workingMedianPrice when partOutFloorEst is null or undefined', () => {
      const withNull = evaluateUnitEconomics(
        {
          category: 'phone_tablet',
          askPrice: 50,
          inboundShipping: 5,
          estPartsCostTotal: 20,
          estRepairHours: 1,
          workingMedianPrice: 200,
          predictedExitPrice: 190,
          pFixCalibrated: 0.8,
          partOutFloorEst: null,
        },
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(withNull.salvageGrossEst).toBe(70);
      expect(withNull.estOutboundShipping).toBe(
        CATEGORY_SHIPPING_DEFAULTS.phone_tablet.outbound,
      );
      expect(withNull.salvageOutboundShipping).toBe(
        CATEGORY_SHIPPING_DEFAULTS.phone_tablet.salvage,
      );
    });

    it('uses CATEGORY_SHIPPING_DEFAULTS when shipping overrides are omitted across all categories', () => {
      expect(CATEGORY_SHIPPING_DEFAULTS.phone_tablet).toEqual({
        outbound: 8,
        salvage: 6,
      });
      expect(CATEGORY_SHIPPING_DEFAULTS.pc_gpu).toEqual({
        outbound: 14,
        salvage: 10,
      });
      expect(CATEGORY_SHIPPING_DEFAULTS.camera).toEqual({
        outbound: 14,
        salvage: 10,
      });
      expect(CATEGORY_SHIPPING_DEFAULTS.audio).toEqual({
        outbound: 14,
        salvage: 10,
      });
      expect(CATEGORY_SHIPPING_DEFAULTS.laptop).toEqual({
        outbound: 15,
        salvage: 12,
      });
      expect(CATEGORY_SHIPPING_DEFAULTS.console).toEqual({
        outbound: 15,
        salvage: 12,
      });

      const consoleEval = evaluateUnitEconomics(
        {
          category: 'console',
          askPrice: 80,
          inboundShipping: 12,
          estPartsCostTotal: 25,
          estRepairHours: 1,
          workingMedianPrice: 300,
          predictedExitPrice: 285,
          pFixCalibrated: 0.8,
        },
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(consoleEval.estOutboundShipping).toBe(15);
      expect(consoleEval.salvageOutboundShipping).toBe(12);
    });

    it('honors categoryBudgetOverrides over maxBuyInBudget', () => {
      const settingsWithOverride: UserGuardrailSettings = {
        ...DEFAULT_GUARDRAIL_SETTINGS,
        maxBuyInBudget: 200,
        categoryBudgetOverrides: {
          pc_gpu: 95,
        },
      };

      const res = evaluateUnitEconomics(
        {
          category: 'pc_gpu',
          askPrice: 90,
          inboundShipping: 10,
          estPartsCostTotal: 20,
          estRepairHours: 1,
          workingMedianPrice: 400,
          predictedExitPrice: 380,
          pFixCalibrated: 0.85,
          partOutFloorEst: 180,
        },
        settingsWithOverride,
      );

      expect(res.bidConstraints.budget).toBe(85);
      expect(res.maxSafeBid).toBe(85);
      expect(res.bindingConstraint).toBe('budget');
      expect(res.passesAllGuardrails).toBe(false);
      expect(res.failedGuardrails).toContain('max_buy_in_budget');
    });

    it('sets salvage bid constraint to Infinity when enforceSalvageFloor is false', () => {
      const relaxedSettings: UserGuardrailSettings = {
        ...DEFAULT_GUARDRAIL_SETTINGS,
        enforceSalvageFloor: false,
      };

      const res = evaluateUnitEconomics(
        {
          category: 'laptop',
          askPrice: 120,
          inboundShipping: 15,
          estPartsCostTotal: 10,
          estRepairHours: 1,
          workingMedianPrice: 400,
          predictedExitPrice: 380,
          pFixCalibrated: 0.9,
          partOutFloorEst: 60, // Low salvage floor that would otherwise fail
        },
        relaxedSettings,
      );

      expect(res.bidConstraints.salvageFloor).toBe(Infinity);
      expect(res.failedGuardrails).not.toContain('salvage_floor');
      expect(res.passesAllGuardrails).toBe(true);
    });

    it('clamps estRepairHours >= 0.25, pFixCalibrated in [0, 1], and flags hard disqualifiers / unfixable tier', () => {
      const clampedInput = {
        category: 'phone_tablet' as const,
        askPrice: 30,
        inboundShipping: 5,
        estPartsCostTotal: 10,
        estRepairHours: 0,
        workingMedianPrice: 250,
        predictedExitPrice: 240,
        pFixCalibrated: 1.5,
        hardDisqualifiers: ['icloud_activation_lock'],
        repairTier: 'unfixable' as const,
      };
      const res = evaluateUnitEconomics(clampedInput, DEFAULT_GUARDRAIL_SETTINGS);
      const exactClampRef = evaluateUnitEconomics(
        { ...clampedInput, estRepairHours: 0.25, pFixCalibrated: 1 },
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(res.expectedProfitEv).toBe(exactClampRef.expectedProfitEv);
      expect(res.effectiveHourlyEv).toBe(exactClampRef.effectiveHourlyEv);
      expect(res.effectiveHourlyEv).toBe(606.05);
      expect(res.passesAllGuardrails).toBe(false);
      expect(res.failedGuardrails).toContain('hard_disqualifier');
      expect(res.failedGuardrails).toContain('unfixable_tier');
    });

    it('computes STAGE3_HEURISTIC_V0 tier priors and 0.95 * workingMedianPrice', () => {
      expect(STAGE3_HEURISTIC_V0('tier_1_modular', 320)).toEqual({
        modelVersion: 'heuristic_v0',
        pFixCalibrated: 0.8,
        predictedExitPrice: 304,
      });
      expect(STAGE3_HEURISTIC_V0('tier_2_board_level', 410)).toEqual({
        modelVersion: 'heuristic_v0',
        pFixCalibrated: 0.25,
        predictedExitPrice: 389.5,
      });
      expect(STAGE3_HEURISTIC_V0('unfixable', 200)).toEqual({
        modelVersion: 'heuristic_v0',
        pFixCalibrated: 0.05,
        predictedExitPrice: 190,
      });
    });

    it('charges zero salvage channel fee when salvageGrossEst <= 0', () => {
      const res = evaluateUnitEconomics(
        {
          category: 'phone_tablet',
          askPrice: 20,
          inboundShipping: 5,
          estPartsCostTotal: 10,
          estRepairHours: 1,
          workingMedianPrice: 0,
          predictedExitPrice: 0,
          pFixCalibrated: 0.5,
          partOutFloorEst: 0,
          salvageOutboundShippingOverride: 0,
        },
        DEFAULT_GUARDRAIL_SETTINGS,
      );

      expect(res.salvageGrossEst).toBe(0);
      expect(res.salvageNetFloor).toBe(0);
    });
  });
});
