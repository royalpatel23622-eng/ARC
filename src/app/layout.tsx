import type { Metadata, Viewport } from 'next';
import { Geist_Mono, Newsreader } from 'next/font/google';
import './globals.css';
import { PwaProvider } from '@/components/pwa/PwaProvider';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { ToastProvider } from '@/components/ui/ToastProvider';

const newsreader = Newsreader({
  variable: '--font-newsreader',
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  display: 'swap',
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'ARC — Your Personal Command System',
  description:
    'Private personal operating system for studies, ventures, tasks, network CRM, content studio, knowledge vault, personal development, and finance.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ARC',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#222222' },
    { media: '(prefers-color-scheme: light)', color: '#FAF3E1' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`dark ${newsreader.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          <ToastProvider>
            <PwaProvider>{children}</PwaProvider>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
