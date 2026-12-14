import type { SupabaseClient } from '@supabase/supabase-js';
import type { ResaleListingCopy } from '@/lib/integrations/gemini';
import type { IfixitGuideStep } from '@/lib/integrations/ifixit';
import { createAdminClient } from '@/lib/supabase/admin';
import type {
  DeviceCategory,
  ExitChannel,
  IfixitToolRef,
  ListingSource,
  RepairStatus,
} from '@/lib/types/domain';
import type {
  BenchPhotoEntry,
  CopilotHistoryEntry,
} from '@/app/api/copilot/route';

export interface RepairBenchRecord {
  id: string;
  listingId: string;
  status: RepairStatus;
  purchasedAt: string;
  closedAt: string | null;
  completedStepIds: number[];
  benchPhotos: Array<BenchPhotoEntry & { signedUrl?: string | null }>;
  copilotChatHistory: CopilotHistoryEntry[];
  actualBuyCost: number | null;
  actualInboundShipping: number | null;
  actualPartsCost: number | null;
  actualRepairHours: number | null;
  repairSucceeded: boolean | null;
  actualExitChannel: ExitChannel | null;
  actualGrossSale: number | null;
  actualPlatformFees: number | null;
  actualOutboundShipping: number | null;
  realizedNetProfit: number;
  generatedResaleCopy:
    | (ResaleListingCopy & { llmModelId?: string; generatedAt?: string })
    | null;
  notes: string | null;
  listing: {
    title: string;
    source: ListingSource;
    sourceUrl: string;
    category: DeviceCategory;
    askPrice: number;
    inboundShipping: number;
    imageUrls: string[];
  };
  diagnosis: {
    normalizedModel: string;
    faultSummary: string;
    estPartsCostTotal: number;
    estRepairHours: number;
    estPartsNames: string[];
  } | null;
  valuation: {
    expectedProfitEv: number;
    predictedExitPrice: number;
    targetChannel: ExitChannel;
  } | null;
  ifixitGuide: {
    guideId: number;
    title: string;
    difficulty: string;
    guideUrl: string;
    tools: IfixitToolRef[];
    steps: IfixitGuideStep[];
  } | null;
}

const REPAIR_SELECT = `
  id,
  listing_id,
  status,
  purchased_at,
  closed_at,
  completed_step_ids,
  bench_photos,
  copilot_chat_history,
  actual_buy_cost,
  actual_inbound_shipping,
  actual_parts_cost,
  actual_repair_hours,
  repair_succeeded,
  actual_exit_channel,
  actual_gross_sale,
  actual_platform_fees,
  actual_outbound_shipping,
  realized_net_profit,
  generated_resale_copy,
  notes,
  listings (
    title,
    source,
    source_url,
    category,
    ask_price,
    inbound_shipping,
    image_urls,
    diagnoses (
      normalized_model,
      fault_summary,
      est_parts_cost_total,
      est_repair_hours,
      est_parts_needed
    ),
    valuations (
      expected_profit_ev,
      predicted_exit_price,
      target_channel
    )
  ),
  ifixit_guide_cache (
    guide_id,
    title,
    difficulty,
    guide_url,
    tools,
    steps
  )
`;

function unwrapOne<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

