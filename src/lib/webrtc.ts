/**
 * Utilitaires WebRTC partagés pour l'appel audio temps réel et le partage d'écran
 * complet à la demande entre conseiller et visiteur (zéro dépendance externe).
 */

/**
 * Construit la configuration ICE (STUN + éventuel serveur TURN configuré via
 * NEXT_PUBLIC_TURN_URLS / NEXT_PUBLIC_TURN_USERNAME / NEXT_PUBLIC_TURN_CREDENTIAL
 * pour traverser les pare-feu d'entreprise restrictifs).
 */
export function buildRtcConfig(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];
  const turnRaw = (process.env.NEXT_PUBLIC_TURN_URLS ?? '').trim();
  if (turnRaw) {
    const urls = turnRaw
      .split(',')
      .map((u) => u.trim())
      .filter((u) => /^turns?:/.test(u));
    if (urls.length > 0) {
      const server: RTCIceServer = { urls };
      const username = (process.env.NEXT_PUBLIC_TURN_USERNAME ?? '').trim();
      const credential = (process.env.NEXT_PUBLIC_TURN_CREDENTIAL ?? '').trim();
      if (username) server.username = username;
      if (credential) server.credential = credential;
      iceServers.push(server);
    }
  }
  return { iceServers, iceCandidatePoolSize: 4 };
}

export const RTC_CONFIG: RTCConfiguration = buildRtcConfig();

export interface SerializedIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface SerializedSdp {
  type: 'offer' | 'answer';
  sdp: string;
}

/** Valide et borne un objet SDP avant diffusion sur le canal Realtime. */
export function sanitizeSdp(raw: unknown): SerializedSdp | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== 'offer' && obj.type !== 'answer') return null;
  if (typeof obj.sdp !== 'string' || obj.sdp.length === 0 || obj.sdp.length > 65536) return null;
  return { type: obj.type, sdp: obj.sdp };
}

/** Valide et borne un lot de candidats ICE. */
export function sanitizeIceCandidates(raw: unknown): SerializedIceCandidate[] {
  if (!Array.isArray(raw)) return [];
  const out: SerializedIceCandidate[] = [];
  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    if (typeof c.candidate !== 'string' || c.candidate.length > 2048) continue;
    out.push({
      candidate: c.candidate,
      sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
      sdpMLineIndex: typeof c.sdpMLineIndex === 'number' && Number.isFinite(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
      usernameFragment: typeof c.usernameFragment === 'string' ? c.usernameFragment.slice(0, 64) : null
    });
  }
  return out;
}

/** Formate une durée d'appel en mm:ss (ou hh:mm:ss au-delà d'une heure). */
export function formatCallDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Sonnerie douce synthétisée via Web Audio API (aucun fichier externe requis). */
export function playIncomingRingtone() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [523.25, 659.25]; // Do5 -> Mi5
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.16);
      gain.gain.setValueAtTime(0.001, now + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.1, now + i * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.16);
      osc.stop(now + i * 0.16 + 0.3);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 800);
  } catch {}
}
