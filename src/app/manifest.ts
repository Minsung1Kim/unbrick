import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Unbrick — Repair & Unit-Economics Workbench',
    short_name: 'Unbrick',
    description:
      'Hardware refurbishment sourcing, unit-economics, and iFixit-grounded repair workbench.',
    start_url: '/bench',
    display: 'standalone',
    background_color: '#FAFAFA',
    theme_color: '#18181B',
    orientation: 'portrait-primary',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  };
}
