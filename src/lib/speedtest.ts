/**
 * Calculs purs du test de débit internet (latence, gigue, perte de paquets,
 * débits descendant/montant en régime établi, profil réseau et verdict).
 *
 * Zéro dépendance DOM ou Node : partagé entre le client widget et les tests.
 */

export type SpeedVerdict = 'Excellente' | 'Correcte' | 'Instable' | 'Faible';

export interface SpeedTestResult {
  pingMs: number;
  jitterMs: number;
  downloadMbps: number;
  uploadMbps: number;
  connectionType: string;
  verdict: SpeedVerdict;
  packetLossPct?: number;
}

export interface ThroughputSample {
  elapsedMs: number;
  bytes: number;
}

export interface UploadChunkStat {
  bytes: number;
  startMs: number;
  endMs: number;
  serverRxMs?: number;
}

export interface TransferPlan {
  streams: number;
  chunkKb: number;
  targetMs: number;
}

export interface NetworkInfoLike {
  type?: string;
  effectiveType?: string;
}

/** Arrondit un débit Mbps : entier dès 100 Mbps, sinon 1 décimale. */
export function roundSpeedMbps(mbps: number): number {
  if (!Number.isFinite(mbps) || mbps <= 0) return 0;
  return mbps >= 100 ? Math.round(mbps) : Number(mbps.toFixed(1));
}

