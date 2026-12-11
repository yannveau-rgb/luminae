import Link from 'next/link';
import { Icon, type IconName } from '@/components/icons';

export const dynamic = 'force-static';

const SECTIONS: Array<{ icon: IconName; title: string; items: string[] }> = [
  {
    icon: 'message',
    title: 'Boîte de réception & Conseillers',
    items: [
      'Filtrez les conversations par état (Toutes, À moi, En attente, Bot, En pause) et par profil (Candidats, Intervenants, Gestionnaires).',
      'Statut 1-clic En ligne / Hors ligne en bas de la barre latérale : passer Hors ligne stoppe l’attribution automatique des tickets et coupe vos notifications (configurable dans Mon profil).',
      'Cliquez sur votre nom/avatar en bas du menu pour modifier votre nom affiché, changer votre mot de passe et régler vos préférences de notifications individuelles.',
      'Continuité e-mail automatique : si le correspondant communique son e-mail (ou s’il est transmis automatiquement) et quitte la page, la réponse du conseiller lui est envoyée par e-mail.'
    ]
  },
  {
    icon: 'monitor',
    title: 'Assistance technique en direct (Audio, Écran, Co-écran & Diagnostics)',
    items: [
      'Partage d’écran sans appel audio : cliquez sur « Partage écran » dans une conversation pour voir le vrai écran du correspondant en direct, sans avoir besoin d’activer le micro.',
      'Appel audio WebRTC + partage d’écran à la demande : directement dans le navigateur, sans logiciel à installer.',
      'Co-écran (Miroir de page) : faites défiler la page du correspondant à la molette ou via les boutons Haut/Bas, dessinez sur sa page, pré-remplissez un champ ou cliquez sur les boutons non-sensibles.',
      'Test Micro & Caméra et Test de débit internet : lancés en 1 clic côté correspondant, avec rapport visuel clair (jauges Mbps/Ping et statuts micro/caméra) reçu immédiatement dans le fil.',
      'Assistance rapide Windows : ouvre directement l’outil natif Windows (ou via Ctrl + Win + Q) avec votre code à 6 chiffres.'
    ]
  },
  {
    icon: 'bot',
    title: 'Studio Lumi : Profils, Règles contextuelles & Moteur IA',
    items: [
      'Un seul écran par profil (Visiteur, Candidat, Intervenant, Gestionnaire) pour définir : réponse IA ou transfert direct, ton, consignes métier et base de connaissances cloisonnée.',
      'Règles contextuelles « SI… ALORS… » : combinez OS (Windows/macOS/iOS/Android), Navigateur (Chrome/Safari/Firefox/Edge), Appareil (PC/Mobile), URL de la page, Données personnalisées (statut_examen, etablissement…) et mots-clés.',
      'Collecte automatique d’informations : cochez les infos à demander (E-mail, Nom, Téléphone, N° de dossier…) ; Lumi les extrait automatiquement pour remplir le panneau Contexte à droite.',
      'Testeur en direct toujours visible à droite + Vérification instantanée & conseils Mistral sur les règles mal paramétrées.',
      'Moteur IA au choix (BYOK) : conservez Mistral AI ou désactivez-le complètement pour brancher votre propre clé API (OpenAI, Claude, Google Gemini, OpenRouter, Groq, DeepSeek… ou mode 0 IA).'
    ]
  },
  {
    icon: 'phone',
    title: 'Hotline téléphonique, Statistiques & App Mobile (PWA)',
    items: [
      'Connecteur Hotline existante (Admin → Intégrations & Hotline) : branchez Ringover, Quicktalk, Aircall, OVH Télécom, Twilio, 3CX ou tout standard via Webhook pour suivre les appels dans Statistiques & Appels (volume, décroché, qui a répondu, durées).',
      'Personnalisation de la bulle de chat : dans Studio Lumi → Identité & Paramètres généraux, choisissez la couleur de la bulle et l’URL de votre logo personnel.',
      'Application mobile installable (PWA) : ouvrez Luminae sur Android (bouton « Installer ») ou iPhone (Safari → Partager → Sur l’écran d’accueil) pour recevoir les notifications et répondre en mobilité.'
    ]
  }
];

