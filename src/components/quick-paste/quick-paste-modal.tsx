'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ClipboardPaste,
  ExternalLink,
  ImagePlus,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { EXIT_CHANNEL_OPTIONS } from '@/lib/economics/settings';
import type { ExitChannel } from '@/lib/types/domain';
import {
  compressImageInBrowser,
  type CompressedImagePayload,
} from '@/lib/utils/image-compress';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface LocalTriageApiResponse {
  status: 'needs_price' | 'evaluated';
  extraction: {
    source_detected: string;
    title: string;
    ask_price: number | null;
    price_ambiguous: boolean;
    is_local_pickup_only: boolean;
    description_clean: string;
    location_text: string | null;
  };
  deal?: {
    listingId: string;
    listingStatus: string;
    askPrice: number;
    targetChannel: ExitChannel;
    diagnosis: {
      normalized_model: string;
      fault_summary: string;
      repair_tier: string;
      hard_disqualifiers: string[];
    };
    valuation: {
      expectedProfitEv: number;
      maxSafeBid: number;
      effectiveHourlyEv: number;
      passesAllGuardrails: boolean;
      bindingConstraint: string;
    } | null;
    ifixitGuide: {
      title: string;
      guideUrl: string;
      difficulty: string;
    } | null;
  };
  error?: string;
}