function median(sortedAsc: number[]): number {
  if (sortedAsc.length === 0) return 0;
  const mid = Math.floor(sortedAsc.length / 2);
  if (sortedAsc.length % 2 === 1) return sortedAsc[mid];
  return (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
}

/**
 * Calcule la latence médiane et la gigue HTTP filtrée contre les pics isolés
 * (ex. micro-congestion passagère ou file d'attente ponctuelle), sans masquer
 * une instabilité soutenue.
 */
export function computeLatencyStats(
  rtts: number[],
  failedCount = 0
): { pingMs: number; jitterMs: number; packetLossPct: number } {
  const valid = rtts.filter((v) => Number.isFinite(v) && v > 0);
  const failed = Math.max(0, Math.round(failedCount));
  const totalAttempts = valid.length + failed;
  const packetLossPct = totalAttempts > 0 ? Math.round((failed / totalAttempts) * 100) : 0;

  if (valid.length === 0) {
    return { pingMs: 0, jitterMs: 0, packetLossPct };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const trimLatency = sorted.length >= 5 ? Math.floor(sorted.length * 0.2) : 0;
  const keptLatency = trimLatency > 0 ? sorted.slice(0, sorted.length - trimLatency) : sorted;
  const pingMs = Math.round(median(keptLatency));

  if (valid.length < 2) {
    return { pingMs, jitterMs: 0, packetLossPct };
  }

  const diffs: number[] = [];
  for (let i = 1; i < valid.length; i++) {
    diffs.push(Math.abs(valid[i] - valid[i - 1]));
  }
  const sortedDiffs = [...diffs].sort((a, b) => a - b);
  // Un seul pic HTTP isole génère deux écarts consécutifs élevés (montée + descente).
  const trimDiffs =
    sortedDiffs.length >= 6 ? Math.ceil(sortedDiffs.length * 0.2) : sortedDiffs.length === 5 ? 1 : 0;
  const keptDiffs = trimDiffs > 0 ? sortedDiffs.slice(0, sortedDiffs.length - trimDiffs) : sortedDiffs;
  const jitterMs = Math.round(keptDiffs.reduce((acc, v) => acc + v, 0) / Math.max(1, keptDiffs.length));

  return { pingMs, jitterMs, packetLossPct };
}

/**
 * Calcule le débit descendant réel en régime établi en découpant la durée de
 * réception en tranches de 200 ms, en écartant la phase TCP slow-start initiale
 * puis en appliquant une moyenne tronquée (p20..p90) entre les tranches stables.
 */
export function computeSteadyThroughputMbps(samples: ThroughputSample[], warmupRatio = 0.2): number {
  const valid = samples
    .filter((s) => Number.isFinite(s.elapsedMs) && s.elapsedMs >= 0 && Number.isFinite(s.bytes) && s.bytes > 0)
    .sort((a, b) => a.elapsedMs - b.elapsedMs);

  if (valid.length === 0) return 0;

  const totalBytes = valid.reduce((acc, s) => acc + s.bytes, 0);
  const tMin = valid[0].elapsedMs;
  const tMax = valid[valid.length - 1].elapsedMs;
  const spanMs = tMax - tMin;

  if (spanMs < 350) {
    const sec = Math.max(0.05, spanMs / 1000);
    return roundSpeedMbps((totalBytes * 8) / sec / 1_000_000);
  }

  const BUCKET_MS = 200;
  const numBuckets = Math.max(1, Math.ceil((spanMs + 1) / BUCKET_MS));
  if (numBuckets < 5) {
    const sec = Math.max(0.05, spanMs / 1000);
    return roundSpeedMbps((totalBytes * 8) / sec / 1_000_000);
  }

  const buckets = new Array<number>(numBuckets).fill(0);
  for (const s of valid) {
    const idx = Math.min(numBuckets - 1, Math.floor((s.elapsedMs - tMin) / BUCKET_MS));
    buckets[idx] += s.bytes;
  }

  const clampedRatio = Math.min(0.4, Math.max(0, warmupRatio));
  const warmupCount = Math.floor(numBuckets * clampedRatio);
  let active = buckets.slice(warmupCount);
  // La toute dernière tranche peut être partiellement interrompue par l'arrêt du timer.
  if (active.length >= 4) {
    active = active.slice(0, active.length - 1);
  }

  const bucketMbps = active
    .map((b) => (b * 8) / (BUCKET_MS / 1000) / 1_000_000)
    .sort((a, b) => a - b);

  if (bucketMbps.length === 0) {
    const sec = Math.max(0.05, spanMs / 1000);
    return roundSpeedMbps((totalBytes * 8) / sec / 1_000_000);
  }

  if (bucketMbps.length >= 4) {
    const startIdx = Math.floor(bucketMbps.length * 0.2);
    const endIdx = Math.max(startIdx + 1, Math.ceil(bucketMbps.length * 0.9));
    const trimmed = bucketMbps.slice(startIdx, endIdx);
    const avg = trimmed.reduce((acc, v) => acc + v, 0) / trimmed.length;
    return roundSpeedMbps(avg);
  }

  const avg = bucketMbps.reduce((acc, v) => acc + v, 0) / bucketMbps.length;
  return roundSpeedMbps(avg);
}

/**
 * Calcule le débit montant réel à partir des requêtes parallèles terminées.
 * Utilise le recouvrement temporel proportionnel hors phase de rampe initiale
 * afin de ne jamais surcompter lors du démarrage multi-flux.
 */
export function computeUploadThroughputMbps(chunks: UploadChunkStat[], pingMs = 0): number {
  const valid = chunks.filter(
    (c) => Number.isFinite(c.bytes) && c.bytes > 0 && Number.isFinite(c.startMs) && Number.isFinite(c.endMs) && c.endMs > c.startMs
  );
  if (valid.length === 0) return 0;

  const minStart = Math.min(...valid.map((c) => c.startMs));
  const maxEnd = Math.max(...valid.map((c) => c.endMs));
  const rawWindowMs = maxEnd - minStart;
  if (rawWindowMs <= 0) return 0;

  // Monovague (peu de blocs) : on déduit au plus un RTT d'aller-retour de confirmation serveur.
  if (valid.length < 4) {
    const totalBytes = valid.reduce((acc, c) => acc + c.bytes, 0);
    const rttAdjust = Number.isFinite(pingMs) && pingMs > 0 ? Math.min(pingMs, rawWindowMs * 0.4) : 0;
    const effectiveSec = Math.max(0.05, (rawWindowMs - rttAdjust) / 1000);
    return roundSpeedMbps((totalBytes * 8) / effectiveSec / 1_000_000);
  }

  // Multi-flux : on écarte les 15 % initiaux (au plus la moitié du premier chunk) en proratisant les octets.
  const firstEnd = Math.min(...valid.map((c) => c.endMs));
  const cutoff = minStart + Math.min(rawWindowMs * 0.15, Math.max(0, firstEnd - minStart) * 0.5);
  const steadyMs = Math.max(50, maxEnd - cutoff);

  let steadyBytes = 0;
  for (const c of valid) {
    const overlapStart = Math.max(c.startMs, cutoff);
    const overlapEnd = Math.min(c.endMs, maxEnd);
    if (overlapEnd <= overlapStart) continue;
    const ratio = (overlapEnd - overlapStart) / (c.endMs - c.startMs);
    steadyBytes += c.bytes * ratio;
  }

  return roundSpeedMbps((steadyBytes * 8) / (steadyMs / 1000) / 1_000_000);
}

/** Plan de téléchargement multi-flux adapté au débit sondé. */
export function chooseDownloadPlan(probeMbps: number): TransferPlan {
  if (!Number.isFinite(probeMbps) || probeMbps < 5) {
    return { streams: 2, chunkKb: 1024, targetMs: 3500 };
  }
  if (probeMbps < 25) {
    return { streams: 3, chunkKb: 2048, targetMs: 3500 };
  }
  if (probeMbps < 100) {
    return { streams: 4, chunkKb: 4096, targetMs: 3500 };
  }
  return { streams: 6, chunkKb: 8192, targetMs: 3500 };
}

/**
 * Plan d'envoi multi-flux adapté au débit sondé.
 * Chaque bloc reste <= 2048 Ko pour ne jamais buter sur le plafond serveur.
 */
export function chooseUploadPlan(probeMbps: number): TransferPlan {
  if (!Number.isFinite(probeMbps) || probeMbps < 5) {
    return { streams: 2, chunkKb: 256, targetMs: 3500 };
  }
  if (probeMbps < 25) {
    return { streams: 3, chunkKb: 512, targetMs: 3500 };
  }
  if (probeMbps < 100) {
    return { streams: 4, chunkKb: 1024, targetMs: 3500 };
  }
  return { streams: 6, chunkKb: 2048, targetMs: 3500 };
}

/**
 * Détermine un libellé réseau honnête : Chrome renvoie systématiquement
 * `effectiveType: '4g'` sur fibre / Ethernet ; on ne l'affiche comme « 4G »
 * que lorsque `connection.type === 'cellular'`.
 */
export function resolveConnectionLabel(downloadMbps: number, navConn?: NetworkInfoLike | null): string {
  const rawType = (navConn?.type || '').toLowerCase();
  const rawEff = (navConn?.effectiveType || '').toLowerCase();

  if (rawType === 'ethernet') return 'Ethernet';
  if (rawType === 'wifi') return 'Wi-Fi';
  if (rawType === 'cellular') {
    if (rawEff === 'slow-2g' || rawEff === '2g') return 'Mobile 2G';
    if (rawEff === '3g') return 'Mobile 3G';
    if (rawEff === '4g') return 'Mobile 4G';
    return 'Mobile';
  }

  if (rawEff === 'slow-2g' || rawEff === '2g' || rawEff === '3g') {
    return 'Bas débit';
  }

  if (downloadMbps >= 100) return 'Très haut débit';
  if (downloadMbps >= 25) return 'Haut débit';
  if (downloadMbps >= 5) return 'Débit standard';
  return 'Débit limité';
}

/** Calcule le verdict audio / visio final avec seuils HTTP réalistes. */
export function computeSpeedVerdict(input: {
  pingMs: number;
  jitterMs: number;
  downloadMbps: number;
  uploadMbps: number;
  packetLossPct?: number;
}): SpeedVerdict {
  const loss = input.packetLossPct ?? 0;
  if (loss >= 15 || input.jitterMs > 50 || (input.jitterMs > 35 && input.pingMs > 100)) {
    return 'Instable';
  }
  if (input.downloadMbps >= 15 && input.uploadMbps >= 5 && input.pingMs <= 80 && input.jitterMs <= 35) {
    return 'Excellente';
  }
  if (input.downloadMbps >= 5 && input.uploadMbps >= 1.5 && input.pingMs <= 150 && input.jitterMs <= 50) {
    return 'Correcte';
  }
  return 'Faible';
}
