'use client';

/**
 * Appel audio WebRTC + partage d'écran complet à la demande (côté visiteur).
 *
 * - Consentement explicite pour l'appel audio (micro) puis séparément pour le
 *   partage d'écran (`getDisplayMedia`), dans le respect du RGPD.
 * - Arrêt instantané du partage d'écran ou de l'appel à tout moment.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { widgetFetch } from '@/lib/widget-client';
import {
  fetchRtcConfig,
  formatCallDuration,
  playIncomingRingtone,
  requestDisplayMediaStream,
  tuneScreenSender,
  visitorMessageForHangup,
  watchConnection,
  type CallReason,
  type SerializedIceCandidate,
  type SerializedSdp
} from '@/lib/webrtc';
import { Icon } from '@/components/icons';

export type VisitorCallStatus = 'idle' | 'incoming' | 'connecting' | 'connected';

/** La sonnerie s'éteint seule : une invitation restée ouverte longtemps après le départ du conseiller serait trompeuse. */
const RING_TIMEOUT_MS = 45000;
const CONNECT_TIMEOUT_MS = 25000;
const NOTICE_DURATION_MS = 8000;

export interface VisitorCallController {
  status: VisitorCallStatus;
  callMode: 'audio' | 'screen_only';
  agentName: string;
  busy: boolean;
  muted: boolean;
  durationSec: number;
  isSharingScreen: boolean;
  screenRequestOpen: boolean;
  /** Connexion momentanément instable (reprise ICE en cours). */
  unstable: boolean;
  remoteAudioStream: MediaStream | null;
  error: string | null;
  /** Message affiché après la fin ou l'échec d'un appel (survit au retour à « idle »). */
  notice: string | null;
  clearNotice: () => void;
  acceptCall: () => Promise<void>;
  rejectCall: () => Promise<void>;
  hangup: () => Promise<void>;
  toggleMute: () => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => Promise<void>;
  declineScreenShare: () => Promise<void>;
  handleSignal: (event: string, payload: any) => void;
}

