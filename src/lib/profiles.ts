/**
 * Lumi Studio par Profils & Contexte :
 * - Modèle unifié par profil (Visiteur, Candidat, Intervenant, Gestionnaire)
 * - Règles contextuelles « SI… ALORS… » sur TOUT le contexte :
 *   • Contexte auto-détecté : OS (PC/Mac/iOS/Android), Navigateur (Chrome/Safari/Firefox/Edge),
 *     Appareil (desktop/mobile/tablet), Page consultée (URL), Langue
 *   • Données personnalisées du site hôte (ex. statut_examen, etablissement, forfait…)
 *   • Message du visiteur (mots-clés)
 * - Lint statique instantané des règles mal paramétrées ou contradictoires
 */

import type { ConversationPriority } from './types';

export type ProfileKey = 'visiteur' | 'candidat' | 'intervenant' | 'gestionnaire';

export const PROFILE_KEYS: readonly ProfileKey[] = ['visiteur', 'candidat', 'intervenant', 'gestionnaire'] as const;

export const PROFILE_META: Record<
  ProfileKey,
  { label: string; short: string; emoji: string; icon: 'globe' | 'graduation' | 'briefcase' | 'shield'; badgeClass: string; description: string }
> = {
  visiteur: {
    label: 'Visiteur',
    short: 'Visiteur',
    emoji: '',
    icon: 'globe',
    badgeClass: 'bg-mist-100 text-ink-700 border-mist-300',
    description: 'Utilisateur non connecté ou profil non identifié.'
  },
  candidat: {
    label: 'Candidat',
    short: 'Candidat',
    emoji: '',
    icon: 'graduation',
    badgeClass: 'bg-lagoon-50 text-lagoon-700 border-lagoon-200',
    description: 'Candidat en préparation ou en cours d’épreuve.'
  },
  intervenant: {
    label: 'Intervenant',
    short: 'Intervenant',
    emoji: '',
    icon: 'briefcase',
    badgeClass: 'bg-aurora-100/60 text-aurora-600 border-aurora-300/60',
    description: 'Correcteur, surveillant, jury ou formateur.'
  },
  gestionnaire: {
    label: 'Gestionnaire',
    short: 'Gestionnaire',
    emoji: '',
    icon: 'shield',
    badgeClass: 'bg-sun-50 text-sun-700 border-sun-300/70',
    description: 'Organisateur d’examen ou administrateur d’établissement.'
  }
};

export type RuleConditionField =
  | 'message'
  | 'os'
  | 'browser'
  | 'device'
  | 'page_url'
  | 'language'
  | 'custom';

export type RuleOperator = 'contains' | 'equals' | 'not_equals' | 'exists' | 'not_exists';

export const RULE_FIELD_META: Record<
  RuleConditionField,
  { label: string; placeholder: string; group: 'auto' | 'custom' | 'message' }
> = {
  message: { label: 'Message du visiteur', placeholder: 'micro, caméra, webcam, son', group: 'message' },
  os: { label: 'Système (PC / Mac / Mobile)', placeholder: 'macOS, Windows, iOS, Android', group: 'auto' },
  browser: { label: 'Navigateur', placeholder: 'Safari, Chrome, Firefox, Edge', group: 'auto' },
  device: { label: 'Type d’appareil', placeholder: 'mobile, tablet, desktop', group: 'auto' },
  page_url: { label: 'Page consultée (URL)', placeholder: '/examen, /verification, /paiement', group: 'auto' },
  language: { label: 'Langue', placeholder: 'fr, en, es', group: 'auto' },
  custom: { label: 'Donnée personnalisée', placeholder: 'en_cours, VIP, …', group: 'custom' }
};

export const RULE_OPERATOR_LABELS: Record<RuleOperator, string> = {
  contains: 'contient',
  equals: 'est égal à',
  not_equals: 'est différent de',
  exists: 'est renseigné',
  not_exists: 'est vide'
};

