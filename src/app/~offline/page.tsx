import Link from 'next/link';
import { WifiOff, Wrench } from 'lucide-react';

export default function OfflinePage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center text-ink-primary">
      <div className="max-w-sm rounded-lg border border-border-hairline bg-surface p-6 shadow-xs">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full border border-border-hairline bg-muted text-accent-ink">
          <WifiOff className="h-5 w-5" />
        </div>
        <h1 className="text-base font-semibold tracking-tight">
          You&apos;re Offline
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-ink-muted">
          Unbrick could not reach the server. Any step checkboxes you toggle on
          cached Repair Bench pages are queued in IndexedDB and will sync
          automatically once your connection returns.
        </p>
        <div className="mt-5 flex items-center justify-center gap-2">
          <Link
            href="/bench"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-medium text-accent-foreground transition-all duration-150 hover:bg-accent-hover active:scale-[0.985]"
          >
            <Wrench className="h-3.5 w-3.5" />
            Return to Bench
          </Link>
        </div>
      </div>
    </div>
  );
}
