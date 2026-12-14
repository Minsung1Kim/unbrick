export type DeviceCategory =
  | 'pc_gpu'
  | 'laptop'
  | 'phone_tablet'
  | 'console'
  | 'camera'
  | 'audio';

export type ListingSource =
  | 'ebay'
  | 'shopgoodwill'
  | 'govdeals'
  | 'gsa_auctions'
  | 'fb_marketplace'
  | 'offerup'
  | 'manual';

export type ListingStatus =
  | 'ingested'
  | 'stage1_rejected'
  | 'stage2_rejected'
  | 'needs_verify'
  | 'buy_candidate'
  | 'watching'
  | 'purchased'
  | 'archived';

export type RepairTier = 'tier_1_modular' | 'tier_2_board_level' | 'unfixable';

export type ExitChannel =
  | 'ebay'
  | 'ebay_store_pc'
  | 'jawa'
  | 'swappa'
  | 'local_cash';

export type RepairStatus =
  | 'awaiting_item'
  | 'awaiting_parts'
  | 'in_progress'
  | 'testing'
  | 'fixed_listed'
  | 'fixed_sold'
  | 'failed_parted_out'
  | 'abandoned';

export const DEMO_USER_ID = '00000000-0000-0000-0000-000000000001';
export const DEMO_COOKIE_NAME = 'unbrick_demo_mode';

export interface UserGuardrailSettings {
  userId: string;
  maxBuyInBudget: number; // Default: 200.00
  categoryBudgetOverrides: Partial<Record<DeviceCategory, number>>;
  maxTotalCostRatio: number; // Default: 0.40
  minExpectedProfitEv: number; // Default: 45.00
  enforceSalvageFloor: boolean; // Default: true
  targetExitChannel: ExitChannel; // Default: 'ebay'
  ebayFvfRate: number; // Default: 0.136
  ebayPerOrderFee: number; // Default: 0.40
  jawaFeeRate: number; // Default: 0.12
  swappaSellerFeeRate: number; // Default: 0.03
  swappaPpRate: number; // Default: 0.0349
  swappaPpFixed: number; // Default: 0.49
  estBuyerSalesTaxRate: number; // Default: 0.075
  minHourlyRateTarget: number; // Default: 35.00
  zipCode?: string; // Default: '90620'
}

export interface IfixitToolRef {
  text: string;
  url: string;
  thumbnail?: string;
}

export interface DealFeedRow {
  listing: {
    id: string;
    source: ListingSource;
    sourceUrl: string;
    category: DeviceCategory;
    title: string;
    askPrice: number;
    inboundShipping: number;
    buyingFormat: string;
    imageUrls: string[];
    status: ListingStatus | string;
    stage1PassProb: number | null;
    ingestedAt: string;
  };
  diagnosis: {
    normalizedModel: string;
    predictedFaultCode: string;
    faultSummary: string;
    repairTier: RepairTier;
    hardDisqualifiers: string[];
    visualRedFlags: {
      missingScrews: boolean;
      pryMarks: boolean;
      liquidDamage: boolean;
      crushedFrame: boolean;
      priorRepairAttempt: boolean;
    };
    estPartsCostTotal: number;
    estRepairHours: number;
    sellerQuestions: string[];
    ifixitGuide?: {
      guideId: number;
      title: string;
      difficulty: string;
      guideUrl: string;
      tools: IfixitToolRef[];
    };
  } | null;
  valuation: {
    workingMedianPrice: number;
    predictedExitPrice: number;
    predictedExitP20?: number | null;
    predictedExitP80?: number | null;
    pFixCalibrated: number;
    targetChannel?: ExitChannel;
    estChannelFee?: number;
    estOutboundShipping?: number;
    netPayoutWorking?: number;
    salvageNetFloor: number;
    totalAcquisitionCost?: number;
    totalFixCost?: number;
    costToMedianRatio?: number;
    profitIfFixed?: number;
    profitIfFailed?: number;
    expectedProfitEv: number;
    maxSafeBid: number;
    bindingConstraint: 'budget' | 'cost_ratio' | 'salvage_floor' | 'min_ev';
    bidConstraints?: {
      budget: number;
      costRatio: number;
      salvageFloor: number;
      minEv: number;
    };
    effectiveHourlyEv: number;
    passesAllGuardrails: boolean;
    failedGuardrails: string[];
  } | null;
}
