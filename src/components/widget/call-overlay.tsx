'use client';

/**
 * Appel audio WebRTC + partage d'écran complet à la demande (côté visiteur).
 *
 * - Consentement explicite pour l'appel audio (micro) puis séparément pour le
 *   partage d'écran (`getDisplayMedia`), dans le respect du RGPD.
 * - Arrêt instantané du partage d'écran ou de l'appel à tout moment.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  formatCallDuration,
  playIncomingRingtone,
  RTC_CONFIG,
  type SerializedIceCandidate,
  type SerializedSdp
} from '@/lib/webrtc';

export type VisitorCallStatus = 'idle' | 'incoming' | 'connecting' | 'connected';

export interface VisitorCallController {
  status: VisitorCallStatus;
  callMode: 'audio' | 'screen_only';
  agentName: string;
  busy: boolean;
  muted: boolean;
  durationSec: number;
  isSharingScreen: boolean;
  screenRequestOpen: boolean;
  remoteAudioStream: MediaStream | null;
  error: string | null;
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
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);

  const statusRef = useRef<VisitorCallStatus>('idle');
  const callIdRef = useRef<string | null>(null);
  const convIdRef = useRef<string | null>(conversationId);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localAudioRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenSenderRef = useRef<RTCRtpSender | null>(null);
  const pendingIceRef = useRef<SerializedIceCandidate[]>([]);
  const outboundIceRef = useRef<SerializedIceCandidate[]>([]);
  const iceFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    convIdRef.current = conversationId;
  }, [conversationId]);

  const postSignal = useCallback(
    async (action: string, extra: Record<string, unknown> = {}, keepalive = false) => {
      const cid = convIdRef.current;
      if (!cid) return null;
      try {
        return await fetch('/api/widget/call', {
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
    if (iceFlushTimerRef.current) {
      clearTimeout(iceFlushTimerRef.current);
      iceFlushTimerRef.current = null;
    }
    outboundIceRef.current = [];
    pendingIceRef.current = [];
    stopScreenTracksOnly();
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (localAudioRef.current) {
      localAudioRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      localAudioRef.current = null;
    }
    callIdRef.current = null;
    statusRef.current = 'idle';
    callModeRef.current = 'audio';
    setCallMode('audio');
    setStatus('idle');
    setMuted(false);
    setDurationSec(0);
    setScreenRequestOpen(false);
    setRemoteAudioStream(null);
    setError(null);
  }, [stopScreenTracksOnly]);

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

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);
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

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        statusRef.current = 'connected';
        setStatus('connected');
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (statusRef.current !== 'idle') {
          cleanupLocal();
        }
      }
    };

    return pc;
  }, [cleanupLocal, flushOutboundIce]);

  const acceptCall = useCallback(async () => {
    if (statusRef.current !== 'incoming' || busy) return;
    if (typeof navigator === 'undefined' || typeof RTCPeerConnection === 'undefined') {
      setError('Votre navigateur ne prend pas en charge WebRTC.');
      return;
    }
    setBusy(true);
    setError(null);

    if (callModeRef.current === 'screen_only') {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setError('Votre navigateur ne permet pas le partage d’écran.');
        setBusy(false);
        return;
      }
      try {
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        screenStreamRef.current = screen;
        const vTrack = screen.getVideoTracks()[0];
        if (vTrack) {
          vTrack.onended = () => {
            const activeId = callIdRef.current;
            cleanupLocal();
            postSignal('hangup', activeId ? { callId: activeId } : {}, true).catch(() => {});
          };
        }
        setIsSharingScreen(true);
      } catch {
        setError('Partage d’écran annulé ou refusé.');
        setBusy(false);
        return;
      }
    } else {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Votre navigateur ne prend pas en charge les appels audio.');
        setBusy(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localAudioRef.current = stream;
      } catch {
        setError('Microphone refusé ou indisponible. Autorisez l’accès au micro pour répondre.');
        setBusy(false);
        return;
      }
    }

    const res = await postSignal('accept');
    if (!res?.ok) {
      cleanupLocal();
      setError(callModeRef.current === 'screen_only' ? 'Impossible de démarrer le partage d’écran.' : 'Impossible de rejoindre l’appel.');
      setBusy(false);
      return;
    }

    statusRef.current = 'connecting';
    setStatus('connecting');
    const pc = ensurePeerConnection();
    if (callModeRef.current === 'screen_only' && screenStreamRef.current) {
      const vt = screenStreamRef.current.getVideoTracks()[0];
      if (vt) {
        screenSenderRef.current = pc.addTrack(vt, screenStreamRef.current);
      }
    }
    setBusy(false);
  }, [busy, cleanupLocal, ensurePeerConnection, postSignal]);

  const rejectCall = useCallback(async () => {
    const activeCallId = callIdRef.current;
    cleanupLocal();
    await postSignal('reject', activeCallId ? { callId: activeCallId } : {});
  }, [cleanupLocal, postSignal]);

  const hangup = useCallback(async () => {
    const activeCallId = callIdRef.current;
    const wasActive = statusRef.current !== 'idle';
    cleanupLocal();
    if (wasActive) {
      await postSignal('hangup', activeCallId ? { callId: activeCallId } : {}, true);
    }
  }, [cleanupLocal, postSignal]);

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
    await postSignal('screen_stopped');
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
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setError('Le partage d’écran n’est pas pris en charge par ce navigateur.');
      setScreenRequestOpen(false);
      return;
    }
    setError(null);
    setScreenRequestOpen(false);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 15, max: 30 }
        },
        audio: false
      });
    } catch {
      await postSignal('screen_rejected');
      return;
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    stopScreenTracksOnly();
    screenStreamRef.current = stream;
    const pc = pcRef.current;
    screenSenderRef.current = pc.addTrack(videoTrack, stream);
    setIsSharingScreen(true);

    videoTrack.onended = () => {
      stopScreenShare().catch(() => {});
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await postSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } });
      await postSignal('screen_started');
    } catch {
      stopScreenTracksOnly();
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
        statusRef.current = 'incoming';
        setStatus('incoming');
        postToParent({ type: 'luminae:open' });
        if (incomingMode === 'audio' && !soundMutedRef.current) {
          playIncomingRingtone();
        }
        return;
      }

      if (callIdRef.current && payload.call_id && payload.call_id !== callIdRef.current) return;

      if (event === 'call:offer' && payload.from === 'agent') {
        const sdp = payload.sdp as SerializedSdp | undefined;
        if (!sdp?.sdp || (statusRef.current !== 'connecting' && statusRef.current !== 'connected')) return;
        try {
          const pc = ensurePeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingRemoteIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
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
        }
        return;
      }

      if (event === 'call:hangup' && payload.by === 'agent') {
        cleanupLocal();
      }
    },
    [agentName, cleanupLocal, ensurePeerConnection, flushPendingRemoteIce, postSignal, postToParent, soundMutedRef]
  );

  // Minuteur de durée d'appel
  useEffect(() => {
    if (status !== 'connected') return;
    const id = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  // Libération propre au démontage
  useEffect(() => {
    const token = tokenRef.current;
    return () => {
      if (statusRef.current !== 'idle') {
        const activeCallId = callIdRef.current;
        const cid = convIdRef.current;
        cleanupLocal();
        if (cid) {
          fetch('/api/widget/call', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token,
              conversationId: cid,
              callId: activeCallId ?? undefined,
              action: 'hangup'
            }),
            keepalive: true
          }).catch(() => {});
        }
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
    remoteAudioStream,
    error,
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

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = call.remoteAudioStream;
    if (call.remoteAudioStream) {
      el.play().catch(() => {});
    }
  }, [call.remoteAudioStream]);

  return (
    <>
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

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
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-lagoon-100 text-lg animate-pulse">
                {call.callMode === 'screen_only' ? '🖥️' : '📞'}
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
                ? 'vous propose de partager votre écran pour voir votre problème en direct (sans audio).'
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
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-lagoon-100 text-lg">
                🖥️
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
              mieux vous guider. Vous pouvez choisir de partager tout votre écran, une fenêtre ou un onglet, et arrêter
              le partage à tout moment.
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
