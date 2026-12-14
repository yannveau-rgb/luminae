import Link from 'next/link';
import { BotOrb } from '@/components/widget/parts';
import { Icon } from '@/components/icons';

export const metadata = {
  title: 'Politique de Confidentialité & RGPD — Luminae',
  description: 'Engagement de confidentialité, conformité RGPD et politique de protection des données personnelles de Luminae.'
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen aurora-dark-bg text-white selection:bg-aurora-500/30 selection:text-white">
      <header className="sticky top-0 z-40 border-b border-white/10 backdrop-blur-xl bg-ink-950/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6 sm:py-4">
          <Link href="/aide" className="flex items-center gap-2 sm:gap-3">
            <BotOrb size={28} glow />
            <span className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">Luminae</span>
          </Link>

          <Link
            href="/aide"
            className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
          >
            &larr; Centre d&apos;aide
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="inline-flex items-center gap-2 rounded-full border border-aurora-500/30 bg-aurora-500/10 px-3.5 py-1 text-xs font-medium text-aurora-300 mb-6">
          <Icon name="shield" className="h-3.5 w-3.5" />
          <span>Protection des Données & Conformité RGPD</span>
        </div>

        <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
          Politique de Confidentialité & Protection des Données
        </h1>
        <p className="mt-3 text-sm text-mist-300">
          Dernière mise à jour : 17 août 2026 · Conforme au Règlement Général sur la Protection des Données (RGPD) n° 2016/679 et à la loi Informatique et Libertés.
        </p>

        <div className="mt-10 space-y-8 text-sm leading-relaxed text-mist-200">
          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">1. Principes Fondamentaux, Hébergement &amp; Sous-traitants</h2>
            <p>
              Luminae est conçue selon le principe de <strong>Privacy by Design</strong> (protection des données dès la conception). Par défaut, la base de données PostgreSQL / Stockage (<strong>Supabase</strong>, région Union Européenne) et le moteur d&apos;intelligence artificielle (<strong>Mistral AI</strong>, Paris, France) opèrent au sein de l&apos;Union Européenne.
            </p>
            <ul className="mt-3 list-disc list-inside space-y-1.5 text-mist-300">
              <li><strong>Hébergement applicatif &amp; CDN :</strong> Vercel Inc. (points de présence UE, Clauses Contractuelles Types / Data Privacy Framework).</li>
              <li><strong>Base de données, Authentification &amp; Stockage :</strong> Supabase (Région UE — Francfort / Irlande).</li>
              <li><strong>Intelligence Artificielle (par défaut) :</strong> Mistral AI SAS (Paris, France — traitement en UE, sans ré-entraînement sur vos données). Si l&apos;organisation cliente active volontairement un fournisseur tiers en mode BYOK (OpenAI, Anthropic Claude, Google Gemini ou point de terminaison compatible), les requêtes d&apos;inférence et de transcription vocale sont transmises au fournisseur sélectionné sous la responsabilité et le contrat DPA de l&apos;organisation.</li>
              <li><strong>Continuité par e-mail &amp; Transcriptions :</strong> Resend (envoi des notifications de réponse et transcriptions lorsque le visiteur a communiqué son adresse e-mail).</li>
              <li><strong>Alertes équipe (si activées par l&apos;organisation) :</strong> Webhooks sortants (Slack / Discord / CRM) lors d&apos;une demande d&apos;escalade vers un conseiller humain.</li>
            </ul>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">2. Données Traitées &amp; Finalités</h2>
            <p>Dans le cadre du fonctionnement du widget d&apos;assistance et de la boîte de réception support :</p>
            <ul className="mt-2 list-disc list-inside space-y-1.5 text-mist-300">
              <li><strong>Contenu des échanges et pièces jointes :</strong> Messages écrits, fichiers joints et, lorsque vous utilisez le bouton microphone, enregistrements de dictée vocale transcrits en texte afin de répondre à votre demande.</li>
              <li><strong>Coordonnées communiquées :</strong> Nom, adresse e-mail, téléphone, société ou numéro de dossier saisis dans le formulaire pré-chat ou communiqués dans le fil de discussion afin d&apos;assurer le suivi et la continuité par e-mail.</li>
              <li><strong>Contexte technique &amp; Diagnostic :</strong> Système d&apos;exploitation, navigateur, type d&apos;appareil, page consultée et, uniquement lorsque vous cliquez sur <em>« Partager un diagnostic technique »</em> ou acceptez une session de co-navigation / d&apos;appel WebRTC (établissant une connexion pair-à-pair via les serveurs STUN publics Google / Cloudflare), les métriques techniques nécessaires au dépannage.</li>
              <li><strong>Protection anti-abus :</strong> Limitation de débit avec masquage automatique du dernier octet de l&apos;adresse IP.</li>
            </ul>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">3. Transparence sur l&apos;Intelligence Artificielle (Règlement UE AI Act)</h2>
            <p>
              Conformément à l&apos;article 50 du Règlement européen sur l&apos;Intelligence Artificielle (AI Act), l&apos;en-tête et les messages du widget indiquent clairement lorsque votre interlocuteur est l&apos;assistant IA automatisé (<strong>Lumi</strong>) ou un conseiller humain. Un filtre optionnel de masquage des données sensibles (e-mail, téléphone, IBAN, carte bancaire, NIR) peut être activé avant tout appel au modèle de langage.
            </p>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">4. Durée de Conservation & Purge Automatique</h2>
            <p>
              Les conversations résolues sont conservées pendant une durée maximale de <strong>12 mois</strong> à des fins de suivi de la qualité de service, après quoi elles sont automatiquement et définitivement purgées de la base de données.
            </p>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">5. Droit à l&apos;Oubli & Demande d&apos;Effacement Supervisée</h2>
            <p>
              Conformément à l&apos;article 17 du RGPD, chaque visiteur dispose du droit de demander l&apos;effacement ou l&apos;anonymisation de ses données personnelles. Cette demande peut être transmise directement depuis le pied du widget conversationnel via le bouton <em>« Demander l&apos;effacement de mes données »</em>, ou par e-mail à notre équipe support. Chaque demande est enregistrée et traitée dans les meilleurs délais par un administrateur habilité.
            </p>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">6. Cookies & Traceurs</h2>
            <p>
              Luminae <strong>n&apos;utilise aucun cookie tiers publicitaire ni traceur commercial</strong>. Seuls les identifiants techniques strictement nécessaires à la continuité de la session de chat (stockage local du token de conversation) sont utilisés, exemptés de consentement préalable conformément aux recommandations de la CNIL.
            </p>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <h2 className="text-base font-bold text-white mb-2">7. Contact & Délégué à la Protection des Données (DPO)</h2>
            <p>
              Pour toute question relative à vos données personnelles ou pour exercer vos droits (accès, rectification, portabilité), vous pouvez contacter notre équipe à : <a href="mailto:privacy@luminae.app" className="text-aurora-300 underline underline-offset-2">privacy@luminae.app</a>.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
