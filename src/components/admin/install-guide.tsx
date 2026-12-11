'use client';

/**
 * Installation du widget : script réel, par plateforme, puis vérification
 * effectuée par le serveur (fetch de la page cible + contrôle du trafic).
 *
 * Aucun état « installé » n'est affiché sans le résultat de cette sonde :
 * une détection négative reste une détection négative.
 */

import { useEffect, useState } from 'react';
import { Badge, Button, Card, Field, Input, Notice, Section } from '@/components/ui';
import { Icon, type IconName } from '@/components/icons';
import { cn } from '@/lib/utils';

interface Platform {
  id: string;
  name: string;
  icon: IconName;
  badge: string;
  instructions: string;
}

const PLATFORMS: Platform[] = [
  {
    id: 'html',
    name: 'HTML / JavaScript',
    icon: 'globe',
    badge: 'Universel',
    instructions:
      'Collez le script juste avant la fermeture de la balise </body>, sur toutes les pages où le widget doit apparaître.'
  },
  {
    id: 'shopify',
    name: 'Shopify',
    icon: 'canned',
    badge: 'E-commerce',
    instructions:
      'Boutique en ligne > Thèmes > « … » > Modifier le code > theme.liquid > collez le script juste au-dessus de </body> > Enregistrer.'
  },
  {
    id: 'wordpress',
    name: 'WordPress / WooCommerce',
    icon: 'integrations',
    badge: 'Populaire',
    instructions:
      'Apparence > Éditeur de thème > footer.php, ou une extension d’insertion de scripts : placez le script avant </body>.'
  },
  {
    id: 'webflow',
    name: 'Webflow',
    icon: 'workflow',
    badge: 'No-code',
    instructions:
      'Project Settings > Custom Code > Footer Code (avant </body>) > collez le script > Publish.'
  },
  {
    id: 'nextjs',
    name: 'Next.js / React',
    icon: 'code',
    badge: 'Frameworks',
    instructions: 'Dans app/layout.tsx, ajoutez le composant Script avec la stratégie « lazyOnload ».',
    // remplacé plus bas par le script exact, pour éviter un domaine codé en dur
  } as Platform,
  {
    id: 'wix',
    name: 'Wix / Squarespace',
    icon: 'monitor',
    badge: 'Site Builder',
    instructions:
      'Paramètres du site > Code personnalisé > ajoutez le script dans « Body — fin » > appliquez à toutes les pages.'
  }
];

interface VerifyResult {
  success?: boolean;
  verified?: boolean;
  error?: string | null;
  message?: string;
  httpStatus?: number;
  htmlFoundScript?: boolean;
  htmlFoundKey?: boolean;
  hasTrafficRecord?: boolean;
  isDomainAllowed?: boolean;
  fetchError?: string | null;
  targetHost?: string;
}