export function useVisitorCall({
  tokenRef,
  conversationId,
  soundMutedRef,
  postToParent
}: {
  tokenRef: MutableRefObject<string>;
  conversationId: string | null;
  soundMutedRef: MutableRefObject<boolean>;
  postToParent: (payload: Record<string, unknown>) => void;
}): VisitorCallController {
  const [status, setStatus] = useState<VisitorCallStatus>('idle');
  const [callMode, setCallMode] = useState<'audio' | 'screen_only'>('audio');
  const callModeRef = useRef<'audio' | 'screen_only'>('audio');
  const [agentName, setAgentName] = useState('Votre conseiller');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [screenRequestOpen, setScreenRequestOpen] = useState(false);
  const [unstable, setUnstable] = useState(false);
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const statusRef = useRef<VisitorCallStatus>('idle');
  const acceptingRef = useRef(false);
  const callIdRef = useRef<string | null>(null);
  const convIdRef = useRef<string | null>(conversationId);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pcPromiseRef = useRef<Promise<RTCPeerConnection> | null>(null);
  const rtcConfigRef = useRef<Promise<RTCConfiguration> | null>(null);
  const localAudioRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenSenderRef = useRef<RTCRtpSender | null>(null);
  const pendingIceRef = useRef<SerializedIceCandidate[]>([]);
  const outboundIceRef = useRef<SerializedIceCandidate[]>([]);
  const iceFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposeWatchRef = useRef<(() => void) | null>(null);
  // Génération : incrémentée à chaque nettoyage, pour invalider les `await` en vol.
  const genRef = useRef(0);

  useEffect(() => {
    convIdRef.current = conversationId;
  }, [conversationId]);

  // Le message d'information disparaît seul.
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
    return () => clearTimeout(id);
  }, [notice]);

  const postSignal = useCallback(
    async (action: string, extra: Record<string, unknown> = {}, keepalive = false) => {
      const cid = convIdRef.current;
      if (!cid) return null;
      try {
        return await widgetFetch('/api/widget/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: tokenRef.current,
            conversationId: cid,
            callId: callIdRef.current ?? undefined,
            action,
            ...extra
          }),
          keepalive
        });
      } catch {
        return null;
      }
    },
    [tokenRef]
  );

  const loadRtcConfig = useCallback(
    () =>
      fetchRtcConfig(() =>
        widgetFetch('/api/widget/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: tokenRef.current, conversationId: convIdRef.current }),
          cache: 'no-store'
        })
      ),
    [tokenRef]
  );

  const stopScreenTracksOnly = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {}
      });
      screenStreamRef.current = null;
    }
    if (pcRef.current && screenSenderRef.current) {
      try {
        pcRef.current.removeTrack(screenSenderRef.current);
      } catch {}
    }
    screenSenderRef.current = null;
    setIsSharingScreen(false);
  }, []);

  const cleanupLocal = useCallback(() => {
    genRef.current += 1;
    for (const ref of [iceFlushTimerRef, ringTimerRef, connectTimerRef]) {
      if (ref.current) {
        clearTimeout(ref.current);
        ref.current = null;
      }
    }
    disposeWatchRef.current?.();
    disposeWatchRef.current = null;
    outboundIceRef.current = [];
    pendingIceRef.current = [];
    stopScreenTracksOnly();
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    pcPromiseRef.current = null;
    rtcConfigRef.current = null;
    if (localAudioRef.current) {
      localAudioRef.current.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {}
      });
      localAudioRef.current = null;
    }
    callIdRef.current = null;
    acceptingRef.current = false;
    statusRef.current = 'idle';
    callModeRef.current = 'audio';
    setCallMode('audio');
    setStatus('idle');
    setBusy(false);
    setMuted(false);
    setDurationSec(0);
    setScreenRequestOpen(false);
    setUnstable(false);
    setRemoteAudioStream(null);
    setError(null);
  }, [stopScreenTracksOnly]);

  /** Termine l'appel et prévient le conseiller (avec un motif si l'échec vient de notre côté). */
  const endCall = useCallback(
    async (reason?: CallReason) => {
      const activeCallId = callIdRef.current;
      const activeMode = callModeRef.current;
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

  /**
   * Crée (une seule fois) le RTCPeerConnection, après récupération de la config ICE.
   * La promesse est partagée : l'acceptation et l'offre du conseiller peuvent la
   * demander en même temps sans créer deux connexions.
   */
  const ensurePeerConnection = useCallback((): Promise<RTCPeerConnection> => {
    if (pcRef.current) return Promise.resolve(pcRef.current);
    if (pcPromiseRef.current) return pcPromiseRef.current;
    const gen = genRef.current;
    const promise = (async () => {
      const config = await (rtcConfigRef.current ?? loadRtcConfig());
      if (gen !== genRef.current) throw new Error('stale');
      const pc = new RTCPeerConnection(config);
      pcRef.current = pc;

      if (localAudioRef.current) {
        for (const track of localAudioRef.current.getTracks()) {
          pc.addTrack(track, localAudioRef.current);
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
        }
      };

      // Le visiteur est le répondeur : le conseiller relance l'ICE par une nouvelle offre
      // que handleSignal traite ; ici on se contente d'attendre puis d'abandonner proprement.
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
        onGiveUp: () => {
          if (statusRef.current === 'idle') return;
          setNotice('La connexion avec le conseiller a été perdue et n’a pas pu être rétablie.');
          endCall('connection_failed').catch(() => {});
        }
      });
      return pc;
    })();
    pcPromiseRef.current = promise;
    promise.catch(() => {
      if (pcPromiseRef.current === promise) pcPromiseRef.current = null;
    });
    return promise;
  }, [endCall, flushOutboundIce, loadRtcConfig]);

  /** Refus pendant l'invitation, avec un motif pour que le conseiller comprenne. */
  const rejectWithReason = useCallback(
    async (reason: CallReason, message: string) => {
      const activeCallId = callIdRef.current;
      cleanupLocal();
      setNotice(message);
      await postSignal('reject', { ...(activeCallId ? { callId: activeCallId } : {}), reason });
    },
    [cleanupLocal, postSignal]
  );

  const acceptCall = useCallback(async () => {
    if (statusRef.current !== 'incoming' || busy || acceptingRef.current) return;
    if (typeof navigator === 'undefined' || typeof RTCPeerConnection === 'undefined') {
      await rejectWithReason('unsupported', 'Votre navigateur ne prend pas en charge les appels WebRTC.');
      return;
    }
    acceptingRef.current = true;
    const gen = genRef.current;
    if (ringTimerRef.current) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    setBusy(true);
    setError(null);

    if (callModeRef.current === 'screen_only') {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        await rejectWithReason('screen_unsupported', 'Votre navigateur ou votre appareil ne permet pas le partage d’écran.');
        return;
      }
      let screen: MediaStream;
      try {
        screen = await requestDisplayMediaStream();
      } catch {
        if (gen !== genRef.current) return;
        await rejectWithReason('screen_cancelled', 'Partage d’écran annulé.');
        return;
      }
      if (gen !== genRef.current) {
        screen.getTracks().forEach((t) => t.stop());
        return;
      }
      screenStreamRef.current = screen;
      const vTrack = screen.getVideoTracks()[0];
      if (vTrack) {
        void tuneScreenSender(null, vTrack);
        vTrack.onended = () => {
          void endCall();
        };
      }
      setIsSharingScreen(true);
    } else {
      if (!navigator.mediaDevices?.getUserMedia) {
        await rejectWithReason('mic_denied', 'Votre navigateur ne permet pas l’accès au micro.');
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      } catch {
        if (gen !== genRef.current) return;
        await rejectWithReason('mic_denied', 'Microphone refusé ou indisponible. Autorisez l’accès au micro pour répondre.');
        return;
      }
      if (gen !== genRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      localAudioRef.current = stream;
      // Micro débranché en cours d'appel : message clair puis fin propre.
      stream.getAudioTracks().forEach((t) => {
        t.onended = () => {
          if (statusRef.current === 'idle') return;
          setNotice('Votre micro a été déconnecté : l’appel a pris fin.');
          void endCall('device_lost');
        };
      });
    }

    const res = await postSignal('accept');
    if (gen !== genRef.current) return;
    if (!res?.ok) {
      const screenOnly = callModeRef.current === 'screen_only';
      cleanupLocal();
      setNotice(screenOnly ? 'Impossible de démarrer le partage d’écran.' : 'Impossible de rejoindre l’appel.');
      return;
    }

    statusRef.current = 'connecting';
    setStatus('connecting');
    connectTimerRef.current = setTimeout(() => {
      connectTimerRef.current = null;
      if (statusRef.current === 'connecting') {
        setNotice('La connexion n’a pas pu être établie à temps.');
        void endCall('timeout');
      }
    }, CONNECT_TIMEOUT_MS);
    try {
      const pc = await ensurePeerConnection();
      if (callModeRef.current === 'screen_only' && screenStreamRef.current) {
        const vt = screenStreamRef.current.getVideoTracks()[0];
        if (vt) {
          screenSenderRef.current = pc.addTrack(vt, screenStreamRef.current);
        }
      }
    } catch {
      if (gen === genRef.current) {
        setNotice('Impossible d’établir la connexion.');
        void endCall('error');
      }
      return;
    }
    acceptingRef.current = false;
    setBusy(false);
  }, [busy, cleanupLocal, endCall, ensurePeerConnection, postSignal, rejectWithReason]);

  const rejectCall = useCallback(async () => {
    const activeCallId = callIdRef.current;
    cleanupLocal();
    await postSignal('reject', activeCallId ? { callId: activeCallId } : {});
  }, [cleanupLocal, postSignal]);

  const hangup = useCallback(() => endCall(), [endCall]);

  const toggleMute = useCallback(() => {
    if (!localAudioRef.current) return;
    const nextMuted = !muted;
    localAudioRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  }, [muted]);

  const stopScreenShare = useCallback(async () => {
    stopScreenTracksOnly();
    // Un seul échec réseau ne doit pas laisser le conseiller devant un écran « partagé » figé.
    let res = await postSignal('screen_stopped', { mode: callModeRef.current });
    if (!res?.ok) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      res = await postSignal('screen_stopped', { mode: callModeRef.current });
    }
    const pc = pcRef.current;
    if (pc && statusRef.current === 'connected') {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await postSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } });
      } catch {}
    }
  }, [postSignal, stopScreenTracksOnly]);

  const startScreenShare = useCallback(async () => {
    if (statusRef.current !== 'connected' || !pcRef.current) return;
    setScreenRequestOpen(false);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setNotice('Le partage d’écran n’est pas pris en charge par ce navigateur.');
      await postSignal('screen_rejected', { reason: 'screen_unsupported' });
      return;
    }
    setError(null);
    let stream: MediaStream;
    try {
      stream = await requestDisplayMediaStream();
    } catch {
      await postSignal('screen_rejected', { reason: 'screen_cancelled' });
      return;
    }

    const videoTrack = stream.getVideoTracks()[0];
    const pc = pcRef.current;
    // L'appel a pu s'arrêter pendant la boîte de dialogue du navigateur.
    if (!videoTrack || !pc || statusRef.current !== 'connected') {
      stream.getTracks().forEach((t) => t.stop());
      if (videoTrack) await postSignal('screen_rejected', { reason: 'not_connected' });
      return;
    }

    stopScreenTracksOnly();
    screenStreamRef.current = stream;
    void tuneScreenSender(null, videoTrack);
    const sender = pc.addTrack(videoTrack, stream);
    screenSenderRef.current = sender;
    setIsSharingScreen(true);

    videoTrack.onended = () => {
      stopScreenShare().catch(() => {});
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      // Les encodages n'existent qu'une fois la description locale posée.
      void tuneScreenSender(sender, videoTrack);
      await postSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } });
      await postSignal('screen_started');
    } catch {
      stopScreenTracksOnly();
      await postSignal('screen_rejected', { reason: 'error' });
    }
  }, [postSignal, stopScreenShare, stopScreenTracksOnly]);

  const declineScreenShare = useCallback(async () => {
    setScreenRequestOpen(false);
    await postSignal('screen_rejected');
  }, [postSignal]);

  const handleSignal = useCallback(
    async (event: string, payload: any) => {
      if (!payload || typeof payload !== 'object') return;

      if (event === 'call:invite') {
        if (statusRef.current !== 'idle') return;
        callIdRef.current = typeof payload.call_id === 'string' ? payload.call_id : null;
        const incomingMode = payload.mode === 'screen_only' ? 'screen_only' : 'audio';
        callModeRef.current = incomingMode;
        setCallMode(incomingMode);
        setAgentName(payload.agent_name || 'Votre conseiller');
        setError(null);
        setNotice(null);
        statusRef.current = 'incoming';
        setStatus('incoming');
        postToParent({ type: 'luminae:open' });
        if (incomingMode === 'audio' && !soundMutedRef.current) {
          playIncomingRingtone();
        }
        // Préchargement de la config TURN pendant que ça sonne.
        rtcConfigRef.current = loadRtcConfig();
        // Invitation périmée : on la masque plutôt que de proposer un appel qui n'existe plus.
        if (ringTimerRef.current) clearTimeout(ringTimerRef.current);
        ringTimerRef.current = setTimeout(() => {
          ringTimerRef.current = null;
          if (statusRef.current === 'incoming' && !acceptingRef.current) {
            cleanupLocal();
            setNotice('L’invitation du conseiller a expiré.');
          }
        }, RING_TIMEOUT_MS);
        return;
      }

      if (callIdRef.current && payload.call_id && payload.call_id !== callIdRef.current) return;

      if (event === 'call:offer' && payload.from === 'agent') {
        const sdp = payload.sdp as SerializedSdp | undefined;
        if (!sdp?.sdp || (statusRef.current !== 'connecting' && statusRef.current !== 'connected')) return;
        try {
          const pc = await ensurePeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingRemoteIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (screenSenderRef.current) void tuneScreenSender(screenSenderRef.current, undefined);
          await postSignal('answer', { sdp: { type: answer.type, sdp: answer.sdp } });
        } catch {}
        return;
      }

      if (event === 'call:answer' && payload.from === 'agent') {
        const pc = pcRef.current;
        const sdp = payload.sdp as SerializedSdp | undefined;
        if (!pc || !sdp?.sdp) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingRemoteIce(pc);
        } catch {}
        return;
      }

      if (event === 'call:ice' && payload.from === 'agent') {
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

      if (event === 'call:screen_request') {
        if (statusRef.current === 'connected') {
          setAgentName(payload.agent_name || agentName);
          setScreenRequestOpen(true);
          postToParent({ type: 'luminae:open' });
        } else {
          // Sinon le conseiller attendrait indéfiniment une réponse qui ne viendra pas.
          await postSignal('screen_rejected', { reason: 'not_connected' });
        }
        return;
      }

      if (event === 'call:hangup' && payload.by === 'agent') {
        const wasActive = statusRef.current !== 'idle';
        cleanupLocal();
        const message = wasActive ? visitorMessageForHangup(payload.reason) : null;
        if (message) setNotice(message);
      }
    },
    [agentName, cleanupLocal, ensurePeerConnection, flushPendingRemoteIce, loadRtcConfig, postSignal, postToParent, soundMutedRef]
  );

  // Minuteur de durée d'appel
  useEffect(() => {
    if (status !== 'connected') return;
    const id = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  // Libération propre au démontage (micro et partage d'écran coupés, conseiller prévenu)
  useEffect(() => {
    const token = tokenRef.current;
    return () => {
      const wasActive = statusRef.current !== 'idle';
      const activeCallId = callIdRef.current;
      const activeMode = callModeRef.current;
      const cid = convIdRef.current;
      cleanupLocal();
      if (wasActive && cid) {
        widgetFetch('/api/widget/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            conversationId: cid,
            callId: activeCallId ?? undefined,
            action: 'hangup',
            mode: activeMode
          }),
          keepalive: true
        }).catch(() => {});
      }
    };
  }, [cleanupLocal, tokenRef]);

  return {
    status,
    callMode,
    agentName,
    busy,
    muted,
    durationSec,
    isSharingScreen,
    screenRequestOpen,
    unstable,
    remoteAudioStream,
    error,
    notice,
    clearNotice: () => setNotice(null),
    acceptCall,
    rejectCall,
    hangup,
    toggleMute,
    startScreenShare,
    stopScreenShare,
    declineScreenShare,
    handleSignal
  };
}

