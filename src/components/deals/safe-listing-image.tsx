'use client';

/* eslint-disable @next/next/no-img-element */

import { useState } from 'react';
import { Cpu, ImageOff } from 'lucide-react';

export function SafeListingImage({
  src,
  alt,
  variant = 'thumb',
  className = 'h-full w-full object-cover',
}: {
  src?: string | null;
  alt: string;
  variant?: 'thumb' | 'gallery';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return variant === 'thumb' ? (
      <Cpu className="h-4 w-4 text-ink-muted" />
    ) : (
      <div className="flex h-full w-full items-center justify-center text-ink-muted">
        <ImageOff className="h-4 w-4" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