export interface RuleCondition {
  field: RuleConditionField;
  /** Requis quand field === 'custom' (ex. 'statut_examen', 'etablissement'). */
  customKey?: string;
  operator: RuleOperator;
  /** Valeur attendue (virgules acceptées pour tester plusieurs valeurs en OU). */
  value?: string;
}

export type RuleConditionType = 'keywords' | 'context_equals' | 'always';
export type RuleActionType =
  | 'transfer_human'
  | 'reply_fixed'
  | 'trigger_media_test'
  | 'trigger_speed_test';

export interface ProfileRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Mode combiné : 'all' (ET — toutes les conditions) ou 'any' (OU — au moins une). */
  matchMode?: 'all' | 'any';
  /** Conditions contextuelles modernes (OS, navigateur, appareil, URL, données perso, message). */
  conditions?: RuleCondition[];
  /** Champs hérités conservés pour rétrocompatibilité. */
  conditionType?: RuleConditionType;
  keywords?: string;
  contextKey?: string;
  contextValue?: string;
  actionType: RuleActionType;
  /** Priorité appliquée si transfert ou alerte. */
  priority?: ConversationPriority;
  /** Tag automatique ajouté au dossier. */
  autoTag?: string;
  /** Réponse envoyée au visiteur (fixe ou message d'accompagnement). */
  replyMessage?: string;
}

export type CollectFieldKey = 'email' | 'name' | 'phone' | 'dossier' | 'examen';

export const COLLECT_FIELD_META: Record<CollectFieldKey, { label: string; emoji: string; icon: 'mail' | 'user' | 'phone' | 'clipboard' | 'file'; promptHint: string }> = {
  email: {
    label: 'Adresse e-mail',
    emoji: '',
    icon: 'mail',
    promptHint: 'son adresse e-mail (afin qu’il reçoive la réponse par e-mail même s’il quitte la page)'
  },
  name: { label: 'Nom & Prénom', emoji: '', icon: 'user', promptHint: 'son nom et prénom' },
  phone: { label: 'Téléphone', emoji: '', icon: 'phone', promptHint: 'son numéro de téléphone' },
  dossier: { label: 'N° de dossier', emoji: '', icon: 'clipboard', promptHint: 'son numéro de dossier ou matricule' },
  examen: { label: 'Épreuve / Session', emoji: '', icon: 'file', promptHint: 'le nom de son épreuve ou session' }
};

export interface ProfileConfig {
  key: ProfileKey;
  enabled: boolean;
  /** 'ai' = Lumi répond puis transfère si besoin ; 'direct_human' = transfert immédiat 0 IA. */
  routing: 'ai' | 'direct_human';
  directHumanPriority: ConversationPriority;
  directHumanMessage: string;
  tone: 'formal' | 'casual';
  welcomeMessage: string;
  suggestions: string[];
  customInstructions: string;
  /** Informations à demander naturellement par le bot pour alimenter le panneau Contexte & la relance e-mail. */
  collectFields?: CollectFieldKey[];
  /** Audiences d'articles autorisées pour ce profil (ex. ['all', 'candidat']). */
  allowedAudiences: string[];
  rules: ProfileRule[];
}

export type ProfilesMap = Record<ProfileKey, ProfileConfig>;

/** Normalise une règle héritée ou moderne en tableau de conditions structurées. */
export function normalizeRuleConditions(rule: ProfileRule): RuleCondition[] {
  if (Array.isArray(rule.conditions)) {
    return rule.conditions;
  }
  if (rule.conditionType === 'keywords') {
    return [{ field: 'message', operator: 'contains', value: rule.keywords ?? '' }];
  }
  if (rule.conditionType === 'context_equals') {
    return [
      {
        field: 'custom',
        customKey: rule.contextKey ?? '',
        operator: 'equals',
        value: rule.contextValue ?? ''
      }
    ];
  }
  return [];
}

