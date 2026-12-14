'use client';

/**
 * Appel audio WebRTC + partage d'écran complet à la demande (côté conseiller).
 *
 * - WebRTC natif navigateur + STUN publics + TURN éventuel à identifiants
 *   éphémères (/api/agent/turn) ; signalisation sécurisée via le canal privé Supabase `conv:{id}`.
 * - Micro acquis uniquement à la demande, libéré immédiatement au raccrochage ou
 *   au changement de conversation.
 * - Partage d'écran déclenché uniquement sur accord explicite du visiteur.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import {
  agentMessageForReason,
  fetchRtcConfig,
  formatCallDuration,
  measureCallQuality,
  watchConnection,
  type CallQuality,
  type CallReason,
  type QualitySample,
  type SerializedIceCandidate,
  type SerializedSdp
} from '@/lib/webrtc';

export type CallStatus = 'idle' | 'ringing' | 'connecting' | 'connected';

/** Délais (ms) : sonnerie, établissement de la connexion après acceptation, réponse à une demande d'écran. */
const RING_TIMEOUT_MS = 45000;
// Couvre aussi le choix dans le sélecteur natif : `accept` ne part qu'après getDisplayMedia.
const SCREEN_ONLY_RING_TIMEOUT_MS = 60000;
const CONNECT_TIMEOUT_MS = 20000;
const SCREEN_REQUEST_TIMEOUT_MS = 30000;

export interface AgentCallController {
  status: CallStatus;
  mode: 'audio' | 'screen_only';
  busy: boolean;
  muted: boolean;
  durationSec: number;
  screenRequested: boolean;
  /** Connexion momentanément instable (reprise ICE en cours). */
  unstable: boolean;
  /** Qualité mesurée toutes les 2 s pendant l'appel (null tant qu'inconnue). */
  quality: CallQuality | null;
  remoteAudioStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  notice: string | null;
  clearNotice: () => void;
  startCall: () => Promise<void>;
  startScreenOnly: () => Promise<void>;
  hangup: () => Promise<void>;
  toggleMute: () => void;
  requestScreenShare: () => Promise<void>;
  handleSignal: (event: string, payload: any) => void;
}

