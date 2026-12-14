/**
 * Types générés à la main — miroir du schéma Postgres Luminae.
 * Équivalent à la sortie de `supabase gen types typescript --db-only`.
 * Requis par postgrest-js v2+ : sans type Database, les requêtes
 * sont inférées `never`.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      agents: {
        Row: {
          id: string;
          auth_user_id: string | null;
          email: string;
          full_name: string | null;
          role: string;
          avatar_url: string | null;
          notification_prefs: Json;
          silent_mode: boolean;
          is_online: boolean;
          brand_access_scope: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          auth_user_id?: string | null;
          email: string;
          full_name?: string | null;
          role?: string;
          avatar_url?: string | null;
          notification_prefs?: Json;
          silent_mode?: boolean;
          is_online?: boolean;
          brand_access_scope?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          auth_user_id?: string | null;
          email?: string;
          full_name?: string | null;
          role?: string;
          avatar_url?: string | null;
          notification_prefs?: Json;
          silent_mode?: boolean;
          is_online?: boolean;
          brand_access_scope?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      visitors: {
        Row: {
          id: string;
          brand_id: string;
          bot_id: string;
          token: string;
          auth_user_id: string | null;
          display_name: string | null;
          email: string | null;
          phone: string | null;
          company: string | null;
          subject: string | null;
          notes: string | null;
          external_id: string | null;
          custom_data: Json | null;
          identify_status: string;
          identify_issues: string[];
          identify_last_at: string | null;
          first_seen_at: string;
          last_seen_at: string;
        };
        Insert: {
          id?: string;
          brand_id?: string;
          bot_id?: string;
          token: string;
          auth_user_id?: string | null;
          display_name?: string | null;
          email?: string | null;
          phone?: string | null;
          company?: string | null;
          subject?: string | null;
          notes?: string | null;
          external_id?: string | null;
          custom_data?: Json | null;
          identify_status?: string;
          identify_issues?: string[];
          identify_last_at?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
        };
        Update: {
          id?: string;
          brand_id?: string;
          bot_id?: string;
          token?: string;
          auth_user_id?: string | null;
          display_name?: string | null;
          email?: string | null;
          phone?: string | null;
          company?: string | null;
          subject?: string | null;
          notes?: string | null;
          external_id?: string | null;
          custom_data?: Json | null;
          identify_status?: string;
          identify_issues?: string[];
          identify_last_at?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
        };
        Relationships: [];
      };
      conversations: {
        Row: {
          id: string;
          brand_id: string;
          bot_id: string;
          site_id: string | null;
          ticket_number: number | null;
          visitor_id: string;
          status: string;
          priority: string;
          snoozed_until: string | null;
          tags: string[];
          diagnostic: Json | null;
          merged_into_id: string | null;
          assigned_agent_id: string | null;
          source_url: string | null;
          os: string | null;
          browser: string | null;
          device_type: string | null;
          escalated_at: string | null;
          escalation_reason: string | null;
          visitor_profile: string | null;
          custom_context: Json | null;
          resolved_at: string | null;
          summary: string | null;
          unread_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          brand_id?: string;
          bot_id?: string;
          site_id?: string | null;
          ticket_number?: number | null;
          visitor_id: string;
          status?: string;
          priority?: string;
          snoozed_until?: string | null;
          tags?: string[];
          diagnostic?: Json | null;
          merged_into_id?: string | null;
          assigned_agent_id?: string | null;
          source_url?: string | null;
          os?: string | null;
          browser?: string | null;
          device_type?: string | null;
          escalated_at?: string | null;
          escalation_reason?: string | null;
          visitor_profile?: string | null;
          custom_context?: Json | null;
          resolved_at?: string | null;
          summary?: string | null;
          unread_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          brand_id?: string;
          bot_id?: string;
          site_id?: string | null;
          ticket_number?: number | null;
          visitor_id?: string;
          status?: string;
          priority?: string;
          snoozed_until?: string | null;
          tags?: string[];
          diagnostic?: Json | null;
          merged_into_id?: string | null;
          assigned_agent_id?: string | null;
          source_url?: string | null;
          os?: string | null;
          browser?: string | null;
          device_type?: string | null;
          escalated_at?: string | null;
          escalation_reason?: string | null;
          visitor_profile?: string | null;
          custom_context?: Json | null;
          resolved_at?: string | null;
          summary?: string | null;
          unread_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          sender: string;
          agent_id: string | null;
          content: string;
          content_html: string | null;
          internal_note: boolean;
          decision_trace: Json | null;
          created_at: string;
          edited_at: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          sender: string;
          agent_id?: string | null;
          content: string;
          content_html?: string | null;
          internal_note?: boolean;
          decision_trace?: Json | null;
          created_at?: string;
          edited_at?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
        };
        Update: {
          id?: string;
          conversation_id?: string;
          sender?: string;
          agent_id?: string | null;
          content?: string;
          content_html?: string | null;
          internal_note?: boolean;
          decision_trace?: Json | null;
          created_at?: string;
          edited_at?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
        };
        Relationships: [];
      };
      attachments: {
        Row: {
          id: string;
          message_id: string | null;
          storage_path: string;
          file_name: string | null;
          mime_type: string | null;
          size_bytes: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          message_id?: string | null;
          storage_path: string;
          file_name?: string | null;
          mime_type?: string | null;
          size_bytes?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          message_id?: string | null;
          storage_path?: string;
          file_name?: string | null;
          mime_type?: string | null;
          size_bytes?: number | null;
          created_at?: string;
        };
        Relationships: [];
      };
      message_feedback: {
        Row: {
          id: string;
          message_id: string;
          visitor_id: string | null;
          value: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          message_id: string;
          visitor_id?: string | null;
          value: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          message_id?: string;
          visitor_id?: string | null;
          value?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      articles: {
        Row: {
          id: string;
          organization_id: string | null;
          collection_id: string | null;
          scope: string;
          audiences: string[];
          title: string;
          content: string;
          category: string;
          tags: string[];
          embedding: number[] | null;
          publish_status: string;
          published_at: string | null;
          published_by: string | null;
          updated_by: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id?: string | null;
          collection_id?: string | null;
          scope?: string;
          audiences?: string[];
          title: string;
          content: string;
          category?: string;
          tags?: string[];
          embedding?: number[] | null;
          publish_status?: string;
          published_at?: string | null;
          published_by?: string | null;
          updated_by?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string | null;
          collection_id?: string | null;
          scope?: string;
          audiences?: string[];
          title?: string;
          content?: string;
          category?: string;
          tags?: string[];
          embedding?: number[] | null;
          publish_status?: string;
          published_at?: string | null;
          published_by?: string | null;
          updated_by?: string | null;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      knowledge_collections: {
        Row: {
          id: string;
          organization_id: string;
          brand_id: string | null;
          name: string;
          description: string;
          is_public_help_center: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          brand_id?: string | null;
          name: string;
          description?: string;
          is_public_help_center?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          brand_id?: string | null;
          name?: string;
          description?: string;
          is_public_help_center?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      bot_collections: {
        Row: {
          bot_id: string;
          collection_id: string;
          created_at: string;
        };
        Insert: {
          bot_id: string;
          collection_id: string;
          created_at?: string;
        };
        Update: {
          bot_id?: string;
          collection_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      bot_rules: {
        Row: {
          id: string;
          organization_id: string;
          bot_id: string;
          position: number;
          name: string;
          enabled: boolean;
          conditions: Json;
          action: Json;
          instructions: string;
          publish_status: string;
          published_at: string | null;
          published_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          bot_id: string;
          position?: number;
          name: string;
          enabled?: boolean;
          conditions?: Json;
          action?: Json;
          instructions?: string;
          publish_status?: string;
          published_at?: string | null;
          published_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          bot_id?: string;
          position?: number;
          name?: string;
          enabled?: boolean;
          conditions?: Json;
          action?: Json;
          instructions?: string;
          publish_status?: string;
          published_at?: string | null;
          published_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      canned_responses: {
        Row: {
          id: string;
          title: string;
          content: string;
          shortcode: string;
          folder: string;
          visibility: string;
          agent_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          content: string;
          shortcode: string;
          folder?: string;
          visibility?: string;
          agent_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          content?: string;
          shortcode?: string;
          folder?: string;
          visibility?: string;
          agent_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      bot_settings: {
        Row: {
          id: number;
          bot_name: string;
          avatar_url: string | null;
          welcome_message: string;
          fallback_message: string;
          offline_message: string;
          tone: string;
          reply_length: string;
          small_talk_enabled: boolean;
          accent_color: string;
          suggestions: Json;
          rag_threshold: number;
          rag_top_k: number;
          privacy_url: string | null;
          updated_at: string;
        };
        Insert: {
          id?: number;
          bot_name?: string;
          avatar_url?: string | null;
          welcome_message?: string;
          fallback_message?: string;
          offline_message?: string;
          tone?: string;
          reply_length?: string;
          small_talk_enabled?: boolean;
          accent_color?: string;
          suggestions?: Json;
          rag_threshold?: number;
          rag_top_k?: number;
          privacy_url?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: number;
          bot_name?: string;
          avatar_url?: string | null;
          welcome_message?: string;
          fallback_message?: string;
          offline_message?: string;
          tone?: string;
          reply_length?: string;
          small_talk_enabled?: boolean;
          accent_color?: string;
          suggestions?: Json;
          rag_threshold?: number;
          rag_top_k?: number;
          privacy_url?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      business_hours: {
        Row: {
          id: number;
          timezone: string;
          weekly: Json;
          holidays: Json;
          updated_at: string;
        };
        Insert: {
          id?: number;
          timezone?: string;
          weekly?: Json;
          holidays?: Json;
          updated_at?: string;
        };
        Update: {
          id?: number;
          timezone?: string;
          weekly?: Json;
          holidays?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      agent_absences: {
        Row: {
          id: string;
          agent_id: string;
          starts_at: string;
          ends_at: string;
          reason: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          agent_id: string;
          starts_at: string;
          ends_at: string;
          reason?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          agent_id?: string;
          starts_at?: string;
          ends_at?: string;
          reason?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          agent_id: string;
          type: string;
          title: string;
          body: string | null;
          conversation_id: string | null;
          read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          agent_id: string;
          type: string;
          title: string;
          body?: string | null;
          conversation_id?: string | null;
          read?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          agent_id?: string;
          type?: string;
          title?: string;
          body?: string | null;
          conversation_id?: string | null;
          read?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          agent_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          agent_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          agent_id?: string;
          endpoint?: string;
          p256dh?: string;
          auth?: string;
          user_agent?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      organizations: {
        Row: {
          id: string;
          name: string;
          slug: string;
          settings: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          settings?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          slug?: string;
          settings?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brands: {
        Row: {
          id: string;
          organization_id: string;
          name: string;
          slug: string;
          description: string | null;
          activity: string | null;
          logo_url: string | null;
          primary_color: string;
          status: string;
          default_locale: string;
          timezone: string;
          business_hours: Json | null;
          integrations_config: Json;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          name: string;
          slug: string;
          description?: string | null;
          activity?: string | null;
          logo_url?: string | null;
          primary_color?: string;
          status?: string;
          default_locale?: string;
          timezone?: string;
          business_hours?: Json | null;
          integrations_config?: Json;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          name?: string;
          slug?: string;
          description?: string | null;
          activity?: string | null;
          logo_url?: string | null;
          primary_color?: string;
          status?: string;
          default_locale?: string;
          timezone?: string;
          business_hours?: Json | null;
          integrations_config?: Json;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      bots: {
        Row: {
          id: string;
          organization_id: string;
          brand_id: string;
          slug: string;
          name: string;
          display_name: string;
          status: string;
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
          tone: string;
          reply_length: string;
          small_talk_enabled: boolean;
          suggestions: string[];
          privacy_url: string | null;
          rag_threshold: number;
          rag_top_k: number;
          ai_provider_override: Json | null;
          profiles_config: Json;
          prechat_config: Json | null;
          triggers_config: Json | null;
          routing_config: Json | null;
          incident_config: Json | null;
          webhooks_config: Json | null;
          telephony_config: Json | null;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          brand_id: string;
          slug: string;
          name: string;
          display_name: string;
          status?: string;
          is_default?: boolean;
          avatar_url?: string | null;
          accent_color?: string;
          presentation?: string | null;
          brand_vibe?: string | null;
          system_instructions?: string | null;
          operating_guidelines?: string | null;
          welcome_message?: string;
          fallback_message?: string;
          offline_message?: string;
          tone?: string;
          reply_length?: string;
          small_talk_enabled?: boolean;
          suggestions?: string[];
          privacy_url?: string | null;
          rag_threshold?: number;
          rag_top_k?: number;
          ai_provider_override?: Json | null;
          profiles_config?: Json;
          prechat_config?: Json | null;
          triggers_config?: Json | null;
          routing_config?: Json | null;
          incident_config?: Json | null;
          webhooks_config?: Json | null;
          telephony_config?: Json | null;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          brand_id?: string;
          slug?: string;
          name?: string;
          display_name?: string;
          status?: string;
          is_default?: boolean;
          avatar_url?: string | null;
          accent_color?: string;
          presentation?: string | null;
          brand_vibe?: string | null;
          system_instructions?: string | null;
          operating_guidelines?: string | null;
          welcome_message?: string;
          fallback_message?: string;
          offline_message?: string;
          tone?: string;
          reply_length?: string;
          small_talk_enabled?: boolean;
          suggestions?: string[];
          privacy_url?: string | null;
          rag_threshold?: number;
          rag_top_k?: number;
          ai_provider_override?: Json | null;
          profiles_config?: Json;
          prechat_config?: Json | null;
          triggers_config?: Json | null;
          routing_config?: Json | null;
          incident_config?: Json | null;
          webhooks_config?: Json | null;
          telephony_config?: Json | null;
          archived_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      brand_sites: {
        Row: {
          id: string;
          brand_id: string;
          bot_id: string;
          name: string;
          domain: string;
          allowed_origins: string[];
          path_prefix: string | null;
          public_key: string;
          identity_secret: string | null;
          is_active: boolean;
          verified_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          brand_id: string;
          bot_id: string;
          name: string;
          domain: string;
          allowed_origins?: string[];
          path_prefix?: string | null;
          public_key: string;
          identity_secret?: string | null;
          is_active?: boolean;
          verified_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          brand_id?: string;
          bot_id?: string;
          name?: string;
          domain?: string;
          allowed_origins?: string[];
          path_prefix?: string | null;
          public_key?: string;
          identity_secret?: string | null;
          is_active?: boolean;
          verified_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      agent_brands: {
        Row: {
          agent_id: string;
          brand_id: string;
          created_at: string;
        };
        Insert: {
          agent_id: string;
          brand_id: string;
          created_at?: string;
        };
        Update: {
          agent_id?: string;
          brand_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      article_bots: {
        Row: {
          article_id: string;
          bot_id: string;
          created_at: string;
        };
        Insert: {
          article_id: string;
          bot_id: string;
          created_at?: string;
        };
        Update: {
          article_id?: string;
          bot_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      workflows: {
        Row: {
          id: string;
          organization_id: string;
          legacy_id: string | null;
          kind: string;
          name: string;
          description: string;
          enabled: boolean;
          scope: string;
          definition: Json;
          execution_count: number;
          last_executed_at: string | null;
          publish_status: string;
          published_at: string | null;
          published_by: string | null;
          updated_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          legacy_id?: string | null;
          kind: string;
          name: string;
          description?: string;
          enabled?: boolean;
          scope?: string;
          definition?: Json;
          execution_count?: number;
          last_executed_at?: string | null;
          publish_status?: string;
          published_at?: string | null;
          published_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          legacy_id?: string | null;
          kind?: string;
          name?: string;
          description?: string;
          enabled?: boolean;
          scope?: string;
          definition?: Json;
          execution_count?: number;
          last_executed_at?: string | null;
          publish_status?: string;
          published_at?: string | null;
          published_by?: string | null;
          updated_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      config_revisions: {
        Row: {
          id: string;
          organization_id: string;
          entity_type: string;
          entity_id: string;
          entity_name: string;
          action: string;
          actor_id: string | null;
          actor_name: string;
          summary: string;
          snapshot: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          entity_type: string;
          entity_id: string;
          entity_name?: string;
          action: string;
          actor_id?: string | null;
          actor_name: string;
          summary?: string;
          snapshot?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          entity_type?: string;
          entity_id?: string;
          entity_name?: string;
          action?: string;
          actor_id?: string | null;
          actor_name?: string;
          summary?: string;
          snapshot?: Json | null;
          created_at?: string;
        };
        Relationships: [];
      };
      workflow_bots: {
        Row: {
          workflow_id: string;
          bot_id: string;
          created_at: string;
        };
        Insert: {
          workflow_id: string;
          bot_id: string;
          created_at?: string;
        };
        Update: {
          workflow_id?: string;
          bot_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      workflow_executions: {
        Row: {
          id: string;
          workflow_id: string | null;
          workflow_name: string;
          workflow_kind: string;
          bot_id: string;
          brand_id: string;
          conversation_id: string;
          trigger_type: string | null;
          outcome: string;
          actions_count: number;
          executed_at: string;
        };
        Insert: {
          id?: string;
          workflow_id?: string | null;
          workflow_name: string;
          workflow_kind: string;
          bot_id: string;
          brand_id: string;
          conversation_id: string;
          trigger_type?: string | null;
          outcome: string;
          actions_count?: number;
          executed_at?: string;
        };
        Update: {
          id?: string;
          workflow_id?: string | null;
          workflow_name?: string;
          workflow_kind?: string;
          bot_id?: string;
          brand_id?: string;
          conversation_id?: string;
          trigger_type?: string | null;
          outcome?: string;
          actions_count?: number;
          executed_at?: string;
        };
        Relationships: [];
      };
      rgpd_requests: {
        Row: {
          id: string;
          legacy_id: string | null;
          brand_id: string | null;
          bot_id: string | null;
          visitor_id: string | null;
          visitor_name: string | null;
          conversation_id: string | null;
          source_url: string | null;
          status: string;
          requested_at: string;
          processed_at: string | null;
          processed_by: string | null;
        };
        Insert: {
          id?: string;
          legacy_id?: string | null;
          brand_id?: string | null;
          bot_id?: string | null;
          visitor_id?: string | null;
          visitor_name?: string | null;
          conversation_id?: string | null;
          source_url?: string | null;
          status?: string;
          requested_at?: string;
          processed_at?: string | null;
          processed_by?: string | null;
        };
        Update: {
          id?: string;
          legacy_id?: string | null;
          brand_id?: string | null;
          bot_id?: string | null;
          visitor_id?: string | null;
          visitor_name?: string | null;
          conversation_id?: string | null;
          source_url?: string | null;
          status?: string;
          requested_at?: string;
          processed_at?: string | null;
          processed_by?: string | null;
        };
        Relationships: [];
      };
      call_logs: {
        Row: {
          id: string;
          brand_id: string | null;
          bot_id: string | null;
          external_call_id: string | null;
          provider: string;
          direction: string;
          status: string;
          caller_number: string | null;
          caller_name: string | null;
          agent_id: string | null;
          agent_name: string | null;
          duration_seconds: number;
          wait_seconds: number;
          recording_url: string | null;
          conversation_id: string | null;
          notes: string | null;
          started_at: string;
          ended_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          brand_id?: string | null;
          bot_id?: string | null;
          external_call_id?: string | null;
          provider?: string;
          direction?: string;
          status?: string;
          caller_number?: string | null;
          caller_name?: string | null;
          agent_id?: string | null;
          agent_name?: string | null;
          duration_seconds?: number;
          wait_seconds?: number;
          recording_url?: string | null;
          conversation_id?: string | null;
          notes?: string | null;
          started_at?: string;
          ended_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          brand_id?: string | null;
          bot_id?: string | null;
          external_call_id?: string | null;
          provider?: string;
          direction?: string;
          status?: string;
          caller_number?: string | null;
          caller_name?: string | null;
          agent_id?: string | null;
          agent_name?: string | null;
          duration_seconds?: number;
          wait_seconds?: number;
          recording_url?: string | null;
          conversation_id?: string | null;
          notes?: string | null;
          started_at?: string;
          ended_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      ai_usage_logs: {
        Row: {
          id: string;
          organization_id: string | null;
          bot_id: string | null;
          provider: string;
          model: string;
          operation: string;
          prompt_tokens: number;
          completion_tokens: number;
          total_tokens: number;
          estimated_cost_eur: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id?: string | null;
          bot_id?: string | null;
          provider: string;
          model: string;
          operation?: string;
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
          estimated_cost_eur?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string | null;
          bot_id?: string | null;
          provider?: string;
          model?: string;
          operation?: string;
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
          estimated_cost_eur?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      api_keys: {
        Row: {
          id: string;
          organization_id: string;
          brand_id: string | null;
          name: string;
          key_prefix: string;
          key_hash: string;
          scopes: string[];
          last_used_at: string | null;
          revoked_at: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          brand_id?: string | null;
          name: string;
          key_prefix: string;
          key_hash: string;
          scopes?: string[];
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          brand_id?: string | null;
          name?: string;
          key_prefix?: string;
          key_hash?: string;
          scopes?: string[];
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      match_articles: {
        Args: { query_embedding: number[]; match_count?: number };
        Returns: {
          id: string;
          title: string;
          content: string;
          category: string;
          tags: string[];
          similarity: number;
        }[];
      };
      match_articles_hybrid: {
        Args: { query_embedding: number[]; query_text: string; match_count?: number };
        Returns: {
          id: string;
          title: string;
          content: string;
          category: string;
          tags: string[];
          similarity: number;
          lexical_score?: number;
          hybrid_score?: number;
        }[];
      };
      match_articles_for_bot: {
        Args: {
          query_embedding: number[];
          query_text?: string;
          p_bot_id?: string | null;
          allowed_audiences?: string[];
          match_count?: number;
          p_collection_ids?: string[] | null;
        };
        Returns: {
          id: string;
          title: string;
          content: string;
          category: string;
          tags: string[];
          audiences: string[];
          scope: string;
          collection_id: string | null;
          similarity: number;
          lexical_rank: number;
        }[];
      };
      record_workflow_execution: {
        Args: {
          p_workflow_id: string | null;
          p_workflow_name: string;
          p_workflow_kind: string;
          p_bot_id: string;
          p_brand_id: string;
          p_conversation_id: string;
          p_trigger_type: string | null;
          p_outcome: string;
          p_actions_count?: number;
        };
        Returns: undefined;
      };
      rate_limit_hit: {
        Args: { p_bucket: string; p_limit: number; p_window_seconds: number };
        Returns: boolean;
      };
      rate_limit_gc: {
        Args: Record<string, never>;
        Returns: undefined;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