export function InstallGuidePanel({
  siteId = null,
  siteKey = null,
  siteDomain = null,
  siteVerifiedAt = null,
  siteAllowedOrigins = [],
  brandName = null
}: {
  siteId?: string | null;
  siteKey?: string | null;
  siteDomain?: string | null;
  siteVerifiedAt?: string | null;
  siteAllowedOrigins?: string[];
  brandName?: string | null;
} = {}) {
  const [selectedPlatform, setSelectedPlatform] = useState('html');
  const [copied, setCopied] = useState(false);
  const [verifyUrl, setVerifyUrl] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);

  // L'URL publique est lue à l'exécution : le script proposé pointe toujours
  // vers l'instance qui affiche cette page, jamais vers un domaine figé.
  const [appUrl, setAppUrl] = useState(process.env.NEXT_PUBLIC_APP_URL || '');
  useEffect(() => {
    if (typeof window !== 'undefined') setAppUrl(window.location.origin);
  }, []);

  // Réinitialise l'URL cible et le résultat lorsque le site sélectionné change.
  useEffect(() => {
    setVerifyUrl(siteDomain ? (siteDomain.startsWith('http') ? siteDomain : `https://${siteDomain}`) : '');
    setVerifyResult(null);
  }, [siteId, siteDomain]);

  const base = appUrl.replace(/\/$/, '');
  const keyAttr = siteKey ? `\n        data-luminae-key="${siteKey}"` : '';
  const nextKeyAttr = siteKey ? ` data-luminae-key="${siteKey}"` : '';
  const snippet = `<script src="${base}/embed.js"\n        data-luminae-src="${base}"${keyAttr}\n        async></script>`;
  const nextSnippet = `import Script from 'next/script';\n\n<Script src="${base}/embed.js" data-luminae-src="${base}"${nextKeyAttr} strategy="lazyOnload" />`;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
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
        body: JSON.stringify({ url: verifyUrl.trim(), ...(siteId ? { siteId } : {}) })
      });
      const data = (await res.json().catch(() => null)) as VerifyResult | null;
      if (!data) {
        setVerifyResult({ success: false, error: `Réponse invalide du serveur (HTTP ${res.status}).` });
      } else if (!res.ok) {
        setVerifyResult({ success: false, error: data.error ?? `La vérification a échoué (HTTP ${res.status}).` });
      } else {
        setVerifyResult(data);
      }
    } catch {
      setVerifyResult({ success: false, error: 'Erreur réseau : le serveur n’a pas répondu.' });
    } finally {
      setVerifying(false);
    }
  }

  const activePlat = PLATFORMS.find((p) => p.id === selectedPlatform) ?? PLATFORMS[0];
  const code = activePlat.id === 'nextjs' ? nextSnippet : snippet;
  const isAlreadyVerified = Boolean(verifyResult?.verified || siteVerifiedAt);
  const previewWidgetHref = siteKey ? `/widget?key=${encodeURIComponent(siteKey)}` : '/widget';

  return (
    <div className="space-y-5">
      {isAlreadyVerified ? (
        <Notice
          kind="ok"
          title={`Widget vérifié et opérationnel${brandName ? ` (${brandName})` : ''}`}
        >
          {verifyResult?.verified
            ? 'La sonde vient de confirmer la présence du widget sur votre site.'
            : `Site vérifié le ${new Date(siteVerifiedAt!).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}.`}
          {siteAllowedOrigins.length === 0 &&
            ' Pensez à renseigner au moins une origine autorisée dans Marques & Assistants pour sécuriser l’intégration en production.'}
        </Notice>
      ) : (
        <Notice kind="info" title="Le widget n’est pas encore vérifié sur ce site">
          Copiez le script ci-dessous sur votre site, puis lancez la vérification. Tant que la sonde ne confirme rien,
          Luminae considère l’installation comme non vérifiée.
          {siteAllowedOrigins.length === 0 && (
            <>
              {' '}
              Aucune origine autorisée configurée pour le moment : ajoutez votre domaine dans{' '}
              <strong>Marques &amp; Assistants</strong>.
            </>
          )}
        </Notice>
      )}

      <Section
        title="1. Choisir votre plateforme"
        description="Le script est identique partout ; seules les instructions d’insertion changent."
        icon={<Icon name="code" className="h-4 w-4" />}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PLATFORMS.map((p) => {
            const selected = selectedPlatform === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPlatform(p.id)}
                aria-pressed={selected}
                className={cn(
                  'flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors',
                  selected
                    ? 'border-lagoon-500 bg-lagoon-50 ring-1 ring-lagoon-500/20'
                    : 'border-mist-300 bg-white hover:border-mist-400 hover:bg-mist-50'
                )}
              >
                <span className="flex w-full items-center justify-between">
                  <Icon name={p.icon} className={cn('h-4 w-4', selected ? 'text-lagoon-600' : 'text-ink-400')} />
                  <span className="text-2xs font-semibold text-ink-500">{p.badge}</span>
                </span>
                <span className={cn('text-xs font-semibold', selected ? 'text-lagoon-700' : 'text-ink')}>{p.name}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section
        title="2. Copier le script d’intégration"
        description="Il pointe vers cette instance Luminae et charge le widget de façon asynchrone."
        icon={<Icon name="code" className="h-4 w-4" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={previewWidgetHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-moment btn-moment-secondary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium"
            >
              <Icon name="external" className="h-3.5 w-3.5" />
              <span>Prévisualiser le widget</span>
            </a>
            <Button size="sm" variant={copied ? 'secondary' : 'primary'} onClick={() => copy(code)}>
              <Icon name={copied ? 'check' : 'copy'} className="h-3.5 w-3.5" />
              {copied ? 'Copié' : 'Copier le code'}
            </Button>
          </div>
        }
      >
        <pre className="overflow-x-auto rounded-lg border border-mist-300 bg-ink-950 p-3.5 font-mono text-xs leading-relaxed text-aurora-300">
          {code}
        </pre>

        <div className="mt-3 rounded-lg border border-mist-200 bg-mist-50 p-3">
          <p className="text-xs font-semibold text-ink">Sur {activePlat.name}</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-600">
            {activePlat.instructions}
            {activePlat.id === 'nextjs' && (
              <>
                {' '}
                Placez-le dans le layout racine pour qu’il soit présent sur toutes les pages.
              </>
            )}
          </p>
        </div>

        {!appUrl && (
          <p className="mt-2 text-2xs text-sun-700">
            NEXT_PUBLIC_APP_URL n’est pas définie : remplacez le domaine du script par l’adresse publique de votre
            instance.
          </p>
        )}
      </Section>

      <Section
        title="3. Vérifier l’installation"
        description="Luminae consulte réellement votre page depuis le serveur, puis vérifie si le script et du trafic récent sont détectés."
        icon={<Icon name="search" className="h-4 w-4" />}
      >
        <form onSubmit={handleVerify} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Adresse de votre site" htmlFor="verify-url" className="flex-1" hint="Page d’accueil complète, avec https://.">
            <Input
              id="verify-url"
              type="url"
              value={verifyUrl}
              onChange={(e) => setVerifyUrl(e.target.value)}
              placeholder="https://mon-site.fr"
              required
            />
          </Field>
          <Button type="submit" variant="primary" loading={verifying} disabled={!verifyUrl.trim()}>
            {verifying ? 'Vérification…' : 'Vérifier mon site'}
          </Button>
        </form>

        {verifyResult && (
          <div className="mt-4 space-y-3">
            {verifyResult.success === false ? (
              <Notice kind="error" title="La vérification n’a pas pu être effectuée">
                {verifyResult.error ?? 'Erreur inconnue.'}
              </Notice>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={verifyResult.verified ? 'success' : 'warning'} dot>
                    {verifyResult.verified ? 'Widget détecté' : 'Widget non détecté'}
                  </Badge>
                  {verifyResult.targetHost && <span className="text-2xs text-ink-500">{verifyResult.targetHost}</span>}
                  {typeof verifyResult.httpStatus === 'number' && verifyResult.httpStatus > 0 && (
                    <span className="text-2xs text-ink-500">HTTP {verifyResult.httpStatus}</span>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-ink-600">{verifyResult.message}</p>

                {verifyResult.fetchError && (
                  <Notice kind="warn" title="La page n’a pas pu être lue">
                    {verifyResult.fetchError}
                  </Notice>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <CheckLine
                    label="Balise script dans la page"
                    state={verifyResult.htmlFoundScript ? 'ok' : 'ko'}
                    detail={verifyResult.htmlFoundScript ? 'Détectée' : 'Non trouvée'}
                  />
                  <CheckLine
                    label="Clé publique du site"
                    state={verifyResult.htmlFoundKey ? 'ok' : verifyResult.htmlFoundScript ? 'ko' : 'unknown'}
                    detail={
                      verifyResult.htmlFoundKey
                        ? 'Correspondante'
                        : verifyResult.htmlFoundScript
                          ? 'Clé absente ou différente'
                          : 'Non vérifiée'
                    }
                  />
                  <CheckLine
                    label="Trafic récent enregistré"
                    state={verifyResult.hasTrafficRecord ? 'ok' : 'unknown'}
                    detail={verifyResult.hasTrafficRecord ? 'Au moins une conversation' : 'Aucune conversation'}
                  />
                  <CheckLine
                    label="Origine autorisée (CORS)"
                    state={verifyResult.isDomainAllowed ? 'ok' : 'ko'}
                    detail={verifyResult.isDomainAllowed ? 'Autorisée' : 'À ajouter dans Marques'}
                  />
                </div>

                {!verifyResult.verified && (
                  <p className="text-2xs leading-relaxed text-ink-500">
                    Si le script est injecté dynamiquement par un gestionnaire de balises, il peut être présent sans
                    être visible dans le HTML initial. Vérifiez alors la console du navigateur sur votre site.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </Section>
    </div>
  );
}

function CheckLine({
  label,
  state,
  detail
}: {
  label: string;
  state: 'ok' | 'ko' | 'unknown';
  detail: string;
}) {
  return (
    <Card className="px-3 py-2.5">
      <p className="text-2xs font-medium text-ink-500">{label}</p>
      <p
        className={cn(
          'mt-0.5 flex items-center gap-1.5 text-xs font-semibold',
          state === 'ok' ? 'text-lagoon-700' : state === 'ko' ? 'text-coral-600' : 'text-ink-500'
        )}
      >
        <Icon
          name={state === 'ok' ? 'check' : state === 'ko' ? 'close' : 'alert'}
          className="h-3.5 w-3.5 shrink-0"
        />
        {detail}
      </p>
    </Card>
  );
}
