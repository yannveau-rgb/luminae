import { redirect } from 'next/navigation';

/**
 * Point d'entrée racine — redirige directement vers le back-office (/inbox),
 * qui bascule automatiquement sur /login si aucun agent n'est connecté.
 *
 * La page vitrine commerciale est archivée dans
 * `src/components/marketing/landing-archive.tsx` pour une éventuelle
 * réactivation ultérieure.
 */
export default function HomePage() {
  redirect('/inbox');
}
