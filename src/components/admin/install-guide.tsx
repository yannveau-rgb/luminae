'use client';

/**
 * Page d'installation & vérification en direct du Widget Luminae.
 * Guide par plateforme (HTML/JS, WordPress, Shopify, Next.js, Webflow, etc.),
 * snippet sur-mesure et sonde de vérification réelle en direct.
 */

import { useState } from 'react';
import { Card, SectionHeader } from './parts';
import { cn } from '@/lib/utils';

const PLATFORMS = [
  {
    id: 'html',
    name: 'HTML / JavaScript',
    icon: '🌐',
    badge: 'Universel',
    instructions: 'Copiez le script et collez-le directement dans votre fichier HTML principal, idéalement juste avant la fermeture de la balise </body>.'
  },
  {
    id: 'shopify',
    name: 'Shopify',
    icon: '🛍️',
    badge: 'E-commerce',
    instructions: 'Boutique en ligne > Thèmes > Bouton « ... » > Modifier le code > Ouvrez theme.liquid > Collez le snippet juste au-dessus de </body> > Enregistrer.'
  },
  {
    id: 'wordpress',
    name: 'WordPress / WooCommerce',
    icon: '🟣',
    badge: 'Populaire',
    instructions: 'Dans votre tableau de bord WordPress : Apparence > Éditeur de fichiers de thème > footer.php (ou utilisez une extension comme "Header and Footer Scripts") et insérez le code.'
  },
  {
    id: 'webflow',
    name: 'Webflow',
    icon: '🌊',
    badge: 'No-Code',
    instructions: 'Project Settings > Custom Code > Section « Footer Code » (Before </body>) > Collez le script > Publish.'
  },
  {
    id: 'nextjs',
    name: 'Next.js / React',
    icon: '⚡',
    badge: 'Frameworks',
    instructions: 'Dans app/layout.tsx ou pages/_app.tsx, utilisez le composant <Script src="https://luminae.vercel.app/embed.js" strategy="lazyOnload" />.'
  },
  {
    id: 'wix',
    name: 'Wix / Squarespace',
    icon: '📦',
    badge: 'Site Builder',
    instructions: 'Paramètres du site > Code personnalisé (Custom Code) > Ajouter du code dans le « Body - Fin » > Appliquer à toutes les pages.'
  }
];

