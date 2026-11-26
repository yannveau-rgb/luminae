import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#0B7A6E'
};

export const metadata: Metadata = {
  title: 'Luminae — Support client IA, chatbot et Copilot',
  description:
    'Plateforme de support client augmentée par l’IA : boîte de réception temps réel, notifications mobiles, Copilot pour conseillers et protection stricte des données.',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Luminae'
  },
  icons: {
    icon: '/icon-192.png',
    apple: '/apple-touch-icon.png'
  }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body className="min-h-[100dvh] overscroll-none">{children}</body>
    </html>
  );
}
