'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BotOrb } from '@/components/widget/parts';

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://luminae.vercel.app').replace(/\/$/, '');

const EMBED_SNIPPET = `<script src="${APP_URL}/embed.js"
        data-luminae-src="${APP_URL}"></script>`;

const PLATFORM_PILLARS = [
  {
    icon: (
      <svg className="h-6 w-6 text-aurora-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
      </svg>
    ),
    badge: 'Disponible 24/7',
    title: 'Chatbot IA Documenté',
    problem: 'Vos visiteurs posent les mêmes questions récurrentes en continu, y compris le soir et le week-end.',
    solution: 'Un assistant conversationnel instruit par vos articles, vos consignes de ton et votre politique commerciale.',
    benefit: 'Prise en charge immédiate sans attente et réduction de la charge sur les demandes récurrentes.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-lagoon-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
      </svg>
    ),
    badge: 'RAG & Mistral AI',
    title: 'Base de Connaissances',
    problem: 'Les IA génériques inventent des réponses non vérifiées dès qu’elles manquent d’informations spécifiques.',
    solution: 'Recherche vectorielle stricte (RAG) dans vos documents (.md, .csv, .json, FAQ) avant chaque génération.',
    benefit: 'Des réponses basées sur vos documents avec refus poli si l’information est introuvable.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-sun-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
      </svg>
    ),
    badge: 'Supabase Realtime',
    title: 'Inbox Conseillers',
    problem: 'Quand l’IA atteint ses limites, les clients sont frustrés de devoir réexpliquer toute leur demande.',
    solution: 'Boîte de réception en temps réel avec transmission complète de l’historique, alertes sonores et présence.',
    benefit: 'Reprise en main fluide par vos équipes humaines exactement là où l’échange s’est arrêté.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-coral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M13 10V3L4 14h7v7l9-11h-7z" />
      </svg>
    ),
    badge: 'Gain de temps',
    title: 'Copilot Conseiller',
    problem: 'Rédiger manuellement des réponses personnalisées sur des dossiers techniques prend du temps.',
    solution: 'En 1 clic dans le composeur, l’IA synthétise l’échange et pré-rédige une réponse adaptée prête à valider.',
    benefit: 'Le conseiller garde le contrôle absolu tout en répondant beaucoup plus vite et avec cohérence.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-lagoon-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
      </svg>
    ),
    badge: 'Règles & Horaires',
    title: 'Workflows & Routage',
    problem: 'Toutes les demandes ne se valent pas : urgences, demandes de devis, messages hors horaires.',
    solution: 'Moteur de règles visuel pour router selon l’intention, l’URL consultée, les heures d’ouverture ou l’absence.',
    benefit: 'Les bonnes demandes arrivent aux bons conseillers avec les bons messages automatiques.'
  },
  {
    icon: (
      <svg className="h-6 w-6 text-aurora-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
      </svg>
    ),
    badge: 'Quicktalk & Webhooks',
    title: 'Téléphonie & Webhooks',
    problem: 'Certaines situations nécessitent un appel immédiat ou l’alerte d’un système d’information externe.',
    solution: 'Bouton d’appel direct / Quicktalk sur le widget et webhooks HTTP déclenchés lors des événements clés.',
    benefit: 'Connexion directe avec votre standard téléphonique et vos outils internes.'
  }
];