export function QuickPasteModal({ isDemoMode }: { isDemoMode: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [askPriceOverride, setAskPriceOverride] = useState('');
  const [channelOverride, setChannelOverride] =
    useState<ExitChannel>('local_cash');
  const [images, setImages] = useState<CompressedImagePayload[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<LocalTriageApiResponse | null>(null);

  useEffect(() => {
    function handleOpen() {
      setOpen(true);
    }
    window.addEventListener('unbrick:open-quick-paste', handleOpen);
    return () =>
      window.removeEventListener('unbrick:open-quick-paste', handleOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  async function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    setErrorMessage(null);
    setCompressing(true);

    try {
      const remaining = Math.max(0, 4 - images.length);
      const picked = Array.from(files).slice(0, remaining);
      const compressed = await Promise.all(
        picked.map((file) =>
          compressImageInBrowser(file, {
            maxDimension: 768,
            maxBytes: 150 * 1024,
          }),
        ),
      );
      setImages((prev) => [...prev, ...compressed].slice(0, 4));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to compress image.',
      );
    } finally {
      setCompressing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isDemoMode || submitting) return;

    setErrorMessage(null);
    setResult(null);
    setSubmitting(true);

    try {
      const parsedAsk =
        askPriceOverride.trim().length > 0 ? Number(askPriceOverride) : null;
      if (parsedAsk !== null && (!Number.isFinite(parsedAsk) || parsedAsk < 0)) {
        setErrorMessage('Enter a valid non-negative USD ask price.');
        setSubmitting(false);
        return;
      }

      const response = await fetch('/api/triage/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pastedText,
          images: images.map((img) => ({
            base64: img.base64,
            mimeType: img.mimeType,
          })),
          askPriceOverride: parsedAsk,
          inboundShipping: 0,
          channelOverride,
        }),
      });

      const payload = (await response.json()) as LocalTriageApiResponse;
      if (!response.ok) {
        setErrorMessage(payload.error ?? 'Failed to analyze listing.');
        return;
      }

      setResult(payload);
      if (payload.status === 'evaluated') {
        router.refresh();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Network error during analysis.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleReset() {
    setPastedText('');
    setAskPriceOverride('');
    setImages([]);
    setResult(null);
    setErrorMessage(null);
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Quick-Paste Local Deal Analyzer"
    >
      <div
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-xl border border-border-hairline bg-surface shadow-xl sm:rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-hairline px-4 py-3">
          <div className="flex items-center gap-2">
            <ClipboardPaste className="h-4 w-4 text-accent-ink" />
            <div>
              <h2 className="text-sm font-semibold text-ink-primary">
                Quick-Paste Local Deal
              </h2>
              <p className="text-[11px] text-ink-muted">
                FB Marketplace, OfferUp, GovDeals · WebP ≤768px (&lt;150 KB, EXIF stripped)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close modal"
            className="rounded p-1 text-ink-muted transition-colors hover:bg-muted hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 space-y-4 overflow-y-auto p-4"
        >
          {isDemoMode && (
            <div className="rounded-md border border-status-verify-fg/25 bg-status-verify-bg px-3 py-2 text-xs text-status-verify-fg">
              Recruiter Demo Mode is read-only. You can test local screenshot
              compression here; persistence requires an operator sign-in.
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-primary">
              Paste Listing Text
            </label>
            <textarea
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              rows={5}
              placeholder="Paste raw FB Marketplace, OfferUp, or GovDeals title, price, location, and description..."
              className="w-full rounded-md border border-border-hairline bg-canvas p-2.5 text-xs text-ink-primary outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-primary">
                Ask Price Override (USD)
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="Auto-detect from paste"
                value={askPriceOverride}
                onChange={(e) => setAskPriceOverride(e.target.value)}
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-primary">
                Exit Channel
              </label>
              <select
                value={channelOverride}
                onChange={(e) =>
                  setChannelOverride(e.target.value as ExitChannel)
                }
                className="h-9 w-full rounded-md border border-border-hairline bg-surface px-2.5 text-xs text-ink-primary outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/20"
              >
                {EXIT_CHANNEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-ink-primary">
                Screenshots ({images.length}/4)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border-hairline bg-muted px-2.5 py-1 text-[11px] font-medium text-ink-primary transition-colors hover:bg-muted-hover">
                <ImagePlus className="h-3.5 w-3.5" />
                {compressing ? 'Compressing...' : 'Add Screenshots'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={images.length >= 4 || compressing}
                  onChange={(e) => void handleFileSelect(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>

            {images.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {images.map((img, idx) => (
                  <div
                    key={`${idx}-${img.byteLength}`}
                    className="relative overflow-hidden rounded border border-border-hairline bg-canvas"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.dataUrl}
                      alt={`Screenshot ${idx + 1}`}
                      className="h-16 w-full object-cover"
                    />
                    <div className="flex items-center justify-between px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                      <span>{Math.round(img.byteLength / 1024)}KB</span>
                      <button
                        type="button"
                        onClick={() =>
                          setImages((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Remove screenshot"
                        className="text-rose-600 hover:text-rose-700"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errorMessage && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMessage}
            </div>
          )}

          {result?.status === 'needs_price' && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5" />
                Price ambiguous for “{result.extraction.title}”
              </div>
              <p className="mt-1 text-[11px]">
                Enter the numeric USD ask price above and run Analyze again.
              </p>
            </div>
          )}

          {result?.status === 'evaluated' && result.deal && (
            <div className="space-y-2 rounded-md border border-border-hairline bg-canvas p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-ink-primary">
                    {result.deal.diagnosis.normalized_model}
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    {result.extraction.source_detected} · Ask $
                    {result.deal.askPrice.toFixed(2)} ·{' '}
                    {result.deal.targetChannel}
                  </div>
                </div>
                <Badge
                  variant={
                    result.deal.listingStatus === 'buy_candidate'
                      ? 'pass'
                      : result.deal.listingStatus === 'needs_verify'
                        ? 'verify'
                        : 'reject'
                  }
                >
                  {result.deal.listingStatus === 'buy_candidate'
                    ? 'BUY'
                    : result.deal.listingStatus === 'needs_verify'
                      ? 'VERIFY'
                      : 'REJECT'}
                </Badge>
              </div>

              <p className="text-xs text-ink-muted">
                {result.deal.diagnosis.fault_summary}
              </p>

              {result.deal.valuation && (
                <div className="grid grid-cols-3 gap-2 rounded border border-border-hairline bg-surface p-2 font-mono text-xs tabular-nums">
                  <div>
                    <div className="text-[10px] text-ink-muted">+EV</div>
                    <div
                      className={
                        result.deal.valuation.expectedProfitEv >= 0
                          ? 'font-semibold text-status-pass-fg'
                          : 'font-semibold text-status-reject-fg'
                      }
                    >
                      ${result.deal.valuation.expectedProfitEv.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-muted">Max Bid</div>
                    <div className="font-semibold text-ink-primary">
                      ${result.deal.valuation.maxSafeBid.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-muted">Rate</div>
                    <div className="font-semibold text-ink-primary">
                      ${result.deal.valuation.effectiveHourlyEv.toFixed(2)}/hr
                    </div>
                  </div>
                </div>
              )}

              {result.deal.ifixitGuide && (
                <a
                  href={result.deal.ifixitGuide.guideUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline"
                >
                  iFixit: {result.deal.ifixitGuide.title}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border-hairline pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleReset}
            >
              Reset
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={
                isDemoMode ||
                submitting ||
                compressing ||
                (!pastedText.trim() && images.length === 0)
              }
            >
              {submitting ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Analyzing...
                </>
              ) : (
                'Analyze & Save Deal'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
