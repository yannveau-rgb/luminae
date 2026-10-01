'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BotOrb } from '@/components/widget/parts';

const EMBED_SNIPPET = `<script src="https://luminae.vercel.app/embed.js"
        data-luminae-src="https://luminae.vercel.app"></script>`;

const PILLARS = [
  {
    icon: (
      <svg className="h-6 w-6 text-aurora-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M13 10V3L4 14h7v7l9-11h-7z" />
      </svg>
    ),
    title: 'Assistant IA Ancré sur votre Base (RAG)',
    badge: 'Mistral AI (Paris / UE)',
    description:
      'Propulsé par les modèles Mistral AI hébergés en France/UE. L’assistant répond strictement à partir de vos articles et procédures documentées, sans extrapoler ni inventer de faux faits.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-lagoon-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
      </svg>
    ),
    title: 'Boîte Conseillers & Copilot en Temps Réel',
    badge: 'Realtime Supabase & Audio',
    description:
      'Escalade immédiate vers vos conseillers dès que le bot atteint ses limites. Inbox collaborative avec présence, alertes sonores, prise en charge partagée et suggestions de réponses Copilot.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-sun-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
      </svg>
    ),
    title: 'Souveraineté & Respect Strict du RGPD',
    badge: 'Hébergement UE · Droit à l’oubli',
    description:
      'Serveurs applicatifs et bases de données en UE, zéro traceur tiers publicitaire. Vos visiteurs peuvent déclencher leur droit à l’effacement directement depuis le widget.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-coral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    title: 'Workflows Métier & Intégrations Directes',
    badge: 'Quicktalk, Webhooks & Automatisation',
    description:
      'Moteur de règles visuel, boutons d’appel Quicktalk ou téléphone direct, formulaires pré-chat, routage selon vos horaires d’ouverture et notifications temps réel.'
  }
];

const FAQS = [
  {
    q: 'Comment Luminae s’intègre-t-il sur mon site web ou ma boutique ?',
    a: 'En quelques minutes : il vous suffit d’insérer une balise <script> dans votre code HTML ou le thème de votre site (Shopify, WordPress/WooCommerce, Webflow, Wix ou application sur mesure). Le widget se charge de manière asynchrone sans ralentir votre site.'
  },
  {
    q: 'D’où proviennent les réponses fournies par l’assistant IA ?',
    a: 'L’assistant puise ses connaissances exclusivement dans votre base documentaire interne (articles rédigés, FAQ, import de fichiers texte comme Markdown, CSV ou JSON indexés par embeddings vectoriels). S’il ne dispose pas de l’information nécessaire dans votre base, il indique poliment qu’il ne sait pas et propose de transmettre l’échange à un conseiller.'
  },
  {
    q: 'Comment s’organise la transition entre le bot et mes conseillers ?',
    a: 'Dès que le visiteur clique sur « Parler à un humain », qu’une question complexe est identifiée ou qu’une règle de workflow se déclenche, la conversation passe en statut d’attente dans l’Inbox. Vos conseillers reçoivent une alerte visuelle et sonore, consultent l’historique et peuvent utiliser le Copilot pour pré-rédiger leur réponse.'
  },
  {
    q: 'Où sont hébergées mes données et les modèles d’IA ?',
    a: 'Luminae privilégie la souveraineté européenne : le moteur de langage s’appuie sur Mistral AI (entreprise française basée à Paris), les fonctions applicatives s’exécutent sur la région Paris (cdg1) et les bases de données sont hébergées au sein de l’Union Européenne. Vos données ne sont pas utilisées pour l’entraînement public de modèles tiers.'
  },
  {
    q: 'Quelles sont les options de téléphonie et d’appel ?',
    a: 'Luminae intègre un module de téléphonie permettant d’afficher un bouton d’appel ou un lien vers votre standard (ex: Quicktalk / Ringover ou votre numéro d’assistance). Vos conseillers ont également accès à des raccourcis d’appel en un clic lorsqu’un numéro est renseigné par le visiteur.'
  }
];