export const DEFAULT_PROFILES: ProfilesMap = {
  visiteur: {
    key: 'visiteur',
    enabled: true,
    routing: 'ai',
    directHumanPriority: 'normal',
    directHumanMessage: 'Je vous mets immédiatement en relation avec un conseiller.',
    tone: 'formal',
    welcomeMessage: 'Bonjour, comment puis-je vous aider aujourd’hui ?',
    suggestions: ['Comment accéder à mon espace ?', 'Problème de connexion', 'Parler à un conseiller'],
    customInstructions:
      'Réponds de façon claire et accueillante. Si la question concerne une épreuve ou un compte privé, invite l’utilisateur à se connecter.',
    collectFields: ['email'],
    allowedAudiences: ['all', 'visiteur'],
    rules: []
  },
  candidat: {
    key: 'candidat',
    enabled: true,
    routing: 'ai',
    directHumanPriority: 'urgent',
    directHumanMessage:
      'Votre demande d’examen est transférée en priorité à un conseiller. Restez sur cette page, votre progression est sauvegardée.',
    tone: 'formal',
    welcomeMessage:
      'Bonjour {{nom}}, besoin d’aide pour votre épreuve {{examen_titre}} ? Je vous réponds instantanément.',
    suggestions: ['Problème de micro ou caméra', 'Connexion internet instable', 'Parler à un surveillant'],
    customInstructions:
      'Le candidat peut être stressé et chronométré : sois rassurant, concis et donne des étapes courtes (1-2-3). Ne donne JAMAIS d’aide sur le contenu académique des questions d’examen.',
    collectFields: ['email'],
    allowedAudiences: ['all', 'candidat'],
    rules: [
      {
        id: 'rule_cand_media',
        name: 'Dépannage Micro / Caméra',
        enabled: true,
        matchMode: 'all',
        conditions: [
          {
            field: 'message',
            operator: 'contains',
            value: 'micro, microphone, caméra, camera, webcam, son, vidéo, video'
          }
        ],
        actionType: 'trigger_media_test',
        autoTag: 'technique',
        replyMessage:
          'Je viens d’ouvrir le testeur Micro & Caméra sur votre écran ({{navigateur}} sur {{os}}) pour vérifier vos autorisations et choisir le bon périphérique en quelques secondes.'
      },
      {
        id: 'rule_cand_speed',
        name: 'Test de débit sur coupure réseau',
        enabled: true,
        matchMode: 'all',
        conditions: [
          {
            field: 'message',
            operator: 'contains',
            value: 'lent, coupure, connexion, internet, réseau, wifi, déconnecté, debit'
          }
        ],
        actionType: 'trigger_speed_test',
        autoTag: 'technique',
        replyMessage:
          'Je lance un test rapide de votre connexion internet dans cette fenêtre (3 secondes) pour diagnostiquer la stabilité de votre réseau.'
      },
      {
        id: 'rule_cand_urgent_transfer',
        name: 'Transfert conseiller (urgence / frustration)',
        enabled: true,
        matchMode: 'all',
        conditions: [
          {
            field: 'message',
            operator: 'contains',
            value: 'urgent, bloqué, bloque, impossible, énervé, inacceptable, surveillant, humain, conseiller'
          }
        ],
        actionType: 'transfer_human',
        priority: 'urgent',
        autoTag: 'urgence',
        replyMessage:
          'Je comprends l’urgence {{nom}}, je transfère immédiatement votre conversation en priorité à un conseiller.'
      }
    ]
  },
  intervenant: {
    key: 'intervenant',
    enabled: true,
    routing: 'ai',
    directHumanPriority: 'normal',
    directHumanMessage: 'Un membre de notre équipe support intervenants prend le relais tout de suite.',
    tone: 'formal',
    welcomeMessage: 'Bonjour {{nom}}, comment puis-je vous assister dans votre session intervenant ?',
    suggestions: ['Accéder aux copies', 'Problème de micro/caméra', 'Contacter un conseiller'],
    customInstructions:
      'Adresse-toi à un professionnel (correcteur, jury ou surveillant) avec un ton précis, structuré et efficace.',
    allowedAudiences: ['all', 'intervenant'],
    rules: []
  },
  gestionnaire: {
    key: 'gestionnaire',
    enabled: true,
    routing: 'direct_human',
    directHumanPriority: 'urgent',
    directHumanMessage:
      'Bonjour {{nom}}, en tant que gestionnaire votre demande est transmise directement en priorité à un conseiller dédié.',
    tone: 'formal',
    welcomeMessage: 'Bonjour {{nom}}, votre ligne prioritaire gestionnaire est ouverte.',
    suggestions: ['Urgence sur une session en cours', 'Paramétrer un examen'],
    customInstructions:
      'Interlocuteur administrateur / gestionnaire d’établissement : réponses précises et escalade rapide en cas de blocage.',
    allowedAudiences: ['all', 'gestionnaire', 'intervenant'],
    rules: []
  }
};