const FAQS = [
  {
    q: 'Comment Luminae s’intègre-t-il sur mon site web ou ma boutique ?',
    a: 'En quelques minutes : il vous suffit d’insérer une balise <script> dans votre code HTML ou le thème de votre site (Shopify, WordPress/WooCommerce, Webflow, Wix ou application sur mesure). Le widget se charge de manière asynchrone sans ralentir votre site.'
  },
  {
    q: 'D’où proviennent les réponses fournies par l’assistant IA ?',
    a: 'L’assistant puise ses connaissances exclusivement dans votre base documentaire interne (articles rédigés, FAQ, import de fichiers texte comme Markdown, CSV ou JSON indexés par embeddings vectoriels). S’il ne dispose pas de l’information nécessaire dans votre base, il indique qu’il ne sait pas et propose de transmettre l’échange à un conseiller.'
  },
  {
    q: 'Comment s’organise la transition entre le bot et mes conseillers ?',
    a: 'Dès que le visiteur clique sur « Parler à un humain », qu’une question sans source est identifiée ou qu’une règle de workflow se déclenche, la conversation passe en statut d’attente dans l’Inbox. Vos conseillers reçoivent une alerte visuelle et sonore, consultent l’historique et peuvent utiliser le Copilot pour pré-rédiger leur réponse.'
  },
  {
    q: 'Où sont hébergées mes données et les modèles d’IA ?',
    a: 'Les modèles de langage et d’embeddings sont fournis par Mistral AI (société française, Paris) et traités en Union Européenne. Les fonctions applicatives s’exécutent sur la région Paris (cdg1) de Vercel et la base de données PostgreSQL est hébergée sur la région UE de Supabase. Vos données d’entreprise ne sont pas utilisées pour l’entraînement public de modèles tiers.'
  },
  {
    q: 'Quelles sont les options de téléphonie et d’appel ?',
    a: 'Luminae intègre un module de téléphonie permettant d’afficher un bouton d’appel ou un lien vers votre standard (ex: Quicktalk / Ringover ou votre numéro d’assistance). Vos conseillers ont également accès à des raccourcis d’appel en un clic lorsqu’un numéro est renseigné par le visiteur.'
  }
];

