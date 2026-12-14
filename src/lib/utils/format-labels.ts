import type {
  DeviceCategory,
  ExitChannel,
  ListingSource,
  RepairStatus,
  RepairTier,
} from '@/lib/types/domain';

const SOURCE_LABELS: Record<ListingSource, string> = {
  ebay: 'eBay',
  fb_marketplace: 'FB Marketplace',
  offerup: 'OfferUp',
  shopgoodwill: 'ShopGoodwill',
  gsa_auctions: 'GSA Auctions',
  govdeals: 'GovDeals',
  manual: 'Manual',
};

const CATEGORY_LABELS: Record<DeviceCategory, string> = {
  pc_gpu: 'PC / GPU',
  laptop: 'Laptop',
  phone_tablet: 'Phone / Tablet',
  console: 'Console',
  camera: 'Camera',
  audio: 'Audio',
};

const REPAIR_TIER_LABELS: Record<RepairTier, string> = {
  tier_1_modular: 'Tier 1 · Modular',
  tier_2_board_level: 'Tier 2 · Board-Level',
  unfixable: 'Unfixable',
};

const REPAIR_STATUS_LABELS: Record<RepairStatus, string> = {
  awaiting_item: 'Awaiting Item',
  awaiting_parts: 'Awaiting Parts',
  in_progress: 'In Progress',
  testing: 'Testing',
  fixed_listed: 'Fixed · Listed',
  fixed_sold: 'Fixed · Sold',
  failed_parted_out: 'Failed · Parted Out',
  abandoned: 'Abandoned',
};

const CHANNEL_LABELS: Record<ExitChannel | 'unassigned', string> = {
  ebay: 'eBay',
  ebay_store_pc: 'eBay Store (PC)',
  jawa: 'Jawa',
  swappa: 'Swappa',
  local_cash: 'Local Cash',
  unassigned: 'Unassigned',
};

function titleCaseFallback(raw: string): string {
  return raw
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatSourceLabel(source: ListingSource | string): string {
  return SOURCE_LABELS[source as ListingSource] ?? titleCaseFallback(source);
}

export function formatCategoryLabel(category: DeviceCategory | string): string {
  return (
    CATEGORY_LABELS[category as DeviceCategory] ?? titleCaseFallback(category)
  );
}

export function formatRepairTierLabel(tier: RepairTier | string): string {
  return REPAIR_TIER_LABELS[tier as RepairTier] ?? titleCaseFallback(tier);
}

export function formatRepairStatusLabel(status: RepairStatus | string): string {
  return (
    REPAIR_STATUS_LABELS[status as RepairStatus] ?? titleCaseFallback(status)
  );
}

export function formatChannelLabel(
  channel: ExitChannel | 'unassigned' | string,
): string {
  return (
    CHANNEL_LABELS[channel as ExitChannel | 'unassigned'] ??
    titleCaseFallback(channel)
  );
}
