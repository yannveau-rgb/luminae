import assert from 'node:assert/strict';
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
  type ThroughputSample
} from './speedtest.ts';

console.log('--- Tests fiabilité du test de débit (speedtest) ---');

// 1. Arrondi propre
assert.equal(roundSpeedMbps(482.7), 483);
assert.equal(roundSpeedMbps(99.94), 99.9);
assert.equal(roundSpeedMbps(100), 100);
assert.equal(roundSpeedMbps(-5), 0);

// 2. Latence & gigue : un pic HTTP isolé sur fibre ne doit pas classer la ligne Instable
const fiberWithOneSpike = [14, 15, 13, 14, 110, 15, 14, 15, 13, 14];
const fiberStats = computeLatencyStats(fiberWithOneSpike, 0);
assert.equal(fiberStats.packetLossPct, 0);
assert.ok(fiberStats.pingMs >= 13 && fiberStats.pingMs <= 16, `ping fibre attendu ~14, reçu ${fiberStats.pingMs}`);
assert.ok(fiberStats.jitterMs <= 10, `un pic isolé ne doit pas exploser la gigue (reçu ${fiberStats.jitterMs})`);

// Une connexion réellement instable conserve une gigue élevée
const shakyLine = [20, 110, 35, 145, 25, 130, 40, 160, 28, 125];
const shakyStats = computeLatencyStats(shakyLine, 2);
assert.equal(shakyStats.packetLossPct, 17);
assert.ok(shakyStats.jitterMs > 50, `gigue instable attendue > 50 ms, reçu ${shakyStats.jitterMs}`);

// 3. Débit descendant en régime établi (ignore la phase slow-start)
const dlSamples: ThroughputSample[] = [];
// 0..800 ms : montée progressive (~50 Mbps = 1.25 Mo / 200ms)
for (let t = 50; t <= 750; t += 100) {
  dlSamples.push({ elapsedMs: t, bytes: 625_000 });
}
// 800..3600 ms : régime établi ~400 Mbps (10 Mo par 200 ms -> 5 Mo par 100 ms)
for (let t = 850; t <= 3550; t += 100) {
  dlSamples.push({ elapsedMs: t, bytes: 5_000_000 });
}
const dlMbps = computeSteadyThroughputMbps(dlSamples);
assert.ok(dlMbps >= 370 && dlMbps <= 430, `débit établi attendu ~400 Mbps, reçu ${dlMbps}`);

// 4. Débit montant multi-flux avec recouvrement proportionnel et plafonnement de fenêtre (pas de dilution de queue)
const upChunks = [];
for (let wave = 0; wave < 3; wave++) {
  const start = wave * 1000;
  const end = start + 1000;
  for (let s = 0; s < 4; s++) {
    // 4 flux * 2 Mo chaque seconde = 8 Mo/s = 64 Mbps
    upChunks.push({ bytes: 2_000_000, startMs: start, endMs: end, serverRxMs: 950 });
  }
}
const upMbps = computeUploadThroughputMbps(upChunks, 14, 3000);
assert.ok(upMbps >= 58 && upMbps <= 70, `upload multi-flux attendu ~64 Mbps, reçu ${upMbps}`);

// Simulation de dilution de fin de queue : 1 flux lent déborde à 4500 ms après targetWindowMs = 3500 ms
const upChunksWithTail = [
  { bytes: 8_000_000, startMs: 0, endMs: 800 },
  { bytes: 8_000_000, startMs: 0, endMs: 800 },
  { bytes: 8_000_000, startMs: 800, endMs: 1600 },
  { bytes: 8_000_000, startMs: 800, endMs: 1600 },
  { bytes: 8_000_000, startMs: 1600, endMs: 2400 },
  { bytes: 8_000_000, startMs: 1600, endMs: 2400 },
  { bytes: 8_000_000, startMs: 2400, endMs: 3200 },
  { bytes: 8_000_000, startMs: 2400, endMs: 3200 },
  // 1 dernier bloc ralenti sur la fin
  { bytes: 8_000_000, startMs: 3200, endMs: 4500 }
];
const cappedUpMbps = computeUploadThroughputMbps(upChunksWithTail, 8, 3500);
assert.ok(cappedUpMbps >= 140, `la fenêtre bornée évite la dilution de queue (reçu ${cappedUpMbps})`);

// 5. Plans d'adaptation en mode repli Vercel vs mode haute capacité Cloudflare Edge
assert.equal(chooseDownloadPlan(500, false).streams, 6);
assert.equal(chooseDownloadPlan(500, false).chunkKb, 8192);
assert.equal(chooseUploadPlan(500, false).streams, 6);
assert.ok(chooseUploadPlan(500, false).chunkKb <= 2048);

assert.equal(chooseDownloadPlan(500, true).streams, 4);
assert.equal(chooseDownloadPlan(500, true).chunkKb, 25600);
assert.equal(chooseUploadPlan(500, true).streams, 4);
assert.equal(chooseUploadPlan(500, true).chunkKb, 8192);

// 6. Télémétrie Server-Timing Cloudflare + nom de PoP
const parsedCf = parseCloudflareServerTiming(
  'cfSpeedEdge;dur=5, cfSpeedWorker;dur=22, cfL4;desc="?proto=TCP&rtt=6181&min_rtt=6057&rtt_var=2521"'
);
assert.equal(parsedCf.tcpRttMs, 6);
assert.equal(parsedCf.tcpJitterMs, 3);
assert.equal(parsedCf.serverDurMs, 27);
assert.equal(formatCloudflareColo('cdg'), 'Paris (CDG)');
assert.equal(formatCloudflareColo('XYZ'), 'XYZ');

// 7. Suppression du faux « 4G » sur fibre/desktop Chrome
assert.equal(resolveConnectionLabel(450, { effectiveType: '4g' }), 'Très haut débit');
assert.equal(resolveConnectionLabel(65, { effectiveType: '4g' }), 'Haut débit');
assert.equal(resolveConnectionLabel(12, { effectiveType: '4g' }), 'Débit standard');
assert.equal(resolveConnectionLabel(2, { effectiveType: '4g' }), 'Débit limité');
assert.equal(resolveConnectionLabel(300, { type: 'ethernet', effectiveType: '4g' }), 'Ethernet');
assert.equal(resolveConnectionLabel(120, { type: 'wifi', effectiveType: '4g' }), 'Wi-Fi');
assert.equal(resolveConnectionLabel(40, { type: 'cellular', effectiveType: '4g' }), 'Mobile 4G');

// 8. Verdict final réaliste
assert.equal(
  computeSpeedVerdict({ pingMs: 5, jitterMs: 3, downloadMbps: 488, uploadMbps: 358, packetLossPct: 0 }),
  'Excellente'
);
assert.equal(
  computeSpeedVerdict({ pingMs: 120, jitterMs: 55, downloadMbps: 80, uploadMbps: 40, packetLossPct: 0 }),
  'Instable'
);
assert.equal(
  computeSpeedVerdict({ pingMs: 25, jitterMs: 8, downloadMbps: 90, uploadMbps: 50, packetLossPct: 20 }),
  'Instable'
);
assert.equal(
  computeSpeedVerdict({ pingMs: 95, jitterMs: 20, downloadMbps: 12, uploadMbps: 3, packetLossPct: 0 }),
  'Correcte'
);

console.log('✓ Tous les tests speedtest passent avec succès.');