const CHANGELOG = [
  {
    date: 'Dernière mise à jour',
    items: [
      'Boîte e-mail entrante (Admin → Intégrations & Hotline → Boîte e-mail entrante) : recevez vos e-mails clients directement en tickets Inbox (#email) avec simulation 1-clic.',
      'Détection de collision temps réel entre agents : alerte instantanée au-dessus du composeur si un collègue est déjà en train de rédiger une réponse.',
      'Vues rapides, Mise en pause programmée (Snooze avec date/heure) & Vues personnalisées sauvegardées dans la Boîte de réception.',
      'Coach IA (Admin → Studio Lumi → Coach IA) : analyse les conversations des 30 derniers jours, rédige automatiquement les articles manquants prêts à publier en 1 clic dans la base de connaissances et suggère des règles.',
      'Annuaire CRM complet des contacts (Support client → Contacts CRM) : recherche, filtres par profil, fiche 360° éditable et historique complet des tickets.',
      'Traduction automatique bidirectionnelle (13 langues ⇄ Français) et confirmation de lecture visible uniquement côté agent (« Lu »).'
    ]
  },
  {
    date: 'Mises à jour précédentes',
    items: [
      'Préférences de notifications individuelles par conseiller (silence automatique en mode Hors ligne) + Application mobile installable (PWA iOS/Android).',
      'Navigation simplifiée de 19 à 10 entrées, statut En ligne / Hors ligne, modale Mon profil & Mot de passe, Connecteur Hotline & Statistiques d’appels.',
      'Moteur IA multi-fournisseur BYOK (Mistral, OpenAI, Claude, Gemini, API custom ou Sans IA).',
      'Studio Lumi par Profils & Contexte avec fenêtre de test live et conseils Mistral.'
    ]
  }
];

export default function GuidePage() {
  return (
    <div className="min-h-screen bg-mist-50 text-ink">
      <header className="border-b border-mist-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <p className="text-2xs font-bold uppercase tracking-wider text-lagoon-700">Documentation Luminae</p>
            <h1 className="font-display text-xl font-bold tracking-tight text-ink">
              Guide d’utilisation &amp; Nouveautés
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/inbox"
              className="rounded-xl border border-mist-300 bg-white px-3.5 py-2 text-xs font-semibold text-ink-700 hover:bg-mist-50"
            >
              ← Boîte de réception
            </Link>
            <Link
              href="/admin"
              className="rounded-xl bg-lagoon-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-lagoon-500"
            >
              Administration
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <div className="grid gap-4 md:grid-cols-2">
          {SECTIONS.map((s) => (
            <section key={s.title} className="space-y-3 rounded-2xl border border-mist-200 bg-white p-5 shadow-card">
              <h2 className="flex items-center gap-2 font-display text-sm font-bold text-ink">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600">
                  <Icon name={s.icon} className="h-4 w-4" />
                </span>
                <span>{s.title}</span>
              </h2>
              <ul className="space-y-2 text-xs leading-relaxed text-ink-600">
                {s.items.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-lagoon-500" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <section className="space-y-4 rounded-2xl border border-mist-200 bg-white p-5 shadow-card">
          <div>
            <h2 className="flex items-center gap-2 font-display text-sm font-bold text-ink">
              <Icon name="rocket" className="h-4 w-4 text-lagoon-600" />
              <span>Journal des mises à jour</span>
            </h2>
            <p className="text-xs text-ink-500">
              Alimenté automatiquement à chaque évolution de la plateforme.
            </p>
          </div>
          <div className="space-y-4">
            {CHANGELOG.map((entry) => (
              <div key={entry.date} className="rounded-xl border border-mist-200 bg-mist-50/60 p-4">
                <p className="text-xs font-bold text-lagoon-700">{entry.date}</p>
                <ul className="mt-2 space-y-1.5 text-xs text-ink-700">
                  {entry.items.map((it, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-lagoon-600" />
                      <span>{it}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