function toNumOrNull(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function mapRepairRow(row: Record<string, unknown>): RepairBenchRecord {
  const listing = unwrapOne(
    row.listings as Record<string, unknown> | Record<string, unknown>[] | null,
  );
  const diag = unwrapOne(
    listing?.diagnoses as
      | Record<string, unknown>
      | Record<string, unknown>[]
      | null,
  );
  const val = unwrapOne(
    listing?.valuations as
      | Record<string, unknown>
      | Record<string, unknown>[]
      | null,
  );
  const guide = unwrapOne(
    row.ifixit_guide_cache as
      | Record<string, unknown>
      | Record<string, unknown>[]
      | null,
  );

  const partsNeeded = Array.isArray(diag?.est_parts_needed)
    ? (diag.est_parts_needed as Array<{ part_name?: string }>)
        .map((p) => p.part_name?.trim() ?? '')
        .filter(Boolean)
    : [];

  return {
    id: String(row.id),
    listingId: String(row.listing_id),
    status: row.status as RepairStatus,
    purchasedAt: String(row.purchased_at),
    closedAt: row.closed_at ? String(row.closed_at) : null,
    completedStepIds: Array.isArray(row.completed_step_ids)
      ? (row.completed_step_ids as number[])
      : [],
    benchPhotos: Array.isArray(row.bench_photos)
      ? (row.bench_photos as BenchPhotoEntry[])
      : [],
    copilotChatHistory: Array.isArray(row.copilot_chat_history)
      ? (row.copilot_chat_history as CopilotHistoryEntry[])
      : [],
    actualBuyCost: toNumOrNull(row.actual_buy_cost as number | string | null),
    actualInboundShipping: toNumOrNull(
      row.actual_inbound_shipping as number | string | null,
    ),
    actualPartsCost: toNumOrNull(
      row.actual_parts_cost as number | string | null,
    ),
    actualRepairHours: toNumOrNull(
      row.actual_repair_hours as number | string | null,
    ),
    repairSucceeded:
      typeof row.repair_succeeded === 'boolean' ? row.repair_succeeded : null,
    actualExitChannel: (row.actual_exit_channel as ExitChannel | null) ?? null,
    actualGrossSale: toNumOrNull(
      row.actual_gross_sale as number | string | null,
    ),
    actualPlatformFees: toNumOrNull(
      row.actual_platform_fees as number | string | null,
    ),
    actualOutboundShipping: toNumOrNull(
      row.actual_outbound_shipping as number | string | null,
    ),
    realizedNetProfit: Number(row.realized_net_profit ?? 0),
    generatedResaleCopy:
      (row.generated_resale_copy as RepairBenchRecord['generatedResaleCopy']) ??
      null,
    notes: row.notes ? String(row.notes) : null,
    listing: {
      title: String(listing?.title ?? 'Purchased Device'),
      source: (listing?.source as ListingSource) ?? 'ebay',
      sourceUrl: String(listing?.source_url ?? '#'),
      category: (listing?.category as DeviceCategory) ?? 'laptop',
      askPrice: Number(listing?.ask_price ?? 0),
      inboundShipping: Number(listing?.inbound_shipping ?? 0),
      imageUrls: Array.isArray(listing?.image_urls)
        ? (listing.image_urls as string[])
        : [],
    },
    diagnosis: diag
      ? {
          normalizedModel: String(diag.normalized_model),
          faultSummary: String(diag.fault_summary),
          estPartsCostTotal: Number(diag.est_parts_cost_total ?? 0),
          estRepairHours: Number(diag.est_repair_hours ?? 1),
          estPartsNames: partsNeeded,
        }
      : null,
    valuation: val
      ? {
          expectedProfitEv: Number(val.expected_profit_ev ?? 0),
          predictedExitPrice: Number(val.predicted_exit_price ?? 0),
          targetChannel: (val.target_channel as ExitChannel) ?? 'ebay',
        }
      : null,
    ifixitGuide: guide
      ? {
          guideId: Number(guide.guide_id),
          title: String(guide.title),
          difficulty: String(guide.difficulty ?? 'Moderate'),
          guideUrl: String(guide.guide_url),
          tools: Array.isArray(guide.tools)
            ? (guide.tools as IfixitToolRef[])
            : [],
          steps: Array.isArray(guide.steps)
            ? (guide.steps as IfixitGuideStep[])
            : [],
        }
      : null,
  };
}

export async function fetchRepairsForUser(
  supabase: SupabaseClient,
  targetUserId: string,
): Promise<RepairBenchRecord[]> {
  const { data } = await supabase
    .from('repairs')
    .select(REPAIR_SELECT)
    .eq('user_id', targetUserId)
    .order('purchased_at', { ascending: false })
    .limit(60);

  return ((data ?? []) as Array<Record<string, unknown>>).map(mapRepairRow);
}

export async function fetchRepairById(
  supabase: SupabaseClient,
  repairId: string,
  targetUserId: string,
  isDemoMode: boolean,
): Promise<RepairBenchRecord | null> {
  const { data } = await supabase
    .from('repairs')
    .select(REPAIR_SELECT)
    .eq('id', repairId)
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (!data) return null;
  const mapped = mapRepairRow(data as Record<string, unknown>);

  if (!isDemoMode && mapped.benchPhotos.length > 0) {
    try {
      const admin = createAdminClient();
      mapped.benchPhotos = await Promise.all(
        mapped.benchPhotos.map(async (photo) => {
          const { data: signed } = await admin.storage
            .from('bench-photos')
            .createSignedUrl(photo.storagePath, 3600);
          return { ...photo, signedUrl: signed?.signedUrl ?? null };
        }),
      );
    } catch {
      // Leave signedUrl null if admin key unavailable
    }
  }

  return mapped;
}