export function normalizeProfileKey(raw: unknown): ProfileKey {
  if (typeof raw !== 'string') return 'visiteur';
  const clean = raw.trim().toLowerCase();
  if (clean === 'candidat' || clean === 'candidate' || clean === 'etudiant' || clean === 'student') return 'candidat';
  if (clean === 'intervenant' || clean === 'jury' || clean === 'correcteur' || clean === 'surveillant') return 'intervenant';
  if (clean === 'gestionnaire' || clean === 'admin' || clean === 'manager' || clean === 'organisateur') return 'gestionnaire';
  return 'visiteur';
}

/** Fusionne les profils sauvegardés dans `bot_settings.suggestions.profiles` avec les valeurs par défaut. */
export function resolveProfilesMap(suggestionsStore: unknown): ProfilesMap {
  const store =
    suggestionsStore && typeof suggestionsStore === 'object' && !Array.isArray(suggestionsStore)
      ? (suggestionsStore as Record<string, unknown>)
      : {};
  const saved =
    store.profiles && typeof store.profiles === 'object' && !Array.isArray(store.profiles)
      ? (store.profiles as Record<string, Partial<ProfileConfig>>)
      : {};

  const out = {} as ProfilesMap;
  for (const key of PROFILE_KEYS) {
    const base = DEFAULT_PROFILES[key];
    const over = saved[key] ?? {};
    const rawRules = Array.isArray(over.rules) ? over.rules : base.rules;
    out[key] = {
      ...base,
      ...over,
      key,
      allowedAudiences:
        Array.isArray(over.allowedAudiences) && over.allowedAudiences.length > 0
          ? over.allowedAudiences.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
          : base.allowedAudiences,
      suggestions: Array.isArray(over.suggestions)
        ? over.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5)
        : base.suggestions,
      collectFields: Array.isArray(over.collectFields)
        ? over.collectFields.filter((f): f is CollectFieldKey => f in COLLECT_FIELD_META)
        : base.collectFields ?? [],
      rules: rawRules.map((r) => ({
        ...r,
        matchMode: r.matchMode === 'any' ? 'any' : 'all',
        conditions: normalizeRuleConditions(r)
      }))
    };
  }
  return out;
}

/** Extrait automatiquement e-mail, téléphone ou numéro de dossier d'un message visiteur pour enrichir le Contexte. */
export function extractVisitorInfoFromText(text: string): {
  email?: string;
  phone?: string;
  dossier?: string;
} {
  const out: { email?: string; phone?: string; dossier?: string } = {};
  if (!text) return out;
  const emailMatch = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.exec(text);
  if (emailMatch) out.email = emailMatch[0].toLowerCase().slice(0, 120);
  const phoneMatch = /(?:\+33|0)[1-9](?:[\s.-]?\d{2}){4}/.exec(text);
  if (phoneMatch) out.phone = phoneMatch[0].trim().slice(0, 24);
  const dossierMatch = /(?:dossier|numéro|numero|n°|matricule)\s*[:#]?\s*([A-Z0-9-]{4,18})/i.exec(text);
  if (dossierMatch) out.dossier = dossierMatch[1].trim();
  return out;
}

/** Remplace {{nom}}, {{os}}, {{navigateur}}, {{appareil}}, {{page}}, {{examen_titre}}… */
export function interpolateProfileText(
  template: string,
  vars: {
    name?: string | null;
    metadata?: Record<string, unknown> | null;
    deviceContext?: {
      os?: string | null;
      browser?: string | null;
      device?: string | null;
      pageUrl?: string | null;
      language?: string | null;
    } | null;
  }
): string {
  if (!template) return '';
  const map: Record<string, string> = {};
  if (vars.name) map.nom = vars.name;
  if (vars.deviceContext?.os) map.os = vars.deviceContext.os;
  if (vars.deviceContext?.browser) map.navigateur = vars.deviceContext.browser;
  if (vars.deviceContext?.device) map.appareil = vars.deviceContext.device;
  if (vars.deviceContext?.pageUrl) map.page = vars.deviceContext.pageUrl;
  if (vars.deviceContext?.language) map.langue = vars.deviceContext.language;
  if (vars.metadata && typeof vars.metadata === 'object') {
    for (const [k, v] of Object.entries(vars.metadata)) {
      if (v !== null && v !== undefined) map[k.toLowerCase()] = String(v);
    }
  }
  return template
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => map[key.toLowerCase()] ?? '')
    .replace(/\(\s*sur\s*\)/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([?!.,])/g, '$1')
    .trim();
}

