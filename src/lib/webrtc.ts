/**
 * Utilitaires WebRTC partagés pour l'appel audio temps réel et le partage d'écran
 * complet à la demande entre conseiller et visiteur (zéro dépendance externe).
 */

/**
 * Serveurs STUN publics, seul repli garanti : la configuration TURN (identifiants
 * éphémères) est servie par le serveur (/api/agent/turn, /api/widget/turn) pour ne
 * jamais exposer d'identifiant dans le bundle client.
 */
export const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

export function buildRtcConfig(iceServers: RTCIceServer[] = STUN_SERVERS): RTCConfiguration {
  return { iceServers, iceCandidatePoolSize: 4 };
}

/**
 * Récupère la liste ICE auprès du serveur avant de créer le RTCPeerConnection.
 * Ne bloque jamais l'appel : au moindre échec ou après `timeoutMs`, on retombe sur
 * STUN seul (l'appel fonctionnera hors pare-feu restrictifs).
 */
export async function fetchRtcConfig(request: () => Promise<Response>, timeoutMs = 4000): Promise<RTCConfiguration> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const res = await Promise.race([
      request(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      })
    ]);
    if (!res || !res.ok) return buildRtcConfig();
    const data = (await res.json()) as { iceServers?: unknown };
    if (!Array.isArray(data.iceServers) || data.iceServers.length === 0) return buildRtcConfig();
    const servers = data.iceServers.filter(
      (s): s is RTCIceServer =>
        !!s && typeof s === 'object' && (typeof (s as RTCIceServer).urls === 'string' || Array.isArray((s as RTCIceServer).urls))
    );
    return servers.length > 0 ? buildRtcConfig(servers) : buildRtcConfig();
  } catch {
    return buildRtcConfig();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Motifs de refus / d'abandon échangés entre visiteur et conseiller (liste fermée côté serveur). */
export type CallReason =
  | 'mic_denied'
  | 'screen_cancelled'
  | 'screen_unsupported'
  | 'not_connected'
  | 'unsupported'
  | 'timeout'
  | 'no_answer'
  | 'connection_failed'
  | 'device_lost'
  | 'error';

/** Message lisible par le conseiller pour un refus du visiteur. */
export function agentMessageForReason(reason: unknown, who: string, screenOnly: boolean): string {
  switch (reason) {
    case 'mic_denied':
      return `${who} n’a pas pu activer son micro (accès refusé ou micro indisponible).`;
    case 'screen_cancelled':
      return `${who} a annulé la sélection de l’écran à partager.`;
    case 'screen_unsupported':
      return `${who} ne peut pas partager son écran : son navigateur ou son appareil ne le permet pas (fréquent sur mobile).`;
    case 'not_connected':
      return `${who} n’était pas encore connecté à l’appel : réessayez dans un instant.`;
    case 'unsupported':
      return `${who} utilise un navigateur qui ne prend pas en charge l’appel.`;
    case 'timeout':
      return `${who} n’a pas répondu à temps.`;
    default:
      return screenOnly ? `${who} a refusé le partage d’écran.` : `${who} a refusé l’appel.`;
  }
}

/** Message lisible par le visiteur quand le conseiller met fin à l'appel suite à un problème. */
export function visitorMessageForHangup(reason: unknown): string | null {
  if (reason === 'connection_failed') return 'La connexion avec le conseiller a été perdue.';
  if (reason === 'timeout') return 'La connexion n’a pas pu être établie à temps.';
  if (reason === 'no_answer') return 'L’invitation du conseiller a expiré.';
  if (reason === 'device_lost') return 'Le conseiller a rencontré un problème de micro : l’appel a pris fin.';
  if (reason === 'error') return 'L’appel a été interrompu suite à une erreur technique.';
  return null;
}

export interface ConnectionWatchdogOptions {
  /** Le conseiller (offreur) relance l'ICE par une nouvelle offre ; le visiteur attend cette offre. */
  onRestartOffer?: () => void;
  onConnected: () => void;
  onUnstable: () => void;
  onRecovered: () => void;
  /** Reprise impossible : l'appelant raccroche proprement et prévient le pair. */
  onGiveUp: () => void;
}

/**
 * Surveille la santé de la connexion : « disconnected » est souvent transitoire (on
 * attend ~5 s), « failed » déclenche UNE reprise ICE avant abandon. Retourne une
 * fonction de nettoyage qui annule tous les timers.
 */
export function watchConnection(pc: RTCPeerConnection, opts: ConnectionWatchdogOptions): () => void {
  let disposed = false;
  let unstable = false;
  let restarted = false;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (graceTimer) clearTimeout(graceTimer);
    if (restartTimer) clearTimeout(restartTimer);
    graceTimer = null;
    restartTimer = null;
  };

  const isConnected = () =>
    pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed';

  const giveUp = () => {
    if (disposed) return;
    clearTimers();
    opts.onGiveUp();
  };

  const tryRestart = () => {
    if (disposed) return;
    if (restarted) {
      giveUp();
      return;
    }
    restarted = true;
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = null;
    try {
      pc.restartIce();
    } catch {}
    opts.onRestartOffer?.();
    // Laisse 10 s à la nouvelle négociation avant d'abandonner.
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!isConnected()) giveUp();
    }, 10000);
  };

  const evaluate = () => {
    if (disposed) return;
    const failed = pc.connectionState === 'failed' || pc.iceConnectionState === 'failed';
    const disconnected = pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected';
    if (isConnected() && !failed && !disconnected) {
      clearTimers();
      restarted = false;
      if (unstable) {
        unstable = false;
        opts.onRecovered();
      }
      opts.onConnected();
    } else if (failed) {
      if (!unstable) opts.onUnstable();
      unstable = true;
      if (!restartTimer) tryRestart();
    } else if (disconnected && !graceTimer && !restartTimer) {
      if (!unstable) opts.onUnstable();
      unstable = true;
      graceTimer = setTimeout(() => {
        graceTimer = null;
        if (!isConnected()) tryRestart();
      }, 5000);
    }
  };

  pc.addEventListener('connectionstatechange', evaluate);
  pc.addEventListener('iceconnectionstatechange', evaluate);
  return () => {
    disposed = true;
    clearTimers();
    pc.removeEventListener('connectionstatechange', evaluate);
    pc.removeEventListener('iceconnectionstatechange', evaluate);
  };
}