export function useAgentCall(conversationId: string): AgentCallController {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [mode, setMode] = useState<'audio' | 'screen_only'>('audio');
  const modeRef = useRef<'audio' | 'screen_only'>('audio');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [screenRequested, setScreenRequested] = useState(false);
  const [unstable, setUnstable] = useState(false);
  const [quality, setQuality] = useState<CallQuality | null>(null);
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const statusRef = useRef<CallStatus>('idle');
  const callIdRef = useRef<string | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<SerializedIceCandidate[]>([]);
  const outboundIceRef = useRef<SerializedIceCandidate[]>([]);
  const iceFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenReqTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qualityTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qualitySampleRef = useRef<QualitySample | null>(null);
  const disposeWatchRef = useRef<(() => void) | null>(null);
  const rtcConfigRef = useRef<Promise<RTCConfiguration> | null>(null);
  // Incrémenté quand le composant est démonté ou que la conversation change : permet
  // à un `await` en vol (micro, invitation) de savoir que son résultat est périmé.
  const epochRef = useRef(0);

  const postSignal = useCallback(
    async (action: string, extra: Record<string, unknown> = {}, keepalive = false) => {
      try {
        const res = await fetch('/api/agent/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId,
            callId: callIdRef.current ?? undefined,
            action,
            ...extra
          }),
          keepalive
        });
        return res;
      } catch {
        return null;
      }
    },
    [conversationId]
  );

  const clearScreenRequestTimer = useCallback(() => {
    if (screenReqTimerRef.current) {
      clearTimeout(screenReqTimerRef.current);
      screenReqTimerRef.current = null;
    }
  }, []);

  const cleanupLocal = useCallback(() => {
    if (ringTimerRef.current) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    clearScreenRequestTimer();
    if (qualityTimerRef.current) {
      clearInterval(qualityTimerRef.current);
      qualityTimerRef.current = null;
    }
    qualitySampleRef.current = null;
    if (iceFlushTimerRef.current) {
      clearTimeout(iceFlushTimerRef.current);
      iceFlushTimerRef.current = null;
    }
    disposeWatchRef.current?.();
    disposeWatchRef.current = null;
    rtcConfigRef.current = null;
    outboundIceRef.current = [];
    pendingIceRef.current = [];
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {}
      });
      localStreamRef.current = null;
    }
    callIdRef.current = null;
    statusRef.current = 'idle';
    modeRef.current = 'audio';
    setMode('audio');
    setStatus('idle');
    setBusy(false);
    setMuted(false);
    setDurationSec(0);
    setScreenRequested(false);
    setUnstable(false);
    setQuality(null);
    setRemoteAudioStream(null);
    setRemoteScreenStream(null);
  }, [clearScreenRequestTimer]);

  /** Termine l'appel et prévient le visiteur (avec un motif si l'échec vient de notre côté). */
  const endCall = useCallback(
    async (reason?: CallReason) => {
      const activeCallId = callIdRef.current;
      const activeMode = modeRef.current;
      const wasActive = statusRef.current !== 'idle';
      cleanupLocal();
      if (wasActive) {
        await postSignal(
          'hangup',
          { ...(activeCallId ? { callId: activeCallId } : {}), mode: activeMode, ...(reason ? { reason } : {}) },
          true
        );
      }
    },
    [cleanupLocal, postSignal]
  );

  const hangup = useCallback(() => endCall(), [endCall]);

  const flushOutboundIce = useCallback(() => {
    iceFlushTimerRef.current = null;
    if (outboundIceRef.current.length === 0 || !callIdRef.current) return;
    const batch = outboundIceRef.current.splice(0, 30);
    postSignal('ice', { candidates: batch }).catch(() => {});
  }, [postSignal]);

  const flushPendingRemoteIce = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription || pendingIceRef.current.length === 0) return;
    const list = pendingIceRef.current.splice(0, pendingIceRef.current.length);
    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {}
    }
  }, []);

  const createPeerConnection = useCallback(
    (config: RTCConfiguration) => {
      const pc = new RTCPeerConnection(config);
      pcRef.current = pc;

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        outboundIceRef.current.push({
          candidate: e.candidate.candidate,
          sdpMid: e.candidate.sdpMid,
          sdpMLineIndex: e.candidate.sdpMLineIndex,
          usernameFragment: e.candidate.usernameFragment
        });
        if (!iceFlushTimerRef.current) {
          iceFlushTimerRef.current = setTimeout(flushOutboundIce, 120);
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        if (e.track.kind === 'audio') {
          setRemoteAudioStream(stream);
        } else if (e.track.kind === 'video') {
          clearScreenRequestTimer();
          setScreenRequested(false);
          setRemoteScreenStream(stream);
          e.track.onended = () => {
            setRemoteScreenStream(null);
          };
        }
      };

      // Le conseiller est l'offreur : c'est lui qui relance l'ICE (offre avec iceRestart).
      disposeWatchRef.current?.();
      disposeWatchRef.current = watchConnection(pc, {
        onConnected: () => {
          if (connectTimerRef.current) {
            clearTimeout(connectTimerRef.current);
            connectTimerRef.current = null;
          }
          if (statusRef.current === 'connecting') {
            statusRef.current = 'connected';
            setStatus('connected');
          }
        },
        onUnstable: () => setUnstable(true),
        onRecovered: () => setUnstable(false),
        onRestartOffer: () => {
          if (pc.signalingState !== 'stable') return;
          pc.createOffer({ iceRestart: true })
            .then(async (offer) => {
              await pc.setLocalDescription(offer);
              await postSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } });
            })
            .catch(() => {});
        },
        onGiveUp: () => {
          if (statusRef.current === 'idle') return;
          setNotice(
            modeRef.current === 'screen_only'
              ? 'Le partage d’écran a été interrompu : la connexion n’a pas pu être rétablie.'
              : 'La connexion audio a été perdue et n’a pas pu être rétablie.'
          );
          endCall('connection_failed').catch(() => {});
        }
      });

      return pc;
    },
    [clearScreenRequestTimer, endCall, flushOutboundIce, postSignal]
  );

  /** Libère un micro/une invitation obtenus après un démontage ou un changement de conversation. */
  const abandonStale = useCallback((stream: MediaStream | null, staleCallId?: string | null, staleConv?: string) => {
    stream?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
    if (staleCallId && staleConv) {
      fetch('/api/agent/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: staleConv, callId: staleCallId, action: 'hangup' }),
        keepalive: true
      }).catch(() => {});
    }
  }, []);

  const startCall = useCallback(async () => {
    if (statusRef.current !== 'idle' || busy) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      setNotice('Votre navigateur ne prend pas en charge les appels audio WebRTC.');
      return;
    }

    const epoch = epochRef.current;
    setBusy(true);
    setNotice(null);
    // Le micro est ouvert avant l'invitation : un refus se détecte tout de suite, sans
    // faire sonner le visiteur pour rien.
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch {
      if (epoch === epochRef.current) {
        setNotice('Accès au microphone refusé ou indisponible.');
        setBusy(false);
      }
      return;
    }
    if (epoch !== epochRef.current) {
      abandonStale(stream);
      return;
    }
    localStreamRef.current = stream;
    // Micro débranché en cours d'appel : on le dit et on termine proprement.
    stream.getAudioTracks().forEach((t) => {
      t.onended = () => {
        if (statusRef.current === 'idle') return;
        setNotice('Votre micro a été déconnecté : l’appel a pris fin.');
        endCall('device_lost').catch(() => {});
      };
    });

    // Préchargement de la config TURN pendant que ça sonne (évite d'attendre à l'acceptation).
    rtcConfigRef.current = fetchRtcConfig(() => fetch('/api/agent/turn', { cache: 'no-store' }));

    const res = await postSignal('invite');
    const data = res ? await res.json().catch(() => ({})) : null;
    if (epoch !== epochRef.current) {
      // Démonté ou conversation changée pendant l'invitation : micro coupé, visiteur prévenu.
      abandonStale(stream, data?.callId, conversationId);
      return;
    }
    if (!res?.ok || !data?.callId) {
      cleanupLocal();
      setNotice('Impossible de lancer l’appel pour le moment.');
      setBusy(false);
      return;
    }

    callIdRef.current = data.callId;
    modeRef.current = 'audio';
    setMode('audio');
    statusRef.current = 'ringing';
    setStatus('ringing');
    setBusy(false);

    ringTimerRef.current = setTimeout(() => {
      if (statusRef.current === 'ringing') {
        setNotice('Le visiteur n’a pas répondu à l’appel.');
        endCall('no_answer').catch(() => {});
      }
    }, RING_TIMEOUT_MS);
  }, [abandonStale, busy, cleanupLocal, conversationId, endCall, postSignal]);

  /** Demande au correspondant de partager son écran en direct SANS appel audio. */
  const startScreenOnly = useCallback(async () => {
    if (statusRef.current !== 'idle' || busy) return;
    if (typeof RTCPeerConnection === 'undefined') {
      setNotice('Votre navigateur ne prend pas en charge WebRTC.');
      return;
    }
    const epoch = epochRef.current;
    setBusy(true);
    setNotice(null);
    rtcConfigRef.current = fetchRtcConfig(() => fetch('/api/agent/turn', { cache: 'no-store' }));
    const res = await postSignal('invite', { mode: 'screen_only' });
    const data = res ? await res.json().catch(() => ({})) : null;
    if (epoch !== epochRef.current) {
      abandonStale(null, data?.callId, conversationId);
      return;
    }
    if (!res?.ok || !data?.callId) {
      cleanupLocal();
      setNotice('Impossible d’envoyer la demande de partage d’écran.');
      setBusy(false);
      return;
    }
    callIdRef.current = data.callId;
    modeRef.current = 'screen_only';
    setMode('screen_only');
    statusRef.current = 'ringing';
    setStatus('ringing');
    setBusy(false);

    ringTimerRef.current = setTimeout(() => {
      if (statusRef.current === 'ringing') {
        setNotice('Le visiteur n’a pas répondu à la demande de partage d’écran.');
        endCall('no_answer').catch(() => {});
      }
    }, SCREEN_ONLY_RING_TIMEOUT_MS);
  }, [abandonStale, busy, cleanupLocal, conversationId, endCall, postSignal]);

  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    const nextMuted = !muted;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  }, [muted]);

  const requestScreenShare = useCallback(async () => {
    if (statusRef.current !== 'connected' || !callIdRef.current) return;
    setScreenRequested(true);
    setNotice(null);
    const res = await postSignal('request_screen');
    if (!res?.ok) {
      setScreenRequested(false);
      setNotice('Impossible d’envoyer la demande de partage d’écran.');
      return;
    }
    // Sans réponse du visiteur, on libère le bouton plutôt que de rester en « Demande envoyée… ».
    clearScreenRequestTimer();
    screenReqTimerRef.current = setTimeout(() => {
      screenReqTimerRef.current = null;
      setScreenRequested(false);
      setNotice('Le visiteur n’a pas répondu à la demande de partage d’écran.');
    }, SCREEN_REQUEST_TIMEOUT_MS);
  }, [clearScreenRequestTimer, postSignal]);

  const handleSignal = useCallback(
    async (event: string, payload: any) => {
      if (!payload || typeof payload !== 'object') return;
      if (callIdRef.current && payload.call_id && payload.call_id !== callIdRef.current) return;
      const who = payload.visitor_name || 'Le visiteur';

      if (event === 'call:accept') {
        if (statusRef.current !== 'ringing') return;
        const acceptedCallId = callIdRef.current;
        if (ringTimerRef.current) {
          clearTimeout(ringTimerRef.current);
          ringTimerRef.current = null;
        }
        statusRef.current = 'connecting';
        setStatus('connecting');
        // Si la connexion n'aboutit pas en ~20 s, on échoue proprement (pas de « Connexion… » éternel).
        connectTimerRef.current = setTimeout(() => {
          connectTimerRef.current = null;
          if (statusRef.current === 'connecting') {
            setNotice(
              modeRef.current === 'screen_only'
                ? 'La connexion au partage d’écran a échoué (délai dépassé).'
                : 'La connexion audio a échoué (délai dépassé).'
            );
            endCall('timeout').catch(() => {});
          }
        }, CONNECT_TIMEOUT_MS);
        try {
          const config = await (rtcConfigRef.current ?? fetchRtcConfig(() => fetch('/api/agent/turn', { cache: 'no-store' })));
          // L'appel a pu être raccroché pendant la récupération de la config.
          if (statusRef.current !== 'connecting' || callIdRef.current !== acceptedCallId) return;
          const pc = createPeerConnection(config);
          if (modeRef.current === 'screen_only') {
            pc.addTransceiver('video', { direction: 'recvonly' });
          }
          const offer = await pc.createOffer({
            offerToReceiveAudio: modeRef.current !== 'screen_only',
            offerToReceiveVideo: true
          });
          await pc.setLocalDescription(offer);
          const res = await postSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } });
          if (!res?.ok) throw new Error('offer_failed');
        } catch {
          // Le statut a pu changer pendant les `await` (raccrochage) : TS l'ignore.
          if ((statusRef.current as CallStatus) === 'idle') return;
          setNotice(
            modeRef.current === 'screen_only'
              ? 'Échec de la connexion au partage d’écran.'
              : 'Échec de l’établissement de l’appel audio.'
          );
          endCall('error').catch(() => {});
        }
        return;
      }

      if (event === 'call:reject') {
        if (statusRef.current !== 'ringing') return;
        setNotice(agentMessageForReason(payload.reason, who, modeRef.current === 'screen_only'));
        cleanupLocal();
        return;
      }

      if (event === 'call:answer' && payload.from === 'visitor') {
        const pc = pcRef.current;
        const sdp = payload.sdp as SerializedSdp | undefined;
        if (!pc || !sdp?.sdp) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingRemoteIce(pc);
        } catch {}
        return;
      }

      if (event === 'call:offer' && payload.from === 'visitor') {
        // Renégociation WebRTC initiée par le visiteur (ex. démarrage du partage d'écran)
        const pc = pcRef.current;
        const sdp = payload.sdp as SerializedSdp | undefined;
        if (!pc || !sdp?.sdp) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingRemoteIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await postSignal('answer', { sdp: { type: answer.type, sdp: answer.sdp } });
        } catch {}
        return;
      }

      if (event === 'call:ice' && payload.from === 'visitor') {
        const pc = pcRef.current;
        const list = Array.isArray(payload.candidates) ? (payload.candidates as SerializedIceCandidate[]) : [];
        if (!pc || list.length === 0) return;
        if (!pc.remoteDescription) {
          pendingIceRef.current.push(...list);
        } else {
          for (const c of list) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(c));
            } catch {}
          }
        }
        return;
      }

      if (event === 'call:screen_rejected') {
        clearScreenRequestTimer();
        setScreenRequested(false);
        setNotice(agentMessageForReason(payload.reason, who, true));
        return;
      }

      if (event === 'call:screen_stopped') {
        clearScreenRequestTimer();
        setScreenRequested(false);
        setRemoteScreenStream(null);
        return;
      }

      if (event === 'call:hangup' && payload.by === 'visitor') {
        if (statusRef.current !== 'idle') {
          setNotice(
            payload.reason === 'connection_failed'
              ? `${who} a perdu la connexion : l’appel a pris fin.`
              : payload.reason === 'mic_denied'
                ? agentMessageForReason('mic_denied', who, false)
                : `${who} a mis fin à l’appel.`
          );
          cleanupLocal();
        }
      }
    },
    [cleanupLocal, clearScreenRequestTimer, createPeerConnection, endCall, flushPendingRemoteIce, postSignal]
  );

  // Minuteur de durée d'appel
  useEffect(() => {
    if (status !== 'connected') return;
    const id = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  // Indicateur de qualité : getStats toutes les 2 s tant que l'appel est connecté.
  useEffect(() => {
    if (status !== 'connected') return;
    let cancelled = false;
    qualitySampleRef.current = null;
    const id = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        const { quality: q, sample } = await measureCallQuality(pc, qualitySampleRef.current);
        qualitySampleRef.current = sample;
        if (!cancelled && q) setQuality(q);
      } catch {}
    }, 2000);
    qualityTimerRef.current = id;
    return () => {
      cancelled = true;
      clearInterval(id);
      if (qualityTimerRef.current === id) qualityTimerRef.current = null;
      setQuality(null);
    };
  }, [status]);

  // Raccrochage propre (et micro libéré) si le conseiller quitte la conversation
  useEffect(() => {
    return () => {
      epochRef.current += 1;
      const wasActive = statusRef.current !== 'idle';
      const activeCallId = callIdRef.current;
      const activeMode = modeRef.current;
      // Toujours nettoyer : le micro peut être ouvert alors que l'invitation est encore en vol.
      cleanupLocal();
      if (wasActive) {
        fetch('/api/agent/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, callId: activeCallId ?? undefined, action: 'hangup', mode: activeMode }),
          keepalive: true
        }).catch(() => {});
      }
    };
  }, [cleanupLocal, conversationId]);

  return {
    status,
    mode,
    busy,
    muted,
    durationSec,
    screenRequested,
    unstable,
    quality,
    remoteAudioStream,
    remoteScreenStream,
    notice,
    clearNotice: () => setNotice(null),
    startCall,
    startScreenOnly,
    hangup,
    toggleMute,
    requestScreenShare,
    handleSignal
  };
}

