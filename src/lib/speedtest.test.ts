import assert from 'node:assert/strict';
import {
  chooseDownloadPlan,
  chooseUploadPlan,
  computeLatencyStats,
  computeSpeedVerdict,
  computeSteadyThroughputMbps,
  computeUploadThroughputMbps,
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

// 4. Débit montant multi-flux avec recouvrement proportionnel
const upChunks = [];
for (let wave = 0; wave < 3; wave++) {
  const start = wave * 1000;
  const end = start + 1000;
  for (let s = 0; s < 4; s++) {
    // 4 flux * 2 Mo chaque seconde = 8 Mo/s = 64 Mbps
    upChunks.push({ bytes: 2_000_000, startMs: start, endMs: end, serverRxMs: 950 });
  }
}
const upMbps = computeUploadThroughputMbps(upChunks, 14);
assert.ok(upMbps >= 58 && upMbps <= 70, `upload multi-flux attendu ~64 Mbps, reçu ${upMbps}`);

// 5. Plans d'adaptation et plafonds serveur upload (<= 2048 Ko)
assert.equal(chooseDownloadPlan(500).streams, 6);
assert.equal(chooseDownloadPlan(500).chunkKb, 8192);
assert.equal(chooseUploadPlan(500).streams, 6);
assert.ok(chooseUploadPlan(500).chunkKb <= 2048);

// 6. Suppression du faux « 4G » sur fibre/desktop Chrome
assert.equal(resolveConnectionLabel(450, { effectiveType: '4g' }), 'Très haut débit');
assert.equal(resolveConnectionLabel(65, { effectiveType: '4g' }), 'Haut débit');
assert.equal(resolveConnectionLabel(12, { effectiveType: '4g' }), 'Débit standard');
assert.equal(resolveConnectionLabel(2, { effectiveType: '4g' }), 'Débit limité');
assert.equal(resolveConnectionLabel(300, { type: 'ethernet', effectiveType: '4g' }), 'Ethernet');
assert.equal(resolveConnectionLabel(120, { type: 'wifi', effectiveType: '4g' }), 'Wi-Fi');
assert.equal(resolveConnectionLabel(40, { type: 'cellular', effectiveType: '4g' }), 'Mobile 4G');

// 7. Verdict final réaliste
assert.equal(
  computeSpeedVerdict({ pingMs: 14, jitterMs: 4, downloadMbps: 650, uploadMbps: 420, packetLossPct: 0 }),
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
