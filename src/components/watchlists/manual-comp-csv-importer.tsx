'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { importManualCompCsvAction } from '@/app/(app)/actions/watchlists';
import type { DeviceCategory } from '@/lib/types/domain';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface ManualCompCsvImporterProps {
  isDemoMode: boolean;
}

const SAMPLE_CSV = `Title, Sold Price, Shipping, Best Offer
Lenovo ThinkPad T14 Gen 2 i5 Working, 315.00, 14.00, false
Lenovo ThinkPad T14 Gen 2 Laptop Good, 325.00, 0.00, false
Lenovo ThinkPad T14 Gen 2 Clean Unit, 309.00, 15.00, false`;

export function ManualCompCsvImporter({
  isDemoMode,
}: ManualCompCsvImporterProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [skuKey, setSkuKey] = useState('laptop::lenovo_thinkpad_t14_gen2');
  const [category, setCategory] = useState<DeviceCategory>('laptop');
  const [queryUsed, setQueryUsed] = useState('Lenovo ThinkPad T14 Gen 2');
  const [rawCsv, setRawCsv] = useState('');
  const [resultMsg, setResultMsg] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  function handleImport(event: React.FormEvent) {
    event.preventDefault();
    if (isDemoMode || isPending) return;
    setResultMsg(null);

    startTransition(async () => {
      const res = await importManualCompCsvAction({
        skuKey,
        category,
        queryUsed,
        rawCsv,
      });

      if (!res.ok) {
        setResultMsg({ kind: 'error', text: res.error });
        return;
      }

      setResultMsg({
        kind: 'ok',
        text: `Imported ${res.sampleSize} trimmed comps into comp_cache (${res.skuKey}) · Median $${res.workingMedianPrice.toFixed(2)} (P25 $${res.workingP25Price.toFixed(2)} / P75 $${res.workingP75Price.toFixed(2)}).`,
      });
      setRawCsv('');
      router.refresh();
    });
  }

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-ink-muted" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight">
              Manual Sold-Comp CSV / TSV Importer ($0 API Cost)
            </h2>
            <p className="text-xs text-ink-muted">
              Paste Terapeak or eBay Sold rows to seed{' '}
              <code className="font-mono">comp_cache</code> without spending
              SoldComps credits.
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isDemoMode || isPending}
          onClick={() => setRawCsv(SAMPLE_CSV)}
        >
          Load Example CSV
        </Button>
      </div>

      {resultMsg && (
        <div
          className={`rounded-md border px-3 py-2 text-xs font-mono ${
            resultMsg.kind === 'ok'
              ? 'border-status-pass-fg/25 bg-status-pass-bg text-status-pass-fg'
              : 'border-status-reject-fg/25 bg-status-reject-bg text-status-reject-fg'
          }`}
        >
          {resultMsg.text}
        </div>
      )}

      <form onSubmit={handleImport} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label
              htmlFor="csv-sku-key"
              className="block text-[11px] font-medium text-ink-muted"
            >
              SKU Key (auto-canonicalized)
            </label>
            <Input
              id="csv-sku-key"
              value={skuKey}
              onChange={(e) => setSkuKey(e.target.value)}
              disabled={isDemoMode || isPending}
              required
              className="h-8 font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="csv-category"
              className="block text-[11px] font-medium text-ink-muted"
            >
              Category
            </label>
            <select
              id="csv-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as DeviceCategory)}
              disabled={isDemoMode || isPending}
              className="flex h-8 w-full rounded-md border border-border-hairline bg-surface px-2 text-xs text-ink-primary"
            >
              <option value="pc_gpu">pc_gpu</option>
              <option value="laptop">laptop</option>
              <option value="phone_tablet">phone_tablet</option>
              <option value="console">console</option>
              <option value="camera">camera</option>
              <option value="audio">audio</option>
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="csv-query-used"
              className="block text-[11px] font-medium text-ink-muted"
            >
              Normalized Model / Query
            </label>
            <Input
              id="csv-query-used"
              value={queryUsed}
              onChange={(e) => setQueryUsed(e.target.value)}
              disabled={isDemoMode || isPending}
              required
              className="h-8 text-xs"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="csv-raw"
            className="block text-[11px] font-medium text-ink-muted"
          >
            Pasted Sold Rows (CSV or Tab-Separated)
          </label>
          <textarea
            id="csv-raw"
            rows={5}
            placeholder={SAMPLE_CSV}
            value={rawCsv}
            onChange={(e) => setRawCsv(e.target.value)}
            disabled={isDemoMode || isPending}
            required
            className="w-full rounded-md border border-border-hairline bg-surface p-2.5 font-mono text-xs text-ink-primary placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          />
        </div>

        <div className="flex justify-end">
          <Button
            type="submit"
            size="sm"
            disabled={isDemoMode || isPending}
          >
            <Upload className="h-3.5 w-3.5" />
            {isPending ? 'Importing...' : 'Import to comp_cache'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
