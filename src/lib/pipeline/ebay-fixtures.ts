import type { NormalizedEbaySummary } from '../integrations/ebay';
import type { DeviceCategory, ListingSource } from '../types/domain';

export interface PipelineListingCandidate extends NormalizedEbaySummary {
  source?: ListingSource;
  watchlistId?: string | null;
  category: DeviceCategory;
  descriptionText: string;
  returnsAccepted: boolean;
  stage1Label?: string | null;
  stage1PassProb?: number | null;
}

/**
 * Realistic eBay-pending fixtures used automatically when EBAY_CLIENT_ID /
 * EBAY_CLIENT_SECRET are not yet configured, spanning all repair tiers,
 * disqualifiers, and verify-before-buy branches.
 */
export const EBAY_PENDING_FIXTURES: PipelineListingCandidate[] = [
  {
    externalId: 'fixture-ebay-thinkpad-t14-g2',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=Lenovo+ThinkPad+T14+Gen+2&LH_ItemCondition=7000',
    category: 'laptop',
    title:
      'Lenovo ThinkPad T14 Gen 2 i5-1145G7 16GB RAM - Cracked 14" FHD Screen For Parts',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 68,
    inboundShipping: 14,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'midwest_it_surplus',
    sellerFeedbackScore: 1240,
    sellerFeedbackPct: 99.6,
    imageUrls: [],
    shortDescription:
      'Boots to BIOS and Windows on external HDMI monitor. Internal 14" IPS LCD is cracked.',
    descriptionText:
      'Pulled from corporate refresh. Powers on, boots cleanly to BIOS and external display via HDMI. 14-inch FHD LCD panel is cracked and needs replacement. 16GB RAM present, no NVMe SSD, no BIOS password, clean chassis.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-strix-rtx3080-10gb',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=ASUS+ROG+Strix+RTX+3080+10GB&LH_ItemCondition=7000',
    category: 'pc_gpu',
    title:
      'ASUS ROG Strix RTX 3080 10GB GDDR6X - 2 Fans Dead, Clean POST & Display',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 110,
    inboundShipping: 14,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'gpu_salvage_hub',
    sellerFeedbackScore: 418,
    sellerFeedbackPct: 98.9,
    imageUrls: [],
    shortDescription:
      'Tested to desktop, outputs DisplayPort and HDMI cleanly. Middle and right fans seized.',
    descriptionText:
      'GPU posts and displays 4K desktop cleanly with no artifacts. Two of the three axial cooling fans seized and stopped spinning so card thermal throttles under load. Warranty seal intact, never opened or baked.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-mbp13-m1-mdm',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=MacBook+Pro+13+M1+2020&LH_ItemCondition=7000',
    category: 'laptop',
    title:
      'Apple MacBook Pro 13 M1 2020 8GB/256GB - Activation Lock / MDM Enrolled For Parts',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 145,
    inboundShipping: 12,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'bay_liquidation_co',
    sellerFeedbackScore: 310,
    sellerFeedbackPct: 97.4,
    imageUrls: [],
    shortDescription:
      'Turns on and screen works, locked to previous company MDM / Activation Lock.',
    descriptionText:
      'MacBook Pro 13-inch M1 (A2338). Display and keyboard work, battery holds charge, but device is Activation Locked and enrolled in corporate MDM. Sold strictly as-is for parts.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-evga-rtx3070-code43',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=EVGA+RTX+3070+FTW3&LH_ItemCondition=7000',
    category: 'pc_gpu',
    title:
      'EVGA GeForce RTX 3070 FTW3 Ultra 8GB - Error Code 43 Green Artifact Lines on Boot',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 120,
    inboundShipping: 14,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'pc_bench_parts',
    sellerFeedbackScore: 195,
    sellerFeedbackPct: 98.1,
    imageUrls: [],
    shortDescription:
      'Displays green horizontal artifact lines in BIOS and Windows Device Manager Error Code 43.',
    descriptionText:
      'EVGA RTX 3070 FTW3 Ultra. Fans spin and RGB lights up, but screen shows green artifact lines on boot and Windows reports Error Code 43 in Device Manager. Likely VRAM BGA fault.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-ps5-disc-hdmi',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=Sony+PlayStation+5+Disc&LH_ItemCondition=7000',
    category: 'console',
    title:
      'Sony PlayStation 5 PS5 Disc Edition - HDMI Port Pins Ripped Off PCB, No Display',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 135,
    inboundShipping: 15,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'console_flip_tx',
    sellerFeedbackScore: 89,
    sellerFeedbackPct: 96.8,
    imageUrls: [],
    shortDescription:
      'Powers on to solid white light. HDMI port damaged with torn pads on motherboard.',
    descriptionText:
      'PS5 Disc Edition CFI-1115A. Console powers on, blue light transitions to white, disc drive accepts discs. Rear HDMI port was yanked and multiple trace pads ripped off the motherboard.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-sony-a7iii-corroded',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=Sony+Alpha+a7+III&LH_ItemCondition=7000',
    category: 'camera',
    title:
      "Sony Alpha a7 III Mirrorless Body - Corroded Battery Door Contacts, Won't Turn On",
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 190,
    inboundShipping: 12,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'camera_estate_finds',
    sellerFeedbackScore: 672,
    sellerFeedbackPct: 99.8,
    imageUrls: [],
    shortDescription:
      'Green corrosion visible on battery compartment door contacts; does not power on with battery.',
    descriptionText:
      'Sony a7 III body only (ILCE-7M3). Sensor looks clean visually, shutter count unknown. Green corrosion around battery compartment contacts after rain exposure; does not power on with charged NP-FZ100 battery.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-denon-avr-s760h',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=Denon+AVR-S760H&LH_ItemCondition=7000',
    category: 'audio',
    title:
      'Denon AVR-S760H 7.2Ch 8K AV Receiver - No Power, Blown Main Fuse / Missing Remote',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 65,
    inboundShipping: 18,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'av_closet_deals',
    sellerFeedbackScore: 241,
    sellerFeedbackPct: 99.1,
    imageUrls: [],
    shortDescription:
      'Unit does not power on after surge; glass main fuse on power board is blown. No remote.',
    descriptionText:
      'Denon AVR-S760H 7.2 channel AV receiver. Clean front panel and rear binding posts. Stopped powering on after a power strip surge; inspected top vent and glass mains fuse appears blown. Remote not included.',
    returnsAccepted: false,
  },
  {
    externalId: 'fixture-ebay-x1-carbon-g9-untested',
    sourceUrl:
      'https://www.ebay.com/sch/i.html?_nkw=Lenovo+ThinkPad+X1+Carbon+Gen+9&LH_ItemCondition=7000',
    category: 'laptop',
    title:
      'Lenovo ThinkPad X1 Carbon Gen 9 14" - Untested, No Charger Included, Clean Screen',
    conditionLabel: 'For parts or not working',
    buyingFormat: 'FIXED_PRICE',
    askPrice: 125,
    inboundShipping: 14,
    bidCount: 0,
    endsAt: null,
    sellerUsername: 'office_lot_liquidators',
    sellerFeedbackScore: 530,
    sellerFeedbackPct: 99.2,
    imageUrls: [],
    shortDescription:
      'Untested office pull, missing USB-C charger. Screen looks clean with no visible cracks.',
    descriptionText:
      'Lenovo ThinkPad X1 Carbon Gen 9. Acquired from office liquidation without USB-C AC adapter so completely untested. LCD panel looks intact without cracks. RAM/SSD and BIOS lock status unknown.',
    returnsAccepted: false,
  },
];