export default function HomePage() {
  const [copied, setCopied] = useState(false);
  const [activeStep, setActiveStep] = useState<'bot' | 'human' | 'copilot'>('bot');
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  function copyCode() {
    navigator.clipboard.writeText(EMBED_SNIPPET);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <main className="min-h-screen aurora-dark-bg text-white selection:bg-aurora-500/30 selection:text-white overflow-x-hidden">
      {/* ── Navigation ────────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-40 border-b border-white/10 backdrop-blur-xl bg-ink-950/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6 sm:py-4">
          <Link href="/" className="flex items-center gap-2 sm:gap-3">
            <BotOrb size={28} glow />
            <div className="flex items-baseline gap-2">
              <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">Luminae</span>
              <span className="hidden sm:inline text-[10px] font-semibold uppercase tracking-wider text-aurora-400">
                Support Souverain
              </span>
            </div>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/widget"
              className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 sm:px-4 sm:py-2 text-xs font-medium text-white transition hover:bg-white/10 hover:border-white/25"
            >
              Tester le Widget
            </Link>
            <Link
              href="/login"
              className="rounded-xl bg-lagoon-600 px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500"
            >
              Espace Conseiller &rarr;
            </Link>
          </nav>
        </div>
      </header>

      {/* ── Hero Principal ────────────────────────────────────────────────────── */}
      <section className="relative mx-auto max-w-5xl px-4 pb-16 pt-12 text-center sm:px-6 sm:pb-20 sm:pt-16 lg:pt-20">
        {/* Badge de réassurance */}
        <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3.5 py-1.5 text-[11px] sm:text-xs font-medium text-aurora-300 shadow-glow-sm">
          <span className="text-sm shrink-0">🇫🇷</span>
          <span className="truncate">Support Client IA Souverain · Hébergé en France & Conforme RGPD</span>
        </div>

        {/* Titre percutant et véridique */}
        <h1 className="mt-6 font-display text-3xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-6xl leading-tight">
          L&apos;assistance client souveraine,
          <br />
          <span className="bg-gradient-to-r from-aurora-300 via-lagoon-300 to-white bg-clip-text text-transparent">
            ancrée sur votre réalité et vos équipes.
          </span>
        </h1>

        <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-mist-300 sm:mt-6 sm:text-base md:text-lg">
          Un assistant conversationnel propulsé par <strong>Mistral AI (Paris)</strong> qui répond strictement à partir de vos documents réels, associé à une boîte de réception collaborative en direct avec suggestions Copilot pour vos conseillers.
        </p>

        {/* Piliers et garanties concrètes (sans métriques inventées) */}
        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4 max-w-3xl mx-auto">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-xl sm:text-2xl font-extrabold text-aurora-300">24/7</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Disponibilité immédiate du bot</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-xl sm:text-2xl font-extrabold text-lagoon-300">100% UE</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Mistral AI Paris & données en Europe</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-xl sm:text-2xl font-extrabold text-sun-300">0 Hallucination</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Réponses strictement vérifiées (RAG)</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-xl sm:text-2xl font-extrabold text-white">1 Ligne</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Installation universelle par script</p>
          </div>
        </div>

        {/* Boutons d'action */}
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
          <Link
            href="/widget"
            className="flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-lagoon-600 px-6 py-3.5 text-sm font-semibold text-white shadow-glow transition hover:bg-lagoon-500"
          >
            <BotOrb size={20} glow={false} />
            <span>Tester la Démo en Direct</span>
          </Link>
          <Link
            href="/login"
            className="flex w-full sm:w-auto items-center justify-center rounded-xl border border-white/20 bg-white/5 px-6 py-3.5 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/10 hover:border-white/30"
          >
            <span>Accéder à la Boîte Conseillers</span>
          </Link>
        </div>

        {/* ── Mockup Démonstrateur Interactif Responsive ─────────────────────────────────── */}
        <div className="relative mx-auto mt-12 max-w-4xl rounded-2xl border border-white/15 bg-ink-900/90 p-4 sm:p-5 shadow-card-dark backdrop-blur-2xl text-left">
          {/* Barre de fenêtre */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3 sm:pb-4">
            <div className="flex items-center gap-2">
              <div className="h-2.5 w-2.5 rounded-full bg-coral-500/80" />
              <div className="h-2.5 w-2.5 rounded-full bg-sun-500/80" />
              <div className="h-2.5 w-2.5 rounded-full bg-lagoon-500/80" />
              <span className="ml-1 text-[11px] sm:text-xs font-mono text-mist-400">luminae-live-demo</span>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1 text-xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveStep('bot')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition shrink-0 ${
                  activeStep === 'bot' ? 'bg-aurora-500/20 text-aurora-300 font-bold' : 'text-mist-400 hover:text-white'
                }`}
              >
                1. Réponse IA Instantanée
              </button>
              <button
                type="button"
                onClick={() => setActiveStep('human')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition shrink-0 ${
                  activeStep === 'human' ? 'bg-lagoon-500/20 text-lagoon-300 font-bold' : 'text-mist-400 hover:text-white'
                }`}
              >
                2. Relais Humain en Direct
              </button>
              <button
                type="button"
                onClick={() => setActiveStep('copilot')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition shrink-0 ${
                  activeStep === 'copilot' ? 'bg-sun-500/20 text-sun-300 font-bold' : 'text-mist-400 hover:text-white'
                }`}
              >
                3. Copilot IA Conseiller
              </button>
            </div>
          </div>

          {/* Corps de la démo */}
          <div className="mt-4 space-y-3">
            {activeStep === 'bot' && (
              <div className="space-y-3 animate-fade-in">
                <div className="flex justify-end">
                  <div className="max-w-md rounded-2xl rounded-br-sm bg-lagoon-600 px-3.5 py-2 text-xs text-white leading-relaxed">
                    Bonjour, comment intégrer Luminae sur ma boutique Shopify et quelles sont vos garanties RGPD ?
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <div className="mt-0.5 shrink-0">
                    <BotOrb size={26} glow />
                  </div>
                  <div className="max-w-lg rounded-2xl rounded-bl-sm border border-aurora-400/40 bg-white/10 p-3 text-xs text-mist-100 backdrop-blur-md leading-relaxed">
                    <p className="font-semibold text-aurora-300 mb-1">⚡ Lumi (Assistant Luminae) :</p>
                    <p>
                      L&apos;installation sur Shopify se fait simplement en insérant la balise de script dans votre thème. Vos données sont hébergées exclusivement en France et au sein de l&apos;UE avec l&apos;IA Mistral AI, sans transfert hors UE ni traceurs tiers.
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px] text-aurora-400">
                      <span className="rounded-full bg-aurora-500/20 px-2 py-0.5 font-medium">Source : Guide d&apos;installation Luminae</span>
                      <span>· Ancré sur votre documentation</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeStep === 'human' && (
              <div className="space-y-3 animate-fade-in">
                <div className="flex justify-center">
                  <span className="rounded-full border border-lagoon-400/30 bg-lagoon-500/10 px-3 py-1 text-[10.5px] font-medium text-lagoon-300 text-center">
                    ⚡ Demande complexe détectée · Un conseiller rejoint la conversation en direct
                  </span>
                </div>
                <div className="flex gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-lagoon-600 text-xs font-bold text-white">
                    LM
                  </div>
                  <div className="max-w-md rounded-2xl rounded-bl-sm border border-white/10 bg-white/5 p-3 text-xs text-mist-100 leading-relaxed">
                    Bonjour ! Je prends le relais. J&apos;ai sous les yeux l&apos;historique complet de votre échange et la page de votre boutique. Je peux vous accompagner sur la configuration sur mesure de votre standard téléphonique ou de vos webhooks !
                  </div>
                </div>
              </div>
            )}

            {activeStep === 'copilot' && (
              <div className="space-y-3 animate-fade-in">
                <div className="rounded-xl border border-sun-500/30 bg-sun-500/10 p-3.5 text-xs text-sun-100">
                  <div className="flex items-center gap-1.5 font-bold text-sun-300">
                    <span>✨ Suggestion Copilot IA (Générée d&apos;après votre base interne) :</span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-mist-100">
                    « Pour configurer votre redirection téléphonique ou vos webhooks d&apos;alerte, rendez-vous dans l&apos;onglet Paramètres de votre console d&apos;administration. »
                  </p>
                  <button
                    type="button"
                    className="mt-2.5 rounded-lg bg-sun-500/20 px-3 py-1 text-[11px] font-semibold text-sun-300 hover:bg-sun-500/30 transition flex items-center gap-1.5"
                  >
                    <span>✓ Insérer la réponse en 1-clic</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── Grille des 4 Piliers ──────────────────────────────────────────────── */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10">
        <div className="text-center max-w-2xl mx-auto mb-10 sm:mb-14">
          <h2 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl md:text-3xl">
            L&apos;alternative éthique, souveraine et rentable aux outils américains
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-mist-300">
            Conçu pour les boutiques en ligne, les éditeurs SaaS et les entreprises exigeantes soucieuses de la confidentialité de leurs échanges.
          </p>
        </div>

        <div className="grid gap-5 sm:gap-6 md:grid-cols-2 lg:grid-cols-4">
          {PILLARS.map((p) => (
            <div
              key={p.title}
              className="glass-dark group relative rounded-2xl p-5 sm:p-6 transition duration-200 hover:-translate-y-1 hover:border-aurora-500/40 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-xl bg-white/5 border border-white/10 group-hover:border-aurora-500/30 transition">
                    {p.icon}
                  </div>
                  <span className="rounded-full bg-white/5 px-2.5 py-0.5 text-[10.5px] font-semibold text-aurora-300 border border-white/10">
                    {p.badge}
                  </span>
                </div>
                <h3 className="mt-4 font-display text-sm sm:text-base font-bold text-white">{p.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-mist-300">{p.description}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Intégration en 1 ligne ───────────────────────────────────────────── */}
      <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16 text-center">
        <div className="rounded-2xl sm:rounded-3xl border border-white/15 bg-gradient-to-b from-white/10 to-white/5 p-5 sm:p-8 shadow-card-dark backdrop-blur-xl">
          <h2 className="font-display text-lg font-bold text-white sm:text-xl md:text-2xl">
            Intégrable sur n&apos;importe quel site en une seule ligne
          </h2>
          <p className="mt-1.5 text-xs text-mist-300">
            Insérez ce script avant la fermeture de votre balise <code className="text-aurora-300">&lt;/body&gt;</code> ou dans votre gestionnaire de balises.
          </p>

          <div className="relative mx-auto mt-5 max-w-xl text-left">
            <div className="flex items-center justify-between rounded-t-xl border border-b-0 border-white/10 bg-ink-950/80 px-3.5 py-2">
              <span className="text-[11px] font-mono text-mist-400">HTML Snippet</span>
              <button
                type="button"
                onClick={copyCode}
                className="rounded-lg border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                {copied ? '✓ Copié !' : 'Copier'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-b-xl border border-white/10 bg-ink-950 p-3.5 sm:p-4 font-mono text-[11px] sm:text-xs text-aurora-300 shadow-inner break-all whitespace-pre-wrap sm:whitespace-pre">
              {EMBED_SNIPPET}
            </pre>
          </div>
        </div>
      </section>

      {/* ── Section FAQ ──────────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h2 className="font-display text-xl font-bold tracking-tight text-white sm:text-2xl md:text-3xl">
            Questions Fréquentes
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-mist-300">
            Tout ce que vous devez savoir pour déployer Luminae en toute sérénité.
          </p>
        </div>

        <div className="space-y-3">
          {FAQS.map((faq, idx) => (
            <div
              key={faq.q}
              className="rounded-2xl border border-white/10 bg-white/5 backdrop-blur-sm overflow-hidden transition"
            >
              <button
                type="button"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="w-full p-4 sm:p-5 text-left flex items-center justify-between gap-3 text-xs sm:text-sm font-bold text-white hover:text-aurora-300 transition"
              >
                <span>{faq.q}</span>
                <span className="text-base text-mist-400 font-normal shrink-0">
                  {openFaq === idx ? '−' : '+'}
                </span>
              </button>
              {openFaq === idx && (
                <div className="px-4 pb-4 sm:px-5 sm:pb-5 text-xs text-mist-300 leading-relaxed border-t border-white/5 pt-3 animate-in fade-in">
                  {faq.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* ── Pied de page Légal & Souveraineté ─────────────────────────────────── */}
      <footer className="border-t border-white/10 py-10 px-4 text-center text-xs text-mist-400 bg-ink-950/60">
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-4 mb-6">
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">🇫🇷 100% Made in France</span>
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">🔒 Hébergement Souverain UE</span>
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">⚖️ Conforme RGPD & CNIL</span>
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">✨ Propulsé par Mistral AI</span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-xs text-mist-300 mb-4">
          <Link href="/mentions-legales" className="hover:text-white transition underline underline-offset-2">
            Mentions Légales
          </Link>
          <Link href="/confidentialite" className="hover:text-white transition underline underline-offset-2">
            Politique de Confidentialité & RGPD
          </Link>
          <Link href="/widget" className="hover:text-white transition underline underline-offset-2">
            Tester le Widget
          </Link>
          <Link href="/login" className="hover:text-white transition underline underline-offset-2">
            Espace Conseillers
          </Link>
        </div>

        <p className="mt-4 text-[11px] text-mist-400">
          &copy; {new Date().getFullYear()} Luminae · Plateforme de messagerie client souveraine et intelligence artificielle de pointe.
        </p>
      </footer>
    </main>
  );
}
