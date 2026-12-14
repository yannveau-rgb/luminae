'use client';

/**
 * Widget de chat public haute performance — chargé dans une iframe ou en direct.
 * Ambiance Luminae « Lumen » : orbe lumineux, accueil interactif, bulles dépolies, RAG et escalade fluide.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabaseBrowser } from '@/lib/supabase/client';
import { parseUserAgent } from '@/lib/device';
import { cn } from '@/lib/utils';
import type { VisitorContext, WidgetSettings } from '@/lib/types';
import {
  AgentAvatar,
  BotOrb,
  HumanIcon,
  SendIcon,
  SuggestionChip,
  ThumbIcon,
  TypingDots
} from '@/components/widget/parts';
import { parseNavigationDetails, safeHref } from '@/lib/safe-url';
import { parseMarkdownMedia } from '@/lib/markdown-media';
import { sanitizeHtml } from '@/lib/sanitize';
import { playVisitorMessageSound } from '@/lib/browser-notify';
import { formatAgentPublicName, maskSensitiveText, sanitizeElementsSummary } from '@/lib/cobrowse';
import { useVisitorCall, VisitorCallOverlay } from '@/components/widget/call-overlay';
import { MediaAssistOverlay } from '@/components/widget/media-assist-overlay';
import { Icon } from '@/components/icons';
import { setWidgetContextToken, widgetFetch } from '@/lib/widget-client';

interface UiAttachment {
  id: string;
  url: string | null;
  file_name: string | null;
  mime_type: string | null;
}

interface UiMessage {
  id: string;
  sender: 'visitor' | 'bot' | 'agent' | 'system';
  content: string;
  content_html?: string | null;
  created_at: string;
  agent_name?: string | null;
  edited_at?: string | null;
  attachments?: UiAttachment[];
  temp?: boolean;
  failed?: boolean;
}

type Status = 'bot' | 'waiting' | 'assigned' | 'resolved';

const TOKEN_KEY = 'luminae_visitor_token';

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function getSiteKeyFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (new URLSearchParams(window.location.search).get('key') ?? '').trim();
  } catch {
    return '';
  }
}

function getVisitorToken(siteKey?: string): string {
  const storageKey = siteKey ? `${TOKEN_KEY}:${siteKey}` : TOKEN_KEY;
  try {
    let t = localStorage.getItem(storageKey);
    if (!t) {
      t = uuid();
      localStorage.setItem(storageKey, t);
    }
    return t;
  } catch {
    return uuid();
  }
}

function getSeenAgentMsgId(siteKey?: string): string | null {
  try {
    return sessionStorage.getItem(`luminae:last-agent-msg-id:${siteKey || 'default'}`);
  } catch {
    return null;
  }
}

function rememberSeenAgentMsgId(siteKey: string | undefined, msgId: string) {
  try {
    sessionStorage.setItem(`luminae:last-agent-msg-id:${siteKey || 'default'}`, msgId);
  } catch {}
}

function claimedUrlFrom(event: MessageEvent): string | null {
  if (!event.data || event.data.type !== 'luminae:init') return null;
  const href = typeof event.data.href === 'string' ? event.data.href : '';
  if (!href) return null;

  const claimed = new URL(href);
  if (claimed.protocol !== 'http:' && claimed.protocol !== 'https:') return null;
  if (event.origin === 'null' || claimed.origin !== event.origin) return null;

  return href;
}

function detectPageUrl(parentOriginRef: { current: string | null }): Promise<string> {
  return new Promise((resolve) => {
    const fallback = () => {
      if (document.referrer) {
        try {
          parentOriginRef.current = new URL(document.referrer).origin;
        } catch {}
      }
      resolve(document.referrer || window.location.href);
    };
    const timer = setTimeout(fallback, 500);
    const onMsg = (e: MessageEvent) => {
      if (typeof window !== 'undefined' && window.self !== window.top && e.source !== window.parent) return;
      let href: string | null = null;
      try {
        href = claimedUrlFrom(e);
      } catch {
        href = null;
      }
      if (!href) return;
      parentOriginRef.current = e.origin;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(href);
    };
    window.addEventListener('message', onMsg);
  });
}

interface PrechatConfig {
  enabled: boolean;
  mode?: 'always' | 'offline_only';
  require_name?: boolean;
  require_email?: boolean;
  require_company?: boolean;
  require_phone?: boolean;
  require_subject?: boolean;
  title?: string;
  subtitle?: string;
  consent_text?: string;
}

export default function WidgetPage() {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isEmbedded, setIsEmbedded] = useState(false);
  const [settings, setSettings] = useState<WidgetSettings | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('bot');
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [feedbacks, setFeedbacks] = useState<Record<string, 'up' | 'down'>>({});
  const [typingFrom, setTypingFrom] = useState<'bot' | 'agent' | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [conversationStarted, setConversationStarted] = useState(false);
  const [visitorName, setVisitorName] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [nameDismissed, setNameDismissed] = useState(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const [rgpdModalOpen, setRgpdModalOpen] = useState(false);
  const [rgpdSent, setRgpdSent] = useState(false);
  const [rgpdBusy, setRgpdBusy] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [streamingBotText, setStreamingBotText] = useState('');

  // Formulaire pré-chat
  const [prechat, setPrechat] = useState<PrechatConfig | null>(null);
  const [prechatDismissed, setPrechatDismissed] = useState(false);
  const [prechatName, setPrechatName] = useState('');
  const [prechatEmail, setPrechatEmail] = useState('');
  const [prechatCompany, setPrechatCompany] = useState('');
  const [prechatPhone, setPrechatPhone] = useState('');
  const [prechatSubject, setPrechatSubject] = useState('');
  const [prechatConsent, setPrechatConsent] = useState(false);
  const [prechatBusy, setPrechatBusy] = useState(false);

  // Évaluation de satisfaction (CSAT post-résolution)
  const [csatRating, setCsatRating] = useState<number | null>(null);
  const [csatComment, setCsatComment] = useState('');
  const [csatSent, setCsatSent] = useState(false);
  const [csatBusy, setCsatBusy] = useState(false);
  // Erreurs d'action (escalade, CSAT) : visibles, pas seulement en console.
  const [actionError, setActionError] = useState<string | null>(null);

  const [telephony, setTelephony] = useState<{
    enabled: boolean;
    phone_number: string;
    quicktalk_url?: string;
    button_label?: string;
    widget_display?: string;
  } | null>(null);
  const [availability, setAvailability] = useState<{
    open: boolean;
    state?: 'open' | 'busy' | 'offline';
    waitPhrase: string;
    expectedReplyTime?: string;
    offlineMode?: string;
    offlineBanner?: string;
    collectEmailOffline?: boolean;
    showNextOpening?: boolean;
    hideHumanButtonOffline?: boolean;
  } | null>(null);
  const [offlineEmailDraft, setOfflineEmailDraft] = useState('');
  const [incident, setIncident] = useState<{
    enabled: boolean;
    title: string;
    message: string;
    severity: 'warning' | 'critical';
    pause_new_messages: boolean;
  } | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ storage_path: string; file_name: string; mime_type: string; size_bytes: number; url: string | null }>
  >([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<Status>('bot');
  const sendingRef = useRef(false);

  // Assistance en direct / Co-navigation (DOM Co-browsing RGPD)
  const [cobrowseModalOpen, setCobrowseModalOpen] = useState(false);
  const [cobrowseAgentName, setCobrowseAgentName] = useState<string>('Votre conseiller');
  const [isCobrowsing, setIsCobrowsing] = useState(false);
  const isCobrowsingRef = useRef(false);
  const [cobrowseBusy, setCobrowseBusy] = useState(false);
  const [cobrowseError, setCobrowseError] = useState<string | null>(null);
  const [diagModalOpen, setDiagModalOpen] = useState(false);
  const [diagAgentName, setDiagAgentName] = useState('Votre conseiller');
  const [diagBusy, setDiagBusy] = useState(false);
  const [mediaTestOpen, setMediaTestOpen] = useState(false);
  const [mediaAgentName, setMediaAgentName] = useState('Votre conseiller');
  const [speedTestOpen, setSpeedTestOpen] = useState(false);
  const [speedAgentName, setSpeedAgentName] = useState('Votre conseiller');
  const [screenshotModalOpen, setScreenshotModalOpen] = useState(false);
  const [screenshotAgentName, setScreenshotAgentName] = useState('Votre conseiller');
  const [screenshotBusy, setScreenshotBusy] = useState(false);
  const [screenshotError, setScreenshotError] = useState<string | null>(null);
  const screenshotFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const handledScreenshotIdsRef = useRef<Set<string>>(new Set());
  const [quickAssist, setQuickAssist] = useState<{ agentName: string; code: string } | null>(null);
  // Dernière synchronisation envoyée au serveur (voir quota `cobrowseSync`).
  const lastCobrowseSyncRef = useRef(0);
  // Synchro « trailing » : le dernier état capturé part toujours, même s'il
  // arrive pendant la fenêtre de 1,2 s ou une pause après un 429.
  const cobrowsePendingRef = useRef<{ conversationId: string; vp: Record<string, unknown> } | null>(null);
  const cobrowseSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cobrowseBackoffRef = useRef(0);
  const cobrowseBlockedUntilRef = useRef(0);
  // Dernier signe de vie du conseiller (pointeur, clic, défilement, ping) :
  // sans lui pendant ~10 min, la session est considérée abandonnée.
  const lastAgentSignalRef = useRef(0);
  const endCobrowseAsVisitorRef = useRef<() => void>(() => {});
  const declineDiagRef = useRef<() => void>(() => {});
  const declineScreenshotRef = useRef<() => void>(() => {});
  const rejectCobrowseRef = useRef<() => void>(() => {});

  // Dictée vocale « gérée par IA » : enregistrement → transcription Mistral
  // (Voxtral, UE) + nettoyage LLM. L'audio n'est jamais conservé.
  const [isRecording, setIsRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const maxRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialSiteKey = getSiteKeyFromUrl();
  const siteKeyRef = useRef<string>(initialSiteKey);
  const tokenRef = useRef<string>(getVisitorToken(initialSiteKey));
  const accessTokenRef = useRef<string | null>(null);
  const parentOriginRef = useRef<string | null>(null);
  // En mode embarqué (?embed=1), le widget démarre fermé : on n'envoie pas d'accusé de lecture tant qu'il n'est pas réellement ouvert.
  const widgetOpenRef = useRef<boolean>(
    typeof window !== 'undefined' ? !new URLSearchParams(window.location.search).has('embed') : true
  );
  const soundMutedRef = useRef(false);
  const contextRef = useRef<VisitorContext>({ url: '', os: '', browser: '', device_type: '' });
  const endRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const isTypingActiveRef = useRef(false);
  const lastSessionSyncRef = useRef(0);
  const channelRef = useRef<any>(null);
  const lastAgentMsgIdRef = useRef<string | null>(null);
  const lastReceiptSentRef = useRef<{ convId: string; kind: 'delivered' | 'read'; msgId: string | null } | null>(null);

  useEffect(() => {
    const lastAgent = [...messages].reverse().find((m) => m.sender === 'agent');
    lastAgentMsgIdRef.current = lastAgent?.id ?? null;
  }, [messages]);

  const sendVisitorReceipt = useCallback(
    (kind: 'delivered' | 'read', targetMsgId?: string | null) => {
      if (!conversationId) return;
      const msgId = targetMsgId ?? lastAgentMsgIdRef.current;
      if (!msgId) return;
      const prev = lastReceiptSentRef.current;
      if (prev && prev.convId === conversationId && prev.msgId === msgId) {
        if (prev.kind === kind || prev.kind === 'read') return;
      }
      lastReceiptSentRef.current = { convId: conversationId, kind, msgId };
      widgetFetch('/api/widget/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenRef.current, conversationId, kind })
      }).catch(() => {});
    },
    [conversationId]
  );

  useEffect(() => {
    soundMutedRef.current = soundMuted;
  }, [soundMuted]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  function resetCobrowseSync() {
    if (cobrowseSyncTimerRef.current) clearTimeout(cobrowseSyncTimerRef.current);
    cobrowseSyncTimerRef.current = null;
    cobrowsePendingRef.current = null;
    cobrowseBackoffRef.current = 0;
    cobrowseBlockedUntilRef.current = 0;
  }

  function scheduleCobrowseSync() {
    if (cobrowseSyncTimerRef.current) return;
    const now = Date.now();
    const wait = Math.max(0, 1200 - (now - lastCobrowseSyncRef.current), cobrowseBlockedUntilRef.current - now);
    cobrowseSyncTimerRef.current = setTimeout(flushCobrowseSync, wait);
  }

  function flushCobrowseSync() {
    cobrowseSyncTimerRef.current = null;
    const pending = cobrowsePendingRef.current;
    cobrowsePendingRef.current = null;
    if (!pending || !isCobrowsingRef.current) return;
    lastCobrowseSyncRef.current = Date.now();
    widgetFetch('/api/widget/cobrowse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: tokenRef.current,
        conversationId: pending.conversationId,
        action: 'sync',
        viewport: pending.vp
      })
    })
      .then((res) => {
        if (res.ok) {
          cobrowseBackoffRef.current = 0;
          return;
        }
        if (res.status === 429) {
          // Quota atteint : on ralentit (délai doublé, 5 à 30 s) au lieu d'insister,
          // puis on renvoie une seule fois l'état le plus récent.
          const retryAfter = Number(res.headers.get('Retry-After')) || 0;
          cobrowseBackoffRef.current = Math.min(30000, Math.max(cobrowseBackoffRef.current * 2, retryAfter * 1000, 5000));
          cobrowseBlockedUntilRef.current = Date.now() + cobrowseBackoffRef.current;
          if (!cobrowsePendingRef.current) cobrowsePendingRef.current = pending;
          scheduleCobrowseSync();
        }
      })
      .catch(() => {});
  }

  // Fin de session décidée côté visiteur (bouton, expiration) : coupe l'hôte,
  // les synchros en attente et prévient le conseiller.
  function endCobrowseAsVisitor() {
    isCobrowsingRef.current = false;
    setIsCobrowsing(false);
    resetCobrowseSync();
    postToParent({ type: 'luminae:cobrowse_stop' });
    if (!conversationId) return;
    widgetFetch('/api/widget/cobrowse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenRef.current, conversationId, action: 'stop' }),
      keepalive: true
    }).catch(() => {});
  }

  // Refus de la demande (bouton « Refuser » ou touche Échap).
  async function rejectCobrowse() {
    setCobrowseBusy(true);
    try {
      await widgetFetch('/api/widget/cobrowse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenRef.current,
          conversationId,
          action: 'reject'
        })
      });
    } catch {}
    setCobrowseBusy(false);
    setCobrowseModalOpen(false);
  }

  // Refus du diagnostic : le conseiller en est informé (note interne).
  function declineDiag() {
    setDiagModalOpen(false);
    if (!conversationId) return;
    widgetFetch('/api/widget/media-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenRef.current, conversationId, declined: 'diagnostic' })
    }).catch(() => {});
  }

  function declineScreenshot() {
    setScreenshotModalOpen(false);
    setScreenshotError(null);
    if (!conversationId) return;
    widgetFetch('/api/widget/media-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokenRef.current, conversationId, declined: 'screenshot' })
    }).catch(() => {});
  }

  async function sendCapturedImageFile(file: File) {
    if (!conversationId) return;
    const form = new FormData();
    form.append('file', file);
    form.append('token', tokenRef.current);
    form.append('conversationId', conversationId);
    const upRes = await widgetFetch('/api/widget/attachments', { method: 'POST', body: form });
    const upData = await upRes.json().catch(() => ({}));
    if (!upRes.ok || !upData.attachment) {
      throw new Error(upData.error || 'L’envoi de la capture a échoué.');
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessTokenRef.current) {
      headers['Authorization'] = `Bearer ${accessTokenRef.current}`;
    }
    const msgRes = await widgetFetch('/api/widget/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        conversationId,
        content: 'Capture d’écran envoyée',
        token: tokenRef.current,
        context: contextRef.current,
        attachments: [upData.attachment]
      })
    });
    const msgData = await msgRes.json().catch(() => ({}));
    if (!msgRes.ok) {
      throw new Error(msgData.error || 'La capture n’a pas pu être publiée dans le chat.');
    }
    if (Array.isArray(msgData.messages) && msgData.messages.length > 0) {
      setMessages(msgData.messages);
    }
    if (msgData.conversationId && msgData.conversationId !== conversationId) {
      setConversationId(msgData.conversationId);
    }
    if (msgData.status) {
      setStatus(msgData.status);
    }
    setConversationStarted(true);
    setScreenshotModalOpen(false);
    setScreenshotError(null);
    scrollBottom();
  }

  async function captureAndSendScreenshot() {
    if (!conversationId || screenshotBusy) return;
    setScreenshotError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      screenshotFallbackInputRef.current?.click();
      return;
    }

    setScreenshotBusy(true);

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor' },
        audio: false
      } as MediaStreamConstraints);

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Délai dépassé lors de la capture.')), 5000);
        video.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          reject(new Error('Flux vidéo illisible.'));
        };
      });

      await video.play();
      await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 120)));

      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const maxWidth = 1920;
      const scale = vw > maxWidth ? maxWidth / vw : 1;
      const cw = Math.max(1, Math.round(vw * scale));
      const ch = Math.max(1, Math.round(vh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) throw new Error('Impossible de préparer la capture.');
      ctx2d.drawImage(video, 0, 0, cw, ch);

      // Arrêt immédiat de la capture dès l'image prise
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;

      let blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
      if (!blob) {
        blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      }
      if (!blob) throw new Error('Impossible de générer le fichier image.');

      const ext = blob.type === 'image/png' ? 'png' : 'jpg';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = new File([blob], `capture-ecran-${stamp}.${ext}`, { type: blob.type || 'image/jpeg' });
      await sendCapturedImageFile(file);
    } catch (err: any) {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
        setScreenshotError('Capture annulée. Cliquez sur « Prendre et envoyer la capture » ou importez une image.');
      } else {
        setScreenshotError(err?.message || 'Impossible de prendre la capture d’écran.');
      }
    } finally {
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      setScreenshotBusy(false);
    }
  }

  async function onPickFallbackScreenshot(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || screenshotBusy) return;
    setScreenshotBusy(true);
    setScreenshotError(null);
    try {
      await sendCapturedImageFile(file);
    } catch (err: any) {
      setScreenshotError(err?.message || 'Impossible d’envoyer cette image.');
    } finally {
      setScreenshotBusy(false);
    }
  }

  useEffect(() => {
    endCobrowseAsVisitorRef.current = endCobrowseAsVisitor;
    rejectCobrowseRef.current = rejectCobrowse;
    declineDiagRef.current = declineDiag;
    declineScreenshotRef.current = declineScreenshot;
  });

  useEffect(() => () => resetCobrowseSync(), []);

  // Session fantôme : le conseiller a fermé son onglet sans arrêt propre.
  useEffect(() => {
    if (!isCobrowsing) return;
    lastAgentSignalRef.current = Date.now();
    const id = setInterval(() => {
      if (Date.now() - lastAgentSignalRef.current > 10 * 60 * 1000) endCobrowseAsVisitorRef.current();
    }, 30000);
    return () => clearInterval(id);
  }, [isCobrowsing]);

  // Touche Échap pour fermer les modales accessibles (RGPD / Co-browsing / Diagnostic / Capture).
  useEffect(() => {
    if (!rgpdModalOpen && !cobrowseModalOpen && !diagModalOpen && !screenshotModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (rgpdModalOpen && !rgpdBusy) setRgpdModalOpen(false);
        if (cobrowseModalOpen && !cobrowseBusy) rejectCobrowseRef.current();
        if (diagModalOpen && !diagBusy) declineDiagRef.current();
        if (screenshotModalOpen && !screenshotBusy) declineScreenshotRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    rgpdModalOpen,
    rgpdBusy,
    cobrowseModalOpen,
    cobrowseBusy,
    diagModalOpen,
    diagBusy,
    screenshotModalOpen,
    screenshotBusy
  ]);

  // Libère le micro et le MediaRecorder si le widget est démonté en cours d'enregistrement.
  useEffect(() => {
    return () => {
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {}
      }
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (maxRecordTimerRef.current) clearTimeout(maxRecordTimerRef.current);
    };
  }, []);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
  }, []);

  async function transcribeBlob(blob: Blob) {
    setTranscribing(true);
    try {
      const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
      const fd = new FormData();
      fd.append('token', tokenRef.current);
      fd.append('audio', blob, `dictee.${ext}`);
      const res = await widgetFetch('/api/widget/transcribe', { method: 'POST', body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDictationError(j.error ?? 'La transcription a échoué.');
        return;
      }
      const text = (j.text ?? '').trim();
      if (text) {
        setInput((prev) => {
          const next = prev.trim() ? `${prev.trim()} ${text}` : text;
          return next.slice(0, 2000);
        });
      }
    } catch {
      setDictationError('La transcription a échoué.');
    } finally {
      setTranscribing(false);
    }
  }

  async function toggleVoiceDictation() {
    if (typeof window === 'undefined') return;
    if (isRecording) {
      stopRecording();
      return;
    }
    if (transcribing) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setDictationError('La dictée vocale n’est pas prise en charge par ce navigateur.');
      return;
    }

    setDictationError(null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setDictationError('Microphone indisponible ou refusé.');
      return;
    }

    micStreamRef.current = stream;
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorderRef.current = rec;
    audioChunksRef.current = [];

    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      if (maxRecordTimerRef.current) {
        clearTimeout(maxRecordTimerRef.current);
        maxRecordTimerRef.current = null;
      }
      stream.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      setIsRecording(false);
      const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' });
      audioChunksRef.current = [];
      if (blob.size > 0) void transcribeBlob(blob);
    };
    rec.onerror = () => {
      setIsRecording(false);
      setDictationError('L’enregistrement a échoué.');
    };

    rec.start();
    setIsRecording(true);
    // Borne la durée : coût Mistral et taille de l'envoi.
    maxRecordTimerRef.current = setTimeout(stopRecording, 120_000);
  }

  useEffect(() => {
    try {
      const inIframe = window.self !== window.top || new URLSearchParams(window.location.search).get('embed') === '1';
      setIsEmbedded(inIframe);
    } catch {
      setIsEmbedded(true);
    }
  }, []);

  const postToParent = useCallback((payload: Record<string, unknown>) => {
    try {
      if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        window.parent.postMessage(payload, parentOriginRef.current || '*');
      }
    } catch {}
  }, []);

  // Appel audio WebRTC + partage d'écran complet à la demande
  const call = useVisitorCall({ tokenRef, conversationId, soundMutedRef, postToParent });
  const callSignalRef = useRef(call.handleSignal);
  useEffect(() => {
    callSignalRef.current = call.handleSignal;
  }, [call.handleSignal]);

  const scrollBottom = useCallback(() => {
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }));
  }, []);

  const openScreenshotRequest = useCallback(
    (reqId: string | null | undefined, agentName?: string | null) => {
      if (reqId) {
        if (handledScreenshotIdsRef.current.has(reqId)) return;
        handledScreenshotIdsRef.current.add(reqId);
      }
      setScreenshotAgentName(agentName || 'Votre conseiller');
      setScreenshotError(null);
      setScreenshotModalOpen(true);
      postToParent({ type: 'luminae:open' });
    },
    [postToParent]
  );

  const refreshMessages = useCallback(async () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    lastSessionSyncRef.current = Date.now();
    // Une conversation résolue reste affichée pour permettre le CSAT et la lecture :
    // ne jamais l'écraser par le tableau vide renvoyé par /api/widget/session.
    if (statusRef.current === 'resolved') return;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessTokenRef.current) {
      headers['Authorization'] = `Bearer ${accessTokenRef.current}`;
    }
    try {
      const res = await widgetFetch('/api/widget/session', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          token: tokenRef.current,
          siteKey: siteKeyRef.current || undefined,
          embedded: typeof window !== 'undefined' && window.self !== window.top,
          context: contextRef.current
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.contextToken === 'string') setWidgetContextToken(data.contextToken);
        if (data.telephony) setTelephony(data.telephony);
        if (data.prechat) setPrechat(data.prechat);
        if (data.availability) setAvailability(data.availability);
        setIncident(data.incident ?? null);
        if (data.pendingScreenshot?.id) {
          openScreenshotRequest(data.pendingScreenshot.id, data.pendingScreenshot.agentName);
        }
        if (data.conversation && Array.isArray(data.messages)) {
          const serverMsgs = data.messages as UiMessage[];
          const latestAgent = [...serverMsgs].reverse().find((m) => m.sender === 'agent');
          if (latestAgent && latestAgent.id !== lastAgentMsgIdRef.current) {
            lastAgentMsgIdRef.current = latestAgent.id;
            rememberSeenAgentMsgId(siteKeyRef.current, latestAgent.id);
            if (!widgetOpenRef.current && data.conversation.status !== 'resolved') {
              postToParent({ type: 'luminae:open' });
            }
          }
          setMessages((prev) => {
            if (serverMsgs.length > prev.filter((m) => !m.failed && !m.id.startsWith('sys_rgpd_')).length) {
              const last = serverMsgs[serverMsgs.length - 1];
              if ((last?.sender === 'bot' || last?.sender === 'agent') && !soundMutedRef.current) {
                playVisitorMessageSound();
              }
            }
            // Conserver les messages locaux en échec et les confirmations synthétiques RGPD.
            const preserved = prev.filter((m) => m.failed || m.id.startsWith('sys_rgpd_'));
            return preserved.length > 0 ? [...serverMsgs, ...preserved] : serverMsgs;
          });
        }
        if (data.feedback) setFeedbacks(data.feedback);
        if (data.conversation?.status) setStatus(data.conversation.status);
      }
    } catch {}
  }, [openScreenshotRequest, postToParent]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const url = await detectPageUrl(parentOriginRef);
      const device = parseUserAgent(navigator.userAgent);
      contextRef.current = { url, os: device.os, browser: device.browser, device_type: device.device_type };

      const supabase = supabaseBrowser();
      let session = (await supabase.auth.getSession()).data.session;
      if (!session) {
        const { data } = await supabase.auth.signInAnonymously().catch(() => ({ data: { session: null } }));
        session = data?.session ?? null;
      }

      if (session?.access_token) {
        accessTokenRef.current = session.access_token;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
      }

      try {
        const res = await widgetFetch('/api/widget/session', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            token: tokenRef.current,
            siteKey: siteKeyRef.current || undefined,
            embedded: typeof window !== 'undefined' && window.self !== window.top,
            context: contextRef.current
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Session impossible');
        if (cancelled) return;
        if (typeof data.contextToken === 'string') {
          setWidgetContextToken(data.contextToken);
        }
        setSettings(data.settings);
      if (data.settings) {
        postToParent({
          type: 'luminae:branding',
          accent_color: data.settings.accent_color || '',
          avatar_url: data.settings.avatar_url || ''
        });
      }
        if (data.telephony) setTelephony(data.telephony);
        if (data.prechat) setPrechat(data.prechat);
        if (data.availability) setAvailability(data.availability);
        setIncident(data.incident ?? null);
        if (data.pendingScreenshot?.id) {
          openScreenshotRequest(data.pendingScreenshot.id, data.pendingScreenshot.agentName);
        }
        if (data.triggers) {
          postToParent({ type: 'luminae:triggers', triggers: data.triggers });
        }
        const loadedMsgs = (data.messages ?? []) as UiMessage[];
        setMessages(loadedMsgs);
        setFeedbacks(data.feedback ?? {});
        if (data.conversationId) setConversationId(data.conversationId);
        setVisitorName(data.visitorName ?? null);
        if (data.conversation) {
          setConversationStarted(true);
          setStatus(data.conversation.status);
        }
        const latestAgent = [...loadedMsgs].reverse().find((m) => m.sender === 'agent');
        if (latestAgent) {
          const lastMsg = loadedMsgs[loadedMsgs.length - 1];
          const hasVisitorMsg = loadedMsgs.some((m) => m.sender === 'visitor');
          const seenAgentId = getSeenAgentMsgId(siteKeyRef.current);
          lastAgentMsgIdRef.current = latestAgent.id;
          const isFreshReplyWhileClosed =
            lastMsg?.sender === 'agent' &&
            hasVisitorMsg &&
            data.conversation?.status !== 'resolved' &&
            seenAgentId !== latestAgent.id &&
            (seenAgentId !== null || Date.now() - new Date(latestAgent.created_at).getTime() < 30 * 60 * 1000);
          if (isFreshReplyWhileClosed && !widgetOpenRef.current) {
            postToParent({ type: 'luminae:open' });
          }
          rememberSeenAgentMsgId(siteKeyRef.current, latestAgent.id);
        }
        setPhase('ready');
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : null);
          setPhase('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [postToParent, openScreenshotRequest]);

  // Resynchronise le bandeau d'urgence et les messages au retour sur l'onglet/fenêtre
  useEffect(() => {
    if (phase !== 'ready') return;
    const syncOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastSessionSyncRef.current < 5000) return;
      void refreshMessages();
    };
    document.addEventListener('visibilitychange', syncOnReturn);
    window.addEventListener('focus', syncOnReturn);
    return () => {
      document.removeEventListener('visibilitychange', syncOnReturn);
      window.removeEventListener('focus', syncOnReturn);
    };
  }, [phase, refreshMessages]);

  // Écoute des messages provenant du site hôte (navigation, co-browsing) avec validation d'origine (SEC-H03)
  useEffect(() => {
    const onHostMessage = (e: MessageEvent) => {
      if (typeof window !== 'undefined' && window.self !== window.top && e.source !== window.parent) return;
      if (!e.data || typeof e.data !== 'object') return;
      if (parentOriginRef.current && e.origin !== parentOriginRef.current) return;

      if (e.data.type === 'luminae:init' || e.data.type === 'luminae:navigation') {
        if (!parentOriginRef.current && e.origin && e.origin !== 'null') {
          parentOriginRef.current = e.origin;
        }
        if (typeof e.data.open === 'boolean') {
          widgetOpenRef.current = e.data.open;
        }
        const href = typeof e.data.href === 'string' ? e.data.href : '';
        const title = typeof e.data.title === 'string' ? e.data.title : '';
        if (href) {
          contextRef.current.url = href;
          if (title) contextRef.current.title = title;
          if (conversationId && conversationStarted) {
            widgetFetch('/api/widget/navigation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                token: tokenRef.current,
                conversationId,
                url: href,
                title
              })
            }).catch(() => {});
          }
        }
      } else if (e.data.type === 'luminae:cobrowse_viewport_sync') {
        // Envoi du viewport assaini (+ résumé DOM wireframe RGPD) exclusivement via le serveur
        // (garantit le masquage RGPD et évite d'autoriser INSERT libre du visiteur sur conv:{id}).
        if (conversationId && isCobrowsingRef.current) {
          const safeTitle = typeof e.data.title === 'string' ? maskSensitiveText(e.data.title) : '';
          const safeElements = Array.isArray(e.data.elementsSummary)
            ? sanitizeElementsSummary(e.data.elementsSummary)
            : undefined;
          const vp = {
            url: e.data.url,
            title: safeTitle,
            scrollX: e.data.scrollX,
            scrollY: e.data.scrollY,
            viewportWidth: e.data.viewportWidth,
            viewportHeight: e.data.viewportHeight,
            docWidth: e.data.docWidth,
            docHeight: e.data.docHeight,
            ...(safeElements ? { elementsSummary: safeElements } : {})
          };

          cobrowsePendingRef.current = { conversationId, vp };
          scheduleCobrowseSync();
        }
      } else if (e.data.type === 'luminae:cobrowse_stop_from_host') {
        // Le visiteur a cliqué sur "Arrêter l'assistance" depuis la bannière hôte
        isCobrowsingRef.current = false;
        setIsCobrowsing(false);
        resetCobrowseSync();
        if (conversationId) {
          widgetFetch('/api/widget/cobrowse', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token: tokenRef.current,
              conversationId,
              action: 'stop'
            })
          }).catch(() => {});
        }
      } else if (e.data.type === 'luminae:diagnostic_data' && e.data.diagnostic) {
        if (conversationId) {
          widgetFetch('/api/widget/diagnostic', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token: tokenRef.current,
              conversationId,
              diagnostic: e.data.diagnostic
            })
          })
            .catch(() => {})
            .finally(() => {
              setDiagBusy(false);
              setDiagModalOpen(false);
            });
        }
      } else if (e.data.type === 'luminae:identify' && e.data.identity && typeof e.data.identity === 'object') {
        const idObj = e.data.identity as Record<string, unknown>;
        widgetFetch('/api/widget/identify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: tokenRef.current,
            conversationId: conversationId ?? undefined,
            ...idObj
          })
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            if (!j) return;
            if (j.visitorName) setVisitorName(j.visitorName);
            if (j.profileWelcome || Array.isArray(j.profileSuggestions)) {
              setSettings((prev) =>
                prev
                  ? {
                      ...prev,
                      ...(j.profileWelcome ? { welcome_message: j.profileWelcome } : {}),
                      ...(Array.isArray(j.profileSuggestions) ? { suggestions: j.profileSuggestions } : {})
                    }
                  : prev
              );
            }
          })
          .catch(() => {});
      } else if (e.data.type === 'luminae:visibility') {
        const opened = Boolean(e.data.open);
        widgetOpenRef.current = opened;
        if (opened && conversationId && typeof document !== 'undefined' && document.visibilityState === 'visible') {
          sendVisitorReceipt('read');
        }
      } else if (e.data.type === 'luminae:proactive_open') {
        const promptHint = typeof e.data.suggestedPrompt === 'string' ? e.data.suggestedPrompt.trim() : '';
        if (promptHint) {
          setInput((prev) => (prev.trim() ? prev : promptHint));
        }
      }
    };
    window.addEventListener('message', onHostMessage);
    return () => window.removeEventListener('message', onHostMessage);
  }, [conversationId, conversationStarted, sendVisitorReceipt]);

  // Accusé « Lu » dès que l'onglet redevient visible et que le widget est ouvert
  useEffect(() => {
    if (!conversationId) return;
    const onVisible = () => {
      if (widgetOpenRef.current && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        sendVisitorReceipt('read');
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [conversationId, sendVisitorReceipt]);

  // Temps réel conversationnel avec écoute privée et token
  useEffect(() => {
    if (!conversationId) return;
    const supabase = supabaseBrowser();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let disposed = false;

    (async () => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (accessToken) {
        accessTokenRef.current = accessToken;
        await supabase.realtime.setAuth(accessToken);
      }
      if (disposed) return;
      // Canal privé (session anonyme du visiteur, policy « visiteur recoit sa
      // conversation ») : voir `src/lib/broadcast.ts`.
      channel = supabase.channel(`conv:${conversationId}`, { config: { private: true } });
      channelRef.current = channel;
      channel
        .on('broadcast', { event: 'message:new' }, ({ payload }: { payload: any }) => {
          const msg = payload as UiMessage;
          if (msg.sender === 'bot') {
            setStreamingBotText('');
          }
          if (msg.sender === 'agent') {
            const canSeeNow =
              widgetOpenRef.current &&
              typeof document !== 'undefined' &&
              document.visibilityState === 'visible';
            sendVisitorReceipt(canSeeNow ? 'read' : 'delivered', msg.id);
            if (lastAgentMsgIdRef.current !== msg.id) {
              lastAgentMsgIdRef.current = msg.id;
              rememberSeenAgentMsgId(siteKeyRef.current, msg.id);
              if (!widgetOpenRef.current && statusRef.current !== 'resolved') {
                postToParent({ type: 'luminae:open' });
              }
            }
          }
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            if (msg.sender === 'visitor') {
              const idx = prev.findIndex((m) => m.temp && m.content === msg.content);
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = msg;
                return copy;
              }
            } else if (msg.sender === 'bot' || msg.sender === 'agent') {
              if (!soundMutedRef.current) {
                playVisitorMessageSound();
              }
            }
            return [...prev, msg];
          });
          setTypingFrom(null);
          scrollBottom();
        })
        .on('broadcast', { event: 'message:update' }, ({ payload }: { payload: any }) => {
          // Un message d'agent corrigé par le conseiller : on met à jour la bulle
          // sur place (jamais un nouveau message, aucune notification sonore).
          if (!payload?.id || payload.internal_note) return;
          const msg = payload as UiMessage;
          setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)));
        })
        .on('broadcast', { event: 'message:delete' }, ({ payload }: { payload: any }) => {
          const id = payload?.id;
          if (!id) return;
          setMessages((prev) => prev.filter((m) => m.id !== id));
        })
        .on('broadcast', { event: 'message:stream' }, ({ payload }: { payload: any }) => {
          if (payload?.done) {
            setStreamingBotText('');
            return;
          }
          if (typeof payload?.content === 'string') {
            setStreamingBotText(payload.content);
            scrollBottom();
          }
        })
        .on('broadcast', { event: 'typing' }, ({ payload }: { payload: any }) => {
          const p = payload as { from: string; on: boolean };
          if (p.from !== 'visitor') setTypingFrom(p.on ? (p.from === 'agent' ? 'agent' : 'bot') : null);
        })
        .on('broadcast', { event: 'conversation:update' }, ({ payload }: { payload: any }) => {
          const p = payload as { status?: Status };
          if (p.status) setStatus(p.status);
        })
        .on('broadcast', { event: 'cobrowse:request' }, ({ payload }: { payload: any }) => {
          setCobrowseAgentName(payload?.agent_name || 'Votre conseiller');
          setCobrowseError(null);
          setCobrowseModalOpen(true);
          // Le widget peut être replié : sans l'ouvrir, la demande resterait
          // invisible et le conseiller attendrait indéfiniment.
          postToParent({ type: 'luminae:open' });
        })
        .on('broadcast', { event: 'cobrowse:ping' }, () => {
          lastAgentSignalRef.current = Date.now();
        })
        .on('broadcast', { event: 'cobrowse:cursor' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_cursor', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:click' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_click', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:scroll' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_scroll', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:scroll_top' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_scroll_top', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:draw' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_draw', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:clear_draw' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_clear_draw', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:fill' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_fill', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:navigate' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_navigate', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:refresh' }, ({ payload }: { payload: any }) => {
          lastAgentSignalRef.current = Date.now();
          postToParent({ type: 'luminae:cobrowse_refresh', ...payload });
        })
        .on('broadcast', { event: 'cobrowse:stop' }, () => {
          resetCobrowseSync();
          isCobrowsingRef.current = false;
          setIsCobrowsing(false);
          setCobrowseModalOpen(false);
          postToParent({ type: 'luminae:cobrowse_stop' });
        })
        .on('broadcast', { event: 'call:invite' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:invite', payload)
        )
        .on('broadcast', { event: 'call:offer' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:offer', payload)
        )
        .on('broadcast', { event: 'call:answer' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:answer', payload)
        )
        .on('broadcast', { event: 'call:ice' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:ice', payload)
        )
        .on('broadcast', { event: 'call:screen_request' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:screen_request', payload)
        )
        .on('broadcast', { event: 'call:hangup' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:hangup', payload)
        )
        .on('broadcast', { event: 'diagnostic:request' }, ({ payload }: { payload: any }) => {
          setDiagAgentName(payload?.agent_name || 'Votre conseiller');
          setDiagModalOpen(true);
          postToParent({ type: 'luminae:open' });
        })
        .on('broadcast', { event: 'assist:media_test' }, ({ payload }: { payload: any }) => {
          setMediaAgentName(payload?.agent_name || 'Votre conseiller');
          setMediaTestOpen(true);
          postToParent({ type: 'luminae:open' });
        })
        .on('broadcast', { event: 'assist:speed_test' }, ({ payload }: { payload: any }) => {
          setSpeedAgentName(payload?.agent_name || 'Votre conseiller');
          setSpeedTestOpen(true);
          postToParent({ type: 'luminae:open' });
        })
        .on('broadcast', { event: 'assist:screenshot' }, ({ payload }: { payload: any }) => {
          openScreenshotRequest(payload?.id ?? null, payload?.agent_name);
        })
        .on('broadcast', { event: 'incident:update' }, ({ payload }: { payload: any }) => {
          const inc = payload?.incident;
          setIncident(inc && inc.enabled ? inc : null);
        })
        .on('broadcast', { event: 'assist:quick_assist' }, ({ payload }: { payload: any }) => {
          if (typeof payload?.code === 'string' && payload.code.trim()) {
            setQuickAssist({
              agentName: payload?.agent_name || 'Votre conseiller',
              code: payload.code.trim()
            });
            postToParent({ type: 'luminae:open' });
          }
        })
        .subscribe((st) => {
          setRealtimeConnected(st === 'SUBSCRIBED');
          if (st === 'SUBSCRIBED' && lastAgentMsgIdRef.current) {
            const canSeeNow =
              widgetOpenRef.current &&
              typeof document !== 'undefined' &&
              document.visibilityState === 'visible';
            sendVisitorReceipt(canSeeNow ? 'read' : 'delivered', lastAgentMsgIdRef.current);
          }
        });
    })();

    return () => {
      disposed = true;
      setRealtimeConnected(false);
      channelRef.current = null;
      if (channel) supabase.removeChannel(channel);
    };
  }, [conversationId, scrollBottom, postToParent, sendVisitorReceipt, openScreenshotRequest]);

  // Filet de sécurité anti-429 (SEC-H05) : polling espacé uniquement si la conversation a démarré
  useEffect(() => {
    if (phase !== 'ready' || !conversationStarted) return;
    const intervalTime = realtimeConnected
      ? 35000
      : status === 'waiting' || status === 'assigned'
        ? 15000
        : 25000;
    const timer = setInterval(() => {
      refreshMessages();
    }, intervalTime);
    return () => clearInterval(timer);
  }, [phase, conversationStarted, realtimeConnected, status, refreshMessages]);

  useEffect(() => {
    if (phase === 'ready') scrollBottom();
  }, [phase, messages.length, scrollBottom]);

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !conversationId) return;
    if (pendingAttachments.length >= 3) {
      setActionError('Maximum 3 pièces jointes par message.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setActionError('Fichier trop volumineux (max 5 Mo).');
      return;
    }
    setUploadingFile(true);
    setActionError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('token', tokenRef.current);
      form.append('conversationId', conversationId);
      const res = await widgetFetch('/api/widget/attachments', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.attachment) {
        setActionError(data.error || 'Le fichier n’a pas pu être envoyé.');
        return;
      }
      setPendingAttachments((prev) => [...prev, data.attachment]);
    } catch {
      setActionError('Erreur réseau lors de l’envoi du fichier.');
    } finally {
      setUploadingFile(false);
    }
  }

  const stopTypingPing = useCallback(() => {
    if (typingTimer.current) {
      clearTimeout(typingTimer.current);
      typingTimer.current = null;
    }
    if (!isTypingActiveRef.current || !conversationId || !conversationStarted) {
      isTypingActiveRef.current = false;
      return;
    }
    isTypingActiveRef.current = false;
    lastTypingSent.current = 0;
    widgetFetch('/api/widget/typing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, typing: false, preview: '', token: tokenRef.current })
    }).catch(() => {});
  }, [conversationId, conversationStarted]);

  async function send(content: string) {
    const text = content.trim();
    const attsToSend = pendingAttachments;
    if ((!text && attsToSend.length === 0) || sending || sendingRef.current) return;
    stopTypingPing();
    sendingRef.current = true;
    setSending(true);
    setActionError(null);
    setInput('');
    setPendingAttachments([]);
    const tempId = `tmp-${Date.now()}`;
    const optimistic: UiMessage = {
      id: tempId,
      sender: 'visitor',
      content: text || 'Pièce jointe',
      created_at: new Date().toISOString(),
      attachments: attsToSend.map((a, idx) => ({
        id: `tmp-att-${idx}`,
        url: a.url,
        file_name: a.file_name,
        mime_type: a.mime_type
      })),
      temp: true
    };
    setMessages((prev) => [...prev, optimistic]);
    scrollBottom();

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessTokenRef.current) {
      headers['Authorization'] = `Bearer ${accessTokenRef.current}`;
    }

    try {
      const res = await widgetFetch('/api/widget/messages', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          conversationId,
          content: text,
          token: tokenRef.current,
          context: contextRef.current,
          ...(attsToSend.length > 0 ? { attachments: attsToSend } : {})
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429 && typeof data.error === 'string') {
          setActionError(data.error);
        }
        throw new Error(data.error || 'Échec de l’envoi');
      }
      if (data.conversationId && data.conversationId !== conversationId) {
        setConversationId(data.conversationId);
      }
      if (data.status) {
        setStatus(data.status);
      }
      if (Array.isArray(data.messages) && data.messages.length > 0) {
        setMessages(data.messages);
      }
      setConversationStarted(true);
    } catch {
      setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, failed: true } : m)));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  /**
   * Réessaie un message en échec. Le texte n'est jamais perdu : il reste dans
   * la bulle et repart tel quel, sans que le visiteur ait à le retaper.
   */
  async function retryFailed(messageId: string) {
    const msg = messages.find((m) => m.id === messageId);
    if (!msg || sending) return;
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
    await send(msg.content);
  }

  async function askHuman() {
    setActionError(null);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessTokenRef.current) {
      headers['Authorization'] = `Bearer ${accessTokenRef.current}`;
    }
    try {
      const res = await widgetFetch('/api/widget/escalate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          conversationId,
          token: tokenRef.current,
          context: contextRef.current
        })
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.conversationId && data.conversationId !== conversationId) {
          setConversationId(data.conversationId);
        }
        setStatus(data.status ?? 'waiting');
        if (Array.isArray(data.messages) && data.messages.length > 0) {
          setMessages(data.messages);
        }
        setConversationStarted(true);
      } else {
        const data = await res.json().catch(() => ({}));
        setActionError(data.error ?? 'Impossible de joindre un conseiller pour le moment. Réessayez dans un instant.');
      }
    } catch {
      setActionError('Connexion interrompue : le conseiller n’a pas été notifié. Réessayez.');
    }
  }

  async function restartConversation() {
    if (isCobrowsing) {
      resetCobrowseSync();
      isCobrowsingRef.current = false;
      setIsCobrowsing(false);
      setCobrowseModalOpen(false);
      postToParent({ type: 'luminae:cobrowse_stop' });
    }
    if (call.status !== 'idle') {
      call.hangup().catch(() => {});
    }
    // Conserver le même token visiteur pour préserver l'historique multi-conversations côté conseiller.
    setConversationId(null);
    setMessages([]);
    setFeedbacks({});
    setStatus('bot');
    setConversationStarted(false);
    setActionError(null);
    setStreamingBotText('');
    setCsatRating(null);
    setCsatComment('');
    setCsatSent(false);
    setTypingFrom(null);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessTokenRef.current) {
      headers['Authorization'] = `Bearer ${accessTokenRef.current}`;
    }
    try {
      const res = await widgetFetch('/api/widget/session', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          token: tokenRef.current,
          siteKey: siteKeyRef.current || undefined,
          embedded: typeof window !== 'undefined' && window.self !== window.top,
          forceNewConversation: true,
          context: contextRef.current
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.contextToken === 'string') setWidgetContextToken(data.contextToken);
        if (data.conversationId) setConversationId(data.conversationId);
      }
    } catch {}
  }

  async function vote(messageId: string, value: 'up' | 'down') {
    setFeedbacks((prev) => ({ ...prev, [messageId]: value }));
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessTokenRef.current) {
      headers['Authorization'] = `Bearer ${accessTokenRef.current}`;
    }
    widgetFetch('/api/widget/feedback', {
      method: 'POST',
      headers,
      body: JSON.stringify({ messageId, value, token: tokenRef.current })
    }).catch(() => {});
  }

  async function submitName() {
    const n = nameDraft.trim();
    if (!n) return;
    setVisitorName(n);
    setNameDraft('');
    widgetFetch('/api/widget/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: n, token: tokenRef.current })
    }).catch(() => {});
  }

  async function submitPrechat(e: React.FormEvent) {
    e.preventDefault();
    if (prechatBusy) return;
    setPrechatBusy(true);
    setActionError(null);
    try {
      const res = await widgetFetch('/api/widget/identify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenRef.current,
          name: prechatName.trim() || 'Visiteur',
          email: prechatEmail.trim(),
          company: prechatCompany.trim(),
          phone: prechatPhone.trim(),
          subject: prechatSubject.trim()
        })
      });
      if (res.ok) {
        const data = await res.json();
        setVisitorName(data.visitorName ?? prechatName.trim());
        setPrechatDismissed(true);
        if (data.contactSaved === false) {
          setActionError(
            'Votre prénom a bien été enregistré, mais vos coordonnées n’ont pas pu l’être. Vous pouvez nous les communiquer dans la conversation.'
          );
        }
      } else {
        // Ne pas fermer le formulaire en silence : le visiteur doit savoir que
        // ses coordonnées n'ont pas été enregistrées (il peut réessayer ou
        // continuer sans, mais en connaissance de cause).
        const data = await res.json().catch(() => ({}));
        setActionError(data.error ?? 'Vos coordonnées n’ont pas pu être enregistrées. Réessayez.');
      }
    } catch {
      setActionError('Vos coordonnées n’ont pas pu être enregistrées (connexion interrompue).');
    }
    setPrechatBusy(false);
  }

  async function submitRgpdRequest() {
    if (rgpdBusy) return;
    setRgpdBusy(true);
    setActionError(null);
    try {
      const res = await widgetFetch('/api/widget/erase-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenRef.current,
          conversationId
        })
      });
      const data = await res.json();
      if (res.ok) {
        setRgpdSent(true);
      } else {
        setActionError(data.error || 'Erreur lors de la demande.');
      }
    } catch {
      setActionError('Impossible de contacter le serveur.');
    }
    setRgpdBusy(false);
  }

  async function submitCsat(rating: number, commentText?: string) {
    if (!conversationId || csatBusy) return;
    setCsatBusy(true);
    setActionError(null);
    try {
      const res = await widgetFetch('/api/widget/csat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId,
          token: tokenRef.current,
          rating,
          comment: commentText ?? csatComment
        })
      });
      if (res.ok) {
        setCsatRating(rating);
        setCsatSent(true);
      } else {
        const data = await res.json().catch(() => ({}));
        setActionError(data.error ?? 'Votre évaluation n’a pas pu être envoyée. Réessayez.');
      }
    } catch {
      setActionError('Votre évaluation n’a pas pu être envoyée (connexion interrompue).');
    } finally {
      setCsatBusy(false);
    }
  }

  const onInput = useCallback(
    (val: string) => {
      setInput(val);
      if (!conversationId || !conversationStarted) return;
      const trimmed = val.trim();
      if (!trimmed) {
        stopTypingPing();
        return;
      }

      const ping = (typing: boolean, previewText = '') =>
        widgetFetch('/api/widget/typing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId,
            typing,
            preview: previewText,
            token: tokenRef.current
          })
        }).catch(() => {});

      const now = Date.now();
      if (!isTypingActiveRef.current || now - lastTypingSent.current > 900) {
        lastTypingSent.current = now;
        isTypingActiveRef.current = true;
        ping(true, trimmed.slice(0, 160));
      }
      if (typingTimer.current) clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => {
        isTypingActiveRef.current = false;
        lastTypingSent.current = 0;
        ping(false, '');
      }, 2500);
    },
    [conversationId, conversationStarted, stopTypingPing]
  );

  const accent = settings?.accent_color ?? '#0B7A6E';
  const botName = settings?.bot_name ?? 'Assistant Luminae';
  const hasVisitorMessage = messages.some((m) => m.sender === 'visitor');

  const availState = availability?.state ?? (availability ? (availability.open ? 'open' : 'offline') : 'open');
  const isTeamOffline = availState === 'offline';
  const isChatPausedOffline = isTeamOffline && availability?.offlineMode === 'pause_chat';
  const chatPaused = Boolean(incident?.enabled && incident?.pause_new_messages) || isChatPausedOffline;
  const hideHumanButton = isTeamOffline && Boolean(availability?.hideHumanButtonOffline);

  const statusLine =
    status === 'bot'
      ? availState === 'offline'
        ? availability?.showNextOpening !== false && availability?.waitPhrase
          ? availability.waitPhrase
          : 'Équipe actuellement fermée'
        : availState === 'busy'
          ? 'Conseillers occupés · Bot disponible'
          : availability?.expectedReplyTime
            ? `Répond en ${availability.expectedReplyTime}`
            : 'Assistant IA · En ligne'
      : status === 'waiting'
        ? isTeamOffline
          ? availability?.waitPhrase || 'Message enregistré pour notre retour'
          : 'Conseiller notifié'
        : status === 'assigned'
          ? 'Conseiller en ligne'
          : 'Terminée';

  if (phase === 'loading') {
    return (
      <div className={cn('flex min-h-[100dvh] w-full items-center justify-center bg-mist-100', isEmbedded ? 'p-0' : 'p-0 sm:p-4')}>
        <main
          className={cn(
            'flex h-[100dvh] w-full flex-col items-center justify-center gap-4 bg-gradient-to-b from-white to-mist',
            !isEmbedded && 'sm:h-[680px] sm:max-w-[420px] sm:rounded-3xl sm:border sm:border-mist-300/80 sm:shadow-2xl'
          )}
        >
          <BotOrb size={56} />
          <p className="font-display text-xs font-semibold text-ink-600">Connexion à Luminae…</p>
        </main>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className={cn('flex min-h-[100dvh] w-full items-center justify-center bg-mist-100', isEmbedded ? 'p-0' : 'p-0 sm:p-4')}>
        <main
          className={cn(
            'flex h-[100dvh] w-full flex-col items-center justify-center gap-3 bg-gradient-to-b from-white to-mist px-6 text-center',
            !isEmbedded && 'sm:h-[680px] sm:max-w-[420px] sm:rounded-3xl sm:border sm:border-mist-300/80 sm:shadow-2xl'
          )}
        >
          <p className="font-display text-sm font-bold text-ink">L’assistant n’a pas pu être chargé.</p>
          <p className="text-xs text-ink-500">
            {loadError || 'Vérifiez votre connexion Internet puis réessayez.'}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="btn-moment btn-moment-primary mt-2 rounded-xl px-5 py-2.5 text-xs font-semibold"
          >
            Réessayer
          </button>
        </main>
      </div>
    );
  }

  const quicktalkSafe = telephony?.quicktalk_url ? safeHref(telephony.quicktalk_url) : undefined;
  const callHref =
    quicktalkSafe
      ? quicktalkSafe
      : telephony?.phone_number
        ? `tel:${telephony.phone_number.replace(/[\s.-]/g, '')}`
        : undefined;
  const showPrechat =
    Boolean(prechat?.enabled) &&
    !visitorName &&
    !prechatDismissed &&
    (prechat?.mode === 'always' || isTeamOffline || status === 'waiting');

  return (
    <div className={cn('flex min-h-[100dvh] w-full items-center justify-center bg-mist-100', isEmbedded ? 'p-0' : 'p-0 sm:p-4 md:p-6')}>
      <main
        className={cn(
          'flex h-[100dvh] w-full flex-col overflow-hidden bg-mist-100 font-sans text-ink',
          !isEmbedded && 'sm:h-[700px] sm:max-w-[420px] sm:rounded-3xl sm:border sm:border-mist-300/80 sm:shadow-2xl sm:ring-1 sm:ring-black/5'
        )}
        style={{ '--accent': accent, '--focus-color': accent } as React.CSSProperties}
      >
      {/* ── En-tête de chat coloré et contrasté ──────────────────────────────── */}
      <header
        className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white shadow-sm sm:pt-3"
        style={{ background: `linear-gradient(135deg, ${accent} 0%, #091E28 165%)` }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {status === 'bot' ? (
            <BotOrb size={36} accent={accent} glow speed={typingFrom === 'bot' ? 1.8 : 1} />
          ) : (
            <AgentAvatar name={botName} size={36} />
          )}
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-bold tracking-tight text-white">{botName}</h1>
            <p className="flex items-center gap-1.5 truncate text-[11px] font-medium text-white/85">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  status === 'bot' ? 'bg-aurora-400 animate-pulse' : 'bg-white'
                }`}
                aria-hidden
              />
              <span className="truncate">{statusLine}</span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {telephony?.enabled && callHref && telephony.widget_display !== 'action_card' && (
            <a
              href={callHref}
              target={quicktalkSafe ? '_blank' : undefined}
              rel="noopener noreferrer"
              aria-label="Appeler notre équipe"
              title={`Appeler notre équipe : ${telephony.phone_number || ''}`}
              className="flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-xs transition hover:bg-white/25"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
              <span className="hidden sm:inline">{telephony.button_label || 'Appeler'}</span>
            </a>
          )}

          <button
            onClick={() => setSoundMuted((m) => !m)}
            aria-label={soundMuted ? 'Activer le son' : 'Couper le son'}
            title={soundMuted ? 'Activer le son' : 'Couper le son'}
            className="btn-moment-icon flex h-8 w-8 items-center justify-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"
          >
            {soundMuted ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 5L6 9H2v6h4l5 4V5zM19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            )}
          </button>

          <button
            onClick={restartConversation}
            aria-label="Nouvelle conversation"
            title="Nouvelle conversation"
            className="btn-moment-icon flex h-8 w-8 items-center justify-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
            </svg>
          </button>

          {isEmbedded && (
            <button
              onClick={() => postToParent({ type: 'luminae:close' })}
              aria-label="Fermer le chat"
              title="Fermer"
              className="btn-moment-icon flex h-8 w-8 items-center justify-center rounded-full text-white/85 hover:bg-white/15 hover:text-white"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      </header>

      {/* ── Bandeau Mode Incident (activable en 1 clic depuis l'Admin) ───────── */}
      {incident?.enabled && (
        <div
          role="alert"
          className={cn(
            'relative shrink-0 animate-slide-up border-b px-4 py-3 text-white shadow-pop',
            incident.severity === 'critical'
              ? 'border-coral-300/60 bg-gradient-to-r from-coral-700 via-coral-600 to-coral-700'
              : 'border-sun-300/80 bg-gradient-to-r from-sun-700 via-sun-600 to-sun-700'
          )}
        >
          <div className="flex items-start gap-2.5">
            <span className="relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/20 ring-1 ring-white/30">
              <Icon name="alert" className="h-4 w-4 text-white" />
              <span
                className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-ping rounded-full bg-white opacity-80"
                aria-hidden
              />
              <span
                className={cn(
                  'absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-white ring-2',
                  incident.severity === 'critical' ? 'ring-coral-700' : 'ring-sun-700'
                )}
                aria-hidden
              />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                  {incident.severity === 'critical' ? 'Incident critique' : 'Incident en cours'}
                </span>
                <p className="text-xs font-bold leading-snug text-white">{incident.title}</p>
              </div>
              <p className="mt-1 text-[11.5px] leading-snug text-white/95">{incident.message}</p>
            </div>
          </div>
        </div>
      )}

      {/* ── Bandeau Hors horaires / Fermeture (configurable dans Admin -> Horaires) ── */}
      {isTeamOffline && availability?.offlineBanner && (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-b border-mist-200 bg-mist-50 px-4 py-2 text-[11px] font-medium text-ink-600"
        >
          <Icon name="clock" className="h-3.5 w-3.5 shrink-0 text-ink-500" />
          <span className="truncate">{availability.offlineBanner}</span>
        </div>
      )}

      {/* ── Fil de messages & Accueil ────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        <div className="space-y-3.5">
          {/* Premier message d'accueil façon vrai chat (bulle entrante directe) */}
          {!hasVisitorMessage && settings && (
            <div className="animate-fade-in flex items-end gap-2 pt-1">
              <div className="shrink-0">
                <BotOrb size={28} accent={accent} />
              </div>
              <div className="max-w-[84%] space-y-2">
                <div className="rounded-2xl rounded-bl-sm border border-mist-200/80 bg-white px-3.5 py-2.5 text-[13px] leading-relaxed text-ink shadow-card">
                  {settings.welcome_message}
                </div>

                {telephony?.enabled && callHref && telephony.widget_display !== 'header' && (
                  <a
                    href={callHref}
                    target={quicktalkSafe ? '_blank' : undefined}
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl border border-lagoon-200 bg-white px-3 py-2 text-xs font-semibold text-lagoon-700 shadow-card transition hover:bg-lagoon-50"
                  >
                    <Icon name="phone" className="h-3.5 w-3.5" />
                    <span>{telephony.button_label || 'Appeler notre équipe'}</span>
                    {telephony.phone_number && <span className="font-mono text-[11px] text-ink-500">{telephony.phone_number}</span>}
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Formulaire Pré-chat de qualification */}
          {showPrechat && (
            <form
              onSubmit={submitPrechat}
              className="animate-slide-up rounded-2xl border border-lagoon-300/80 bg-white p-4 shadow-panel space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-xs font-bold text-ink">
                    {prechat?.title || 'Présentez-vous brièvement'}
                  </h3>
                  <p className="text-[11px] text-ink-500">
                    {prechat?.subtitle || 'Pour vous répondre avec précision.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPrechatDismissed(true)}
                  className="text-[11px] font-medium text-ink-400 hover:text-ink"
                >
                  Passer
                </button>
              </div>

              {(prechat?.require_name ?? true) && (
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={prechatName}
                  onChange={(e) => setPrechatName(e.target.value)}
                  placeholder="Votre prénom *"
                  aria-label="Votre prénom"
                  className="w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 py-1.5 text-xs outline-none focus:border-lagoon-400 focus:bg-white"
                />
              )}

              {prechat?.require_email && (
                <input
                  type="email"
                  required
                  maxLength={80}
                  value={prechatEmail}
                  onChange={(e) => setPrechatEmail(e.target.value)}
                  placeholder="Votre adresse e-mail *"
                  aria-label="Votre adresse e-mail"
                  className="w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 py-1.5 text-xs outline-none focus:border-lagoon-400 focus:bg-white"
                />
              )}

              {prechat?.require_company && (
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={prechatCompany}
                  onChange={(e) => setPrechatCompany(e.target.value)}
                  placeholder="Société / Organisation *"
                  aria-label="Société ou organisation"
                  className="w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 py-1.5 text-xs outline-none focus:border-lagoon-400 focus:bg-white"
                />
              )}

              {prechat?.require_phone && (
                <input
                  type="tel"
                  required
                  maxLength={30}
                  value={prechatPhone}
                  onChange={(e) => setPrechatPhone(e.target.value)}
                  placeholder="Téléphone *"
                  aria-label="Numéro de téléphone"
                  className="w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 py-1.5 text-xs outline-none focus:border-lagoon-400 focus:bg-white"
                />
              )}

              {prechat?.require_subject && (
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={prechatSubject}
                  onChange={(e) => setPrechatSubject(e.target.value)}
                  placeholder="Objet de votre demande *"
                  aria-label="Objet de votre demande"
                  className="w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 py-1.5 text-xs outline-none focus:border-lagoon-400 focus:bg-white"
                />
              )}

              {prechat?.consent_text && (
                <label className="flex items-start gap-2 text-[10.5px] text-ink-600 cursor-pointer">
                  <input
                    type="checkbox"
                    required
                    checked={prechatConsent}
                    onChange={(e) => setPrechatConsent(e.target.checked)}
                    className="mt-0.5 rounded border-mist-300 text-lagoon-600 focus:ring-lagoon-500"
                  />
                  <span>{prechat.consent_text}</span>
                </label>
              )}

              {actionError && (
                <p role="alert" className="rounded-xl border border-coral-300 bg-coral-50 px-3 py-1.5 text-[10.5px] font-semibold text-coral-600">
                  {actionError}
                </p>
              )}

              <button
                type="submit"
                disabled={prechatBusy}
                className="w-full rounded-xl py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:opacity-95 disabled:opacity-50"
                style={{ background: accent }}
              >
                {prechatBusy ? 'Enregistrement…' : 'Continuer'}
              </button>
            </form>
          )}

          {/* Réponses rapides compactes façon chat natif */}
          {!hasVisitorMessage && settings && settings.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pl-9">
              {settings.suggestions.slice(0, 4).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="rounded-full border border-lagoon-200 bg-white px-3 py-1.5 text-left text-xs font-medium text-lagoon-700 shadow-card transition hover:border-lagoon-400 hover:bg-lagoon-50 active:scale-[0.98]"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          {messages.map((m) => {
            if (m.sender === 'system') {
              const nav = parseNavigationDetails(m.content);
              // Les pages consultées sont réservées au conseiller (jamais affichées au correspondant).
              if (nav) return null;

              return (
                <div key={m.id} className="animate-fade-in flex justify-center my-2">
                  <span className="bg-mist-200/80 text-ink-500 inline-flex items-center gap-1 rounded-full px-3 py-1 text-center text-[10.5px] font-medium transition">
                    {m.content}
                  </span>
                </div>
              );
            }

            if (m.sender === 'visitor') {
              return (
                <div key={m.id} className="animate-msg-in flex flex-col items-end gap-1">
                  <div
                    className="max-w-[82%] whitespace-pre-wrap rounded-2xl rounded-br-sm px-4 py-2.5 text-xs leading-relaxed text-white shadow-bubble font-medium"
                    style={{ background: m.failed ? '#E25C4A' : accent }}
                  >
                    {m.content}
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.attachments.map((a) =>
                          (a.mime_type ?? '').startsWith('image/') && a.url ? (
                            <a key={a.id} href={a.url} target="_blank" rel="noopener noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={a.url}
                                alt={a.file_name ?? 'image'}
                                className="max-h-36 max-w-[180px] rounded-lg border border-white/30 object-cover"
                              />
                            </a>
                          ) : (a.mime_type ?? '').startsWith('video/') && a.url ? (
                            <div key={a.id} className="w-full max-w-[240px] overflow-hidden rounded-lg border border-white/30 bg-ink-950">
                              <video src={a.url} controls playsInline preload="metadata" className="max-h-40 w-full" />
                            </div>
                          ) : (
                            <a
                              key={a.id}
                              href={a.url ?? '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2 py-1 text-[10.5px] font-medium text-white hover:bg-white/25"
                            >
                              <Icon name="paperclip" className="h-3 w-3 shrink-0" />
                              <span className="max-w-[140px] truncate">{a.file_name ?? 'Fichier'}</span>
                            </a>
                          )
                        )}
                      </div>
                    )}
                    {m.failed && <p className="mt-1 text-[10.5px] text-white/85">Échec de l’envoi — votre message est conservé.</p>}
                  </div>
                  {m.failed && (
                    <button
                      type="button"
                      onClick={() => retryFailed(m.id)}
                      disabled={sending}
                      className="rounded-full border border-coral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-coral-600 transition hover:bg-coral-50 disabled:opacity-50"
                    >
                      Réessayer l’envoi
                    </button>
                  )}
                </div>
              );
            }

            const parsedMedia = !m.content_html && m.content ? parseMarkdownMedia(m.content) : null;
            const markdownImages = parsedMedia?.images ?? [];
            const markdownLinks = parsedMedia?.links ?? [];
            const displayText = parsedMedia ? parsedMedia.text : m.content;

            // Détecte les choix de nœuds `buttons` de workflow (« • Libellé ») pour les rendre cliquables.
            const rawLines = !m.content_html && m.sender === 'bot' && displayText ? displayText.split('\n') : [];
            const workflowChoices: string[] = [];
            const nonChoiceLines: string[] = [];
            for (const line of rawLines) {
              const trimmedLine = line.trim();
              if (trimmedLine.startsWith('• ') && trimmedLine.length > 2 && trimmedLine.length <= 90) {
                workflowChoices.push(trimmedLine.slice(2).trim());
              } else {
                nonChoiceLines.push(line);
              }
            }
            const hasClickableChoices = workflowChoices.length >= 2;
            const visibleBodyText = hasClickableChoices ? nonChoiceLines.join('\n').trim() : displayText;

            return (
              <MessageRow key={m.id} bot={m.sender === 'bot'} accent={accent} name={formatAgentPublicName(m.agent_name)}>
                {m.content_html ? (
                  <div className="rich-content" dangerouslySetInnerHTML={{ __html: sanitizeHtml(m.content_html) }} />
                ) : (
                  visibleBodyText
                )}

                {markdownImages.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {markdownImages.map((img, idx) => (
                      <a key={idx} href={img.url} target="_blank" rel="noopener noreferrer" className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={img.url}
                          alt={img.alt || 'Image'}
                          loading="lazy"
                          className="max-h-48 max-w-full rounded-xl border border-mist-300 bg-white object-contain"
                        />
                      </a>
                    ))}
                  </div>
                )}

                {hasClickableChoices && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {workflowChoices.map((choice) => (
                      <button
                        key={choice}
                        type="button"
                        disabled={sending || chatPaused}
                        onClick={() => send(choice)}
                        className="inline-flex items-center rounded-xl border border-lagoon-300 bg-white px-3 py-1.5 text-left text-[11px] font-semibold text-lagoon-700 shadow-sm transition hover:border-lagoon-500 hover:bg-lagoon-50 active:scale-[0.99] disabled:opacity-40"
                      >
                        {choice}
                      </button>
                    ))}
                  </div>
                )}

                {markdownLinks.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {markdownLinks.map((lnk, idx) => (
                      <a
                        key={idx}
                        href={lnk.url}
                        target={lnk.url.startsWith('http') ? '_blank' : undefined}
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-lagoon-300 bg-lagoon-50 px-3 py-1.5 text-[11px] font-semibold text-lagoon-700 shadow-sm transition hover:bg-lagoon-100"
                      >
                        <span>{lnk.label}</span>
                        <span>↗</span>
                      </a>
                    ))}
                  </div>
                )}

                {m.attachments && m.attachments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.attachments.map((a) =>
                      (a.mime_type ?? '').startsWith('image/') && a.url ? (
                        <a key={a.id} href={a.url} target="_blank" rel="noopener noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={a.url}
                            alt={a.file_name ?? 'Pièce jointe'}
                            className="max-h-40 max-w-[200px] rounded-xl border border-mist-300 object-cover"
                          />
                        </a>
                      ) : (a.mime_type ?? '').startsWith('video/') && a.url ? (
                        <div key={a.id} className="w-full max-w-[240px] overflow-hidden rounded-xl border border-mist-300 bg-ink-950">
                          <video src={a.url} controls playsInline preload="metadata" className="max-h-48 w-full" />
                        </div>
                      ) : (
                        <a
                          key={a.id}
                          href={a.url ?? '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-mist-300 px-2.5 py-1.5 text-xs text-ink-600 transition hover:bg-mist"
                        >
                          <Icon name="file" className="h-3.5 w-3.5 shrink-0" />
                          <span>{a.file_name ?? 'Fichier'}</span>
                        </a>
                      )
                    )}
                  </div>
                )}

                {m.sender === 'bot' && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-mist-200/80 pt-2 text-[11px] text-ink-400">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-semibold text-aurora-600">{botName}</span>
                      {status === 'bot' && !hideHumanButton && m.id === messages.filter((x) => x.sender === 'bot').slice(-1)[0]?.id && (
                        <button
                          type="button"
                          onClick={askHuman}
                          className="rounded-md bg-mist-100 px-2 py-0.5 text-[10px] font-semibold text-ink-600 transition hover:bg-lagoon-50 hover:text-lagoon-700"
                        >
                          Parler à un conseiller
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {feedbacks[m.id] ? (
                        <span className="font-semibold text-lagoon-600">Merci pour votre retour !</span>
                      ) : (
                        <>
                          <span>Utile ?</span>
                          <button
                            onClick={() => vote(m.id, 'up')}
                            aria-label="Cette réponse est utile"
                            className="rounded-lg p-1 text-ink-400 transition hover:bg-lagoon-50 hover:text-lagoon-600"
                          >
                            <ThumbIcon up />
                          </button>
                          <button
                            onClick={() => vote(m.id, 'down')}
                            aria-label="Cette réponse n’est pas utile"
                            className="rounded-lg p-1 text-ink-400 transition hover:bg-coral-50 hover:text-coral-600"
                          >
                            <ThumbIcon up={false} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
                {m.sender === 'agent' && m.edited_at && (
                  <div
                    className="mt-1.5 text-[10px] italic text-ink-400"
                    title={`Modifié le ${new Date(m.edited_at).toLocaleString('fr-FR')}`}
                  >
                    Message modifié par le conseiller
                  </div>
                )}
              </MessageRow>
            );
          })}

          {/* Flux SSE temps réel du bot (Streaming mot à mot) */}
          {streamingBotText ? (
            <div className="animate-fade-in">
              <MessageRow bot accent={accent} name={botName}>
                <span>{streamingBotText}</span>
                <span className="ml-1 inline-block h-3 w-1.5 animate-pulse rounded-sm bg-lagoon-500 align-middle" />
              </MessageRow>
            </div>
          ) : (
            typingFrom && (
              <div className="animate-msg-in">
                <MessageRow bot={typingFrom === 'bot'} accent={accent} name={typingFrom === 'bot' ? botName : 'Conseiller'}>
                  <TypingDots accent={accent} />
                </MessageRow>
              </div>
            )
          )}

          <div ref={endRef} />
        </div>
      </div>

      {/* ── Appel audio WebRTC + partage d'écran complet ──────────────────── */}
      <VisitorCallOverlay call={call} />

      {/* ── Testeur Micro/Caméra + Carte Assistance rapide Windows ─────────── */}
      <MediaAssistOverlay
        tokenRef={tokenRef}
        conversationId={conversationId}
        mediaTestOpen={mediaTestOpen}
        mediaAgentName={mediaAgentName}
        onCloseMediaTest={() => setMediaTestOpen(false)}
        speedTestOpen={speedTestOpen}
        speedAgentName={speedAgentName}
        onCloseSpeedTest={() => setSpeedTestOpen(false)}
        quickAssist={quickAssist}
        onCloseQuickAssist={() => setQuickAssist(null)}
        onPostToParent={postToParent}
      />

      {/* ── Bandeau Co-browsing actif (intégré dans le flux au-dessus du composeur) ── */}
      {isCobrowsing && (
        <div className="mx-3.5 mb-2 flex items-center justify-between rounded-xl bg-ink p-2.5 px-3 text-xs text-white shadow-lg animate-slide-up">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-lagoon-400 animate-pulse" />
            <span className="font-medium">Assistance en direct active</span>
          </div>
          <button
            type="button"
            onClick={endCobrowseAsVisitor}
            className="rounded-lg bg-coral-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-coral-700 transition"
          >
            Arrêter
          </button>
        </div>
      )}

      {/* ── Composeur flottant ────────────────────────────────────────────── */}
      <footer className="border-t border-mist-300/80 bg-white/95 px-3.5 pb-2.5 pt-3 backdrop-blur-md">
        {status === 'waiting' && (
          <p
            className={cn(
              'mb-2 text-center text-xs font-semibold',
              isTeamOffline
                ? 'text-ink-600'
                : availState === 'busy'
                  ? 'text-sun-600'
                  : 'text-sun-600 animate-pulse'
            )}
          >
            {isTeamOffline
              ? availability?.waitPhrase
                ? `Équipe actuellement fermée · ${availability.waitPhrase} Vous pouvez laisser vos précisions ci-dessous.`
                : 'Équipe actuellement fermée — vous pouvez laisser vos précisions ci-dessous pour notre retour.'
              : availState === 'busy'
                ? 'Équipe très sollicitée — votre demande est bien enregistrée, vous pouvez ajouter des précisions ci-dessous.'
                : 'Un conseiller prépare sa réponse — vous pouvez ajouter des précisions ci-dessous.'}
          </p>
        )}

        {(status === 'waiting' || status === 'assigned') && !visitorName && !nameDismissed && !showPrechat && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (isTeamOffline && availability?.collectEmailOffline && offlineEmailDraft.trim()) {
                const email = offlineEmailDraft.trim();
                const name = nameDraft.trim() || email.split('@')[0] || 'Visiteur';
                setVisitorName(name);
                setNameDraft('');
                setOfflineEmailDraft('');
                widgetFetch('/api/widget/identify', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ name, email, token: tokenRef.current })
                }).catch(() => {});
                return;
              }
              submitName();
            }}
            className="mb-2.5 animate-slide-up space-y-1.5 rounded-xl border border-lagoon-300 bg-lagoon-50/70 p-3 shadow-sm"
          >
            <label htmlFor="luminae-prenom" className="block text-xs font-semibold text-lagoon-700">
              {isTeamOffline && availability?.collectEmailOffline
                ? 'Laissez vos coordonnées pour recevoir notre réponse par e-mail'
                : 'Quel est votre prénom ? (pour personnaliser l’échange)'}
            </label>
            {isTeamOffline && availability?.collectEmailOffline && (
              <input
                type="email"
                value={offlineEmailDraft}
                onChange={(e) => setOfflineEmailDraft(e.target.value)}
                maxLength={80}
                placeholder="Votre adresse e-mail"
                aria-label="Votre adresse e-mail"
                className="w-full rounded-xl border border-mist-300 bg-white px-3 py-1.5 text-xs outline-none transition focus:border-lagoon-400"
              />
            )}
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                id="luminae-prenom"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={60}
                autoComplete="given-name"
                placeholder="Ex. Sophie"
                className="min-w-0 flex-1 rounded-xl border border-mist-300 bg-white px-3 py-1.5 text-xs outline-none transition focus:border-lagoon-400"
              />
              <button
                type="submit"
                disabled={!nameDraft.trim() && !offlineEmailDraft.trim()}
                className="shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white transition disabled:opacity-40 shadow-glow-sm"
                style={{ background: accent }}
              >
                Valider
              </button>
              <button
                type="button"
                onClick={() => setNameDismissed(true)}
                className="shrink-0 rounded-xl px-2.5 py-1.5 text-xs font-medium text-ink-500 hover:bg-mist"
              >
                Plus tard
              </button>
            </div>
          </form>
        )}

        {/* ── Enquête de Satisfaction CSAT Post-Résolution (1 à 5 étoiles / Smileys) ── */}
        {status === 'resolved' && (
          <div className="mb-3 rounded-2xl border border-aurora-300/80 bg-gradient-to-b from-white to-aurora-100/40 p-3.5 shadow-panel text-center animate-slide-up">
            {!csatSent ? (
              <>
                <p className="inline-flex items-center justify-center gap-1.5 font-display text-xs font-bold text-ink-800">
                  <Icon name="sparkles" className="h-3.5 w-3.5 text-lagoon-600" />
                  <span>Comment évaluez-vous notre réponse ?</span>
                </p>
                <p className="mt-0.5 text-[10.5px] text-ink-500">
                  Votre avis nous aide à améliorer la qualité de notre assistance.
                </p>

                <div className="mt-2.5 flex items-center justify-center gap-1.5">
                  {[
                    { val: 1, label: 'Décevant' },
                    { val: 2, label: 'Moyen' },
                    { val: 3, label: 'Correct' },
                    { val: 4, label: 'Très bien' },
                    { val: 5, label: 'Parfait !' }
                  ].map((s) => {
                    const selected = csatRating !== null && s.val <= csatRating;
                    return (
                      <button
                        key={s.val}
                        type="button"
                        aria-label={`Note ${s.val} sur 5 — ${s.label}`}
                        aria-pressed={csatRating === s.val}
                        onClick={() => {
                          setCsatRating(s.val);
                          if (s.val >= 4) {
                            submitCsat(s.val);
                          }
                        }}
                        title={`${s.val}/5 — ${s.label}`}
                        className={cn(
                          'flex flex-col items-center gap-0.5 rounded-xl border px-2.5 py-1.5 transition active:scale-95',
                          csatRating === s.val
                            ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700 shadow-sm'
                            : selected
                              ? 'border-sun-300 bg-sun-50 text-sun-700'
                              : 'border-mist-200 bg-white text-ink-500 hover:border-lagoon-300 hover:bg-mist-50'
                        )}
                      >
                        <Icon name="star" className={cn('h-4 w-4', selected ? 'text-sun-600' : 'text-ink-400')} />
                        <span className="text-2xs font-bold tabular-nums">{s.val}</span>
                      </button>
                    );
                  })}
                </div>

                {csatRating && csatRating < 4 && (
                  <div className="mt-2.5 animate-fade-in text-left space-y-2">
                    <input
                      type="text"
                      maxLength={300}
                      value={csatComment}
                      onChange={(e) => setCsatComment(e.target.value)}
                      placeholder="Comment pouvons-nous faire mieux ? (facultatif)"
                      className="w-full rounded-xl border border-mist-300 px-3 py-1.5 text-xs outline-none focus:border-lagoon-400 bg-white"
                    />
                    <button
                      type="button"
                      disabled={csatBusy}
                      onClick={() => submitCsat(csatRating, csatComment)}
                      className="w-full rounded-xl bg-lagoon-600 py-1.5 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:opacity-50"
                    >
                      {csatBusy ? 'Envoi…' : 'Envoyer mon avis'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="py-1 text-center animate-fade-in">
                <span className="mx-auto mb-1 flex h-8 w-8 items-center justify-center rounded-full bg-lagoon-50 text-lagoon-600">
                  <Icon name="check" className="h-4 w-4" />
                </span>
                <p className="text-xs font-bold text-ink-800">Merci pour votre retour !</p>
                <p className="text-[10.5px] text-ink-500">Votre avis est précieux pour notre équipe.</p>
              </div>
            )}
          </div>
        )}

        {isRecording && (
          <div className="mb-1.5 flex items-center justify-between rounded-xl border border-coral-300 bg-coral-50 px-3 py-1.5 text-[11px] text-coral-600">
            <span className="font-semibold">Enregistrement en cours…</span>
            <button
              type="button"
              onClick={stopRecording}
              className="ml-2 shrink-0 rounded bg-white px-2 py-0.5 text-[10.5px] font-bold text-coral-600 border border-coral-300 hover:bg-coral-100"
            >
              Arrêter
            </button>
          </div>
        )}
        {transcribing && (
          <div className="mb-1.5 flex items-center gap-2 rounded-xl border border-lagoon-200 bg-lagoon-50 px-3 py-1.5 text-[11px] text-lagoon-700">
            <span className="h-2 w-2 shrink-0 rounded-full bg-lagoon-500 animate-pulse" />
            <span className="font-semibold">Transcription IA en cours…</span>
          </div>
        )}
        {actionError && (
          <div role="alert" className="mb-1.5 rounded-xl border border-coral-300 bg-coral-50 px-3 py-1.5 text-[11px] font-semibold text-coral-600">
            {actionError}
          </div>
        )}
        {dictationError && (
          <div role="alert" className="mb-1.5 rounded-xl border border-coral-300 bg-coral-50 px-3 py-1.5 text-[11px] font-semibold text-coral-600">
            {dictationError}
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {pendingAttachments.map((a, idx) => (
              <span
                key={a.storage_path}
                className="inline-flex items-center gap-1.5 rounded-lg border border-mist-300 bg-mist-50 px-2 py-1 text-[10.5px] font-medium text-ink-700"
              >
                <span className="inline-flex max-w-[130px] items-center gap-1 truncate">
                  <Icon name="paperclip" className="h-3 w-3 shrink-0" />
                  <span className="truncate">{a.file_name}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Retirer ${a.file_name}`}
                  onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-ink-400 hover:text-coral-600"
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.csv,.doc,.docx"
            onChange={onPickFile}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={chatPaused || uploadingFile || sending || pendingAttachments.length >= 3}
            aria-label="Joindre un fichier"
            title="Joindre une image ou un document (max 5 Mo)"
            className="btn-moment-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-mist-300 bg-white text-ink-500 shadow-card hover:border-mist-400 hover:bg-mist-50 hover:text-ink disabled:opacity-40"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>

          <div className="relative min-w-0 flex-1">
            <textarea
              value={input}
              maxLength={2000}
              disabled={chatPaused}
              onChange={(e) => onInput(e.target.value)}
              onBlur={stopTypingPing}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              rows={Math.min(4, Math.max(1, input.split('\n').length))}
              placeholder={
                incident?.enabled && incident?.pause_new_messages
                  ? 'Messagerie momentanément en pause pendant l’incident…'
                  : isChatPausedOffline
                    ? availability?.waitPhrase
                      ? `Chat fermé — ${availability.waitPhrase}`
                      : 'Chat fermé en dehors des horaires d’ouverture…'
                    : status === 'resolved'
                      ? 'Conversation terminée — écrivez pour rouvrir'
                      : 'Écrivez votre message…'
              }
              aria-label="Votre message"
              className="max-h-32 w-full resize-none rounded-xl border border-mist-300 bg-mist-50/50 px-3.5 py-2.5 text-xs leading-relaxed text-ink outline-none transition focus:border-lagoon-400 focus:bg-white focus:ring-2 focus:ring-lagoon-400/20"
            />
            {input.length >= 1500 && (
              <span
                className={`absolute bottom-2 right-2 rounded px-1.5 py-0.5 text-[9.5px] font-medium ${
                  input.length >= 1950 ? 'bg-coral-50 text-coral-600' : 'bg-mist text-ink-500'
                }`}
              >
                {input.length}/2000
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={toggleVoiceDictation}
            disabled={transcribing || chatPaused}
            aria-label={isRecording ? 'Arrêter la dictée vocale' : 'Dicter un message à la voix'}
            title={
              isRecording
                ? 'Enregistrement en cours… Cliquez pour arrêter'
                : transcribing
                  ? 'Transcription en cours…'
                  : 'Dicter un message à la voix (IA)'
            }
            className={cn(
              'btn-moment-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border shadow-card disabled:opacity-50',
              isRecording
                ? 'border-coral-500 bg-coral-50 text-coral-600 animate-pulse shadow-sm'
                : 'border-mist-300 bg-white text-ink-500 hover:border-mist-400 hover:bg-mist-50 hover:text-ink'
            )}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          </button>

          <button
            onClick={() => send(input)}
            disabled={
              chatPaused ||
              (!input.trim() && pendingAttachments.length === 0) ||
              sending ||
              uploadingFile
            }
            aria-label="Envoyer le message"
            className="btn-moment btn-moment-send flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-bubble hover:opacity-95 disabled:opacity-40"
            style={{ background: accent }}
          >
            <SendIcon className="h-4 w-4" />
          </button>
        </div>
      </footer>

      {/* ── Lien confidentialité & Droit à l'effacement RGPD (toujours accessible) ──────── */}
      <div className="bg-white px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-center text-2xs text-ink-400">
        <a
          href={(settings?.privacy_url && safeHref(settings.privacy_url)) || '/confidentialite'}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-ink"
        >
          Confidentialité
        </a>
        {(conversationStarted || (visitorName && visitorName.trim().length > 0)) && (
          <>
            <span aria-hidden> · </span>
            <button
              type="button"
              onClick={() => {
                setRgpdSent(false);
                setRgpdModalOpen(true);
              }}
              className="underline underline-offset-2 hover:text-ink"
            >
              Supprimer mes données
            </button>
          </>
        )}
      </div>

      {/* ── Modale de Demande d'Effacement RGPD Supervisée ───────────────────── */}
      {rgpdModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rgpd-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 shadow-panel text-left">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-aurora-100 text-aurora-600">
                <Icon name="lock" className="h-4 w-4" />
              </span>
              <div>
                <h3 id="rgpd-title" className="font-display text-sm font-bold text-ink">
                  Droit à l&apos;effacement (RGPD)
                </h3>
                <p className="text-[11px] text-ink-400">Article 17 du RGPD · Droit à l&apos;oubli</p>
              </div>
            </div>

            {rgpdSent ? (
              <div className="mt-4 space-y-3">
                <div className="rounded-xl border border-lagoon-200 bg-lagoon-50/70 p-3.5 text-xs text-lagoon-700 leading-relaxed">
                  <p className="flex items-center gap-1.5 font-bold text-ink-900">
                    <Icon name="check" className="h-3.5 w-3.5 text-lagoon-600" />
                    <span>Demande enregistrée</span>
                  </p>
                  <p className="mt-1">
                    Votre demande d&apos;effacement a été transmise à notre équipe. Vos coordonnées personnelles seront purgées manuellement par un conseiller.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRgpdModalOpen(false)}
                  className="w-full rounded-xl bg-ink py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-ink-800"
                >
                  Fermer
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-xs text-ink-600">
                <p className="leading-relaxed">
                  {visitorName ? (
                    <>
                      Vous avez renseigné vos coordonnées (<span className="font-bold text-ink">{visitorName}</span>).
                    </>
                  ) : (
                    <>Vous pouvez demander l’effacement des données liées à votre session actuelle.</>
                  )}
                </p>
                <p className="leading-relaxed">
                  En confirmant, votre demande d&apos;effacement sera notifiée à un conseiller afin de procéder à la suppression ou l&apos;anonymisation de vos données personnelles et échanges.
                </p>
                {actionError && (
                  <p role="alert" className="rounded-lg bg-coral-50 px-3 py-2 text-2xs font-medium text-coral-600">
                    {actionError}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setRgpdModalOpen(false)}
                    className="btn-moment btn-moment-secondary rounded-xl px-3.5 py-2 text-xs font-medium"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={submitRgpdRequest}
                    disabled={rgpdBusy}
                    className="btn-moment btn-moment-danger rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    {rgpdBusy ? 'Transmission…' : 'Confirmer la suppression'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Modale de Consentement Diagnostic Technique 1-clic (RGPD) ─────── */}
      {diagModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="diag-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 text-left shadow-panel">
            <h3 id="diag-title" className="font-display text-sm font-bold text-ink">
              Partager un diagnostic technique
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-ink-600">
              <span className="font-semibold text-ink">{diagAgentName}</span> vous propose de remonter automatiquement
              les dernières erreurs techniques de la page (erreurs console, requêtes en échec, taille d’écran) pour
              résoudre votre problème plus vite. Aucun mot de passe ni donnée bancaire n’est transmis.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={diagBusy}
                onClick={declineDiag}
                className="rounded-xl border border-mist-300 px-3.5 py-2 text-xs font-medium text-ink-600 hover:bg-mist disabled:opacity-50"
              >
                Refuser
              </button>
              <button
                type="button"
                disabled={diagBusy}
                onClick={async () => {
                  setDiagBusy(true);
                  if (typeof window !== 'undefined' && window.parent !== window) {
                    postToParent({ type: 'luminae:diagnostic_capture' });
                    setTimeout(() => setDiagBusy(false), 3000);
                  } else if (conversationId) {
                    await widgetFetch('/api/widget/diagnostic', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        token: tokenRef.current,
                        conversationId,
                        diagnostic: {
                          url: window.location.href,
                          user_agent: navigator.userAgent,
                          language: navigator.language || '',
                          screen: `${window.screen.width}x${window.screen.height}`,
                          viewport: `${window.innerWidth}x${window.innerHeight}`,
                          console_errors: [],
                          network_errors: []
                        }
                      })
                    }).catch(() => {});
                    setDiagBusy(false);
                    setDiagModalOpen(false);
                  }
                }}
                className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white shadow-glow-sm hover:bg-lagoon-700 disabled:opacity-50"
              >
                {diagBusy ? 'Envoi…' : 'Envoyer le diagnostic'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modale Capture d'écran 1-clic (RGPD) ───────────────────────────── */}
      {screenshotModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="screenshot-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 text-left shadow-panel">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lagoon-100 text-lagoon-700">
                  <Icon name="camera" className="h-5 w-5" />
                </span>
                <div>
                  <h3 id="screenshot-title" className="font-display text-sm font-bold text-ink">
                    Partager une capture d’écran
                  </h3>
                  <p className="text-[11px] text-ink-400">Image unique · Envoi direct dans le chat</p>
                </div>
              </div>
              <button
                type="button"
                disabled={screenshotBusy}
                onClick={declineScreenshot}
                aria-label="Fermer"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-400 hover:bg-mist-100 hover:text-ink disabled:opacity-40"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-ink-600">
              <span className="font-semibold text-ink">{screenshotAgentName}</span> vous propose d’envoyer une capture de votre écran.{' '}
              {typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
                ? 'Une seule image fixe est capturée puis le partage s’arrête immédiatement.'
                : 'Sélectionnez ou prenez une capture d’écran depuis votre appareil pour l’envoyer dans le chat.'}
            </p>

            {screenshotError && (
              <p role="alert" className="mt-2.5 rounded-lg bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                {screenshotError}
              </p>
            )}

            <input
              ref={screenshotFallbackInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={onPickFallbackScreenshot}
              className="hidden"
            />

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                disabled={screenshotBusy}
                onClick={captureAndSendScreenshot}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-lagoon-600 px-4 py-2.5 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:opacity-50"
              >
                <Icon name="camera" className="h-4 w-4" />
                <span>
                  {screenshotBusy
                    ? 'Envoi de la capture…'
                    : typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
                      ? 'Prendre et envoyer la capture'
                      : 'Choisir une capture d’écran'}
                </span>
              </button>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={screenshotBusy}
                  onClick={() => screenshotFallbackInputRef.current?.click()}
                  className="text-[11px] font-medium text-lagoon-700 underline underline-offset-2 hover:text-lagoon-600 disabled:opacity-50"
                >
                  Ou importer une image
                </button>
                <button
                  type="button"
                  disabled={screenshotBusy}
                  onClick={declineScreenshot}
                  className="rounded-xl border border-mist-300 px-3.5 py-1.5 text-xs font-medium text-ink-600 hover:bg-mist disabled:opacity-50"
                >
                  Refuser
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Modale de Consentement Co-navigation RGPD ───────────────────────── */}
      {cobrowseModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cobrowse-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 shadow-panel text-left">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-lagoon-100 text-lagoon-700">
                <Icon name="monitor" className="h-5 w-5" />
              </span>
              <div>
                <h3 id="cobrowse-title" className="font-display text-sm font-bold text-ink">
                  Assistance en direct & Co-navigation
                </h3>
                <p className="text-[11px] text-ink-400">Consentement préalable · Respect du RGPD</p>
              </div>
            </div>

            <div className="mt-3.5 space-y-3 text-xs text-ink-600">
              <p className="leading-relaxed">
                <span className="font-semibold text-ink">{cobrowseAgentName}</span> vous propose une session d’assistance en direct pour vous guider directement sur la page.
              </p>
              <div className="rounded-xl border border-lagoon-200 bg-lagoon-50/70 p-3 text-[11.5px] space-y-1.5 text-lagoon-700">
                <div className="flex items-center gap-1.5 font-semibold text-ink-900">
                  <Icon name="shield" className="h-3.5 w-3.5 text-lagoon-700" />
                  <span>Garanties de confidentialité :</span>
                </div>
                <p>• Le conseiller voit une représentation simplifiée de votre page (titres, boutons, liens), pas une copie d’écran.</p>
                <p>• Mots de passe et données bancaires sont masqués autant que possible : évitez de les saisir pendant la session.</p>
                <p>• Il peut pointer des éléments et, s’il active l’option, cliquer sur des liens et boutons. Il ne peut pas valider un formulaire.</p>
                <p>• Il n’accède pas à vos fichiers.</p>
                <p>• Vous pouvez interrompre la session à tout instant en un clic.</p>
              </div>

              {cobrowseError && (
                <p role="alert" className="rounded-lg bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                  {cobrowseError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={cobrowseBusy}
                  onClick={() => rejectCobrowse()}
                  className="rounded-xl border border-mist-300 px-3.5 py-2 text-xs font-medium text-ink-600 transition hover:bg-mist disabled:opacity-50"
                >
                  Refuser
                </button>
                <button
                  type="button"
                  disabled={cobrowseBusy}
                  onClick={async () => {
                    setCobrowseBusy(true);
                    setCobrowseError(null);
                    try {
                      const res = await widgetFetch('/api/widget/cobrowse', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          token: tokenRef.current,
                          conversationId,
                          action: 'accept'
                        })
                      });
                      // Sans confirmation du serveur, le conseiller n'est pas
                      // prévenu : ne pas démarrer une session qu'il ne verrait pas.
                      if (!res.ok) throw new Error(String(res.status));
                      isCobrowsingRef.current = true;
                      lastCobrowseSyncRef.current = 0;
                      lastAgentSignalRef.current = Date.now();
                      setIsCobrowsing(true);
                      postToParent({ type: 'luminae:cobrowse_start' });
                      setCobrowseModalOpen(false);
                    } catch {
                      setCobrowseError('La connexion avec le conseiller a échoué. Réessayez dans un instant.');
                    }
                    setCobrowseBusy(false);
                  }}
                  className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:opacity-50"
                >
                  {cobrowseBusy ? 'Connexion…' : 'Autoriser l’assistance'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
    </div>
  );
}

/** Bulle avec avatar et ombre douce. */
function MessageRow({
  bot,
  accent,
  name,
  children
}: {
  bot: boolean;
  accent: string;
  name: string;
  children: React.ReactNode;
}) {
  return (
    <div className="animate-msg-in flex items-end gap-2.5">
      {bot ? <BotOrb size={28} accent={accent} glow={false} /> : <AgentAvatar name={name} size={28} />}
      <div className="max-w-[82%] min-w-0">
        <div className="whitespace-pre-wrap rounded-2xl rounded-bl-sm border border-mist-300/80 bg-white p-3.5 text-xs leading-relaxed text-ink shadow-bubble">
          {children}
        </div>
      </div>
    </div>
  );
}
