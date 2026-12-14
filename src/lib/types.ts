// Types partagés de Luminae (miroir du schéma Postgres).

export type ConversationStatus = 'bot' | 'waiting' | 'assigned' | 'resolved';
export type ConversationPriority = 'low' | 'normal' | 'urgent';
export type MessageSender = 'visitor' | 'bot' | 'agent' | 'system';
export type AgentRole = 'admin' | 'agent';
export type CannedVisibility = 'personal' | 'shared';
export type FeedbackValue = 'up' | 'down';

export type BrandStatus = 'active' | 'inactive' | 'archived';
export type ResourceScope = 'global' | 'scoped';
export type BrandAccessScope = 'all' | 'restricted';

export interface NotificationPrefs {
  assigned: boolean;
  new_message: boolean;
  mention: boolean;
}

export interface Agent {
  id: string;
  auth_user_id: string | null;
  email: string;
  full_name: string | null;
  role: AgentRole;
  avatar_url: string | null;
  notification_prefs: NotificationPrefs;
  silent_mode: boolean;
  is_online?: boolean;
  brand_access_scope?: BrandAccessScope;
  brand_ids?: string[];
  created_at: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface Brand {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string | null;
  activity: string | null;
  logo_url: string | null;
  primary_color: string;
  status: BrandStatus;
  default_locale: string;
  timezone: string;
  business_hours: BusinessHours | null;
  integrations_config: Record<string, unknown>;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BrandSite {
  id: string;
  brand_id: string;
  bot_id: string;
  name: string;
  domain: string;
  allowed_origins: string[];
  path_prefix: string | null;
  public_key: string;
  identity_secret?: string | null;
  is_active: boolean;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Bot {
  id: string;
  organization_id: string;
  brand_id: string;
  slug: string;
  name: string;
  display_name: string;
  status: BrandStatus;
  is_default: boolean;
  avatar_url: string | null;
  accent_color: string;
  presentation: string | null;
  brand_vibe: string | null;
  system_instructions: string | null;
  operating_guidelines: string | null;
  welcome_message: string;
  fallback_message: string;
  offline_message: string;
  tone: 'formal' | 'casual';
  reply_length: 'concise' | 'normal' | 'detailed';
  small_talk_enabled: boolean;
  suggestions: string[];
  privacy_url: string | null;
  rag_threshold: number;
  rag_top_k: number;
  ai_provider_override: Record<string, unknown> | null;
  profiles_config: Record<string, unknown>;
  prechat_config: Record<string, unknown> | null;
  triggers_config: unknown[] | null;
  routing_config: Record<string, unknown> | null;
  incident_config: Record<string, unknown> | null;
  webhooks_config: Record<string, unknown> | null;
  telephony_config: Record<string, unknown> | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotRefSummary {
  id: string;
  name: string;
  display_name?: string;
  brand_id: string;
  brand_name: string;
  brand_color: string;
}

export interface WorkflowRecord {
  id: string;
  organization_id: string;
  legacy_id: string | null;
  kind: 'linear' | 'visual';
  name: string;
  description: string;
  enabled: boolean;
  scope: ResourceScope;
  definition: Record<string, unknown>;
  execution_count: number;
  last_executed_at: string | null;
  bot_ids?: string[];
  bots?: BotRefSummary[];
  created_at: string;
  updated_at: string;
}

export interface WorkflowExecution {
  id: string;
  workflow_id: string | null;
  workflow_name: string;
  workflow_kind: 'linear' | 'visual';
  bot_id: string;
  brand_id: string;
  conversation_id: string;
  trigger_type: string | null;
  outcome: 'replied' | 'escalated' | 'resolved' | 'tagged' | 'webhook' | 'error';
  actions_count: number;
  executed_at: string;
}

export interface Visitor {
  id: string;
  brand_id?: string;
  bot_id?: string;
  token: string;
  display_name: string | null;
  /** Coordonnées fournies volontairement dans le pré-chat (migration 0017). */
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  subject?: string | null;
  /** Notes internes permanentes sur la fiche client (migration 0019). */
  notes?: string | null;
  /** Profil métier (visiteur / candidat / intervenant / gestionnaire, migration 0020). */
  profile?: string;
  external_id?: string | null;
  custom_data?: Record<string, string | number | boolean> | null;
  profile_verified?: boolean;
  first_seen_at: string;
  last_seen_at: string;
}

export interface DiagnosticSnapshot {
  captured_at: string;
  url?: string;
  user_agent?: string;
  language?: string;
  screen?: string;
  viewport?: string;
  console_errors?: Array<{ message: string; source?: string; at?: string }>;
  network_errors?: Array<{ method?: string; url: string; status: number; at?: string }>;
}

export interface DecisionTraceArticle {
  id: string;
  title: string;
  category?: string | null;
  collection_id?: string | null;
  score: number;
}

export interface DecisionTrace {
  kind: 'rule' | 'workflow' | 'rag' | 'smalltalk' | 'escalate' | 'diagnostic';
  rule_id?: string | null;
  rule_name?: string | null;
  rule_position?: number | null;
  matched_conditions?: string[];
  workflow_id?: string | null;
  workflow_name?: string | null;
  articles?: DecisionTraceArticle[];
  escalation_reason?: string | null;
  model?: string | null;
  latency_ms?: number | null;
}

export interface Conversation {
  id: string;
  brand_id?: string;
  bot_id?: string;
  site_id?: string | null;
  /** Numéro de dossier lisible (#LUM-1042, migration 0019). */
  ticket_number?: number | null;
  visitor_id: string;
  status: ConversationStatus;
  priority?: ConversationPriority;
  snoozed_until?: string | null;
  tags?: string[];
  diagnostic?: DiagnosticSnapshot | null;
  merged_into_id?: string | null;
  /** Profil & contexte métier figés sur la conversation (migration 0020). */
  visitor_profile?: string;
  custom_context?: Record<string, string | number | boolean> | null;
  assigned_agent_id: string | null;
  source_url: string | null;
  os: string | null;
  browser: string | null;
  device_type: string | null;
  escalated_at: string | null;
  escalation_reason?: string | null;
  resolved_at: string | null;
  summary: string | null;
  unread_count: number;
  created_at: string;
  updated_at: string;
}

export interface Attachment {
  id: string;
  message_id: string | null;
  storage_path: string;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  /** URL signée temporaire (générée côté serveur, jamais stockée en base). */
  url?: string | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender: MessageSender;
  agent_id: string | null;
  content: string;
  content_html: string | null;
  internal_note: boolean;
  created_at: string;
  /** Horodatage de la dernière édition par l'agent (mention « modifié »). */
  edited_at?: string | null;
  /** Suppression logique : la ligne reste en base mais est écartée des listes. */
  deleted_at?: string | null;
  /** Agent ayant procédé à la suppression (traçabilité). */
  deleted_by?: string | null;
  attachments?: Attachment[];
  agent_name?: string | null;
  decision_trace?: DecisionTrace | null;
}

export interface Article {
  id: string;
  organization_id?: string | null;
  scope?: ResourceScope;
  bot_ids?: string[];
  bots?: BotRefSummary[];
  title: string;
  content: string;
  category: string;
  tags: string[];
  /** Audiences autorisées (all, visiteur, candidat, intervenant, gestionnaire, migration 0020). */
  audiences?: string[];
  embedding: number[] | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  indexed?: boolean;
}

export interface CannedResponse {
  id: string;
  title: string;
  content: string;
  shortcode: string;
  folder: string;
  visibility: CannedVisibility;
  agent_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotSettings {
  bot_id?: string;
  brand_id?: string;
  bot_name: string;
  avatar_url: string | null;
  welcome_message: string;
  fallback_message: string;
  offline_message: string;
  tone: 'formal' | 'casual';
  reply_length: 'concise' | 'normal' | 'detailed';
  small_talk_enabled: boolean;
  accent_color: string;
  suggestions: string[];
  rag_threshold: number;
  rag_top_k: number;
  /** Politique de confidentialité affichée dans le pied du widget (S-11). */
  privacy_url: string | null;
  /** Informations sur l'entreprise et ambiance de marque */
  company_name?: string | null;
  company_activity?: string | null;
  company_description?: string | null;
  brand_vibe?: string | null;
  custom_instructions?: string | null;
  operating_guidelines?: string | null;
}

export interface BusinessHours {
  timezone: string;
  weekly: Record<string, [string, string][]>;
  holidays: { date: string; name: string }[];
}

export interface AgentAbsence {
  id: string;
  agent_id: string;
  starts_at: string;
  ends_at: string;
  reason: string | null;
  created_by: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  agent_id: string;
  type: 'assigned' | 'new_message' | 'mention';
  title: string;
  body: string | null;
  conversation_id: string | null;
  read: boolean;
  created_at: string;
}

/** Contexte capturé par le widget au chargement ou lors d'une navigation. */
export interface VisitorContext {
  url: string;
  title?: string;
  os: string;
  browser: string;
  device_type: string;
}

/** Paramètres publics du widget (subset de bot_settings). */
export interface WidgetSettings {
  bot_name: string;
  avatar_url: string | null;
  welcome_message: string;
  accent_color: string;
  suggestions: string[];
  /** Politique de confidentialité, affichée dans le pied du widget (S-11). */
  privacy_url: string | null;
}
