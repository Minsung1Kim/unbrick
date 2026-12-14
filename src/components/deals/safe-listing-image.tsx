'use client';

/* eslint-disable @next/next/no-img-element */

import { useState } from 'react';
import {
  Camera,
  Cpu,
  Gamepad2,
  Headphones,
  ImageOff,
  Laptop,
  Smartphone,
} from 'lucide-react';
import type { DeviceCategory } from '@/lib/types/domain';

const CATEGORY_ICON_CONFIG: Record<
  DeviceCategory,
  {
    Icon: React.ComponentType<{ className?: string }>;
    wrapperClass: string;
  }
> = {
  pc_gpu: {
    Icon: Cpu,
    wrapperClass:
      'bg-blue-50/90 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400',
  },
  laptop: {
    Icon: Laptop,
    wrapperClass:
      'bg-indigo-50/90 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
  },
  phone_tablet: {
    Icon: Smartphone,
    wrapperClass:
      'bg-emerald-50/90 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
  },
  console: {
    Icon: Gamepad2,
    wrapperClass:
      'bg-violet-50/90 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
  },
  camera: {
    Icon: Camera,
    wrapperClass:
      'bg-amber-50/90 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
  },
  audio: {
    Icon: Headphones,
    wrapperClass:
      'bg-rose-50/90 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
  },
};

export function SafeListingImage({
  src,
  alt,
  category,
  variant = 'thumb',
  className = 'h-full w-full object-cover',
}: {
  src?: string | null;
  alt: string;
  category?: DeviceCategory;
  variant?: 'thumb' | 'gallery';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    if (variant === 'thumb') {
      const config = category ? CATEGORY_ICON_CONFIG[category] : null;
      const Icon = config?.Icon ?? Cpu;
      const wrapperClass = config?.wrapperClass ?? 'text-ink-muted';
      return (
        <div
          className={`flex h-full w-full items-center justify-center ${wrapperClass}`}
        >
          <Icon className="h-4 w-4" />
        </div>
      );
    }
    return (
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
