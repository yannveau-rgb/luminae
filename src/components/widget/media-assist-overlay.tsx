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
import { Icon } from '@/components/icons';
import { widgetFetch } from '@/lib/widget-client';
import {
  chooseDownloadPlan,
  chooseUploadPlan,
  computeLatencyStats,
  computeSpeedVerdict,
  computeSteadyThroughputMbps,
  computeUploadThroughputMbps,
  formatCloudflareColo,
  parseCloudflareServerTiming,
  resolveConnectionLabel,
  roundSpeedMbps,
  type NetworkInfoLike,
  type SpeedTestResult,
  type ThroughputSample,
  type UploadChunkStat
} from '@/lib/speedtest';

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
        'Cliquez sur le cadenas (ou l’icône de réglages) à gauche de la barre d’adresse.',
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

/**
 * Libellé générique d'un périphérique. Le libellé brut contient souvent un nom
 * de personne (« AirPods de Camille », « Casque de Jean ») : seul le type utile
 * au diagnostic quitte l'appareil du visiteur.
 */
function genericDeviceLabel(raw: string, kind: 'Microphone' | 'Caméra', index: number): string {
  const n = index + 1;
  if (/bluetooth|airpods|buds|headset|headphone|casque|hands-?free|jabra|bose|sony/i.test(raw)) return `${kind} Bluetooth / casque ${n}`;
  if (/usb|logitech|webcam|razer|elgato|blue yeti|rode|samson/i.test(raw)) return `${kind} USB ${n}`;
  if (/integr|intégr|built-?in|internal|interne|realtek|facetime|default|par défaut|array|matrix/i.test(raw)) return `${kind} intégré ${n}`;
  return `${kind} ${n}`;
}

