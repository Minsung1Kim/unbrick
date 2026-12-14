'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Send,
  ShieldAlert,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  clearPendingStepSync,
  enqueuePendingStepSync,
  getPendingStepSync,
} from '@/lib/offline/step-queue';
import type { RepairBenchRecord } from '@/lib/repairs/queries';
import {
  compressImageInBrowser,
  type CompressedImagePayload,
} from '@/lib/utils/image-compress';
import type { CopilotHistoryEntry } from '@/app/api/copilot/route';
import { toggleRepairStepAction } from '@/app/(app)/actions/repairs';
import { formatRepairStatusLabel } from '@/lib/utils/format-labels';
import { ResaleCopyPanel } from '@/components/bench/resale-copy-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export function RepairWorkbenchClient({
  repair,
  isDemoMode,
}: {
  repair: RepairBenchRecord;
  isDemoMode: boolean;
}) {
  const [completedIds, setCompletedIds] = useState<number[]>(
    repair.completedStepIds,
  );
  const [syncState, setSyncState] = useState<'synced' | 'syncing' | 'queued'>(
    'synced',
  );
  const [toolsOpen, setToolsOpen] = useState(true);
  const [chatHistory, setChatHistory] = useState<CopilotHistoryEntry[]>(
    repair.copilotChatHistory,
  );
  const [question, setQuestion] = useState('');
  const [pendingPhoto, setPendingPhoto] =
    useState<CompressedImagePayload | null>(null);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotError, setCopilotError] = useState<string | null>(null);

  const steps = useMemo(
    () => repair.ifixitGuide?.steps ?? [],
    [repair.ifixitGuide],
  );
  const completedSet = useMemo(() => new Set(completedIds), [completedIds]);
  const progressPct =
    steps.length > 0
      ? Math.round((completedSet.size / steps.length) * 100)
      : 0;

  const flushPendingSync = useCallback(async () => {
    if (isDemoMode) return;
    const pending = await getPendingStepSync(repair.id);
    if (!pending) return;

    setSyncState('syncing');
    try {
      const res = await toggleRepairStepAction({
        repairId: repair.id,
        completedStepIds: pending.completedStepIds,
      });
      if (res.ok) {
        await clearPendingStepSync(repair.id);
        setCompletedIds(res.completedStepIds);
        setSyncState('synced');
      } else {
        setSyncState('queued');
      }
    } catch {
      setSyncState('queued');
    }
  }, [isDemoMode, repair.id]);

  useEffect(() => {
    let active = true;
    async function initOfflineSync() {
      const pending = await getPendingStepSync(repair.id);
      if (pending && active) {
        setCompletedIds(pending.completedStepIds);
        setSyncState('queued');
        if (navigator.onLine) {
          await flushPendingSync();
        }
      }
    }
    void initOfflineSync();

    function handleOnline() {
      void flushPendingSync();
    }
    window.addEventListener('online', handleOnline);
    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
    };
  }, [flushPendingSync, repair.id]);

  async function handleToggleStep(stepId: number) {
    if (isDemoMode) return;
    const nextSet = new Set(completedSet);
    if (nextSet.has(stepId)) {
      nextSet.delete(stepId);
    } else {
      nextSet.add(stepId);
    }
    const nextArray = Array.from(nextSet).sort((a, b) => a - b);
    setCompletedIds(nextArray);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await enqueuePendingStepSync(repair.id, nextArray);
      setSyncState('queued');
      return;
    }

    setSyncState('syncing');
    try {
      const res = await toggleRepairStepAction({
        repairId: repair.id,
        completedStepIds: nextArray,
      });
      if (res.ok) {
        await clearPendingStepSync(repair.id);
        setSyncState('synced');
      } else {
        await enqueuePendingStepSync(repair.id, nextArray);
        setSyncState('queued');
      }
    } catch {
      await enqueuePendingStepSync(repair.id, nextArray);
      setSyncState('queued');
    }
  }

  async function handleSnapPhoto(files: FileList | null) {
    if (!files || files.length === 0) return;
    setCopilotError(null);
    setCompressingPhoto(true);
    try {
      const compressed = await compressImageInBrowser(files[0], {
        maxDimension: 768,
        maxBytes: 120 * 1024,
      });
      setPendingPhoto(compressed);
    } catch (err) {
      setCopilotError(
        err instanceof Error ? err.message : 'Failed to compress bench photo.',
      );
    } finally {
      setCompressingPhoto(false);
    }
  }

  async function handleAskCopilot(e: React.FormEvent) {
    e.preventDefault();
    if (isDemoMode || copilotLoading) return;
    const trimmed = question.trim() || 'Inspect this step photo and tell me the next action.';

    setCopilotError(null);
    setCopilotLoading(true);
    try {
      const res = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repairId: repair.id,
          question: trimmed,
          photo: pendingPhoto
            ? {
                base64: pendingPhoto.base64,
                mimeType: pendingPhoto.mimeType,
              }
            : null,
        }),
      });
      const json = (await res.json()) as {
        copilotChatHistory?: CopilotHistoryEntry[];
        error?: string;
      };
      if (!res.ok) {
        setCopilotError(json.error ?? 'Copilot request failed.');
        return;
      }
      if (json.copilotChatHistory) {
        setChatHistory(json.copilotChatHistory);
      }
      setQuestion('');
      setPendingPhoto(null);
    } catch (err) {
      setCopilotError(
        err instanceof Error ? err.message : 'Network error calling copilot.',
      );
    } finally {
      setCopilotLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-28">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/bench"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Repairs
        </Link>
        <Badge variant="default">{formatRepairStatusLabel(repair.status)}</Badge>
      </div>

      {/* Sticky Progress Header */}
      <div className="sticky top-14 z-10 rounded-lg border border-border-hairline bg-surface/95 p-3 shadow-xs backdrop-blur-xs lg:top-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-ink-primary">
              {repair.diagnosis?.normalizedModel ?? repair.listing.title}
            </h1>
            <p className="truncate text-[11px] text-ink-muted">
              {repair.diagnosis?.faultSummary ?? repair.listing.title}
            </p>
          </div>

          <div className="shrink-0 text-right font-mono text-xs tabular-nums">
            {syncState === 'queued' ? (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <WifiOff className="h-3 w-3" />
                Offline queued
              </span>
            ) : syncState === 'syncing' ? (
              <span className="text-ink-muted">Syncing...</span>
            ) : (
              <span className="text-emerald-600 dark:text-emerald-400">Synced</span>
            )}
            <div className="font-semibold text-ink-primary">
              {completedSet.size}/{steps.length} steps · {progressPct}%
            </div>
          </div>
        </div>

        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            className="h-full bg-[#2563EB] transition-all"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Collapsible Tools & iFixit Attribution */}
      <Card className="p-4">
        <button
          type="button"
          onClick={() => setToolsOpen((prev) => !prev)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-ink-muted" />
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
              Required Tools &amp; iFixit Attribution
            </span>
          </div>
          {toolsOpen ? (
            <ChevronUp className="h-4 w-4 text-ink-muted" />
          ) : (
            <ChevronDown className="h-4 w-4 text-ink-muted" />
          )}
        </button>

        {toolsOpen && (
          <div className="mt-3 space-y-3 border-t border-border-hairline pt-3">
            {repair.ifixitGuide ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-ink-primary">
                    {repair.ifixitGuide.title} ·{' '}
                    <span className="text-ink-muted">
                      {repair.ifixitGuide.difficulty}
                    </span>
                  </div>
                  <a
                    href={repair.ifixitGuide.guideUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline dark:text-blue-400"
                  >
                    Open full iFixit photo guide
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>

                {repair.ifixitGuide.tools.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {repair.ifixitGuide.tools.map((tool) => (
                      <a
                        key={`${tool.text}-${tool.url}`}
                        href={tool.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-border-hairline bg-canvas px-2.5 py-1 text-xs text-ink-primary hover:border-zinc-300 dark:hover:border-zinc-700"
                      >
                        {tool.text}
                        <ExternalLink className="h-3 w-3 text-ink-muted" />
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-ink-muted">
                    No special tools listed in this guide.
                  </p>
                )}
              </>
            ) : (
              <p className="text-xs text-ink-muted">
                No cached iFixit guide linked to this repair yet.
              </p>
            )}
          </div>
        )}
      </Card>

      {/* 48px Touch Step Checklist */}
      {steps.length > 0 && (
        <Card className="divide-y divide-border-hairline overflow-hidden">
          {steps.map((step, idx) => {
            const checked = completedSet.has(step.stepid);
            const stepLines = (step.lines ?? [])
              .map((line) => line.text_raw ?? line.text_rendered ?? '')
              .filter(Boolean);
            return (
              <label
                key={step.stepid}
                className={`flex min-h-[48px] cursor-pointer items-start gap-3 p-3.5 transition-colors ${
                  checked
                    ? 'bg-emerald-50/50 dark:bg-emerald-950/25'
                    : 'hover:bg-canvas'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isDemoMode}
                  onChange={() => void handleToggleStep(step.stepid)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-border-hairline accent-[#2563EB]"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-ink-muted">
                      Step {step.orderby || idx + 1}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        checked
                          ? 'text-ink-muted line-through'
                          : 'text-ink-primary'
                      }`}
                    >
                      {step.title || `Procedure Step ${idx + 1}`}
                    </span>
                  </div>
                  {stepLines.length > 0 && (
                    <ul className="space-y-0.5 text-xs leading-relaxed text-ink-muted">
                      {stepLines.slice(0, 4).map((text, lineIdx) => (
                        <li key={lineIdx}>• {text}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </label>
            );
          })}
        </Card>
      )}

      {/* Resale Copywriter */}
      <ResaleCopyPanel
        repairId={repair.id}
        defaultChannel={
          repair.actualExitChannel ??
          repair.valuation?.targetChannel ??
          'ebay'
        }
        defaultSucceeded={
          repair.repairSucceeded ?? repair.status !== 'failed_parted_out'
        }
        initialCopy={repair.generatedResaleCopy}
        isDemoMode={isDemoMode}
      />

      {/* iFixit-Grounded Repair Copilot Transcript */}
      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
              iFixit-Grounded Repair Copilot
            </h3>
            <p className="text-[11px] text-ink-muted">
              Snap a bench photo or ask about connectors, adhesives, or shorts
            </p>
          </div>
          {repair.benchPhotos.length > 0 && (
            <Badge variant="default">
              {repair.benchPhotos.length} bench photo
              {repair.benchPhotos.length === 1 ? '' : 's'}
            </Badge>
          )}
        </div>

        {repair.benchPhotos.some((p) => p.signedUrl) && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {repair.benchPhotos.map((photo, idx) =>
              photo.signedUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={`${photo.storagePath}-${idx}`}
                  src={photo.signedUrl}
                  alt={`Bench photo ${idx + 1}`}
                  className="h-16 w-16 shrink-0 rounded border border-border-hairline object-cover"
                />
              ) : null,
            )}
          </div>
        )}

        {chatHistory.length === 0 ? (
          <div className="rounded border border-dashed border-border-hairline bg-canvas p-4 text-center text-xs text-ink-muted">
            No bench messages yet. Snap a photo or ask a question below.
          </div>
        ) : (
          <div className="space-y-2.5">
            {chatHistory.map((entry) =>
              entry.role === 'user' ? (
                <div
                  key={entry.id}
                  className="ml-6 rounded-lg border border-border-hairline bg-canvas p-3 text-xs text-ink-primary"
                >
                  <div className="font-medium">{entry.text}</div>
                  {entry.photoPath && (
                    <div className="mt-1 font-mono text-[10px] text-ink-muted">
                      Attached bench photo ({entry.photoPath.split('/').pop()})
                    </div>
                  )}
                </div>
              ) : (
                <div
                  key={entry.id}
                  className="mr-4 space-y-2 rounded-lg border border-border-hairline bg-surface p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-ink-muted">
                      {entry.llmModelId ?? 'gemini-3.8-flash'}
                    </span>
                    {entry.structured?.referenced_step_number && (
                      <Badge variant="default">
                        Ref: Step {entry.structured.referenced_step_number}
                      </Badge>
                    )}
                  </div>

                  {entry.structured?.escalate_to_part_out && (
                    <div className="flex items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      Copilot recommends stopping repair and escalating to part-out
                    </div>
                  )}

                  {entry.structured && (
                    <>
                      <p className="font-medium leading-relaxed text-ink-primary">
                        {entry.structured.visual_observation}
                      </p>
                      <div className="rounded-md border border-border-hairline bg-canvas p-2.5">
                        <div className="mb-1.5 font-mono text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                          Recommended Next Actions
                        </div>
                        <ul className="space-y-1.5 text-ink-primary">
                          {entry.structured.next_action_steps.map((act, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-blue-400" />
                              <span>{act}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      {entry.structured.safety_warnings.length > 0 && (
                        <div className="space-y-1 rounded-md border border-amber-300/80 bg-amber-50 p-2.5 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                          <div className="font-mono text-[10px] font-semibold tracking-wider uppercase">
                            Safety Warning
                          </div>
                          {entry.structured.safety_warnings.map((warn, idx) => (
                            <div key={idx} className="flex items-start gap-1.5">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{warn}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {entry.structured.uncertainty_note && (
                        <p className="text-[11px] italic text-ink-muted">
                          Note: {entry.structured.uncertainty_note}
                        </p>
                      )}
                    </>
                  )}
                </div>
              ),
            )}
          </div>
        )}

        {copilotError && (
          <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {copilotError}
          </div>
        )}

        {/* Docked Snap Bench Photo + Question Input */}
        <form
          onSubmit={handleAskCopilot}
          className="space-y-2 border-t border-border-hairline pt-3"
        >
          {pendingPhoto && (
            <div className="flex items-center gap-2 rounded border border-border-hairline bg-canvas p-2 text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pendingPhoto.dataUrl}
                alt="Pending bench snap"
                className="h-10 w-10 rounded object-cover"
              />
              <span className="font-mono text-[11px] text-ink-muted">
                WebP {Math.round(pendingPhoto.byteLength / 1024)}KB ready
              </span>
              <button
                type="button"
                onClick={() => setPendingPhoto(null)}
                className="ml-auto text-xs text-rose-600 hover:underline"
              >
                Remove
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <label className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-hairline bg-canvas px-3 text-xs font-medium text-ink-primary hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <Camera className="h-4 w-4 text-[#2563EB]" />
              <span className="hidden sm:inline">
                {compressingPhoto ? 'Compressing...' : 'Snap Bench Photo'}
              </span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={isDemoMode || compressingPhoto}
                onChange={(e) => void handleSnapPhoto(e.target.files)}
                className="hidden"
              />
            </label>

            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={isDemoMode || copilotLoading}
              placeholder={
                isDemoMode
                  ? 'Copilot disabled in read-only Demo Mode'
                  : 'Ask Copilot about this step or connector...'
              }
              className="h-10 flex-1 text-xs"
            />

            <Button
              type="submit"
              size="sm"
              className="h-10 shrink-0 px-3"
              disabled={
                isDemoMode ||
                copilotLoading ||
                compressingPhoto ||
                (!question.trim() && !pendingPhoto)
              }
            >
              {copilotLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