/** Contraintes de capture d'écran : tout l'écran par défaut, texte lisible sans saturer la liaison. */
export const SCREEN_CAPTURE_CONSTRAINTS = {
  video: {
    displaySurface: 'monitor',
    width: { max: 1920 },
    frameRate: { ideal: 10, max: 15 }
  },
  audio: false,
  preferCurrentTab: false,
  selfBrowserSurface: 'exclude',
  monitorTypeSurfaces: 'include',
  surfaceSwitching: 'include'
} as DisplayMediaStreamOptions;

/** Déclenche getDisplayMedia en ciblant tout l'écran d'abord, avec repli uniquement si les contraintes avancées ne sont pas supportées. */
export async function requestDisplayMediaStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE_CONSTRAINTS);
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'TypeError' || err.name === 'OverconstrainedError')) {
      return navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: 1920 }, frameRate: { ideal: 10, max: 15 } },
        audio: false
      });
    }
    throw err;
  }
}

/** Plafond de débit du flux d'écran (bit/s). */
const SCREEN_MAX_BITRATE = 2_500_000;

/** Favorise la netteté (texte) et plafonne le débit de l'émetteur, si le navigateur le permet. */
export async function tuneScreenSender(sender: RTCRtpSender | null, track: MediaStreamTrack | undefined): Promise<void> {
  try {
    if (track && 'contentHint' in track) track.contentHint = 'detail';
  } catch {}
  if (!sender) return;
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) return;
    params.encodings[0].maxBitrate = SCREEN_MAX_BITRATE;
    await sender.setParameters(params);
  } catch {}
}

export type CallQuality = 'good' | 'fair' | 'poor';

export interface QualitySample {
  lost: number;
  received: number;
}

/**
 * Évalue la qualité à partir du RTT (paire de candidats ou rapport distant) et du
 * taux de perte mesuré SUR L'INTERVALLE (différence entre deux échantillons : le
 * cumul depuis le début masquerait une dégradation récente).
 */
export async function measureCallQuality(
  pc: RTCPeerConnection,
  prev: QualitySample | null
): Promise<{ quality: CallQuality | null; sample: QualitySample }> {
  let rtt: number | null = null;
  let lost = 0;
  let received = 0;
  const stats = await pc.getStats();
  stats.forEach((r) => {
    const rep = r as Record<string, unknown> & { type: string };
    if (rep.type === 'candidate-pair' && (rep.nominated || rep.selected) && rep.state === 'succeeded') {
      if (typeof rep.currentRoundTripTime === 'number') rtt = rep.currentRoundTripTime;
    } else if (rep.type === 'remote-inbound-rtp' && rtt === null && typeof rep.roundTripTime === 'number') {
      rtt = rep.roundTripTime;
    } else if (rep.type === 'inbound-rtp') {
      if (typeof rep.packetsLost === 'number') lost += Math.max(0, rep.packetsLost);
      if (typeof rep.packetsReceived === 'number') received += rep.packetsReceived;
    }
  });
  const sample = { lost, received };
  let lossRatio = 0;
  if (prev) {
    const dLost = Math.max(0, lost - prev.lost);
    const dRecv = Math.max(0, received - prev.received);
    if (dLost + dRecv > 0) lossRatio = dLost / (dLost + dRecv);
  }
  if (rtt === null && !prev) return { quality: null, sample };
  const rttMs = rtt === null ? 0 : (rtt as number) * 1000;
  let quality: CallQuality = 'good';
  if (rttMs > 400 || lossRatio > 0.08) quality = 'poor';
  else if (rttMs > 200 || lossRatio > 0.03) quality = 'fair';
  return { quality, sample };
}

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
