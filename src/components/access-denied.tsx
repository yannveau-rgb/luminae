'use client';

/**
 * Écran affiché à un compte authentifié qui n'a pas accès à la plateforme.
 *
 * Il ne faut PAS rediriger vers /login dans ce cas : /login renvoie vers /inbox
 * dès qu'une session existe, ce qui produisait une boucle de redirection sans
 * fin ni explication. Le compte existe dans `auth.users` mais pas dans
 * `public.agents` — la seule sortie utile est de se déconnecter, ou de demander
 * à un administrateur d'ajouter le compte à l'équipe.
 */

import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BotOrb } from '@/components/widget/parts';

export function AccessDenied({ email, message }: { email?: string | null; message: string }) {
  const router = useRouter();
  const supabase = supabaseBrowser();

  async function logout() {
    await supabase.auth.signOut();
    router.replace('/login');
    router.refresh();
  }

  return (
    <main className="aurora-dark-bg flex min-h-[100dvh] items-center justify-center px-6">
      <div className="w-full max-w-md animate-slide-up">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <BotOrb size={36} glow />
          <span className="font-display text-xl font-bold tracking-tight text-white">Luminae</span>
        </div>

        <div className="glass-dark rounded-3xl p-7 text-white shadow-card-dark">
          <h1 className="font-display text-lg font-bold text-white">Accès non autorisé</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-300">{message}</p>
          {email && (
            <p className="mt-3 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs text-ink-300">
              Connecté en tant que <span className="font-semibold text-white">{email}</span>
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-ink-300/80">
            Un administrateur doit ajouter ce compte à l’équipe depuis le back-office. Vous pouvez
            aussi vous reconnecter avec une autre adresse.
          </p>

          <button
            onClick={logout}
            className="mt-6 w-full rounded-xl bg-gradient-to-r from-lagoon-600 to-lagoon-500 py-2.5 text-sm font-semibold text-white shadow-glow-sm transition hover:opacity-95"
          >
            Se déconnecter
          </button>
        </div>
      </div>
    </main>
  );
}
