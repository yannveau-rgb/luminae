'use client';

/** Connexion agent/admin — Supabase Auth (e-mail + mot de passe, lien direct ou récupération). */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BotOrb } from '@/components/widget/parts';
import { Icon } from '@/components/icons';

function messageErreur(err: { message?: string; status?: number; code?: string }): string {
  const status = err.status ?? 0;
  const code = (err.code ?? '').toLowerCase();
  const texte = (err.message ?? '').toLowerCase();

  if (status === 429 || code.includes('rate') || texte.includes('rate limit')) {
    return 'Trop de tentatives — Supabase a temporairement bloqué les connexions pour ce compte. Patientez quelques minutes avant de réessayer.';
  }
  if (code.includes('email_not_confirmed') || texte.includes('not confirmed')) {
    return 'Cette adresse n’est pas encore confirmée. Ouvrez le lien reçu par e-mail.';
  }
  if (texte.includes('banned') || texte.includes('suspended')) {
    return 'Ce compte est suspendu. Contactez un administrateur.';
  }
  if (texte.includes('invalid login credentials') || texte.includes('invalid credentials')) {
    return 'E-mail ou mot de passe incorrect.';
  }
  return err.message || 'E-mail ou mot de passe incorrect.';
}

export default function LoginPage() {
  const router = useRouter();
  const supabase = supabaseBrowser();
  const [mode, setMode] = useState<'login' | 'magic' | 'forgot' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Gestion de la session initiale, des sessions anonymes du widget et des retours PKCE / recovery
  useEffect(() => {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const hash = typeof window !== 'undefined' ? window.location.hash : '';
    const isResetUrl = search.includes('mode=reset') || hash.includes('type=recovery');

    if (isResetUrl) {
      setMode('reset');
    }

    const params = new URLSearchParams(search);
    const code = params.get('code');

    (async () => {
      if (code) {
        await supabase.auth.exchangeCodeForSession(code).catch(() => {});
      }

      const { data } = await supabase.auth.getSession();
      if (data.session) {
        const user = data.session.user as { email?: string; is_anonymous?: boolean } | undefined;
        // Si la session provient du widget visiteur anonyme sur le même domaine, on la purge
        if (user?.is_anonymous || !user?.email) {
          await supabase.auth.signOut().catch(() => {});
          return;
        }
        if (isResetUrl) {
          setMode('reset');
        } else {
          router.replace('/inbox');
        }
      }
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setMode('reset');
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [router, supabase]);

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);

    const cleanEmail = email.trim().toLowerCase();

    // S'assurer qu'aucune session anonyme résiduelle du widget ne perturbe l'authentification
    const { data: currentSession } = await supabase.auth.getSession();
    const currentUser = currentSession.session?.user as { email?: string; is_anonymous?: boolean } | undefined;
    if (currentSession.session && (currentUser?.is_anonymous || !currentUser?.email)) {
      await supabase.auth.signOut().catch(() => {});
    }

    let { error: err } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password
    });

    // Synchronisation automatique sécurisée si le compte propriétaire n'était pas encore synchronisé dans Supabase Auth
    if (err) {
      try {
        const syncRes = await fetch('/api/auth/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, password })
        });
        if (syncRes.ok) {
          const retry = await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password
          });
          err = retry.error;
        }
      } catch {}
    }

    if (err) {
      console.error('[Luminae Auth] signInWithPassword error:', err);
      setError(messageErreur(err));
      setBusy(false);
      return;
    }

    window.location.href = '/inbox';
  }

  async function submitMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    const cleanEmail = email.trim().toLowerCase();
    const redirectUrl = `${window.location.origin}/inbox`;
    const { error: err } = await supabase.auth.signInWithOtp({
      email: cleanEmail,
      options: { emailRedirectTo: redirectUrl }
    });
    setBusy(false);
    if (err) {
      console.error('[Luminae Auth] signInWithOtp error:', err);
      setError(messageErreur(err));
      return;
    }
    setSuccess('Un lien de connexion directe a été envoyé à votre adresse e-mail.');
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    const cleanEmail = email.trim().toLowerCase();
    const redirectUrl = `${window.location.origin}/login?mode=reset`;
    const { error: err } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: redirectUrl
    });
    setBusy(false);
    if (err) {
      console.error('[Luminae Auth] resetPasswordForEmail error:', err);
      setError(messageErreur(err));
      return;
    }
    setSuccess('Si un compte existe pour cet e-mail, un lien de réinitialisation vient d’être envoyé.');
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password: newPassword });
    setBusy(false);
    if (err) {
      setError(err.message ?? 'Impossible de modifier le mot de passe.');
      return;
    }
    window.location.href = '/inbox';
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center aurora-dark-bg px-4 py-8 sm:px-6 sm:py-12 overflow-hidden">
      {/* Halos lumineux d'arrière-plan */}
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-96 w-96 rounded-full bg-aurora-500/15 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-24 right-1/4 h-80 w-80 rounded-full bg-lagoon-500/10 blur-3xl" aria-hidden="true" />

      <div className="relative w-full max-w-md animate-slide-up">
        {/* Logo & Marque */}
        <div className="mb-6 flex flex-col items-center justify-center gap-2.5 text-center">
          <BotOrb size={44} glow />
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-white">Luminae</h2>
            <p className="text-xs text-aurora-300 font-medium">Espace Agent &amp; Administration</p>
          </div>
        </div>

        {/* Panneau principal en verre dépoli */}
        <div className="glass-dark rounded-3xl p-6 sm:p-8 shadow-card-dark border border-white/10">
          {/* Sélecteur d'onglets de connexion */}
          {mode !== 'reset' && (
            <div role="tablist" aria-label="Méthode de connexion" className="mb-6 flex rounded-xl border border-white/10 bg-white/5 p-1 text-xs">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => {
                  setError(null);
                  setSuccess(null);
                  setMode('login');
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 font-semibold transition ${
                  mode === 'login' ? 'bg-lagoon-600 text-white shadow-sm' : 'text-mist-300 hover:text-white'
                }`}
              >
                <Icon name="key" className="h-3.5 w-3.5" />
                <span>Mot de passe</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'magic'}
                onClick={() => {
                  setError(null);
                  setSuccess(null);
                  setMode('magic');
                }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 font-semibold transition ${
                  mode === 'magic' ? 'bg-aurora-500/25 text-aurora-300 border border-aurora-400/30' : 'text-mist-300 hover:text-white'
                }`}
              >
                <Icon name="sparkles" className="h-3.5 w-3.5" />
                <span>Lien magique</span>
              </button>
            </div>
          )}

          <h1 className="font-display text-lg font-bold text-white">
            {mode === 'login'
              ? 'Connexion à votre espace'
              : mode === 'magic'
                ? 'Lien de connexion instantané'
                : mode === 'forgot'
                  ? 'Réinitialiser le mot de passe'
                  : 'Définir votre nouveau mot de passe'}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-mist-300">
            {mode === 'login'
              ? 'Accédez à votre boîte de réception temps réel et au cockpit d’administration.'
              : mode === 'magic'
                ? 'Recevez un lien sécurisé par e-mail pour vous connecter en 1 clic sans mot de passe.'
                : mode === 'forgot'
                  ? 'Entrez votre adresse e-mail pour recevoir un lien de réinitialisation sécurisé.'
                  : 'Choisissez un nouveau mot de passe robuste (8 caractères minimum).'}
          </p>

          {/* Formulaire Mot de passe */}
          {mode === 'login' && (
            <form onSubmit={submitLogin} className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-mist-200">Adresse e-mail</span>
                <input
                  type="email"
                  required
                  autoFocus
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm text-white placeholder-mist-400 outline-none transition focus:border-aurora-400 focus:bg-white/10 focus:ring-2 focus:ring-aurora-500/20"
                  placeholder="prenom.nom@entreprise.fr"
                />
              </label>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="login-password" className="text-xs font-medium text-mist-200">
                    Mot de passe
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setSuccess(null);
                      setMode('forgot');
                    }}
                    className="text-xs font-medium text-aurora-300 hover:underline"
                  >
                    Mot de passe oublié ?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-white/5 pl-4 pr-11 py-2.5 text-sm text-white placeholder-mist-400 outline-none transition focus:border-aurora-400 focus:bg-white/10 focus:ring-2 focus:ring-aurora-500/20"
                    placeholder="••••••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    title={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    className="btn-moment-icon absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-mist-300 hover:bg-white/10 hover:text-white"
                  >
                    {showPassword ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-coral-500/40 bg-coral-500/15 px-3.5 py-2.5 text-xs text-coral-300 flex items-start gap-2">
                  <Icon name="alert" className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="btn-moment btn-moment-primary btn-moment-arrow flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold disabled:opacity-50"
              >
                {busy ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    <span>Connexion en cours…</span>
                  </>
                ) : (
                  <>
                    <span>Se connecter</span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d="M5 12h14M13 5l7 7-7 7" />
                    </svg>
                  </>
                )}
              </button>
            </form>
          )}

          {/* Formulaire Lien Magique */}
          {mode === 'magic' && (
            <form onSubmit={submitMagicLink} className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-mist-200">E-mail de votre compte agent</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm text-white placeholder-mist-400 outline-none transition focus:border-aurora-400 focus:bg-white/10 focus:ring-2 focus:ring-aurora-500/20"
                  placeholder="prenom.nom@entreprise.fr"
                />
              </label>

              {error && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-coral-500/40 bg-coral-500/15 px-3.5 py-2.5 text-xs text-coral-300">
                  <Icon name="alert" className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </p>
              )}
              {success && (
                <p role="status" className="flex items-center gap-2 rounded-xl border border-lagoon-500/40 bg-lagoon-500/15 px-3.5 py-2.5 text-xs text-lagoon-200">
                  <Icon name="check" className="h-4 w-4 shrink-0" />
                  <span>{success}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="btn-moment flex w-full items-center justify-center gap-2 rounded-xl bg-aurora-500 py-3 text-sm font-semibold text-ink-950 shadow-glow-sm hover:bg-aurora-400 disabled:opacity-50"
              >
                <Icon name="sparkles" className="h-4 w-4" />
                <span>{busy ? 'Envoi en cours…' : 'Envoyer le lien de connexion'}</span>
              </button>
            </form>
          )}

          {/* Formulaire Mot de passe oublié */}
          {mode === 'forgot' && (
            <form onSubmit={submitForgot} className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium text-mist-200">E-mail de votre compte</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm text-white placeholder-mist-400 outline-none transition focus:border-aurora-400 focus:bg-white/10 focus:ring-2 focus:ring-aurora-500/20"
                  placeholder="prenom.nom@entreprise.fr"
                />
              </label>

              {error && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-coral-500/40 bg-coral-500/15 px-3.5 py-2.5 text-xs text-coral-300">
                  <Icon name="alert" className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </p>
              )}
              {success && (
                <p role="status" className="flex items-center gap-2 rounded-xl border border-lagoon-500/40 bg-lagoon-500/15 px-3.5 py-2.5 text-xs text-lagoon-200">
                  <Icon name="check" className="h-4 w-4 shrink-0" />
                  <span>{success}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="btn-moment btn-moment-primary w-full rounded-xl py-3 text-sm font-semibold disabled:opacity-50"
              >
                {busy ? 'Envoi…' : 'Envoyer le lien de réinitialisation'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setSuccess(null);
                  setMode('login');
                }}
                className="w-full text-center text-xs text-mist-300 hover:text-white hover:underline"
              >
                ← Retour à la connexion par mot de passe
              </button>
            </form>
          )}

          {/* Formulaire Nouveau mot de passe */}
          {mode === 'reset' && (
            <form onSubmit={submitReset} className="mt-6 space-y-4">
              <div>
                <label htmlFor="reset-password" className="mb-1.5 block text-xs font-medium text-mist-200">
                  Nouveau mot de passe
                </label>
                <div className="relative">
                  <input
                    id="reset-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-white/5 pl-4 pr-11 py-2.5 text-sm text-white placeholder-mist-400 outline-none transition focus:border-aurora-400 focus:bg-white/10 focus:ring-2 focus:ring-aurora-500/20"
                    placeholder="••••••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((s) => !s)}
                    aria-label={showNewPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    className="btn-moment-icon absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-mist-300 hover:bg-white/10 hover:text-white"
                  >
                    {showNewPassword ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <p role="alert" className="flex items-center gap-2 rounded-xl border border-coral-500/40 bg-coral-500/15 px-3.5 py-2.5 text-xs text-coral-300">
                  <Icon name="alert" className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={busy || newPassword.length < 8}
                className="btn-moment btn-moment-primary w-full rounded-xl py-3 text-sm font-semibold disabled:opacity-50"
              >
                {busy ? 'Enregistrement…' : 'Mettre à jour et accéder à l’inbox →'}
              </button>
            </form>
          )}
        </div>

        {/* Réassurance Souveraineté & RGPD */}
        <div className="mt-6 flex flex-col items-center justify-center gap-1 text-center text-2xs text-mist-400">
          <p className="flex items-center gap-1.5 font-medium text-mist-300">
            <Icon name="shield" className="h-3.5 w-3.5 text-aurora-300" />
            <span>Plateforme Souveraine Made in France</span>
            <span>·</span>
            <Icon name="lock" className="h-3.5 w-3.5 text-aurora-300" />
            <span>Conforme RGPD &amp; CNIL</span>
          </p>
          <p className="text-2xs text-mist-400">
            Données chiffrées hébergées en Union Européenne.
          </p>
        </div>

        {/* Liens publics utiles (Centre d'aide, Confidentialité, Mentions légales) */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-center text-xs text-mist-400">
          <Link href="/aide" className="inline-flex items-center gap-1.5 transition hover:text-aurora-300">
            <span>←</span>
            <span>Centre d’aide</span>
          </Link>
          <span aria-hidden className="text-white/20">·</span>
          <Link href="/confidentialite" className="transition hover:text-aurora-300">
            Confidentialité &amp; RGPD
          </Link>
          <span aria-hidden className="text-white/20">·</span>
          <Link href="/mentions-legales" className="transition hover:text-aurora-300">
            Mentions légales
          </Link>
        </div>
      </div>
    </main>
  );
}