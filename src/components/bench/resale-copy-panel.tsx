'use client';

import { useState } from 'react';
import { Check, Copy, Loader2, Sparkles } from 'lucide-react';
import { EXIT_CHANNEL_OPTIONS } from '@/lib/economics/settings';
import type { ResaleListingCopy } from '@/lib/integrations/gemini';
import type { ExitChannel } from '@/lib/types/domain';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface ResaleCopyPanelProps {
  repairId: string;
  defaultChannel: ExitChannel;
  defaultSucceeded: boolean;
  initialCopy:
    | (ResaleListingCopy & { llmModelId?: string; generatedAt?: string })
    | null;
  isDemoMode: boolean;
  onGenerated?: (
    copy: ResaleListingCopy & { llmModelId?: string; generatedAt?: string },
  ) => void;
}

export function ResaleCopyPanel({
  repairId,
  defaultChannel,
  defaultSucceeded,
  initialCopy,
  isDemoMode,
  onGenerated,
}: ResaleCopyPanelProps) {
  const [channel, setChannel] = useState<ExitChannel>(
    initialCopy?.target_channel ?? defaultChannel,
  );
  const [copyData, setCopyData] = useState(initialCopy);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  async function handleGenerate() {
    if (isDemoMode || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/resale-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repairId,
          targetChannel: channel,
          repairSucceeded: defaultSucceeded,
        }),
      });
      const json = (await res.json()) as ResaleListingCopy & {
        llmModelId?: string;
        generatedAt?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error ?? 'Failed to generate resale copy.');
        return;
      }
      setCopyData(json);
      onGenerated?.(json);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Network error generating copy.',
      );
    } finally {
      setLoading(false);
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(null), 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
            Resale Listing Copywriter
          </h3>
          <p className="text-[11px] text-ink-muted">
            Grounded in your repair log and replaced parts
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as ExitChannel)}
            aria-label="Target resale channel"
            className="h-8 min-w-0 max-w-full flex-1 rounded-md border border-border-hairline bg-canvas px-2 text-xs text-ink-primary sm:flex-initial"
          >
            {EXIT_CHANNEL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            disabled={isDemoMode || loading}
            onClick={() => void handleGenerate()}
          >
            {loading ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Drafting...
              </>
            ) : (
              <>
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                Generate Resale Listing
              </>
            )}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {copyData && (
        <div className="space-y-3 rounded-md border border-border-hairline bg-canvas p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Badge variant="default">{copyData.target_channel}</Badge>
                <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700">
                  List @ ${copyData.suggested_list_price_usd.toFixed(2)}
                </span>
              </div>
              <div className="mt-1 text-sm font-semibold text-ink-primary">
                {copyData.listing_title}
              </div>
              <div className="text-[11px] text-ink-muted">
                {copyData.condition_summary}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyText('title', copyData.listing_title)}
            >
              {copiedField === 'title' ? (
                <Check className="mr-1 h-3 w-3 text-status-pass-fg" />
              ) : (
                <Copy className="mr-1 h-3 w-3" />
              )}
              Title
            </Button>
          </div>

          <div className="rounded border border-border-hairline bg-surface p-2.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-muted">
                Listing Body
              </span>
              <button
                type="button"
                onClick={() => void copyText('body', copyData.body_markdown)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-accent-ink hover:underline"
              >
                {copiedField === 'body' ? (
                  <>
                    <Check className="h-3 w-3 text-status-pass-fg" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> Copy Body
                  </>
                )}
              </button>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-primary">
              {copyData.body_markdown}
            </pre>
          </div>

          {copyData.testing_checklist.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {copyData.testing_checklist.map((item) => (
                <Badge key={item} variant="pass">
                  {item}
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