export interface RuntimeRuleContext {
  message: string;
  os?: string | null;
  browser?: string | null;
  device?: string | null;
  pageUrl?: string | null;
  language?: string | null;
  custom?: Record<string, unknown> | null;
}

export interface RuleMatchResult {
  rule: ProfileRule;
  matchedBy: string;
}

function readConditionActual(cond: RuleCondition, ctx: RuntimeRuleContext): string {
  switch (cond.field) {
    case 'message':
      return ctx.message ?? '';
    case 'os':
      return ctx.os ?? '';
    case 'browser':
      return ctx.browser ?? '';
    case 'device':
      return ctx.device ?? '';
    case 'page_url':
      return ctx.pageUrl ?? '';
    case 'language':
      return ctx.language ?? '';
    case 'custom': {
      const key = (cond.customKey ?? '').trim();
      if (!key || !ctx.custom || typeof ctx.custom !== 'object') return '';
      // Recherche tolérante à la casse sur la clé
      if (key in ctx.custom && ctx.custom[key] !== undefined && ctx.custom[key] !== null) {
        return String(ctx.custom[key]);
      }
      const lowerKey = key.toLowerCase();
      for (const [k, v] of Object.entries(ctx.custom)) {
        if (k.toLowerCase() === lowerKey && v !== undefined && v !== null) return String(v);
      }
      return '';
    }
  }
}

function evaluateSingleCondition(cond: RuleCondition, ctx: RuntimeRuleContext): { ok: boolean; label: string } {
  const actualRaw = readConditionActual(cond, ctx).trim();
  const actual = actualRaw.toLowerCase();
  const fieldName =
    cond.field === 'custom'
      ? `Donnée « ${cond.customKey || '?'} »`
      : RULE_FIELD_META[cond.field].label.replace(/^[^\s]+\s+/, '');

  if (cond.operator === 'exists') {
    return { ok: actual.length > 0, label: `${fieldName} renseigné (${actualRaw})` };
  }
  if (cond.operator === 'not_exists') {
    return { ok: actual.length === 0, label: `${fieldName} absent` };
  }

  const candidates = (cond.value ?? '')
    .split(/[,;\n]+/)
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);

  if (candidates.length === 0) return { ok: false, label: '' };

  if (cond.operator === 'contains') {
    const hit = candidates.find((c) => actual.includes(c));
    return { ok: Boolean(hit), label: `${fieldName} contient « ${hit ?? candidates[0]} »` };
  }
  if (cond.operator === 'equals') {
    const hit = candidates.find((c) => actual === c);
    return { ok: Boolean(hit), label: `${fieldName} = « ${actualRaw} »` };
  }
  if (cond.operator === 'not_equals') {
    const ok = actual.length > 0 && candidates.every((c) => actual !== c);
    return { ok, label: `${fieldName} ≠ « ${candidates.join(', ')} »` };
  }
  return { ok: false, label: '' };
}

/**
 * Évalue dans l'ordre les règles actives d'un profil sur TOUT le contexte (auto + personnalisé + message).
 * Retourne la première règle correspondante.
 */