export function VisitorCallOverlay({ call }: { call: VisitorCallController }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Autoplay bloqué (iOS/Safari) : le son attend un geste explicite du visiteur.
  const [audioBlocked, setAudioBlocked] = useState(false);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = call.remoteAudioStream;
    setAudioBlocked(false);
    if (call.remoteAudioStream) {
      el.play().catch(() => setAudioBlocked(true));
    }
  }, [call.remoteAudioStream]);

  return (
    <>
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {/* Message de fin ou d'échec d'appel (ne disparaît pas en silence) */}
      {call.notice && call.status !== 'incoming' && (
        <div
          role="status"
          className="mx-3.5 mb-2 flex items-center justify-between gap-2 rounded-xl bg-ink p-2.5 px-3 text-xs text-white shadow-lg animate-slide-up"
        >
          <span>{call.notice}</span>
          <button
            type="button"
            onClick={call.clearNotice}
            className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
          >
            Fermer
          </button>
        </div>
      )}

      {/* Bandeau d'appel actif au-dessus du composeur */}
      {(call.status === 'connecting' || call.status === 'connected') && (
        <div className="mx-3.5 mb-2 space-y-2 rounded-xl bg-ink p-2.5 px-3 text-xs text-white shadow-lg animate-slide-up">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  call.status === 'connected' ? 'bg-lagoon-400 animate-pulse' : 'bg-sun-500 animate-pulse'
                }`}
              />
              <span className="truncate font-semibold">
                {call.callMode === 'screen_only'
                  ? call.status === 'connecting'
                    ? 'Connexion au partage d’écran…'
                    : `Écran partagé · ${call.agentName}`
                  : call.status === 'connecting'
                    ? 'Connexion audio…'
                    : call.unstable
                      ? 'Connexion instable…'
                      : `En appel · ${call.agentName}`}
              </span>
              {call.status === 'connected' && (
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-lagoon-200">
                  {formatCallDuration(call.durationSec)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={call.hangup}
              className="shrink-0 rounded-lg bg-coral-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-coral-500"
            >
              {call.callMode === 'screen_only' ? 'Arrêter' : 'Raccrocher'}
            </button>
          </div>

          {audioBlocked && call.remoteAudioStream && (
            <button
              type="button"
              onClick={() => {
                audioRef.current
                  ?.play()
                  .then(() => setAudioBlocked(false))
                  .catch(() => {});
              }}
              className="w-full rounded-lg bg-sun-600/30 px-2 py-1 text-[11px] font-semibold text-sun-100 transition hover:bg-sun-600/40"
            >
              Activer le son
            </button>
          )}

          {call.status === 'connected' && call.callMode === 'audio' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={call.toggleMute}
                className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                  call.muted ? 'bg-sun-600/30 text-sun-100' : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {call.muted ? 'Micro coupé' : 'Couper le micro'}
              </button>
              {call.isSharingScreen ? (
                <button
                  type="button"
                  onClick={call.stopScreenShare}
                  className="flex-1 rounded-lg bg-coral-600/90 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-coral-500"
                >
                  Arrêter l’écran
                </button>
              ) : (
                <button
                  type="button"
                  onClick={call.startScreenShare}
                  className="flex-1 rounded-lg bg-lagoon-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-lagoon-500"
                >
                  Partager mon écran
                </button>
              )}
            </div>
          )}

          {call.error && <p className="text-[11px] text-coral-300">{call.error}</p>}
        </div>
      )}

      {/* Modale d'appel entrant */}
      {call.status === 'incoming' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="incoming-call-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 text-left shadow-panel">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-lagoon-100 text-lagoon-700 animate-pulse">
                <Icon name={call.callMode === 'screen_only' ? 'monitor' : 'phone'} className="h-5 w-5" />
              </span>
              <div>
                <h3 id="incoming-call-title" className="font-display text-sm font-bold text-ink">
                  {call.callMode === 'screen_only' ? 'Demande de partage d’écran' : 'Appel audio entrant'}
                </h3>
                <p className="text-[11px] text-ink-400">
                  {call.callMode === 'screen_only' ? 'Sans appel audio · Arrêtable à tout moment' : 'Directement dans votre navigateur'}
                </p>
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-ink-600">
              <span className="font-semibold text-ink">{call.agentName}</span>{' '}
              {call.callMode === 'screen_only'
                ? 'vous propose de partager votre écran pour voir votre problème en direct (sans audio). Sélectionnez « Tout l’écran » dans la fenêtre du navigateur pour un partage complet.'
                : 'souhaite vous appeler en audio pour vous aider plus rapidement.'}
            </p>

            {call.error && (
              <p role="alert" className="mt-2.5 rounded-lg bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                {call.error}
              </p>
            )}

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={call.busy}
                onClick={call.rejectCall}
                className="rounded-xl border border-mist-300 px-3.5 py-2 text-xs font-medium text-ink-600 transition hover:bg-mist disabled:opacity-50"
              >
                Refuser
              </button>
              <button
                type="button"
                disabled={call.busy}
                onClick={call.acceptCall}
                className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500 disabled:opacity-50"
              >
                {call.busy
                  ? 'Connexion…'
                  : call.callMode === 'screen_only'
                    ? 'Partager mon écran'
                    : 'Répondre (audio)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale de demande de partage d'écran complet */}
      {call.screenRequestOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="screen-share-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 text-left shadow-panel">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-lagoon-100 text-lagoon-700">
                <Icon name="monitor" className="h-5 w-5" />
              </span>
              <div>
                <h3 id="screen-share-title" className="font-display text-sm font-bold text-ink">
                  Demande de partage d’écran
                </h3>
                <p className="text-[11px] text-ink-400">Contrôle total · Arrêt en 1 clic</p>
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-ink-600">
              <span className="font-semibold text-ink">{call.agentName}</span> vous demande de partager votre écran pour
              mieux vous guider. Sélectionnez « Tout l’écran » pour un partage complet ; vous pouvez arrêter le partage
              à tout moment.
            </p>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={call.declineScreenShare}
                className="rounded-xl border border-mist-300 px-3.5 py-2 text-xs font-medium text-ink-600 transition hover:bg-mist"
              >
                Refuser
              </button>
              <button
                type="button"
                onClick={call.startScreenShare}
                className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500"
              >
                Partager mon écran
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
