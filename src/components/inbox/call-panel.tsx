'use client';

/**
 * Appel audio WebRTC + partage d'écran complet à la demande (côté conseiller).
 *
 * - Zéro prestataire tiers payant : WebRTC natif navigateur + STUN publics +
 *   signalisation sécurisée via le canal privé Supabase `conv:{id}`.
 * - Micro acquis uniquement à la demande, libéré immédiatement au raccrochage ou
 *   au changement de conversation.
 * - Partage d'écran déclenché uniquement sur accord explicite du visiteur.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { formatCallDuration, RTC_CONFIG, type SerializedIceCandidate, type SerializedSdp } from '@/lib/webrtc';

export type CallStatus = 'idle' | 'ringing' | 'connecting' | 'connected';

export interface AgentCallController {
  status: CallStatus;
  mode: 'audio' | 'screen_only';
  busy: boolean;
  muted: boolean;
  durationSec: number;
  screenRequested: boolean;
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

  const cleanupLocal = useCallback(() => {
    if (ringTimerRef.current) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (iceFlushTimerRef.current) {
      clearTimeout(iceFlushTimerRef.current);
      iceFlushTimerRef.current = null;
    }
    outboundIceRef.current = [];
    pendingIceRef.current = [];
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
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
    setMuted(false);
    setDurationSec(0);
    setScreenRequested(false);
    setRemoteAudioStream(null);
    setRemoteScreenStream(null);
  }, []);

  const hangup = useCallback(async () => {
    const activeCallId = callIdRef.current;
    const activeMode = modeRef.current;
    const wasActive = statusRef.current !== 'idle';
    cleanupLocal();
    if (wasActive) {
      await postSignal('hangup', { ...(activeCallId ? { callId: activeCallId } : {}), mode: activeMode }, true);
    }
  }, [cleanupLocal, postSignal]);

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

  const createPeerConnection = useCallback(() => {
    const pc = new RTCPeerConnection(RTC_CONFIG);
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
        setScreenRequested(false);
        setRemoteScreenStream(stream);
        e.track.onended = () => {
          setRemoteScreenStream(null);
        };
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        statusRef.current = 'connected';
        setStatus('connected');
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (statusRef.current !== 'idle') {
          setNotice(
            modeRef.current === 'screen_only'
              ? 'Le partage d’écran a été interrompu.'
              : 'La connexion audio a été interrompue.'
          );
          cleanupLocal();
        }
      }
    };

    return pc;
  }, [cleanupLocal, flushOutboundIce]);

  const startCall = useCallback(async () => {
    if (statusRef.current !== 'idle' || busy) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      setNotice('Votre navigateur ne prend pas en charge les appels audio WebRTC.');
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localStreamRef.current = stream;
    } catch {
      setNotice('Accès au microphone refusé ou indisponible.');
      setBusy(false);
      return;
    }

    const res = await postSignal('invite');
    const data = res ? await res.json().catch(() => ({})) : null;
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
        hangup().catch(() => {});
      }
    }, 45000);
  }, [busy, cleanupLocal, hangup, postSignal]);

  /** Demande au correspondant de partager son écran en direct SANS appel audio. */
  const startScreenOnly = useCallback(async () => {
    if (statusRef.current !== 'idle' || busy) return;
    if (typeof RTCPeerConnection === 'undefined') {
      setNotice('Votre navigateur ne prend pas en charge WebRTC.');
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await postSignal('invite', { mode: 'screen_only' });
    const data = res ? await res.json().catch(() => ({})) : null;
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
        hangup().catch(() => {});
      }
    }, 60000);
  }, [busy, cleanupLocal, hangup, postSignal]);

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
    }
  }, [postSignal]);

  const handleSignal = useCallback(
    async (event: string, payload: any) => {
      if (!payload || typeof payload !== 'object') return;
      if (callIdRef.current && payload.call_id && payload.call_id !== callIdRef.current) return;

      if (event === 'call:accept') {
        if (statusRef.current !== 'ringing') return;
        if (ringTimerRef.current) {
          clearTimeout(ringTimerRef.current);
          ringTimerRef.current = null;
        }
        statusRef.current = 'connecting';
        setStatus('connecting');
        try {
          const pc = createPeerConnection();
          if (modeRef.current === 'screen_only') {
            pc.addTransceiver('video', { direction: 'recvonly' });
          }
          const offer = await pc.createOffer({
            offerToReceiveAudio: modeRef.current !== 'screen_only',
            offerToReceiveVideo: true
          });
          await pc.setLocalDescription(offer);
          await postSignal('offer', { sdp: { type: offer.type, sdp: offer.sdp } });
        } catch {
          setNotice(
            modeRef.current === 'screen_only'
              ? 'Échec de la connexion au partage d’écran.'
              : 'Échec de l’établissement de l’appel audio.'
          );
          hangup().catch(() => {});
        }
        return;
      }

      if (event === 'call:reject') {
        if (statusRef.current !== 'ringing') return;
        setNotice(
          modeRef.current === 'screen_only'
            ? `${payload.visitor_name || 'Le visiteur'} a refusé le partage d’écran.`
            : `${payload.visitor_name || 'Le visiteur'} a refusé l’appel.`
        );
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
        setScreenRequested(false);
        setNotice(`${payload.visitor_name || 'Le visiteur'} a refusé le partage d’écran.`);
        return;
      }

      if (event === 'call:screen_stopped') {
        setScreenRequested(false);
        setRemoteScreenStream(null);
        return;
      }

      if (event === 'call:hangup' && payload.by === 'visitor') {
        if (statusRef.current !== 'idle') {
          setNotice(`${payload.visitor_name || 'Le visiteur'} a mis fin à l’appel.`);
          cleanupLocal();
        }
      }
    },
    [cleanupLocal, createPeerConnection, flushPendingRemoteIce, hangup, postSignal]
  );

  // Minuteur de durée d'appel
  useEffect(() => {
    if (status !== 'connected') return;
    const id = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  // Raccrochage propre si le conseiller quitte la conversation
  useEffect(() => {
    return () => {
      if (statusRef.current !== 'idle') {
        const activeCallId = callIdRef.current;
        cleanupLocal();
        fetch('/api/agent/call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, callId: activeCallId ?? undefined, action: 'hangup' }),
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
  const [screenFullscreen, setScreenFullscreen] = useState(false);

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
    if (call.remoteAudioStream) {
      el.play().catch(() => {});
    }
  }, [call.remoteAudioStream]);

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
                  {call.status === 'connected' && `Partage d’écran avec ${visitorLabel}`}
                </>
              ) : (
                <>
                  {call.status === 'ringing' && `Appel vers ${visitorLabel}…`}
                  {call.status === 'connecting' && 'Connexion audio en cours…'}
                  {call.status === 'connected' && `En appel avec ${visitorLabel}`}
                </>
              )}
            </span>
            {call.status === 'connected' && (
              <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-lagoon-200">
                {formatCallDuration(call.durationSec)}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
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
                  <button
                    type="button"
                    onClick={() => setScreenFullscreen(true)}
                    className="flex h-7 items-center gap-1.5 rounded-lg bg-lagoon-600 px-2.5 text-xs font-medium text-white transition-colors hover:bg-lagoon-500"
                  >
                    <Icon name="monitor" className="h-3.5 w-3.5" />
                    <span>Écran plein format</span>
                  </button>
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
              className="flex h-7 items-center gap-1.5 rounded-lg bg-coral-600 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-coral-500"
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

      {/* Aperçu intégré de l'écran partagé par le visiteur */}
      {call.remoteScreenStream && !screenFullscreen && (
        <div className="shrink-0 border-b border-mist-200 bg-ink-950 p-3">
          <div className="mb-2 flex items-center justify-between text-xs text-white">
            <span className="flex items-center gap-2 font-medium">
              <span className="h-2 w-2 rounded-full bg-lagoon-400 animate-pulse" aria-hidden />
              Écran partagé en direct · {visitorLabel}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={captureScreenSnapshot}
                title="Enregistrer une capture PNG de l'écran du visiteur"
                className="rounded-md bg-white/10 px-2.5 py-1 text-2xs font-medium text-white hover:bg-white/20"
              >
                📸 Capturer
              </button>
              <button
                type="button"
                onClick={() => setScreenFullscreen(true)}
                className="rounded-md bg-white/10 px-2.5 py-1 text-2xs font-medium text-white hover:bg-white/20"
              >
                Agrandir en plein écran
              </button>
            </div>
          </div>
          <div className="relative mx-auto aspect-video max-h-[280px] w-full overflow-hidden rounded-lg border border-white/10 bg-black">
            <video
              ref={inlineVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-contain"
            />
          </div>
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
          className="fixed inset-0 z-50 flex flex-col bg-ink-950/90 p-3 backdrop-blur-sm sm:p-5"
        >
          <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-ink-900 px-4 py-2.5 text-white">
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              <span className="h-2.5 w-2.5 rounded-full bg-lagoon-400 animate-pulse" aria-hidden />
              <span>Écran de {visitorLabel}</span>
              <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs tabular-nums text-lagoon-200">
                {formatCallDuration(call.durationSec)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={captureScreenSnapshot}
                title="Enregistrer une capture PNG de l'écran du visiteur"
                className="flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
              >
                📸 Capturer
              </button>
              <button
                type="button"
                onClick={call.toggleMute}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
              >
                <Icon name="mic" className="h-3.5 w-3.5" />
                <span>{call.muted ? 'Micro coupé' : 'Couper micro'}</span>
              </button>
              <button
                type="button"
                onClick={call.hangup}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-coral-600 px-3 text-xs font-semibold text-white hover:bg-coral-500"
              >
                <Icon name="phone" className="h-3.5 w-3.5 rotate-[135deg]" />
                <span>Raccrocher</span>
              </button>
              <button
                type="button"
                onClick={() => setScreenFullscreen(false)}
                aria-label="Réduire le plein écran"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-white/10 bg-black">
            <video
              ref={fullscreenVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
}