export function evaluateProfileRules(
  profile: ProfileConfig,
  ctx: RuntimeRuleContext
): RuleMatchResult | null {
  for (const rule of profile.rules) {
    if (!rule || !rule.enabled) continue;
    const conditions = normalizeRuleConditions(rule);

    if (conditions.length === 0) {
      return { rule, matchedBy: 'Toujours actif pour ce profil' };
    }

    const mode = rule.matchMode === 'any' ? 'any' : 'all';
    const results = conditions.map((c) => evaluateSingleCondition(c, ctx));

    if (mode === 'all') {
      if (results.every((r) => r.ok)) {
        return { rule, matchedBy: results.map((r) => r.label).join(' ET ') };
      }
    } else {
      const firstHit = results.find((r) => r.ok);
      if (firstHit) {
        return { rule, matchedBy: firstHit.label };
      }
    }
  }

  return null;
}

export interface ProfileLintIssue {
  severity: 'error' | 'warning' | 'info';
  ruleId?: string;
  title: string;
  advice: string;
}

/**
 * Vérification statique instantanée (0 latence) des erreurs fréquentes de paramétrage
 * (champs vides, mots-clés trop larges, conditions contradictoires, règles inatteignables).
 */
export function lintProfileConfig(profile: ProfileConfig, matchingArticlesCount: number): ProfileLintIssue[] {
  const issues: ProfileLintIssue[] = [];

  if (profile.routing === 'direct_human') {
    const activeRules = profile.rules.filter((r) => r.enabled);
    if (activeRules.length > 0) {
      issues.push({
        severity: 'warning',
        title: `${activeRules.length} règle(s) jamais atteinte(s)`,
        advice:
          'Ce profil est configuré en « Transfert direct vers un conseiller » : le bot transfère immédiatement sans exécuter les règles en dessous.'
      });
    }
    if (!profile.directHumanMessage.trim()) {
      issues.push({
        severity: 'warning',
        title: 'Message de transfert vide',
        advice: 'Ajoutez un court message rassurant pour indiquer au correspondant qu’un conseiller arrive.'
      });
    }
    return issues;
  }

  if (matchingArticlesCount === 0) {
    issues.push({
      severity: 'warning',
      title: 'Aucun article accessible pour ce profil',
      advice:
        'Aucune source de la base de connaissances ne correspond aux audiences cochées. Le bot risque d’escalader presque toutes les questions.'
    });
  }

  const seenMessageKeywords = new Map<string, string>();
  const tooBroad = new Set(['bonjour', 'salut', 'aide', 'help', 'question', 'probleme', 'problème', 'merci']);
  let catchAllRuleName: string | null = null;

  for (const rule of profile.rules) {
    if (!rule.enabled) continue;
    const ruleLabel = rule.name || 'Sans nom';
    const conditions = normalizeRuleConditions(rule);

    if (catchAllRuleName) {
      issues.push({
        severity: 'warning',
        ruleId: rule.id,
        title: `Règle « ${ruleLabel} » masquée`,
        advice: `La règle « ${catchAllRuleName} » placée au-dessus n’a aucune condition (elle se déclenche toujours) : celle-ci ne sera jamais atteinte.`
      });
    }

    if (conditions.length === 0) {
      catchAllRuleName = ruleLabel;
    }

    // Détection de contradictions dans un bloc ET (ex: OS = Windows ET OS = macOS)
    if ((rule.matchMode ?? 'all') === 'all') {
      const equalsByField = new Map<string, string>();
      for (const c of conditions) {
        if (c.operator === 'equals' && c.value?.trim()) {
          const fKey = c.field === 'custom' ? `custom:${(c.customKey ?? '').toLowerCase()}` : c.field;
          const val = c.value.trim().toLowerCase();
          const prev = equalsByField.get(fKey);
          if (prev && prev !== val) {
            issues.push({
              severity: 'error',
              ruleId: rule.id,
              title: `Conditions contradictoires dans « ${ruleLabel} »`,
              advice: `Vous demandez à la fois « ${prev} » ET « ${val} » sur le même champ. Passez en mode « Au moins une (OU) » ou séparez les valeurs par une virgule.`
            });
          } else {
            equalsByField.set(fKey, val);
          }
        }
      }
    }

    for (const c of conditions) {
      if (c.field === 'custom' && !c.customKey?.trim()) {
        issues.push({
          severity: 'error',
          ruleId: rule.id,
          title: `Nom de donnée personnalisée manquant dans « ${ruleLabel} »`,
          advice: 'Indiquez le nom exact du champ envoyé dans le contexte (ex. statut_examen, etablissement).'
        });
      }

      const needsValue = c.operator !== 'exists' && c.operator !== 'not_exists';
      const vals = (c.value ?? '')
        .split(/[,;\n]+/)
        .map((w) => w.trim().toLowerCase())
        .filter(Boolean);

      if (needsValue && vals.length === 0) {
        issues.push({
          severity: 'error',
          ruleId: rule.id,
          title: `Valeur manquante dans « ${ruleLabel} »`,
          advice: 'Renseignez au moins une valeur attendue (ex. macOS, Safari, en_cours, micro) ou supprimez cette condition.'
        });
      }

      if (c.field === 'message') {
        for (const w of vals) {
          if (tooBroad.has(w)) {
            issues.push({
              severity: 'warning',
              ruleId: rule.id,
              title: `Mot-clé trop générique « ${w} » dans « ${ruleLabel} »`,
              advice: `Le mot « ${w} » apparaît dans presque tous les messages et risque de déclencher cette règle par erreur.`
            });
          }
          if (conditions.length === 1) {
            const prev = seenMessageKeywords.get(w);
            if (prev && prev !== ruleLabel) {
              issues.push({
                severity: 'warning',
                ruleId: rule.id,
                title: `Conflit sur le mot-clé « ${w} »`,
                advice: `Déjà utilisé par la règle « ${prev} » placée plus haut : seule la première règle sera exécutée.`
              });
            } else {
              seenMessageKeywords.set(w, ruleLabel);
            }
          }
        }
      }
    }

    if (rule.actionType === 'reply_fixed' && !rule.replyMessage?.trim()) {
      issues.push({
        severity: 'error',
        ruleId: rule.id,
        title: `Réponse fixe vide dans « ${ruleLabel} »`,
        advice: 'Saisissez le texte de la réponse qui doit être envoyé quand cette règle se déclenche.'
      });
    }
  }

  return issues;
}