export function InstallGuidePanel() {
  const [selectedPlatform, setSelectedPlatform] = useState('html');
  const [copied, setCopied] = useState(false);
  const [verifyUrl, setVerifyUrl] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<any>(null);

  const snippet = `<script src="https://luminae.vercel.app/embed.js"
        data-luminae-src="https://luminae.vercel.app"
        async></script>`;

  function copyCode() {
    navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyUrl.trim() || verifying) return;
    setVerifying(true);
    setVerifyResult(null);

    try {
      const res = await fetch('/api/admin/verify-install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: verifyUrl.trim() })
      });
      const data = await res.json();
      setVerifyResult(data);
    } catch (err: any) {
      setVerifyResult({
        success: false,
        error: 'Erreur réseau lors de la tentative de vérification.'
      });
    } finally {
      setVerifying(false);
    }
  }

  const activePlat = PLATFORMS.find((p) => p.id === selectedPlatform) || PLATFORMS[0];

  return (
    <div className="space-y-6 animate-fade-in max-w-4xl mx-auto">
      <SectionHeader
        title="Installer Luminae sur votre site"
        description="Quelques secondes suffisent pour équiper votre site web ou boutique en ligne du widget de chat souverain."
      />

      {/* ── ÉTAPE 1 : CHOIX DE PLATEFORME ───────────────────────────────────── */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-lagoon-600 text-white text-[11px] font-bold">
            1
          </span>
          <h3 className="font-display text-sm font-bold text-ink">Choisissez votre plateforme</h3>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {PLATFORMS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedPlatform(p.id)}
              className={cn(
                'flex flex-col items-start p-3 rounded-xl border text-left transition active:scale-98',
                selectedPlatform === p.id
                  ? 'border-lagoon-500 bg-lagoon-50/50 shadow-sm'
                  : 'border-mist-200 bg-white hover:bg-mist-50'
              )}
            >
              <div className="flex items-center justify-between w-full mb-1">
                <span className="text-xl">{p.icon}</span>
                <span className="text-[9.5px] font-semibold text-ink-400 bg-mist-100 rounded px-1.5 py-0.5">
                  {p.badge}
                </span>
              </div>
              <span className="font-display text-xs font-bold text-ink">{p.name}</span>
            </button>
          ))}
        </div>
      </Card>

      {/* ── ÉTAPE 2 : CODE SUR-MESURE ───────────────────────────────────────── */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-md bg-lagoon-600 text-white text-[11px] font-bold">
              2
            </span>
            <h3 className="font-display text-sm font-bold text-ink">Votre script d&apos;intégration personnalisé</h3>
          </div>

          <button
            type="button"
            onClick={copyCode}
            className="inline-flex items-center gap-1.5 rounded-xl bg-lagoon-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-lagoon-500 transition active:scale-95"
          >
            <span>{copied ? '✓' : '📋'}</span>
            <span>{copied ? 'Copié !' : 'Copier le code'}</span>
          </button>
        </div>

        <div className="relative rounded-xl border border-mist-300 bg-ink-950 p-4 font-mono text-xs text-aurora-300 overflow-x-auto shadow-inner">
          <pre className="whitespace-pre-wrap">{snippet}</pre>
        </div>

        <div className="rounded-xl border border-lagoon-200 bg-lagoon-50/40 p-3.5 text-xs text-ink-700 space-y-1">
          <p className="font-bold text-ink-900">📌 Comment procéder sur {activePlat.name} :</p>
          <p className="leading-relaxed text-ink-600">{activePlat.instructions}</p>
        </div>
      </Card>

      {/* ── ÉTAPE 3 : VÉRIFICATION EN DIRECT ───────────────────────────────── */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-md bg-lagoon-600 text-white text-[11px] font-bold">
            3
          </span>
          <h3 className="font-display text-sm font-bold text-ink">Vérifier mon installation en direct</h3>
        </div>

        <p className="text-xs text-ink-500">
          Entrez l&apos;adresse de votre site pour que Luminae contrôle automatiquement la détection du script et la connectivité.
        </p>

        <form onSubmit={handleVerify} className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={verifyUrl}
            onChange={(e) => setVerifyUrl(e.target.value)}
            placeholder="https://mon-site.fr"
            className="flex-1 rounded-xl border border-mist-300 px-3.5 py-2 text-xs text-ink placeholder:text-ink-300 focus:outline-none focus:ring-2 focus:ring-lagoon-500/20 focus:border-lagoon-500"
            required
          />
          <button
            type="submit"
            disabled={verifying}
            className="rounded-xl bg-ink-900 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-ink-800 transition active:scale-95 disabled:opacity-50"
          >
            {verifying ? 'Vérification en cours…' : '🚀 Vérifier mon site'}
          </button>
        </form>

        {verifyResult && (
          <div
            className={cn(
              'rounded-xl border p-4 text-xs space-y-2 animate-fade-in',
              verifyResult.verified
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-rose-200 bg-rose-50/70 text-rose-900'
            )}
          >
            <div className="flex items-center justify-between">
              <span className="font-bold flex items-center gap-2 text-sm">
                <span>{verifyResult.verified ? '🎉' : '⚠️'}</span>
                <span>{verifyResult.verified ? 'Installation validée avec succès !' : 'Installation incomplète ou non détectée'}</span>
              </span>
              <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-white/60">
                Statut HTTP : {verifyResult.httpStatus || 'N/A'}
              </span>
            </div>

            <p className="leading-relaxed">{verifyResult.message}</p>

            <div className="pt-2 border-t border-mist-200/50 grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
              <div>
                <span className="text-ink-400 block">Balise Script :</span>
                <span className="font-semibold">{verifyResult.htmlFoundScript ? '✓ Détectée' : '✗ Non trouvée'}</span>
              </div>
              <div>
                <span className="text-ink-400 block">Domaine sécurisé :</span>
                <span className="font-semibold">{verifyResult.isDomainAllowed ? '✓ Autorisé' : '⚠️ Non restreint'}</span>
              </div>
              <div>
                <span className="text-ink-400 block">Trafic récent :</span>
                <span className="font-semibold">{verifyResult.hasTrafficRecord ? '✓ Enregistré' : '○ En attente'}</span>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
