'use client';

/**
 * Assistant interactif Micro & Caméra + carte Assistance rapide Windows côté visiteur.
 *
 * - 100 % local RGPD : l'aperçu vidéo et le VU-mètre audio ne quittent jamais
 *   l'appareil du visiteur ; seul le rapport texte (statuts & noms des périphériques)
 *   est envoyé au conseiller.
 * - Guide de déblocage automatique adapté au navigateur détecté (Chrome, Edge,
 *   Firefox, Safari) si le micro ou la caméra est bloqué.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { cn } from '@/lib/utils';

type PermState = 'granted' | 'denied' | 'prompt' | 'unknown';

interface DeviceOption {
  deviceId: string;
  label: string;
}

function browserUnblockGuide(ua: string): { name: string; steps: string[] } {
  if (/Edg\//i.test(ua)) {
    return {
      name: 'Microsoft Edge',
      steps: [
        'Cliquez sur le cadenas 🔒 (ou l’icône de réglages) à gauche de la barre d’adresse.',
        'Passez « Microphone » et « Caméra » sur « Autoriser », puis rechargez la page.'
      ]
    };
  }
  if (/Firefox\//i.test(ua)) {
    return {
      name: 'Firefox',
      steps: [
        'Cliquez sur l’icône Micro/Caméra barrée à gauche de la barre d’adresse.',
        'Supprimez le blocage temporaire ou permanent, puis relancez le test.'
      ]
    };
  }
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    return {
      name: 'Safari',
      steps: [
        'Ouvrez le menu Safari → Réglages pour ce site web (ou icône « aA »).',
        'Réglez Microphone et Appareil photo sur « Autoriser ».'
      ]
    };
  }
  return {
    name: 'Google Chrome',
    steps: [
      'Cliquez sur l’icône de réglages (à gauche de l’URL dans la barre d’adresse).',
      'Activez « Micro » et « Caméra », puis cliquez sur « Relancer le test ».'
    ]
  };
}

export function MediaAssistOverlay({
  tokenRef,
  conversationId,
  mediaTestOpen,
  mediaAgentName,
  onCloseMediaTest,
  speedTestOpen,
  speedAgentName,
  onCloseSpeedTest,
  quickAssist,
  onCloseQuickAssist,
  onPostToParent
}: {
  tokenRef: MutableRefObject<string>;
  conversationId: string | null;
  mediaTestOpen: boolean;
  mediaAgentName: string;
  onCloseMediaTest: () => void;
  speedTestOpen: boolean;
  speedAgentName: string;
  onCloseSpeedTest: () => void;
  quickAssist: { agentName: string; code: string } | null;
  onCloseQuickAssist: () => void;
  onPostToParent?: (payload: Record<string, unknown>) => void;
}) {
  const [micPerm, setMicPerm] = useState<PermState>('unknown');
  const [camPerm, setCamPerm] = useState<PermState>('unknown');
  const [mics, setMics] = useState<DeviceOption[]>([]);
  const [cams, setCams] = useState<DeviceOption[]>([]);
  const [selectedMic, setSelectedMic] = useState('');
  const [selectedCam, setSelectedCam] = useState('');
  const [level, setLevel] = useState(0);
  const [audioDetected, setAudioDetected] = useState(false);
  const [testing, setTesting] = useState(false);
  const [hasTested, setHasTested] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [reportSent, setReportSent] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Test de débit internet intégré (Ping + Descendant + Montant)
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedStep, setSpeedStep] = useState<string>('');
  const [speedProgress, setSpeedProgress] = useState(0);
  const [speedResult, setSpeedResult] = useState<{
    pingMs: number;
    jitterMs: number;
    downloadMbps: number;
    uploadMbps: number;
    connectionType: string;
    verdict: string;
  } | null>(null);
  const [speedError, setSpeedError] = useState<string | null>(null);
  const [speedSent, setSpeedSent] = useState(false);
  const [sendingSpeed, setSendingSpeed] = useState(false);

  const sendSpeedReportToAgent = useCallback(async () => {
    if (!conversationId || !speedResult || sendingSpeed) return;
    setSendingSpeed(true);
    try {
      const rep = await fetch('/api/widget/media-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenRef.current,
          conversationId,
          speedTest: speedResult
        })
      });
      if (rep.ok) setSpeedSent(true);
    } catch {
      setSpeedError('Impossible d’envoyer le résultat. Réessayez.');
    } finally {
      setSendingSpeed(false);
    }
  }, [conversationId, sendingSpeed, speedResult, tokenRef]);

  const runSpeedTest = useCallback(async () => {
    if (speedRunning) return;
    setSpeedRunning(true);
    setSpeedError(null);
    setSpeedSent(false);
    setSpeedResult(null);
    setSpeedProgress(8);

    try {
      // 1. Latence (Ping + gigue) : 4 mesures, on écarte la 1re (échauffement TLS)
      setSpeedStep('Mesure de la latence (ping)…');
      const rtts: number[] = [];
      for (let i = 0; i < 4; i++) {
        const t0 = performance.now();
        const res = await fetch(`/api/widget/speedtest?mode=ping&r=${Date.now()}-${i}`, { cache: 'no-store' });
        if (!res.ok) throw new Error('ping');
        await res.text();
        const dt = performance.now() - t0;
        if (i > 0) rtts.push(dt);
        setSpeedProgress(12 + i * 6);
      }
      const pingMs = Math.round(rtts.reduce((a, b) => a + b, 0) / Math.max(1, rtts.length));
      const jitterMs =
        rtts.length > 1
          ? Math.round(
              rtts.slice(1).reduce((acc, v, idx) => acc + Math.abs(v - rtts[idx]), 0) / (rtts.length - 1)
            )
          : 0;

      // 2. Débit descendant (1 Mo incompressible)
      setSpeedStep('Mesure du débit descendant…');
      setSpeedProgress(45);
      const dlStart = performance.now();
      const dlRes = await fetch(`/api/widget/speedtest?mode=download&kb=1024&r=${Date.now()}`, { cache: 'no-store' });
      if (!dlRes.ok) throw new Error('download');
      const dlBuf = await dlRes.arrayBuffer();
      const dlSec = Math.max(0.02, (performance.now() - dlStart) / 1000);
      const downloadMbps = Number(((dlBuf.byteLength * 8) / dlSec / 1_000_000).toFixed(1));
      setSpeedProgress(72);

      // 3. Débit montant (384 Ko)
      setSpeedStep('Mesure du débit montant…');
      const upSize = 384 * 1024;
      const upPayload = new Uint8Array(upSize);
      for (let i = 0; i < upSize; i += 257) upPayload[i] = i & 255;
      const ulStart = performance.now();
      const ulRes = await fetch('/api/widget/speedtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: upPayload
      });
      if (!ulRes.ok) throw new Error('upload');
      await ulRes.json().catch(() => {});
      const ulSec = Math.max(0.02, (performance.now() - ulStart) / 1000);
      const uploadMbps = Number(((upSize * 8) / ulSec / 1_000_000).toFixed(1));
      setSpeedProgress(95);

      const navConn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
      const connectionType = navConn?.effectiveType ? String(navConn.effectiveType).toUpperCase() : '';

      const verdict =
        downloadMbps >= 15 && uploadMbps >= 5 && pingMs < 80
          ? 'Excellente ✓'
          : downloadMbps >= 5 && uploadMbps >= 1.5 && pingMs < 150
            ? 'Correcte'
            : 'Faible / Instable';

      // RGPD : résultat calculé localement, jamais transmis au conseiller sans clic explicite du correspondant.
      const result = { pingMs, jitterMs, downloadMbps, uploadMbps, connectionType, verdict };
      setSpeedResult(result);
      setSpeedProgress(100);
      setSpeedStep('Terminé');
    } catch {
      setSpeedError('Impossible de terminer le test de débit. Vérifiez votre connexion.');
    } finally {
      setSpeedRunning(false);
    }
  }, [speedRunning]);

  useEffect(() => {
    if (!speedTestOpen) {
      setSpeedResult(null);
      setSpeedError(null);
      setSpeedSent(false);
      setSpeedProgress(0);
    }
  }, [speedTestOpen]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);

  const stopMedia = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setLevel(0);
  }, []);

  const refreshPermissionsAndDevices = useCallback(async () => {
    let mp: PermState = 'unknown';
    let cp: PermState = 'unknown';
    try {
      if (navigator.permissions?.query) {
        const [mRes, cRes] = await Promise.all([
          navigator.permissions.query({ name: 'microphone' as PermissionName }).catch(() => null),
          navigator.permissions.query({ name: 'camera' as PermissionName }).catch(() => null)
        ]);
        if (mRes?.state) mp = mRes.state as PermState;
        if (cRes?.state) cp = cRes.state as PermState;
      }
    } catch {}
    setMicPerm(mp);
    setCamPerm(cp);

    let micList: DeviceOption[] = [];
    let camList: DeviceOption[] = [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      micList = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
      camList = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Caméra ${i + 1}` }));
      setMics(micList);
      setCams(camList);
    } catch {}

    return { mp, cp, micList, camList };
  }, []);

  const sendReportToAgent = useCallback(
    async (override?: {
      mp?: PermState;
      cp?: PermState;
      micList?: DeviceOption[];
      camList?: DeviceOption[];
      activeMic?: string;
      activeCam?: string;
      detected?: boolean;
      error?: string;
    }) => {
      if (!conversationId) return;
      setSendingReport(true);
      try {
        const micList = override?.micList ?? mics;
        const camList = override?.camList ?? cams;
        const activeMicLabel =
          override?.activeMic ?? micList.find((m) => m.deviceId === selectedMic)?.label ?? micList[0]?.label ?? '';
        const activeCamLabel =
          override?.activeCam ?? camList.find((c) => c.deviceId === selectedCam)?.label ?? camList[0]?.label ?? '';
        await fetch('/api/widget/media-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: tokenRef.current,
            conversationId,
            report: {
              micPermission: override?.mp ?? micPerm,
              camPermission: override?.cp ?? camPerm,
              mics: micList.map((m) => m.label),
              cams: camList.map((c) => c.label),
              activeMic: activeMicLabel,
              activeCam: activeCamLabel,
              audioDetected: override?.detected ?? audioDetected,
              error: override?.error ?? testError ?? undefined
            }
          })
        });
        setReportSent(true);
      } catch {}
      setSendingReport(false);
    },
    [audioDetected, camPerm, cams, conversationId, micPerm, mics, selectedCam, selectedMic, testError, tokenRef]
  );

  const runLiveTest = useCallback(
    async (micId?: string, camId?: string) => {
      stopMedia();
      setTesting(true);
      setHasTested(true);
      setReportSent(false);
      setTestError(null);
      setAudioDetected(false);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const msg = 'Votre navigateur ne prend pas en charge l’accès micro/caméra.';
        setTestError(msg);
        setTesting(false);
        return;
      }

      const audioConstraint: MediaTrackConstraints | boolean = micId ? { deviceId: { exact: micId } } : true;
      const videoConstraint: MediaTrackConstraints | boolean = camId ? { deviceId: { exact: camId } } : true;

      let stream: MediaStream | null = null;
      let errMsg: string | null = null;

      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: videoConstraint });
      } catch (err: any) {
        // Repli audio seul si pas de caméra (très fréquent sur PC fixe)
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
          errMsg = 'Caméra indisponible ou bloquée (micro testé uniquement).';
        } catch (err2: any) {
          const name = err2?.name || err?.name || '';
          if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            errMsg = 'Accès bloqué par le navigateur (autorisation refusée).';
          } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            errMsg = 'Aucun microphone ni caméra détecté sur cet appareil.';
          } else if (name === 'NotReadableError' || name === 'TrackStartError') {
            errMsg = 'Le micro ou la caméra est déjà utilisé par une autre application (Teams, Zoom…).';
          } else {
            errMsg = 'Impossible d’accéder au micro ou à la caméra.';
          }
        }
      }

      const { mp, cp, micList, camList } = await refreshPermissionsAndDevices();

      if (stream) {
        streamRef.current = stream;
        const audioTrack = stream.getAudioTracks()[0];
        const videoTrack = stream.getVideoTracks()[0];
        const usedMicId = audioTrack?.getSettings?.().deviceId || micId || micList[0]?.deviceId || '';
        const usedCamId = videoTrack?.getSettings?.().deviceId || camId || camList[0]?.deviceId || '';
        if (usedMicId) setSelectedMic(usedMicId);
        if (usedCamId) setSelectedCam(usedCamId);

        if (videoRef.current && videoTrack) {
          videoRef.current.srcObject = new MediaStream([videoTrack]);
          videoRef.current.play().catch(() => {});
        }

        // VU-mètre audio temps réel via Web Audio API
        if (audioTrack) {
          try {
            const AudioCtx =
              window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (AudioCtx) {
              const ctx = new AudioCtx();
              audioCtxRef.current = ctx;
              const src = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              src.connect(analyser);
              const data = new Uint8Array(analyser.frequencyBinCount);
              let detected = false;
              const loop = () => {
                analyser.getByteTimeDomainData(data);
                let maxDev = 0;
                for (let i = 0; i < data.length; i++) {
                  const dev = Math.abs(data[i] - 128);
                  if (dev > maxDev) maxDev = dev;
                }
                const pct = Math.min(100, Math.round((maxDev / 60) * 100));
                setLevel(pct);
                if (!detected && pct >= 14) {
                  detected = true;
                  setAudioDetected(true);
                }
                rafRef.current = requestAnimationFrame(loop);
              };
              rafRef.current = requestAnimationFrame(loop);
            }
          } catch {}
        }

        // Le test et le changement de périphérique restent 100 % locaux :
        // on n'envoie le bilan au conseiller qu'une seule fois lorsque l'intervenant clique sur « Envoyer le bilan ».
        if (audioTrack) setMicPerm('granted');
        if (videoTrack) setCamPerm('granted');
        if (errMsg) setTestError(errMsg);
      } else {
        setTestError(errMsg);
      }

      setTesting(false);
    },
    [refreshPermissionsAndDevices, stopMedia]
  );

  useEffect(() => {
    if (!mediaTestOpen) {
      stopMedia();
      setHasTested(false);
      setReportSent(false);
      setAudioDetected(false);
      setTestError(null);
      return;
    }
    refreshPermissionsAndDevices().catch(() => {});
    return () => stopMedia();
  }, [mediaTestOpen, refreshPermissionsAndDevices, stopMedia]);

  useEffect(() => {
    if (!mediaTestOpen && !speedTestOpen && !quickAssist) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mediaTestOpen) {
          stopMedia();
          onCloseMediaTest();
        } else if (speedTestOpen) {
          onCloseSpeedTest();
        } else if (quickAssist) {
          onCloseQuickAssist();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mediaTestOpen, speedTestOpen, quickAssist, stopMedia, onCloseMediaTest, onCloseSpeedTest, onCloseQuickAssist]);

  const guide = typeof navigator !== 'undefined' ? browserUnblockGuide(navigator.userAgent) : null;
  const isBlocked = micPerm === 'denied' || camPerm === 'denied' || Boolean(testError?.includes('bloqué'));

  return (
    <>
      {/* ── Modale Testeur Interactif Micro & Caméra ───────────────────────── */}
      {mediaTestOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="media-test-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-3 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-4 text-left shadow-panel animate-scale-in">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="media-test-title" className="font-display text-sm font-bold text-ink">
                  Test Micro &amp; Caméra
                </h3>
                <p className="text-[11px] text-ink-400">
                  Demandé par {mediaAgentName} · Aperçu 100 % local
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopMedia();
                  onCloseMediaTest();
                }}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist hover:text-ink"
              >
                ✕
              </button>
            </div>

            {/* Badges permissions */}
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl border border-mist-200 bg-mist-50 p-2">
                <span className="block text-[10px] text-ink-400">Microphone</span>
                <span
                  className={cn(
                    'font-semibold',
                    micPerm === 'granted' ? 'text-lagoon-700' : micPerm === 'denied' ? 'text-coral-600' : 'text-ink-700'
                  )}
                >
                  {micPerm === 'granted' ? 'Autorisé ✓' : micPerm === 'denied' ? 'Bloqué ✕' : 'À tester'}
                </span>
              </div>
              <div className="rounded-xl border border-mist-200 bg-mist-50 p-2">
                <span className="block text-[10px] text-ink-400">Caméra</span>
                <span
                  className={cn(
                    'font-semibold',
                    camPerm === 'granted' ? 'text-lagoon-700' : camPerm === 'denied' ? 'text-coral-600' : 'text-ink-700'
                  )}
                >
                  {camPerm === 'granted' ? 'Autorisée ✓' : camPerm === 'denied' ? 'Bloquée ✕' : 'À tester'}
                </span>
              </div>
            </div>

            {/* Aperçu caméra local */}
            <div className="mt-3 overflow-hidden rounded-xl border border-mist-200 bg-ink-950">
              <video ref={videoRef} autoPlay playsInline muted className="aspect-video w-full object-cover" />
            </div>

            {/* VU-mètre audio temps réel */}
            <div className="mt-3 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-ink-600">Niveau du micro (parlez pour tester)</span>
                {audioDetected && <span className="font-semibold text-lagoon-700">Voix détectée ✓</span>}
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-mist-200">
                <div
                  className="h-full rounded-full bg-lagoon-500 transition-[width] duration-75"
                  style={{ width: `${Math.max(2, level)}%` }}
                />
              </div>
            </div>

            {/* Sélecteurs de périphériques */}
            {mics.length > 0 && (
              <label className="mt-3 block">
                <span className="mb-1 block text-[11px] font-medium text-ink-600">
                  Choisir le microphone ({mics.length})
                </span>
                <select
                  value={selectedMic}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedMic(id);
                    runLiveTest(id, selectedCam || undefined);
                  }}
                  className="h-8 w-full rounded-lg border border-mist-300 bg-white px-2 text-xs text-ink outline-none focus:border-lagoon-500"
                >
                  {mics.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {cams.length > 0 && (
              <label className="mt-2.5 block">
                <span className="mb-1 block text-[11px] font-medium text-ink-600">
                  Choisir la caméra ({cams.length})
                </span>
                <select
                  value={selectedCam}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedCam(id);
                    runLiveTest(selectedMic || undefined, id);
                  }}
                  className="h-8 w-full rounded-lg border border-mist-300 bg-white px-2 text-xs text-ink outline-none focus:border-lagoon-500"
                >
                  {cams.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {testError && (
              <p role="alert" className="mt-3 rounded-lg bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                {testError}
              </p>
            )}

            {/* Guide de déblocage adapté au navigateur */}
            {isBlocked && guide && (
              <div className="mt-3 rounded-xl border border-sun-300/60 bg-sun-50 p-3 text-[11px] text-ink-700">
                <p className="font-semibold text-ink">Comment débloquer dans {guide.name} :</p>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  {guide.steps.map((st, idx) => (
                    <li key={idx}>{st}</li>
                  ))}
                </ol>
              </div>
            )}

            {reportSent && (
              <p className="mt-3 rounded-lg bg-lagoon-50 px-3 py-2 text-[11px] font-medium text-lagoon-700">
                ✓ Bilan envoyé à {mediaAgentName}.
              </p>
            )}

            <div className="mt-4 flex items-center justify-between gap-2">
              {!hasTested ? (
                <>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => runLiveTest(selectedMic || undefined, selectedCam || undefined)}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500 disabled:opacity-50"
                  >
                    {testing ? 'Démarrage…' : 'Démarrer le test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopMedia();
                      onCloseMediaTest();
                    }}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist"
                  >
                    Annuler
                  </button>
                </>
              ) : reportSent ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      stopMedia();
                      onCloseMediaTest();
                    }}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500"
                  >
                    Fermer
                  </button>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => runLiveTest(selectedMic || undefined, selectedCam || undefined)}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist disabled:opacity-50"
                  >
                    Refaire un test
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={sendingReport || testing}
                    onClick={() => sendReportToAgent()}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500 disabled:opacity-50"
                  >
                    {sendingReport ? 'Envoi en cours…' : `Envoyer le bilan à ${mediaAgentName}`}
                  </button>
                  <button
                    type="button"
                    disabled={testing || sendingReport}
                    onClick={() => runLiveTest(selectedMic || undefined, selectedCam || undefined)}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist disabled:opacity-50"
                  >
                    {testing ? 'Test…' : 'Retester'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modale Test de débit internet ─────────────────────────────────── */}
      {speedTestOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="speed-test-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 text-left shadow-panel">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="speed-test-title" className="font-display text-sm font-bold text-ink">
                  Test de débit internet
                </h3>
                <p className="text-[11px] text-ink-400">
                  Demandé par {speedAgentName} · Consentement préalable (RGPD)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSpeedResult(null);
                  setSpeedError(null);
                  setSpeedSent(false);
                  onCloseSpeedTest();
                }}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist hover:text-ink"
              >
                ✕
              </button>
            </div>

            {!speedRunning && !speedResult && (
              <p className="mt-3 text-xs leading-relaxed text-ink-600">
                <span className="font-semibold text-ink">{speedAgentName}</span> vous propose de mesurer la qualité
                de votre connexion (latence, débit descendant et montant). Aucune donnée personnelle n’est collectée et
                vous choisirez ensuite d’envoyer ou non le résultat.
              </p>
            )}

            {speedRunning && (
              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-ink-600">
                  <span>{speedStep || 'Mesure en cours…'}</span>
                  <span className="font-mono font-semibold tabular-nums text-lagoon-700">{speedProgress} %</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-mist-200">
                  <div
                    className="h-full rounded-full bg-lagoon-600 transition-all duration-300"
                    style={{ width: `${speedProgress}%` }}
                  />
                </div>
              </div>
            )}

            {speedResult && (
              <div className="mt-4 space-y-3">
                <div
                  className={cn(
                    'flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold',
                    speedResult.verdict.startsWith('Excellente')
                      ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                      : speedResult.verdict === 'Correcte'
                        ? 'border-sun-300/60 bg-sun-50 text-sun-700'
                        : 'border-coral-300 bg-coral-50 text-coral-600'
                  )}
                >
                  <span>Qualité audio / visio</span>
                  <span>{speedResult.verdict}</span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-mist-200 bg-mist-50 p-2.5">
                    <span className="block text-[10px] text-ink-400">Descendant</span>
                    <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums text-ink">
                      {speedResult.downloadMbps}
                    </span>
                    <span className="text-[10px] text-ink-500">Mbps</span>
                  </div>
                  <div className="rounded-xl border border-mist-200 bg-mist-50 p-2.5">
                    <span className="block text-[10px] text-ink-400">Montant</span>
                    <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums text-ink">
                      {speedResult.uploadMbps}
                    </span>
                    <span className="text-[10px] text-ink-500">Mbps</span>
                  </div>
                  <div className="rounded-xl border border-mist-200 bg-mist-50 p-2.5">
                    <span className="block text-[10px] text-ink-400">Ping</span>
                    <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums text-ink">
                      {speedResult.pingMs}
                    </span>
                    <span className="text-[10px] text-ink-500">ms</span>
                  </div>
                </div>

                {speedSent && (
                  <p className="rounded-lg bg-lagoon-50 px-3 py-2 text-[11px] font-medium text-lagoon-700">
                    ✓ Résultat envoyé à {speedAgentName}.
                  </p>
                )}
              </div>
            )}

            {speedError && (
              <p role="alert" className="mt-3 rounded-lg bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                {speedError}
              </p>
            )}

            <div className="mt-4 flex items-center justify-between gap-2">
              {!speedResult ? (
                <>
                  <button
                    type="button"
                    disabled={speedRunning}
                    onClick={() => runSpeedTest()}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500 disabled:opacity-50"
                  >
                    {speedRunning ? 'Mesure en cours…' : 'Lancer le test'}
                  </button>
                  <button
                    type="button"
                    disabled={speedRunning}
                    onClick={() => {
                      setSpeedResult(null);
                      setSpeedError(null);
                      setSpeedSent(false);
                      onCloseSpeedTest();
                    }}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist disabled:opacity-50"
                  >
                    Refuser
                  </button>
                </>
              ) : speedSent ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setSpeedResult(null);
                      setSpeedError(null);
                      setSpeedSent(false);
                      onCloseSpeedTest();
                    }}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm hover:bg-lagoon-500"
                  >
                    Fermer
                  </button>
                  <button
                    type="button"
                    disabled={speedRunning}
                    onClick={() => runSpeedTest()}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist disabled:opacity-50"
                  >
                    Retester
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={sendingSpeed}
                    onClick={() => sendSpeedReportToAgent()}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm hover:bg-lagoon-500 disabled:opacity-50"
                  >
                    {sendingSpeed ? 'Envoi…' : `Envoyer le résultat à ${speedAgentName}`}
                  </button>
                  <button
                    type="button"
                    disabled={sendingSpeed}
                    onClick={() => {
                      setSpeedResult(null);
                      setSpeedError(null);
                      setSpeedSent(false);
                      onCloseSpeedTest();
                    }}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist disabled:opacity-50"
                  >
                    Fermer
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Carte Assistance rapide Windows (ms-quick-assist:) ─────────────── */}
      {quickAssist && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-assist-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm animate-scale-in rounded-2xl bg-white p-5 text-left shadow-panel">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="quick-assist-title" className="font-display text-sm font-bold text-ink">
                  Assistance rapide Windows
                </h3>
                <p className="text-[11px] text-ink-400">
                  Prise en main guidée avec {quickAssist.agentName}
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseQuickAssist}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist hover:text-ink"
              >
                ✕
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-ink-600">
              Pour régler rapidement votre souci de micro/caméra, ouvrez l’application intégrée{' '}
              <strong className="text-ink">Assistance rapide</strong> de Windows et saisissez ce code de sécurité :
            </p>

            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-lagoon-200 bg-lagoon-50/70 px-3.5 py-2.5">
              <span className="font-mono text-lg font-bold tracking-[0.2em] text-ink">
                {quickAssist.code}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(quickAssist.code).catch(() => {});
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-lagoon-700 shadow-card hover:bg-mist-50"
              >
                {copiedCode ? 'Copié ✓' : 'Copier'}
              </button>
            </div>

            <div className="mt-3 space-y-2">
              <button
                type="button"
                onClick={() => {
                  try {
                    if (window.self !== window.top && onPostToParent) {
                      onPostToParent({ type: 'luminae:open_external', url: 'ms-quick-assist:' });
                    } else {
                      window.location.href = 'ms-quick-assist:';
                    }
                  } catch {
                    window.location.href = 'ms-quick-assist:';
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-lagoon-600 px-4 py-2.5 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-500"
              >
                Ouvrir Assistance rapide Windows
              </button>
              <p className="text-center text-[11px] text-ink-500">
                Ou utilisez le raccourci clavier <kbd className="rounded border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">Ctrl</kbd> +{' '}
                <kbd className="rounded border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">⊞ Win</kbd> +{' '}
                <kbd className="rounded border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">Q</kbd>
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