const WORKFLOW_EXAMPLES = [
  {
    step: '1. Déclencheur',
    badge: 'Quand',
    title: 'Intention ou Message',
    description: 'Un visiteur consulte la page /tarifs ou pose une question sur un devis spécifique.'
  },
  {
    step: '2. Traitement',
    badge: 'Luminae fait',
    title: 'Analyse & Recherche',
    description: 'L’IA vérifie les articles RAG correspondants, applique un tag « Lead Commercial » et notifie l’équipe.'
  },
  {
    step: '3. Action',
    badge: 'Puis',
    title: 'Routage ou Relais',
    description: 'Envoi d’une réponse contextuelle adaptée, ou transfert immédiat vers un conseiller en ligne.'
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
                Support Client & IA
              </span>
            </div>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-3">
            <a
              href="#demonstration"
              className="hidden md:inline rounded-xl px-3 py-1.5 text-xs font-medium text-mist-300 hover:text-white transition"
            >
              Fonctionnement
            </a>
            <a
              href="#plateforme"
              className="hidden md:inline rounded-xl px-3 py-1.5 text-xs font-medium text-mist-300 hover:text-white transition"
            >
              Fonctionnalités
            </a>
            <a
              href="#securite"
              className="hidden md:inline rounded-xl px-3 py-1.5 text-xs font-medium text-mist-300 hover:text-white transition"
            >
              Données & RGPD
            </a>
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
        {/* Badge de positionnement factuel */}
        <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3.5 py-1.5 text-[11px] sm:text-xs font-medium text-aurora-300 shadow-glow-sm">
          <span className="text-sm shrink-0">✨</span>
          <span className="truncate">Plateforme de Support Client · Chatbot IA, Base RAG & Inbox Conseillers</span>
        </div>

        {/* Titre clair et sans abstraction */}
        <h1 className="mt-6 font-display text-3xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-6xl leading-tight">
          Le support client IA qui connaît votre entreprise.
        </h1>

        {/* Sous-titre expliquant le bénéfice concret */}
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-mist-300 sm:mt-6 sm:text-base md:text-lg">
          Luminae répond automatiquement à vos clients à partir de vos propres connaissances, puis passe la main à vos équipes quand une intervention humaine est nécessaire.
        </p>

        {/* Piliers concrets et vérifiables */}
        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4 max-w-3xl mx-auto">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-base sm:text-lg font-bold text-aurora-300">Réponses sourcées</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Ancrées dans votre base (RAG)</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-base sm:text-lg font-bold text-lagoon-300">Relais humain direct</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Transmission avec historique</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-base sm:text-lg font-bold text-sun-300">Copilot conseiller</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Aide à la réponse en 1 clic</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 backdrop-blur-sm">
            <p className="font-display text-base sm:text-lg font-bold text-white">Données dans l’UE</p>
            <p className="mt-0.5 text-[11px] text-mist-400">Mistral AI Paris & hébergement UE</p>
          </div>
        </div>

        {/* Boutons d'action clairs et unifiés */}
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
          <Link
            href="/widget"
            className="flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-lagoon-600 px-6 py-3.5 text-sm font-semibold text-white shadow-glow transition hover:bg-lagoon-500"
          >
            <BotOrb size={20} glow={false} />
            <span>Tester Luminae</span>
          </Link>
          <a
            href="#demonstration"
            className="flex w-full sm:w-auto items-center justify-center rounded-xl border border-white/20 bg-white/5 px-6 py-3.5 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/10 hover:border-white/30"
          >
            <span>Voir comment ça fonctionne</span>
          </a>
        </div>

        {/* ── Mockup Démonstrateur Interactif : Le Parcours Complet ─────────────────── */}
        <div
          id="demonstration"
          className="relative mx-auto mt-14 max-w-4xl rounded-2xl border border-white/15 bg-ink-900/90 p-4 sm:p-6 shadow-card-dark backdrop-blur-2xl text-left scroll-mt-24"
        >
          {/* Barre de navigation du parcours */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <div className="h-2.5 w-2.5 rounded-full bg-coral-500/80" />
                <div className="h-2.5 w-2.5 rounded-full bg-sun-500/80" />
                <div className="h-2.5 w-2.5 rounded-full bg-lagoon-500/80" />
                <span className="ml-1 text-xs font-mono text-mist-400">parcours-conversationnel</span>
              </div>
              <p className="mt-1 text-xs text-mist-400">
                Parcours client : Question → Recherche RAG → Relais Conseiller → Aide Copilot
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 p-1 text-xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveStep('bot')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition shrink-0 ${
                  activeStep === 'bot' ? 'bg-aurora-500/20 text-aurora-300 font-bold' : 'text-mist-400 hover:text-white'
                }`}
              >
                1. Réponse IA (RAG)
              </button>
              <button
                type="button"
                onClick={() => setActiveStep('human')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition shrink-0 ${
                  activeStep === 'human' ? 'bg-lagoon-500/20 text-lagoon-300 font-bold' : 'text-mist-400 hover:text-white'
                }`}
              >
                2. Relais Humain
              </button>
              <button
                type="button"
                onClick={() => setActiveStep('copilot')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition shrink-0 ${
                  activeStep === 'copilot' ? 'bg-sun-500/20 text-sun-300 font-bold' : 'text-mist-400 hover:text-white'
                }`}
              >
                3. Copilot Conseiller
              </button>
            </div>
          </div>

          {/* Corps de la démo */}
          <div className="mt-5 space-y-3">
            {activeStep === 'bot' && (
              <div className="space-y-3 animate-fade-in">
                <div className="flex justify-end">
                  <div className="max-w-md rounded-2xl rounded-br-sm bg-lagoon-600 px-3.5 py-2 text-xs text-white leading-relaxed">
                    Bonjour, quel est le délai pour retourner un article et comment obtenir un bon de retour ?
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <div className="mt-0.5 shrink-0">
                    <BotOrb size={26} glow />
                  </div>
                  <div className="max-w-lg rounded-2xl rounded-bl-sm border border-aurora-400/40 bg-white/10 p-3.5 text-xs text-mist-100 backdrop-blur-md leading-relaxed">
                    <p className="font-semibold text-aurora-300 mb-1">⚡ Lumi (Assistant Luminae) :</p>
                    <p>
                      Vous disposez de 14 jours à compter de la réception de votre colis pour demander un retour. Les frais de retour sont pris en charge pour les échanges, et un bon d’expédition prépayé vous est transmis dès validation de votre demande.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-aurora-300">
                      <span className="rounded-md bg-aurora-500/20 px-2 py-0.5 font-medium border border-aurora-400/30">
                        📖 Source : Politique de retours et remboursements
                      </span>
                      <span className="text-mist-400">· Réponse basée sur vos documents</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeStep === 'human' && (
              <div className="space-y-3 animate-fade-in">
                <div className="flex justify-center">
                  <span className="rounded-full border border-lagoon-400/30 bg-lagoon-500/10 px-3 py-1 text-[10.5px] font-medium text-lagoon-300 text-center">
                    ⚡ Demande spécifique détectée · Transmission automatique à l’équipe de conseillers
                  </span>
                </div>
                <div className="flex justify-end">
                  <div className="max-w-md rounded-2xl rounded-br-sm bg-lagoon-600 px-3.5 py-2 text-xs text-white leading-relaxed">
                    Mon colis est arrivé avec un emballage endommagé et je n’arrive pas à joindre les photos.
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-lagoon-600 text-xs font-bold text-white shadow-sm">
                    LM
                  </div>
                  <div className="max-w-md rounded-2xl rounded-bl-sm border border-white/10 bg-white/5 p-3.5 text-xs text-mist-100 leading-relaxed">
                    <p className="font-semibold text-lagoon-300 mb-1">Conseiller humain :</p>
                    Bonjour ! Je prends le relais de l’assistant. J’ai sous les yeux l’historique de votre échange et la référence de votre session. Vous pouvez déposer vos photos directement dans cette conversation ou me donner votre numéro si vous préférez un appel rapide.
                  </div>
                </div>
              </div>
            )}

            {activeStep === 'copilot' && (
              <div className="space-y-3 animate-fade-in">
                <div className="rounded-xl border border-sun-500/30 bg-sun-500/10 p-3.5 text-xs text-sun-100">
                  <div className="flex items-center justify-between font-bold text-sun-300 mb-1.5">
                    <div className="flex items-center gap-1.5">
                      <span>✨ Suggestion Copilot IA (Générée d’après l’historique et la base RAG) :</span>
                    </div>
                    <span className="text-[10px] font-mono text-sun-300 uppercase">Espace Conseiller</span>
                  </div>
                  <p className="leading-relaxed text-mist-100 bg-black/20 p-2.5 rounded-lg border border-white/5">
                    « Bonjour, je suis désolé pour ce désagrément. Pour les colis endommagés, nous ouvrons immédiatement un dossier auprès du transporteur. Avez-vous la possibilité de m’indiquer votre numéro de commande pour que j’édite votre bon de réexpédition ? »
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <span className="rounded-lg bg-sun-500/20 px-3 py-1 text-[11px] font-semibold text-sun-300 flex items-center gap-1.5 border border-sun-300/30">
                      <span>✓ Prêt à insérer dans l’éditeur du conseiller</span>
                    </span>
                    <span className="text-[10.5px] text-mist-400">Le conseiller garde la validation finale avant l’envoi.</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── Section « Une IA qui connaît votre entreprise » ──────────────────── */}
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10">
        <div className="grid gap-10 md:grid-cols-2 items-center">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3 py-1 text-xs font-semibold text-aurora-300 mb-4">
              <span>📚</span>
              <span>Ancrage Documentaire RAG</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white leading-tight">
              Une IA qui connaît vos contenus, pas une IA qui invente.
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-mist-300">
              Luminae ne répond pas au hasard. Elle s’appuie sur les contenus que vous lui fournissez : FAQ, documentation, procédures, conditions générales, guides ou fiches produits.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-mist-300">
              Grâce à la recherche vectorielle (RAG), chaque question est rapprochée de vos articles pertinents avant la génération de la réponse. Si l’information n’existe pas dans vos documents, l’assistant le signale poliment et propose de transmettre la conversation à votre équipe.
            </p>

            <ul className="mt-6 space-y-2.5 text-xs text-mist-200">
              <li className="flex items-center gap-2">
                <span className="text-aurora-400 font-bold">✓</span>
                <span>Import direct de vos documents texte (Markdown, CSV, JSON, FAQ)</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="text-aurora-400 font-bold">✓</span>
                <span>Indexation vectorielle européenne avec les modèles Mistral AI</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="text-aurora-400 font-bold">✓</span>
                <span>Citation transparente des sources d’articles sous chaque réponse</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="text-aurora-400 font-bold">✓</span>
                <span>Consignes de marque et règles de politesse personnalisables</span>
              </li>
            </ul>
          </div>

          <div className="rounded-2xl border border-white/15 bg-white/5 p-5 sm:p-6 backdrop-blur-md shadow-card-dark">
            <div className="text-xs font-mono text-mist-400 pb-3 border-b border-white/10 flex items-center justify-between">
              <span>recherche-rag-en-direct</span>
              <span className="text-aurora-400">Similarité &gt; Seuil</span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs">
                <span className="text-[10px] uppercase font-bold text-mist-400 block mb-1">Requête visiteur</span>
                <p className="text-white font-medium">« Quelles sont les options de livraison vers la Belgique ? »</p>
              </div>

              <div className="rounded-xl border border-aurora-400/30 bg-aurora-500/10 p-3 text-xs text-aurora-300">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10.5px] font-bold text-aurora-300">Article retrouvé dans votre base</span>
                  <span className="text-[10px] font-mono text-aurora-400">Score 0.88</span>
                </div>
                <p className="text-white font-semibold">Livraison internationale et délais</p>
                <p className="mt-1 text-mist-300 text-[11px] leading-relaxed">
                  « La livraison en Belgique et en Suisse est opérée via Colissimo Expert sous 48h à 72h ouvrées au tarif fixe de 6,90 €. »
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-black/20 p-3 text-xs text-mist-300">
                <span className="text-[10px] uppercase font-bold text-lagoon-400 block mb-1">Réponse générée</span>
                <p className="text-mist-100">
                  L’assistant formule la réponse exacte à partir de cet extrait et affiche la source pour vérification immédiate.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Section « IA + Humain » ─────────────────────────────────────────── */}
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-lagoon-500/30 bg-lagoon-500/10 px-3 py-1 text-xs font-semibold text-lagoon-300 mb-3">
            <span>🤝</span>
            <span>Collaboration IA & Conseillers</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            L’automatisation ne remplace pas votre équipe.
          </h2>
          <p className="mt-3 text-sm text-mist-300 leading-relaxed">
            Elle lui permet de se concentrer sur les conversations qui comptent. L’IA traite les demandes courantes, vos conseillers gèrent les cas à forte valeur ajoutée.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="rounded-md bg-aurora-500/20 px-2 py-0.5 text-xs font-bold text-aurora-300">Étape 1</span>
                <span className="text-xs text-mist-400">Instantané</span>
              </div>
              <h3 className="font-display text-base font-bold text-white">L’IA répond aux questions simples</h3>
              <p className="mt-2 text-xs leading-relaxed text-mist-300">
                Horaires, conditions de livraison, démarches courantes, questions documentées : l’assistant fournit une réponse immédiate 24h/24 sans faire patienter le client.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-lagoon-400/30 bg-lagoon-500/10 p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="rounded-md bg-lagoon-500/20 px-2 py-0.5 text-xs font-bold text-lagoon-300">Étape 2</span>
                <span className="text-xs text-lagoon-300">Sans friction</span>
              </div>
              <h3 className="font-display text-base font-bold text-white">Le conseiller reprend la main</h3>
              <p className="mt-2 text-xs leading-relaxed text-mist-200">
                Demande de devis, mécontentement, problème technique ou demande explicite d’humain : la conversation passe dans l’Inbox avec tout l’historique préservé.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-sun-300/40 bg-sun-500/10 p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <span className="rounded-md bg-sun-500/20 px-2 py-0.5 text-xs font-bold text-sun-300">Étape 3</span>
                <span className="text-xs text-sun-300">Productivité</span>
              </div>
              <h3 className="font-display text-base font-bold text-white">Le Copilot assiste le conseiller</h3>
              <p className="mt-2 text-xs leading-relaxed text-mist-200">
                Dans le composeur, le conseiller peut solliciter le Copilot pour synthétiser l’échange et proposer un brouillon de réponse argumenté en 1 clic.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── Section « Tout le support au même endroit » ──────────────────────── */}
      <section id="plateforme" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10 scroll-mt-20">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Tout votre support client réuni dans une seule plateforme
          </h2>
          <p className="mt-3 text-sm text-mist-300">
            Fini la dispersion entre chatbot tiers, boîte mail partagée et base de connaissances isolée.
          </p>
        </div>

        <div className="grid gap-5 sm:gap-6 md:grid-cols-2 lg:grid-cols-3">
          {PLATFORM_PILLARS.map((p) => (
            <div
              key={p.title}
              className="rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-6 backdrop-blur-sm transition duration-200 hover:border-aurora-500/40 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 border border-white/10">
                    {p.icon}
                  </div>
                  <span className="rounded-full bg-white/5 px-2.5 py-0.5 text-[10.5px] font-semibold text-aurora-300 border border-white/10">
                    {p.badge}
                  </span>
                </div>
                <h3 className="mt-4 font-display text-base font-bold text-white">{p.title}</h3>
                <p className="mt-2 text-xs text-mist-400 italic">Constat : {p.problem}</p>
                <p className="mt-2 text-xs leading-relaxed text-mist-200">{p.solution}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-white/5 text-[11px] font-semibold text-lagoon-300">
                → {p.benefit}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Section Workflows & Automatisations ───────────────────────────────── */}
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3 py-1 text-xs font-semibold text-aurora-300 mb-3">
            <span>⚡</span>
            <span>Moteur d’Automatisations</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Automatisez le routage de vos conversations selon vos règles
          </h2>
          <p className="mt-3 text-sm text-mist-300">
            Configurez des déclencheurs visuels pour qualifier, tagger, envoyer des messages d’attente ou transférer aux conseillers selon vos besoins métiers.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {WORKFLOW_EXAMPLES.map((wf) => (
            <div key={wf.step} className="rounded-2xl border border-white/10 bg-white/5 p-5 relative">
              <span className="text-[10px] font-mono text-aurora-400 font-bold uppercase tracking-wider block mb-1">
                {wf.step}
              </span>
              <span className="inline-block rounded bg-white/10 px-2 py-0.5 text-[11px] font-bold text-white mb-2">
                {wf.badge}
              </span>
              <h3 className="font-display text-sm font-bold text-white">{wf.title}</h3>
              <p className="mt-2 text-xs leading-relaxed text-mist-300">{wf.description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Section Comparaison avec le support traditionnel ─────────────────── */}
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Pourquoi ajouter une couche IA à votre support ?
          </h2>
          <p className="mt-3 text-sm text-mist-300">
            Une comparaison factuelle des méthodes de travail au quotidien.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
            <h3 className="font-display text-base font-bold text-coral-300 flex items-center gap-2">
              <span>✕</span> Support traditionnel non assisté
            </h3>
            <ul className="mt-4 space-y-3 text-xs text-mist-300">
              <li className="flex items-start gap-2">
                <span className="text-coral-500 mt-0.5">•</span>
                <span>Réponses répétitives rédigées manuellement des dizaines de fois par jour.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-coral-500 mt-0.5">•</span>
                <span>File d’attente qui s’accumule le soir, les week-ends ou pendant les pics de trafic.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-coral-500 mt-0.5">•</span>
                <span>Recherche manuelle d’informations éparpillées dans divers documents ou wikis.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-coral-500 mt-0.5">•</span>
                <span>Outils morcelés : widget client, gestionnaire de tickets et documentation séparés.</span>
              </li>
            </ul>
          </div>

          <div className="rounded-2xl border border-lagoon-400/40 bg-lagoon-500/10 p-6">
            <h3 className="font-display text-base font-bold text-lagoon-300 flex items-center gap-2">
              <span>✓</span> Support avec Luminae
            </h3>
            <ul className="mt-4 space-y-3 text-xs text-mist-100">
              <li className="flex items-start gap-2">
                <span className="text-lagoon-400 mt-0.5">•</span>
                <span>Prise en charge instantanée des questions documentées via le bot RAG.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-lagoon-400 mt-0.5">•</span>
                <span>Relais naturel vers vos équipes humaines dès qu’une situation le demande.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-lagoon-400 mt-0.5">•</span>
                <span>Le Copilot suggère une réponse personnalisée basée sur vos sources en 1 clic.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-lagoon-400 mt-0.5">•</span>
                <span>Plateforme unifiée : widget, RAG, boîte de réception, téléphonie et workflows.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* ── Section Sécurité & Données Factuelle ──────────────────────────────── */}
      <section id="securite" className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10 scroll-mt-20">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3 py-1 text-xs font-semibold text-aurora-300 mb-3">
            <span>🔒</span>
            <span>Architecture & Protection des Données</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Vos données méritent mieux qu’une promesse marketing.
          </h2>
          <p className="mt-3 text-sm text-mist-300">
            Une présentation transparente et vérifiable de notre architecture technique et de nos sous-traitants.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <span className="text-xl mb-2 block">🇫🇷</span>
            <h3 className="font-display text-sm font-bold text-white">IA Européenne (Mistral AI)</h3>
            <p className="mt-1.5 text-xs text-mist-300 leading-relaxed">
              Modèles de chat (mistral-small) et d’embeddings (mistral-embed) fournis par la société française Mistral AI (Paris). Traitement des données en Union Européenne. Vos échanges ne sont jamais utilisés pour ré-entraîner des modèles publics tiers.
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <span className="text-xl mb-2 block">🇪🇺</span>
            <h3 className="font-display text-sm font-bold text-white">Données hébergées en UE</h3>
            <p className="mt-1.5 text-xs text-mist-300 leading-relaxed">
              Base de données PostgreSQL et extensions vectorielles hébergées au sein de l’Union Européenne (Supabase EU). Fonctions applicatives déployées sur la région Paris (cdg1).
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <span className="text-xl mb-2 block">⚖️</span>
            <h3 className="font-display text-sm font-bold text-white">Conçu pour le RGPD</h3>
            <p className="mt-1.5 text-xs text-mist-300 leading-relaxed">
              Droit à l’effacement actionnable directement par le visiteur dans le widget (demande d’effacement immédiate). Purge automatique planifiée des conversations résolues après 12 mois.
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <span className="text-xl mb-2 block">🛡️</span>
            <h3 className="font-display text-sm font-bold text-white">Zéro traceur publicitaire</h3>
            <p className="mt-1.5 text-xs text-mist-300 leading-relaxed">
              Aucun cookie tiers commercial ou publicitaire n’est déposé sur les navigateurs de vos visiteurs. Seuls les jetons techniques nécessaires au fonctionnement de la session de chat sont stockés localement.
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <span className="text-xl mb-2 block">🔐</span>
            <h3 className="font-display text-sm font-bold text-white">Contrôles de sécurité stricts</h3>
            <p className="mt-1.5 text-xs text-mist-300 leading-relaxed">
              Protection contre les injections de prompt (délimiteurs de données), assainissement rigoureux des contenus HTML/SVG, vérification des signatures de fichiers uploadés et protection réseau anti-SSRF.
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
            <span className="text-xl mb-2 block">📄</span>
            <h3 className="font-display text-sm font-bold text-white">Transparence documentaire</h3>
            <p className="mt-1.5 text-xs text-mist-300 leading-relaxed">
              Consultez nos engagements détaillés dans notre politique de confidentialité et nos mentions légales pour vos démarches de conformité interne.
            </p>
            <div className="mt-3 flex gap-3 text-xs">
              <Link href="/confidentialite" className="text-aurora-300 underline underline-offset-2">
                Confidentialité &rarr;
              </Link>
              <Link href="/mentions-legales" className="text-aurora-300 underline underline-offset-2">
                Mentions légales &rarr;
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ── Intégration en 1 ligne ───────────────────────────────────────────── */}
      <section className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-18 text-center border-t border-white/10">
        <div className="rounded-2xl sm:rounded-3xl border border-white/15 bg-gradient-to-b from-white/10 to-white/5 p-5 sm:p-8 shadow-card-dark backdrop-blur-xl">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3 py-1 text-xs font-semibold text-aurora-300 mb-3">
            <span>⚡</span>
            <span>Intégration Express</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
            Installez Luminae sur votre site en quelques minutes
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-mist-300 max-w-xl mx-auto">
            Une seule ligne de script suffit pour afficher le widget conversationnel sur votre boutique ou votre application.
          </p>

          <div className="relative mx-auto mt-6 max-w-xl text-left">
            <div className="flex items-center justify-between rounded-t-xl border border-b-0 border-white/10 bg-ink-950/80 px-3.5 py-2">
              <span className="text-[11px] font-mono text-mist-400">Balise d’intégration HTML</span>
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

          <p className="mt-4 text-[11px] text-mist-400">
            Compatible avec Shopify, WordPress / WooCommerce, Webflow, Wix ou tout site sur-mesure.
          </p>
        </div>
      </section>

      {/* ── Section Preuves & Retours d’Expérience (Structure prête) ─────────── */}
      <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20 border-t border-white/10 text-center">
        <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
          Conçu pour les équipes qui privilégient la qualité de relation
        </h2>
        <p className="mt-2 text-xs sm:text-sm text-mist-300 max-w-xl mx-auto">
          Découvrez comment les boutiques en ligne et services clients organisent leur support quotidien avec Luminae.
        </p>

        <div className="mt-8 grid gap-4 sm:grid-cols-3 max-w-4xl mx-auto text-left">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-sm">
            <span className="text-xs font-semibold text-aurora-300">E-commerce & Boutiques</span>
            <p className="mt-2 text-xs text-mist-200 leading-relaxed">
              « Permet de répondre instantanément sur les délais d’expédition et retours, tout en permettant au service client de reprendre les réclamations complexes. »
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-sm">
            <span className="text-xs font-semibold text-lagoon-300">SaaS & Applications</span>
            <p className="mt-2 text-xs text-mist-200 leading-relaxed">
              « L’ancrage direct sur notre documentation technique évite les réponses approximatives et guide les utilisateurs vers les bons tutoriels. »
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 backdrop-blur-sm">
            <span className="text-xs font-semibold text-sun-300">Services & Conseil</span>
            <p className="mt-2 text-xs text-mist-200 leading-relaxed">
              « Le Copilot aide nos conseillers à pré-remplir les éléments contractuels sans ressaisie, tout en garantissant un contrôle humain avant chaque envoi. »
            </p>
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

      {/* ── Call To Action Final Cohérent ────────────────────────────────────── */}
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20 text-center border-t border-white/10">
        <div className="rounded-3xl border border-aurora-500/30 bg-gradient-to-b from-aurora-500/10 to-transparent p-6 sm:p-10 backdrop-blur-md">
          <BotOrb size={44} glow />
          <h2 className="mt-4 font-display text-2xl sm:text-3xl font-extrabold text-white">
            Prêt à transformer votre support client ?
          </h2>
          <p className="mx-auto mt-2.5 max-w-xl text-xs sm:text-sm text-mist-200">
            Testez l’assistant conversationnel en direct ou accédez à l’espace conseiller pour découvrir la boîte de réception collaborative et le Copilot.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              href="/widget"
              className="w-full sm:w-auto rounded-xl bg-lagoon-600 px-6 py-3.5 text-xs sm:text-sm font-semibold text-white shadow-glow transition hover:bg-lagoon-500"
            >
              Tester Luminae
            </Link>
            <Link
              href="/login"
              className="w-full sm:w-auto rounded-xl border border-white/20 bg-white/5 px-6 py-3.5 text-xs sm:text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/10"
            >
              Accéder à l’Espace Conseillers &rarr;
            </Link>
          </div>
        </div>
      </section>

      {/* ── Pied de page Légal & Données ─────────────────────────────────────── */}
      <footer className="border-t border-white/10 py-10 px-4 text-center text-xs text-mist-400 bg-ink-950/60">
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-4 mb-6">
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">✨ Modèles Mistral AI (Paris)</span>
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">🇪🇺 Données hébergées dans l’UE</span>
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">⚖️ Conçu pour le RGPD</span>
          <span className="rounded-md bg-white/5 px-2.5 py-1 text-[11px]">🔒 Zéro traceur publicitaire</span>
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
          &copy; {new Date().getFullYear()} Luminae · Plateforme de support client augmentée par l’intelligence artificielle.
        </p>
      </footer>
    </main>
  );
}