/** Windows 10/11 uniquement : Assistance rapide n'existe pas ailleurs. */
function isWindowsDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaData = (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData;
  const platform = uaData?.platform || navigator.platform || navigator.userAgent || '';
  return /win/i.test(platform) && !/darwin|mac/i.test(platform);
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
  const [reportError, setReportError] = useState<string | null>(null);
  const [sendingReport, setSendingReport] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [consentedQuickAssistCode, setConsentedQuickAssistCode] = useState<string | null>(null);
  const quickAssistConsent = Boolean(quickAssist?.code && consentedQuickAssistCode === quickAssist.code);

  // Test de débit internet intégré (Latence filtrée + Descendant & Montant multi-flux)
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedStep, setSpeedStep] = useState<string>('');
  const [speedLiveHint, setSpeedLiveHint] = useState<string>('');
  const [speedProgress, setSpeedProgress] = useState(0);
  const [speedResult, setSpeedResult] = useState<SpeedTestResult | null>(null);
  const [speedError, setSpeedError] = useState<string | null>(null);
  const [speedSent, setSpeedSent] = useState(false);
  const [sendingSpeed, setSendingSpeed] = useState(false);
  // Annulation propre du test de débit (fermeture pendant la mesure).
  const speedAbortRef = useRef<AbortController | null>(null);
  // Jeton de génération : un getUserMedia qui aboutit après fermeture ou après
  // un nouveau test doit libérer ses pistes au lieu de laisser micro/caméra allumés.
  const testGenRef = useRef(0);

  // Prévient le conseiller d'un refus (note interne), sans bloquer la fermeture.
  const notifyDeclined = useCallback(
    (kind: 'media' | 'speed' | 'quick_assist') => {
      if (!conversationId) return;
      widgetFetch('/api/widget/media-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenRef.current, conversationId, declined: kind })
      }).catch(() => {});
    },
    [conversationId, tokenRef]
  );

  const resetSpeed = useCallback(() => {
    speedAbortRef.current?.abort();
    speedAbortRef.current = null;
    setSpeedRunning(false);
    setSpeedStep('');
    setSpeedLiveHint('');
    setSpeedResult(null);
    setSpeedError(null);
    setSpeedSent(false);
    setSpeedProgress(0);
  }, []);

  const closeSpeed = useCallback(
    (declined = false) => {
      if (declined) notifyDeclined('speed');
      resetSpeed();
      onCloseSpeedTest();
    },
    [notifyDeclined, onCloseSpeedTest, resetSpeed]
  );

  const sendSpeedReportToAgent = useCallback(async () => {
    if (!conversationId || !speedResult || sendingSpeed) return;
    setSendingSpeed(true);
    try {
      const rep = await widgetFetch('/api/widget/media-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: tokenRef.current,
          conversationId,
          speedTest: speedResult
        })
      });
      if (rep.ok) setSpeedSent(true);
      else setSpeedError('Le résultat n’a pas pu être envoyé au conseiller. Réessayez.');
    } catch {
      setSpeedError('Impossible d’envoyer le résultat. Réessayez.');
    } finally {
      setSendingSpeed(false);
    }
  }, [conversationId, sendingSpeed, speedResult, tokenRef]);

  const runSpeedTest = useCallback(async () => {
    if (speedRunning) return;
    const ctrl = new AbortController();
    speedAbortRef.current = ctrl;
    const { signal } = ctrl;
    setSpeedRunning(true);
    setSpeedError(null);
    setSpeedSent(false);
    setSpeedResult(null);
    setSpeedLiveHint('');
    setSpeedProgress(4);

    const createLinkedTimeout = (parent: AbortSignal, ms: number) => {
      const sub = new AbortController();
      const onParentAbort = () => sub.abort();
      if (parent.aborted) {
        sub.abort();
      } else {
        parent.addEventListener('abort', onParentAbort, { once: true });
      }
      const timer = setTimeout(() => sub.abort(), ms);
      return {
        signal: sub.signal,
        cleanup: () => {
          clearTimeout(timer);
          parent.removeEventListener('abort', onParentAbort);
        }
      };
    };

    try {
      // ── 0. Détection du nœud Edge optimal (Cloudflare Paris CDG ou repli Luminae) ──
      setSpeedStep('Connexion au serveur de test le plus proche…');
      let isCloudflare = false;
      let detectedColo: string | undefined;
      {
        const probeCtrl = createLinkedTimeout(signal, 2000);
        try {
          const cfProbe = await fetch(`https://speed.cloudflare.com/__down?bytes=0&r=${Math.round(performance.now())}`, {
            cache: 'no-store',
            signal: probeCtrl.signal
          });
          if (cfProbe.ok) {
            isCloudflare = true;
            detectedColo = formatCloudflareColo(cfProbe.headers.get('cf-meta-colo'));
            await cfProbe.text().catch(() => {});
          }
        } catch {
          if (signal.aborted) throw new Error('aborted');
          isCloudflare = false;
        } finally {
          probeCtrl.cleanup();
        }
      }

      const serverLabel = isCloudflare
        ? detectedColo
          ? `Serveur ${detectedColo}`
          : 'Serveur Edge Cloudflare'
        : 'Serveur Luminae';
      setSpeedLiveHint(serverLabel);

      // ── 1. Latence & gigue (2 échauffements écartés + 10 pings mesurés) ──────
      setSpeedStep('Mesure de la latence (ping)…');
      const rtts: number[] = [];
      const tcpJitters: number[] = [];
      let failedPings = 0;

      for (let i = 0; i < 12; i++) {
        if (signal.aborted) throw new Error('aborted');
        const isFirst = i === 0;
        const t = createLinkedTimeout(signal, 3000);
        try {
          const t0 = performance.now();
          const url = isCloudflare
            ? `https://speed.cloudflare.com/__down?bytes=0&r=${i}-${Math.round(t0)}`
            : `/api/widget/speedtest?mode=ping&r=${i}-${Math.round(t0)}${isFirst ? '&first=1' : ''}`;
          const res = await fetch(url, { cache: 'no-store', signal: t.signal });
          if (res.status === 429) {
            throw new Error('rate_limit');
          }
          if (!res.ok) {
            if (i >= 2) failedPings += 1;
            continue;
          }
          await res.text();
          const dt = performance.now() - t0;
          if (i >= 2) {
            if (isCloudflare) {
              if (!detectedColo) {
                detectedColo = formatCloudflareColo(res.headers.get('cf-meta-colo'));
              }
              const timing = parseCloudflareServerTiming(res.headers.get('server-timing'));
              if (timing.tcpRttMs !== null) {
                rtts.push(timing.tcpRttMs);
              } else {
                rtts.push(Math.max(1, dt - timing.serverDurMs));
              }
              if (timing.tcpJitterMs !== null) {
                tcpJitters.push(timing.tcpJitterMs);
              }
            } else {
              rtts.push(dt);
            }
          }
        } catch (err) {
          if (signal.aborted) throw err;
          if (err instanceof Error && err.message === 'rate_limit') throw err;
          if (i >= 2) failedPings += 1;
        } finally {
          t.cleanup();
        }
        setSpeedProgress(6 + Math.round(((i + 1) / 12) * 19));
      }

      if (rtts.length === 0) {
        throw new Error('ping');
      }

      const latencyStats = computeLatencyStats(rtts, failedPings);
      const pingMs = latencyStats.pingMs;
      let jitterMs = latencyStats.jitterMs;
      if (isCloudflare && tcpJitters.length >= 3) {
        const sortedJ = [...tcpJitters].sort((a, b) => a - b);
        jitterMs = sortedJ[Math.floor(sortedJ.length / 2)];
      }
      const packetLossPct = latencyStats.packetLossPct;

      const resolvedServerLabel = isCloudflare
        ? detectedColo
          ? `Serveur ${detectedColo}`
          : 'Serveur Edge Cloudflare'
        : 'Serveur Luminae';

      setSpeedLiveHint(`${resolvedServerLabel} · Ping ${pingMs} ms`);
      setSpeedProgress(25);

      // ── 2. Sonde + téléchargement multi-flux en streaming (hors TTFB) ───────
      setSpeedStep('Évaluation de la capacité descendante…');
      let probeDlMbps = 10;
      {
        const probeUrl = isCloudflare
          ? `https://speed.cloudflare.com/__down?bytes=1048576&r=${Math.round(performance.now())}`
          : `/api/widget/speedtest?mode=download&kb=1024&r=${Math.round(performance.now())}`;
        const probeRes = await fetch(probeUrl, { cache: 'no-store', signal });
        if (probeRes.status === 429) throw new Error('rate_limit');
        if (!probeRes.ok) throw new Error('download');

        const bodyStart = performance.now();
        let probeBytes = 0;
        if (probeRes.body) {
          const reader = probeRes.body.getReader();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) probeBytes += value.byteLength;
            }
          } finally {
            reader.releaseLock();
          }
        } else {
          const buf = await probeRes.arrayBuffer();
          probeBytes = buf.byteLength;
        }
        const probeSec = Math.max(0.015, (performance.now() - bodyStart) / 1000);
        probeDlMbps = (probeBytes * 8) / probeSec / 1_000_000;
      }

      const dlPlan = chooseDownloadPlan(probeDlMbps, isCloudflare);
      setSpeedStep(`Mesure du débit descendant (${dlPlan.streams} flux)…`);
      setSpeedProgress(28);

      const dlSamples: ThroughputSample[] = [];
      const dlPhaseCtrl = new AbortController();
      const onMainAbortDl = () => dlPhaseCtrl.abort();
      signal.addEventListener('abort', onMainAbortDl, { once: true });
      let dlStopped = false;
      const dlWallStart = performance.now();
      let dlTotalBytes = 0;

      const dlStopTimer = setTimeout(() => {
        dlStopped = true;
        dlPhaseCtrl.abort();
      }, dlPlan.targetMs);

      const dlProgressTimer = setInterval(() => {
        const elapsed = performance.now() - dlWallStart;
        const pct = Math.min(1, elapsed / dlPlan.targetMs);
        setSpeedProgress(28 + Math.round(pct * 34));
        if (dlSamples.length >= 2) {
          const live = computeSteadyThroughputMbps(dlSamples);
          if (live > 0) setSpeedLiveHint(`Descendant ~${live} Mbps`);
        }
      }, 160);

      try {
        const dlBytesPerReq = dlPlan.chunkKb * 1024;
        const dlWorkers = Array.from({ length: dlPlan.streams }, (_, workerIdx) =>
          (async () => {
            let iter = 0;
            while (!dlStopped && !signal.aborted && !dlPhaseCtrl.signal.aborted) {
              iter += 1;
              try {
                const dlUrl = isCloudflare
                  ? `https://speed.cloudflare.com/__down?bytes=${dlBytesPerReq}&r=${workerIdx}-${iter}-${Math.round(performance.now())}`
                  : `/api/widget/speedtest?mode=download&kb=${dlPlan.chunkKb}&r=${workerIdx}-${iter}-${Math.round(performance.now())}`;
                const res = await fetch(dlUrl, { cache: 'no-store', signal: dlPhaseCtrl.signal });
                if (!res.ok) break;
                if (res.body) {
                  const reader = res.body.getReader();
                  try {
                    while (!dlStopped && !dlPhaseCtrl.signal.aborted) {
                      const { done, value } = await reader.read();
                      if (done) break;
                      if (value && value.byteLength > 0) {
                        dlTotalBytes += value.byteLength;
                        dlSamples.push({
                          elapsedMs: Math.max(0, performance.now() - dlWallStart),
                          bytes: value.byteLength
                        });
                      }
                    }
                  } finally {
                    reader.releaseLock();
                  }
                } else {
                  const buf = await res.arrayBuffer();
                  if (buf.byteLength > 0) {
                    dlTotalBytes += buf.byteLength;
                    dlSamples.push({
                      elapsedMs: Math.max(0, performance.now() - dlWallStart),
                      bytes: buf.byteLength
                    });
                  }
                }
              } catch {
                if (dlStopped || dlPhaseCtrl.signal.aborted || signal.aborted) break;
                break;
              }
            }
          })()
        );
        await Promise.all(dlWorkers);
      } finally {
        clearTimeout(dlStopTimer);
        clearInterval(dlProgressTimer);
        signal.removeEventListener('abort', onMainAbortDl);
      }

      if (signal.aborted) throw new Error('aborted');
      if (dlTotalBytes === 0) throw new Error('download');

      const computedDl = computeSteadyThroughputMbps(dlSamples);
      const downloadMbps = computedDl > 0 ? computedDl : roundSpeedMbps(probeDlMbps);
      setSpeedProgress(62);
      setSpeedLiveHint(`Descendant ${downloadMbps} Mbps`);

      // ── 3. Sonde + envoi multi-flux parallèle ───────────────────────────────
      setSpeedStep('Évaluation de la capacité montante…');
      // Buffer incompressible préparé une fois (8 Mo sur Cloudflare Edge, 2 Mo sur repli Vercel).
      const maxUploadBytes = (isCloudflare ? 8192 : 2048) * 1024;
      const masterUploadBuf = new Uint8Array(maxUploadBytes);
      let ulSeed = 0x517cc1b7;
      for (let i = 0; i < maxUploadBytes; i++) {
        ulSeed = (Math.imul(ulSeed, 1664525) + 1013904223) >>> 0;
        masterUploadBuf[i] = ulSeed >>> 24;
      }

      const sendUploadRequest = async (slice: Uint8Array, reqSignal: AbortSignal) => {
        if (isCloudflare) {
          // text/plain + Blob : requête CORS simple (sans préflight OPTIONS ni recopie).
          const body = new Blob([slice as BlobPart], { type: 'text/plain' });
          const res = await fetch('https://speed.cloudflare.com/__up', {
            method: 'POST',
            body,
            signal: reqSignal
          });
          if (!res.ok) throw new Error(`upload:${res.status}`);
          await res.text().catch(() => '');
          return { bytes: slice.byteLength, rxMs: undefined as number | undefined };
        }
        const res = await fetch('/api/widget/speedtest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: slice as BodyInit,
          signal: reqSignal
        });
        if (res.status === 429) throw new Error('rate_limit');
        if (!res.ok) throw new Error(`upload:${res.status}`);
        const payloadJson = (await res.json().catch(() => ({}))) as { bytes?: number; rxMs?: number };
        return {
          bytes: typeof payloadJson.bytes === 'number' && payloadJson.bytes > 0 ? payloadJson.bytes : slice.byteLength,
          rxMs: typeof payloadJson.rxMs === 'number' ? payloadJson.rxMs : undefined
        };
      };

      let probeUlMbps = 5;
      {
        const probeSlice = masterUploadBuf.subarray(0, 128 * 1024);
        const pStart = performance.now();
        const sentProbe = await sendUploadRequest(probeSlice, signal);
        const pMs = performance.now() - pStart;
        const pSec = Math.max(0.02, (pMs - Math.min(pingMs, pMs * 0.4)) / 1000);
        probeUlMbps = (sentProbe.bytes * 8) / pSec / 1_000_000;
      }

      const upPlan = chooseUploadPlan(probeUlMbps, isCloudflare);
      setSpeedStep(`Mesure du débit montant (${upPlan.streams} flux)…`);
      setSpeedProgress(65);

      const upSlice = masterUploadBuf.subarray(0, upPlan.chunkKb * 1024);
      const upChunks: UploadChunkStat[] = [];
      const upHardCtrl = new AbortController();
      const onMainAbortUl = () => upHardCtrl.abort();
      signal.addEventListener('abort', onMainAbortUl, { once: true });
      const upWallStart = performance.now();

      const upHardTimer = setTimeout(() => {
        upHardCtrl.abort();
      }, upPlan.targetMs + 1500);

      const upProgressTimer = setInterval(() => {
        const elapsed = performance.now() - upWallStart;
        const pct = Math.min(1, elapsed / upPlan.targetMs);
        setSpeedProgress(65 + Math.round(pct * 32));
        if (upChunks.length >= 2) {
          const liveUp = computeUploadThroughputMbps(upChunks, pingMs, upPlan.targetMs);
          if (liveUp > 0) setSpeedLiveHint(`Montant ~${liveUp} Mbps`);
        }
      }, 160);

      try {
        const upWorkers = Array.from({ length: upPlan.streams }, () =>
          (async () => {
            while (!signal.aborted && !upHardCtrl.signal.aborted) {
              const nowStart = performance.now();
              if (nowStart - upWallStart >= upPlan.targetMs) break;
              try {
                const sentChunk = await sendUploadRequest(upSlice, upHardCtrl.signal);
                const nowEnd = performance.now();
                upChunks.push({
                  bytes: sentChunk.bytes,
                  startMs: nowStart - upWallStart,
                  endMs: nowEnd - upWallStart,
                  serverRxMs: sentChunk.rxMs
                });
              } catch {
                break;
              }
            }
          })()
        );
        await Promise.all(upWorkers);
      } finally {
        clearTimeout(upHardTimer);
        clearInterval(upProgressTimer);
        signal.removeEventListener('abort', onMainAbortUl);
      }

      if (signal.aborted) throw new Error('aborted');

      const computedUl = computeUploadThroughputMbps(upChunks, pingMs, upPlan.targetMs);
      const uploadMbps = computedUl > 0 ? computedUl : roundSpeedMbps(probeUlMbps);

      const navConn = (navigator as unknown as { connection?: NetworkInfoLike }).connection ?? null;
      const connectionType = resolveConnectionLabel(downloadMbps, navConn);
      const verdict = computeSpeedVerdict({ pingMs, jitterMs, downloadMbps, uploadMbps, packetLossPct });

      // RGPD : résultat calculé localement, jamais transmis au conseiller sans clic explicite du correspondant.
      const result: SpeedTestResult = {
        pingMs,
        jitterMs,
        downloadMbps,
        uploadMbps,
        connectionType,
        verdict,
        serverLabel: resolvedServerLabel,
        ...(packetLossPct > 0 ? { packetLossPct } : {})
      };
      setSpeedResult(result);
      setSpeedLiveHint('');
      setSpeedProgress(100);
      setSpeedStep('Terminé');
    } catch (err) {
      // Annulation volontaire (fermeture) : pas de message d'erreur.
      if (!signal.aborted) {
        setSpeedError(
          err instanceof Error && err.message === 'rate_limit'
            ? 'Trop de tests effectués en peu de temps. Réessayez dans une minute.'
            : 'Impossible de terminer le test de débit. Vérifiez votre connexion.'
        );
      }
    } finally {
      if (speedAbortRef.current === ctrl) speedAbortRef.current = null;
      if (!signal.aborted) setSpeedRunning(false);
    }
  }, [speedRunning]);

  useEffect(() => {
    if (!speedTestOpen) resetSpeed();
  }, [speedTestOpen, resetSpeed]);

  useEffect(() => () => speedAbortRef.current?.abort(), []);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);

  const stopMedia = useCallback(() => {
    testGenRef.current += 1;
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
      setReportError(null);
      try {
        const micList = override?.micList ?? mics;
        const camList = override?.camList ?? cams;
        // Libellés génériques (type de périphérique) : voir genericDeviceLabel.
        const micLabels = micList.map((m, i) => genericDeviceLabel(m.label, 'Microphone', i));
        const camLabels = camList.map((c, i) => genericDeviceLabel(c.label, 'Caméra', i));
        const micIdx = Math.max(0, micList.findIndex((m) => m.deviceId === selectedMic));
        const camIdx = Math.max(0, camList.findIndex((c) => c.deviceId === selectedCam));
        const activeMicLabel = override?.activeMic ?? micLabels[micIdx] ?? '';
        const activeCamLabel = override?.activeCam ?? camLabels[camIdx] ?? '';
        const res = await widgetFetch('/api/widget/media-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: tokenRef.current,
            conversationId,
            report: {
              micPermission: override?.mp ?? micPerm,
              camPermission: override?.cp ?? camPerm,
              mics: micLabels,
              cams: camLabels,
              activeMic: activeMicLabel,
              activeCam: activeCamLabel,
              audioDetected: override?.detected ?? audioDetected,
              error: override?.error ?? testError ?? undefined
            }
          })
        });
        if (!res.ok) throw new Error(String(res.status));
        setReportSent(true);
      } catch {
        setReportError('Le bilan n’a pas pu être envoyé au conseiller. Réessayez dans un instant.');
      }
      setSendingReport(false);
    },
    [audioDetected, camPerm, cams, conversationId, micPerm, mics, selectedCam, selectedMic, testError, tokenRef]
  );

  const runLiveTest = useCallback(
    async (micId?: string, camId?: string) => {
      stopMedia();
      const gen = testGenRef.current;
      setTesting(true);
      setHasTested(true);
      setReportSent(false);
      setReportError(null);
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

      // Overlay fermé ou autre test lancé pendant l'attente : on libère aussitôt
      // les pistes obtenues, sinon micro et caméra restent allumés.
      if (gen !== testGenRef.current) {
        stream?.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
        return;
      }

      const { mp, cp, micList, camList } = await refreshPermissionsAndDevices();

      if (gen !== testGenRef.current) {
        stream?.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
        return;
      }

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
              // Safari crée le contexte « suspendu » : sans resume(), le VU-mètre reste muet.
              ctx.resume?.().catch(() => {});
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
      setReportError(null);
      setAudioDetected(false);
      setTestError(null);
      setTesting(false);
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
          if (!hasTested) notifyDeclined('media');
          onCloseMediaTest();
        } else if (speedTestOpen) {
          // Annule proprement une mesure en cours ; refus si rien n'a été lancé.
          closeSpeed(!speedRunning && !speedResult && !speedError);
        } else if (quickAssist) {
          onCloseQuickAssist();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    mediaTestOpen,
    speedTestOpen,
    quickAssist,
    hasTested,
    speedRunning,
    speedResult,
    stopMedia,
    notifyDeclined,
    closeSpeed,
    onCloseMediaTest,
    onCloseQuickAssist
  ]);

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
                  if (!hasTested) notifyDeclined('media');
                  onCloseMediaTest();
                }}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist hover:text-ink"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            {/* Badges permissions */}
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl border border-mist-200 bg-mist-50 p-2">
                <span className="block text-[10px] text-ink-400">Microphone</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 font-semibold',
                    micPerm === 'granted' ? 'text-lagoon-700' : micPerm === 'denied' ? 'text-coral-600' : 'text-ink-700'
                  )}
                >
                  {micPerm === 'granted' ? (
                    <>
                      <span>Autorisé</span>
                      <Icon name="check" className="h-3 w-3" />
                    </>
                  ) : micPerm === 'denied' ? (
                    <>
                      <span>Bloqué</span>
                      <Icon name="close" className="h-3 w-3" />
                    </>
                  ) : (
                    'À tester'
                  )}
                </span>
              </div>
              <div className="rounded-xl border border-mist-200 bg-mist-50 p-2">
                <span className="block text-[10px] text-ink-400">Caméra</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 font-semibold',
                    camPerm === 'granted' ? 'text-lagoon-700' : camPerm === 'denied' ? 'text-coral-600' : 'text-ink-700'
                  )}
                >
                  {camPerm === 'granted' ? (
                    <>
                      <span>Autorisée</span>
                      <Icon name="check" className="h-3 w-3" />
                    </>
                  ) : camPerm === 'denied' ? (
                    <>
                      <span>Bloquée</span>
                      <Icon name="close" className="h-3 w-3" />
                    </>
                  ) : (
                    'À tester'
                  )}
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
                {audioDetected && (
                  <span className="inline-flex items-center gap-1 font-semibold text-lagoon-700">
                    <Icon name="check" className="h-3 w-3" />
                    <span>Son capté</span>
                  </span>
                )}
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

            {reportError && (
              <p role="alert" className="mt-3 rounded-lg bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                {reportError}
              </p>
            )}

            {reportSent && (
              <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-lagoon-50 px-3 py-2 text-[11px] font-medium text-lagoon-700">
                <Icon name="check" className="h-3.5 w-3.5 shrink-0" />
                <span>Bilan envoyé à {mediaAgentName}.</span>
              </p>
            )}

            <div className="mt-4 flex items-center justify-between gap-2">
              {!hasTested ? (
                <>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => runLiveTest(selectedMic || undefined, selectedCam || undefined)}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:opacity-50"
                  >
                    {testing ? 'Démarrage…' : 'Démarrer le test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopMedia();
                      notifyDeclined('media');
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
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700"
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
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:opacity-50"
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
                onClick={() => closeSpeed(!speedRunning && !speedResult && !speedError)}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist hover:text-ink"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            {!speedRunning && !speedResult && (
              <p className="mt-3 text-xs leading-relaxed text-ink-600">
                <span className="font-semibold text-ink">{speedAgentName}</span> vous propose de mesurer la qualité réelle
                de votre connexion (latence, gigue, débit descendant et montant sur ~10 s, volume adapté automatiquement à
                votre ligne). Aucune donnée personnelle n’est collectée et vous choisirez ensuite d’envoyer ou non le
                résultat.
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
                {speedLiveHint && (
                  <p className="text-[11px] font-medium tabular-nums text-ink-400">{speedLiveHint}</p>
                )}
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
                  <span>
                    {speedResult.connectionType ? `${speedResult.connectionType} · ` : ''}
                    {speedResult.verdict}
                  </span>
                </div>

                {typeof speedResult.packetLossPct === 'number' && speedResult.packetLossPct > 0 && (
                  <p className="rounded-lg border border-coral-300 bg-coral-50 px-3 py-1.5 text-[11px] font-medium text-coral-600">
                    Perte de paquets détectée : {speedResult.packetLossPct} %
                  </p>
                )}

                <div className="grid grid-cols-4 gap-2 text-center">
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
                  <div className="rounded-xl border border-mist-200 bg-mist-50 p-2.5">
                    <span className="block text-[10px] text-ink-400">Gigue</span>
                    <span className="mt-0.5 block font-mono text-sm font-bold tabular-nums text-ink">
                      {speedResult.jitterMs}
                    </span>
                    <span className="text-[10px] text-ink-500">ms</span>
                  </div>
                </div>

                {speedResult.serverLabel && (
                  <p className="text-[11px] font-medium text-ink-400">
                    Mesuré via {speedResult.serverLabel}
                  </p>
                )}

                {speedSent && (
                  <p className="flex items-center gap-1.5 rounded-lg bg-lagoon-50 px-3 py-2 text-[11px] font-medium text-lagoon-700">
                    <Icon name="check" className="h-3.5 w-3.5 shrink-0" />
                    <span>Résultat envoyé à {speedAgentName}.</span>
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
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:opacity-50"
                  >
                    {speedRunning ? 'Mesure en cours…' : 'Lancer le test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => closeSpeed(!speedRunning && !speedResult && !speedError)}
                    className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist"
                  >
                    {speedRunning ? 'Annuler' : 'Refuser'}
                  </button>
                </>
              ) : speedSent ? (
                <>
                  <button
                    type="button"
                    onClick={() => closeSpeed()}
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm hover:bg-lagoon-700"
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
                    className="flex-1 rounded-xl bg-lagoon-600 px-3 py-2 text-xs font-semibold text-white shadow-glow-sm hover:bg-lagoon-700 disabled:opacity-50"
                  >
                    {sendingSpeed ? 'Envoi…' : `Envoyer le résultat à ${speedAgentName}`}
                  </button>
                  <button
                    type="button"
                    disabled={sendingSpeed}
                    onClick={() => closeSpeed()}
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
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-lagoon-50 text-lagoon-600">
                  <Icon name="laptop" className="h-4 w-4" />
                </span>
                <div>
                  <h3 id="quick-assist-title" className="font-display text-sm font-bold text-ink">
                    Assistance rapide Windows
                  </h3>
                  <p className="text-[11px] text-ink-500">
                    Demande de prise en main à distance par {quickAssist.agentName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseQuickAssist}
                aria-label="Fermer"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist hover:text-ink"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            {/* Information explicite sur les droits accordés */}
            <div className="mt-3 rounded-xl border border-sun-300/70 bg-sun-50/70 p-3 text-[11px] leading-relaxed text-ink-700">
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <Icon name="shield" className="h-3.5 w-3.5 shrink-0 text-sun-700" />
                <span>Ce que cette autorisation permet</span>
              </div>
              <ul className="mt-1.5 space-y-1 pl-1">
                <li>
                  • <strong className="text-ink">Prise de contrôle du PC :</strong>{' '}
                  {quickAssist.agentName} pourra <strong className="text-ink">voir votre écran et prendre la main sur votre ordinateur</strong>{' '}
                  (souris et clavier) pour intervenir avec vous.
                </li>
                <li>
                  • <strong className="text-ink">Visibilité totale :</strong> vous voyez en direct toutes les actions effectuées à l’écran.
                </li>
                <li>
                  • <strong className="text-ink">Arrêt immédiat :</strong> vous pouvez couper l’accès à tout moment d’un simple clic dans Assistance rapide.
                </li>
              </ul>
            </div>

            <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-mist-200 bg-mist-50/70 px-3 py-2.5 text-[11px] leading-snug text-ink-700 hover:border-lagoon-300">
              <input
                type="checkbox"
                checked={quickAssistConsent}
                onChange={(e) => setConsentedQuickAssistCode(e.target.checked ? quickAssist.code : null)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-mist-300 accent-lagoon-600"
              />
              <span>
                J’ai compris que cette autorisation permet à <strong className="text-ink">{quickAssist.agentName}</strong>{' '}
                de <strong className="text-ink">prendre la main sur mon ordinateur</strong>, et j’accepte de démarrer l’assistance.
              </span>
            </label>

            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-lagoon-200 bg-lagoon-50/70 px-3.5 py-2.5">
              <span
                className={cn(
                  'font-mono text-lg font-bold tracking-[0.2em]',
                  quickAssistConsent ? 'text-ink' : 'select-none text-ink-400'
                )}
              >
                {quickAssistConsent ? quickAssist.code : '••••••'}
              </span>
              <button
                type="button"
                disabled={!quickAssistConsent}
                onClick={() => {
                  navigator.clipboard?.writeText(quickAssist.code).catch(() => {});
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-lagoon-700 shadow-card hover:bg-mist-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name={copiedCode ? 'check' : 'copy'} className="h-3.5 w-3.5" />
                <span>{copiedCode ? 'Copié' : 'Copier'}</span>
              </button>
            </div>

            <p className="mt-2.5 rounded-xl border border-coral-300 bg-coral-50 px-3 py-2 text-[11px] font-medium leading-relaxed text-coral-600">
              Sécurité : ne saisissez que le code affiché dans cette fenêtre officielle. Notre conseiller ne vous demandera jamais d’argent ni de coordonnées bancaires.
            </p>

            {!isWindowsDevice() ? (
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="flex-1 rounded-xl bg-mist-50 px-3 py-2 text-center text-xs font-medium text-ink-700">
                  Disponible uniquement sur Windows 10/11.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    notifyDeclined('quick_assist');
                    onCloseQuickAssist();
                  }}
                  className="rounded-xl border border-mist-300 px-3 py-2 text-xs font-medium text-ink-700 hover:bg-mist"
                >
                  Fermer
                </button>
              </div>
            ) : (
            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!quickAssistConsent}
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
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-lagoon-600 px-4 py-2.5 text-xs font-semibold text-white shadow-glow-sm transition hover:bg-lagoon-700 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Ouvrir Assistance rapide Windows
                </button>
                <button
                  type="button"
                  onClick={() => {
                    notifyDeclined('quick_assist');
                    onCloseQuickAssist();
                  }}
                  className="rounded-xl border border-mist-300 px-3 py-2.5 text-xs font-medium text-ink-700 hover:bg-mist"
                >
                  Refuser
                </button>
              </div>
              <p className="text-center text-[11px] text-ink-500">
                Si rien ne s’ouvre : touche <strong className="text-ink">Windows</strong>, tapez «&nbsp;Assistance rapide&nbsp;»,
                ou utilisez <kbd className="rounded border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">Ctrl</kbd> +{' '}
                <kbd className="rounded border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">Win</kbd> +{' '}
                <kbd className="rounded border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink">Q</kbd>
              </p>
            </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