const PLACEHOLDER_IDENTITY_RE = /^(?:(?:undefined|null|nan|\[object\s+object\])[\s,;:_-]*)+$/i;

/**
 * Nettoie une chaîne issue de `window.Luminae.identify()` : retire les caractères de contrôle,
 * puis rejette les placeholders JS (`"undefined"`, `"null"`, `"undefined undefined"`, `"NaN"`, `"[object Object]"`).
 */
export function cleanIdentityString(
  val: unknown,
  max: number,
  opts?: { stripUndefinedTokens?: boolean }
): string {
  let s = '';
  for (const ch of (val ?? '').toString()) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) s += ch;
  }
  s = s.trim();
  if (!s || PLACEHOLDER_IDENTITY_RE.test(s)) return '';
  if (opts?.stripUndefinedTokens) {
    s = s.replace(/\bundefined\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    if (!s || PLACEHOLDER_IDENTITY_RE.test(s)) return '';
  }
  return s.slice(0, max);
}

/** Nettoie les métadonnées personnalisées reçues du site hôte (max 12 clés plates, valeurs bornées). */
export function sanitizeCustomMetadata(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 12) break;
    const cleanKey = k.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40);
    if (!cleanKey) continue;
    if (typeof v === 'string') {
      const cleaned = cleanIdentityString(v, 140);
      if (!cleaned) continue;
      out[cleanKey] = cleaned;
      count++;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[cleanKey] = v;
      count++;
    } else if (typeof v === 'boolean') {
      out[cleanKey] = v;
      count++;
    }
  }
  return out;
}
