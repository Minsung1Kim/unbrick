import { describe, expect, it } from 'vitest';
import {
  formatCategoryLabel,
  formatChannelLabel,
  formatRepairStatusLabel,
  formatRepairTierLabel,
  formatSourceLabel,
} from '@/lib/utils/format-labels';

describe('format-labels helpers', () => {
  it('formats listing sources into clean human labels', () => {
    expect(formatSourceLabel('ebay')).toBe('eBay');
    expect(formatSourceLabel('fb_marketplace')).toBe('FB Marketplace');
    expect(formatSourceLabel('offerup')).toBe('OfferUp');
    expect(formatSourceLabel('shopgoodwill')).toBe('ShopGoodwill');
    expect(formatSourceLabel('gsa_auctions')).toBe('GSA Auctions');
    expect(formatSourceLabel('govdeals')).toBe('GovDeals');
    expect(formatSourceLabel('manual')).toBe('Manual');
  });

  it('formats device categories cleanly without snake_case', () => {
    expect(formatCategoryLabel('pc_gpu')).toBe('PC / GPU');
    expect(formatCategoryLabel('laptop')).toBe('Laptop');
    expect(formatCategoryLabel('phone_tablet')).toBe('Phone / Tablet');
    expect(formatCategoryLabel('console')).toBe('Console');
    expect(formatCategoryLabel('camera')).toBe('Camera');
    expect(formatCategoryLabel('audio')).toBe('Audio');
  });

  it('formats repair tiers, statuses, and exit channels cleanly', () => {
    expect(formatRepairTierLabel('tier_1_modular')).toBe('Tier 1 · Modular');
    expect(formatRepairTierLabel('tier_2_board_level')).toBe(
      'Tier 2 · Board-Level',
    );
    expect(formatRepairTierLabel('unfixable')).toBe('Unfixable');

    expect(formatRepairStatusLabel('awaiting_parts')).toBe('Awaiting Parts');
    expect(formatRepairStatusLabel('fixed_sold')).toBe('Fixed · Sold');
    expect(formatRepairStatusLabel('failed_parted_out')).toBe(
      'Failed · Parted Out',
    );

    expect(formatChannelLabel('ebay_store_pc')).toBe('eBay Store (PC)');
    expect(formatChannelLabel('local_cash')).toBe('Local Cash');
  });
});
