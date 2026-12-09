import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'ARC — Your Personal Command System',
    short_name: 'ARC',
    description:
      'Private personal operating system for studies, ventures, tasks, network CRM, knowledge vault, personal growth, and finance.',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#FFF3E7',
    theme_color: '#3C4D3E',
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