export function AgentCallPanel({
  call,
  visitorLabel
}: {
  call: AgentCallController;
  visitorLabel: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const fullscreenVideoRef = useRef<HTMLVideoElement | null>(null);
  const prevStreamRef = useRef<MediaStream | null>(null);
  const [screenFullscreen, setScreenFullscreen] = useState(false);
  const [screenZoom, setScreenZoom] = useState<'fit' | 1 | 1.25 | 1.5 | 2>('fit');
  // Autoplay bloqué (Safari/iOS, politiques strictes) : le son attend un geste de l'utilisateur.
  const [audioBlocked, setAudioBlocked] = useState(false);

  // Dès qu'un nouveau partage d'écran arrive, ouvrir d'emblée en plein écran complet.
  useEffect(() => {
    if (call.remoteScreenStream && prevStreamRef.current !== call.remoteScreenStream) {
      setScreenFullscreen(true);
      setScreenZoom('fit');
    } else if (!call.remoteScreenStream) {
      setScreenFullscreen(false);
    }
    prevStreamRef.current = call.remoteScreenStream;
  }, [call.remoteScreenStream]);

  function captureScreenSnapshot() {
    const video = (screenFullscreen ? fullscreenVideoRef.current : inlineVideoRef.current) || inlineVideoRef.current || fullscreenVideoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `capture-ecran-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      a.click();
    } catch {}
  }

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = call.remoteAudioStream;
    setAudioBlocked(false);
    if (call.remoteAudioStream) {
      el.play().catch(() => setAudioBlocked(true));
    }
  }, [call.remoteAudioStream]);

  function enableSound() {
    audioRef.current
      ?.play()
      .then(() => setAudioBlocked(false))
      .catch(() => {});
  }

  useEffect(() => {
    if (inlineVideoRef.current) {
      inlineVideoRef.current.srcObject = call.remoteScreenStream;
      if (call.remoteScreenStream) inlineVideoRef.current.play().catch(() => {});
    }
    if (fullscreenVideoRef.current) {
      fullscreenVideoRef.current.srcObject = call.remoteScreenStream;
      if (call.remoteScreenStream) fullscreenVideoRef.current.play().catch(() => {});
    }
  }, [call.remoteScreenStream, screenFullscreen]);

  return (
    <>
      {/* Piste audio distante */}
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {/* Barre d'appel ou de partage d'écran actif */}
      {call.status !== 'idle' && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-lagoon-200 bg-ink-900 px-4 py-2 text-xs text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={cn(
                'h-2.5 w-2.5 shrink-0 rounded-full',
                call.status === 'connected' ? 'bg-lagoon-400 animate-pulse' : 'bg-sun-500 animate-pulse'
              )}
              aria-hidden
            />
            <span className="truncate font-semibold">
              {call.mode === 'screen_only' ? (
                <>
                  {call.status === 'ringing' && `Demande de partage d’écran envoyée à ${visitorLabel}…`}
                  {call.status === 'connecting' && 'Connexion au partage d’écran…'}
                  {call.status === 'connected' &&
                    (call.unstable ? 'Connexion instable…' : `Partage d’écran avec ${visitorLabel}`)}
                </>
              ) : (
                <>
                  {call.status === 'ringing' && `Appel vers ${visitorLabel}…`}
                  {call.status === 'connecting' && 'Connexion audio…'}
                  {call.status === 'connected' && (call.unstable ? 'Connexion instable…' : `En appel avec ${visitorLabel}`)}
                </>
              )}
            </span>
            {call.status === 'connected' && (
              <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-lagoon-200">
                {formatCallDuration(call.durationSec)}
              </span>
            )}
            {call.status === 'connected' && call.quality && (
              <span
                title="Qualité de la connexion (délai et pertes de paquets)"
                className={cn(
                  'rounded-md px-1.5 py-0.5 text-2xs font-medium',
                  call.quality === 'good' && 'bg-lagoon-600/30 text-lagoon-200',
                  call.quality === 'fair' && 'bg-sun-500/20 text-sun-100',
                  call.quality === 'poor' && 'bg-coral-600/30 text-coral-300'
                )}
              >
                {call.quality === 'good' ? 'Bonne' : call.quality === 'fair' ? 'Moyenne' : 'Faible'}
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {audioBlocked && call.remoteAudioStream && (
              <button
                type="button"
                onClick={enableSound}
                className="flex h-7 items-center gap-1.5 rounded-lg bg-sun-500/20 px-2.5 text-xs font-medium text-sun-100 transition-colors hover:bg-sun-500/30"
              >
                <span>Activer le son</span>
              </button>
            )}

            {call.status === 'connected' && (
              <>
                {call.mode === 'audio' && (
                  <button
                    type="button"
                    onClick={call.toggleMute}
                    className={cn(
                      'flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors',
                      call.muted ? 'bg-sun-500/20 text-sun-100 hover:bg-sun-500/30' : 'bg-white/10 text-white hover:bg-white/20'
                    )}
                  >
                    <Icon name="mic" className="h-3.5 w-3.5" />
                    <span>{call.muted ? 'Micro coupé' : 'Couper micro'}</span>
                  </button>
                )}

                {call.remoteScreenStream ? (
                  <>
                    <button
                      type="button"
                      onClick={captureScreenSnapshot}
                      title="Enregistrer une capture PNG de l'écran du visiteur"
                      className="flex h-7 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
                    >
                      <Icon name="camera" className="h-3.5 w-3.5" />
                      <span>Capturer</span>
                    </button>
                    {!screenFullscreen && (
                      <button
                        type="button"
                        onClick={() => setScreenFullscreen(true)}
                        className="flex h-7 items-center gap-1.5 rounded-lg bg-lagoon-600 px-2.5 text-xs font-medium text-white transition-colors hover:bg-lagoon-700"
                      >
                        <Icon name="maximize" className="h-3.5 w-3.5" />
                        <span>Plein écran</span>
                      </button>
                    )}
                  </>
                ) : call.mode === 'audio' ? (
                  <button
                    type="button"
                    onClick={call.requestScreenShare}
                    disabled={call.screenRequested}
                    className="flex h-7 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/20 disabled:opacity-60"
                  >
                    <Icon name="monitor" className="h-3.5 w-3.5" />
                    <span>{call.screenRequested ? 'Demande envoyée…' : 'Demander le partage d’écran'}</span>
                  </button>
                ) : null}
              </>
            )}

            <button
              type="button"
              onClick={call.hangup}
              className="flex h-7 items-center gap-1.5 rounded-lg bg-coral-600 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-coral-700"
            >
              <Icon
                name={call.mode === 'screen_only' ? 'close' : 'phone'}
                className={cn('h-3.5 w-3.5', call.mode !== 'screen_only' && 'rotate-[135deg]')}
              />
              <span>
                {call.status === 'ringing'
                  ? 'Annuler'
                  : call.mode === 'screen_only'
                    ? 'Arrêter le partage'
                    : 'Raccrocher'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Notification transitoire (refus, micro bloqué, fin d'appel) */}
      {call.notice && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-mist-200 bg-mist-50 px-4 py-1.5 text-xs text-ink-600"
        >
          <span>{call.notice}</span>
          <button
            type="button"
            onClick={call.clearNotice}
            aria-label="Fermer le message"
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-mist-200"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Aperçu réduit si l'agent a quitté le plein écran (aucune barre dupliquée) */}
      {call.remoteScreenStream && !screenFullscreen && (
        <div className="shrink-0 border-b border-mist-200 bg-ink-950 p-3">
          <button
            type="button"
            onClick={() => setScreenFullscreen(true)}
            title="Cliquer pour agrandir en plein écran"
            className="group relative mx-auto block aspect-video max-h-[300px] w-full overflow-hidden rounded-xl border border-white/10 bg-black"
          >
            <video
              ref={inlineVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-contain"
            />
            <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-lg bg-ink-900/85 px-2.5 py-1 text-2xs font-medium text-white opacity-90 shadow-pop transition group-hover:bg-lagoon-600 group-hover:opacity-100">
              <Icon name="maximize" className="h-3.5 w-3.5" />
              <span>Agrandir</span>
            </span>
          </button>
        </div>
      )}

      {/* Modale plein écran pour le partage d'écran */}
      {call.remoteScreenStream && screenFullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Partage d'écran du visiteur en plein écran"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setScreenFullscreen(false);
          }}
          className="fixed inset-0 z-50 flex flex-col bg-ink-950/95 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-sm sm:p-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ink-900 px-4 py-2 text-white">
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              <span className="h-2.5 w-2.5 rounded-full bg-lagoon-400 animate-pulse" aria-hidden />
              <span>Écran de {visitorLabel}</span>
              <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs tabular-nums text-lagoon-200">
                {formatCallDuration(call.durationSec)}
              </span>
              {call.quality && (
                <span
                  className={cn(
                    'rounded-md px-2 py-0.5 text-2xs font-medium',
                    call.quality === 'good' && 'bg-lagoon-600/30 text-lagoon-200',
                    call.quality === 'fair' && 'bg-sun-500/20 text-sun-100',
                    call.quality === 'poor' && 'bg-coral-600/30 text-coral-300'
                  )}
                >
                  {call.quality === 'good' ? 'Connexion bonne' : call.quality === 'fair' ? 'Connexion moyenne' : 'Connexion faible'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Zoom de l’écran partagé" className="hidden items-center gap-0.5 rounded-lg bg-white/10 p-0.5 sm:flex">
                {(
                  [
                    ['fit', 'Adapter'],
                    [1, '100%'],
                    [1.25, '125%'],
                    [1.5, '150%'],
                    [2, '200%']
                  ] as const
                ).map(([zVal, zLbl]) => (
                  <button
                    key={String(zVal)}
                    type="button"
                    onClick={() => setScreenZoom(zVal)}
                    className={cn(
                      'h-7 rounded-md px-2 text-2xs font-medium transition-colors',
                      screenZoom === zVal ? 'bg-lagoon-600 text-white' : 'text-mist-300 hover:text-white'
                    )}
                  >
                    {zLbl}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={captureScreenSnapshot}
                title="Enregistrer une capture PNG de l'écran du visiteur"
                className="flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
              >
                <Icon name="camera" className="h-3.5 w-3.5" />
                <span>Capturer</span>
              </button>
              {call.mode === 'audio' && (
                <button
                  type="button"
                  onClick={call.toggleMute}
                  className="flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
                >
                  <Icon name="mic" className="h-3.5 w-3.5" />
                  <span>{call.muted ? 'Micro coupé' : 'Couper micro'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={call.hangup}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-coral-600 px-3 text-xs font-semibold text-white hover:bg-coral-700"
              >
                <Icon
                  name={call.mode === 'screen_only' ? 'close' : 'phone'}
                  className={cn('h-3.5 w-3.5', call.mode !== 'screen_only' && 'rotate-[135deg]')}
                />
                <span>{call.mode === 'screen_only' ? 'Arrêter le partage' : 'Raccrocher'}</span>
              </button>
              <button
                type="button"
                onClick={() => setScreenFullscreen(false)}
                title="Réduire l'écran partagé"
                aria-label="Réduire le plein écran"
                className="flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20"
              >
                <Icon name="minimize" className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Réduire</span>
              </button>
            </div>
          </div>
          <div className={cn('relative min-h-0 flex-1 rounded-xl border border-white/10 bg-black', screenZoom === 'fit' ? 'overflow-hidden' : 'overflow-auto')}>
            <video
              ref={fullscreenVideoRef}
              autoPlay
              playsInline
              muted
              style={
                screenZoom === 'fit'
                  ? undefined
                  : { width: `${screenZoom * 100}%`, height: `${screenZoom * 100}%`, maxWidth: 'none' }
              }
              className={cn(screenZoom === 'fit' ? 'h-full w-full object-contain' : 'block object-contain')}
            />
          </div>
        </div>
      )}
    </>
  );
}
