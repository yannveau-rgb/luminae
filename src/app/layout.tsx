import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './globals.css';

export const metadata: Metadata = {
  title: 'Luminae — Support client IA, chatbot et Copilot',
  description:
    'Plateforme de support client augmentée par l’IA : chatbot basé sur vos connaissances réelles, boîte de réception collaborative, Copilot pour conseillers et protection stricte des données.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
