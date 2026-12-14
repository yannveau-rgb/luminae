import assert from 'node:assert/strict';
import {
  DEFAULT_HOURS_BEHAVIOR,
  getFrenchPublicHolidays,
  interpolateHoursMessage,
  normalizeHoursBehavior,
  resolveEscalationReaction
} from './hours-behavior.ts';

console.log('--- Tests réactions selon horaires (hours-behavior) ---');

// 1. Normalisation sûre
const normalized = normalizeHoursBehavior({
  offline_mode: 'capture_email',
  busy_mode: 'bot_continue',
  expected_reply_time: '  3 minutes  ',
  notify_agents_offline: true,
  open_transfer_message: '  Transfert en cours ({{delai}})  '
});
assert.equal(normalized.offline_mode, 'capture_email');
assert.equal(normalized.busy_mode, 'bot_continue');
assert.equal(normalized.expected_reply_time, '3 minutes');
assert.equal(normalized.notify_agents_offline, true);
assert.equal(normalized.collect_email_offline, true);

const fallbackNorm = normalizeHoursBehavior({ offline_mode: 'invalid_val', busy_mode: 123 });
assert.equal(fallbackNorm.offline_mode, DEFAULT_HOURS_BEHAVIOR.offline_mode);
assert.equal(fallbackNorm.busy_mode, DEFAULT_HOURS_BEHAVIOR.busy_mode);

// 2. Interpolation des variables
const interpolated = interpolateHoursMessage('Fermé · {{reouverture}} (retour {{jour}} à {{heure}}, délai {{delai}})', {
  waitPhrase: 'L’équipe sera de retour lundi à 09:00.',
  expectedReplyTime: 'moins de 5 min',
  nextDay: 'lundi',
  nextTime: '09:00'
});
assert.match(interpolated, /lundi à 09:00/);
assert.match(interpolated, /moins de 5 min/);

// 3. Réaction Ouvert avec conseillers disponibles
const openReaction = resolveEscalationReaction({
  open: true,
  availableAgentsCount: 2,
  reason: 'explicit',
  behavior: DEFAULT_HOURS_BEHAVIOR,
  waitPhrase: '',
  nextOpening: null,
  fallbackMessage: 'Fallback',
  offlineMessage: 'Offline'
});
assert.equal(openReaction.state, 'open');
assert.equal(openReaction.shouldQueue, true);
assert.equal(openReaction.shouldNotifyAgents, true);
assert.match(openReaction.message, /moins de 5 min/);

// 4. Réaction Occupé (agents ouverts mais tous hors ligne / en pause)
const busyQueue = resolveEscalationReaction({
  open: true,
  availableAgentsCount: 0,
  reason: 'explicit',
  behavior: DEFAULT_HOURS_BEHAVIOR,
  waitPhrase: '',
  nextOpening: null,
  fallbackMessage: 'Fallback',
  offlineMessage: 'Offline'
});
assert.equal(busyQueue.state, 'busy');
assert.equal(busyQueue.shouldQueue, true);
assert.match(busyQueue.message, /occupés/);

const busyBotContinue = resolveEscalationReaction({
  open: true,
  availableAgentsCount: 0,
  reason: 'no_match',
  behavior: { ...DEFAULT_HOURS_BEHAVIOR, busy_mode: 'bot_continue' },
  waitPhrase: '',
  nextOpening: null,
  fallbackMessage: 'Fallback',
  offlineMessage: 'Offline'
});
assert.equal(busyBotContinue.shouldQueue, false);

// 5. Réaction Hors horaires : bot_only ne verrouille pas en file d'attente
const offlineBotOnly = resolveEscalationReaction({
  open: false,
  availableAgentsCount: 0,
  reason: 'explicit',
  behavior: { ...DEFAULT_HOURS_BEHAVIOR, offline_mode: 'bot_only', notify_agents_offline: true },
  waitPhrase: 'L’équipe sera de retour demain à 09:00.',
  nextOpening: { dayLabel: 'demain', time: '09:00' },
  fallbackMessage: 'Fallback',
  offlineMessage: 'Offline'
});
assert.equal(offlineBotOnly.state, 'offline');
assert.equal(offlineBotOnly.shouldQueue, false);
assert.equal(offlineBotOnly.shouldNotifyAgents, false);
assert.match(offlineBotOnly.message, /demain à 09:00/);

// Hors horaires en file d'attente + alerte équipe activée
const offlineQueueNotify = resolveEscalationReaction({
  open: false,
  availableAgentsCount: 0,
  reason: 'no_match',
  behavior: { ...DEFAULT_HOURS_BEHAVIOR, offline_mode: 'capture_email', notify_agents_offline: true },
  waitPhrase: 'L’équipe sera de retour lundi à 09:00.',
  nextOpening: { dayLabel: 'lundi', time: '09:00' },
  fallbackMessage: 'Fallback',
  offlineMessage: 'Offline'
});
assert.equal(offlineQueueNotify.shouldQueue, true);
assert.equal(offlineQueueNotify.shouldNotifyAgents, true);
assert.equal(offlineQueueNotify.requestEmail, true);

// 6. Jours fériés français 2026 (Pâques = 5 avril 2026 -> Lundi de Pâques 2026-04-06, Ascension 2026-05-14, Pentecôte 2026-05-25)
const holidays2026 = getFrenchPublicHolidays(2026);
assert.equal(holidays2026.length, 11);
assert.ok(holidays2026.some((h) => h.date === '2026-04-06' && h.name === 'Lundi de Pâques'));
assert.ok(holidays2026.some((h) => h.date === '2026-05-14' && h.name === 'Ascension'));
assert.ok(holidays2026.some((h) => h.date === '2026-05-25' && h.name === 'Lundi de Pentecôte'));

console.log('✓ Tous les tests hours-behavior passent avec succès.');
