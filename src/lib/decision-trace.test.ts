import assert from 'node:assert/strict';
import { formatEscalationReason, stripInternalMessageFields } from './decision-trace-pure.ts';

console.log('--- Tests Traces de Décision & Isolation Visiteur (decision-trace) ---');

// 1. stripInternalMessageFields retire decision_trace sans toucher aux champs publics
const dbMsg = {
  id: 'msg-1',
  conversation_id: 'conv-1',
  sender: 'bot',
  content: 'Bonjour !',
  decision_trace: {
    kind: 'rag',
    rule_name: 'Par défaut',
    articles: [{ id: 'art-1', title: 'Secret interne', score: 0.91 }]
  },
  created_at: '2026-12-14T10:00:00Z'
};

const publicMsg = stripInternalMessageFields(dbMsg);
assert.equal('decision_trace' in publicMsg, false, 'decision_trace ne doit jamais être exposé au visiteur');
assert.equal(publicMsg.id, 'msg-1');
assert.equal(publicMsg.content, 'Bonjour !');
assert.equal(publicMsg.sender, 'bot');
assert.ok(dbMsg.decision_trace, 'L’objet original reste intact côté serveur');

// 2. formatEscalationReason produit des libellés français lisibles
assert.equal(formatEscalationReason('rule_transfer'), 'Règle « Quand -> Alors » de transfert');
assert.equal(formatEscalationReason('explicit'), 'Demande explicite de parler à un conseiller');
assert.equal(formatEscalationReason('no_match'), 'Aucun article suffisamment pertinent trouvé dans la base');
assert.equal(formatEscalationReason('ai_down'), 'Moteur IA ou recherche momentanément indisponible');
assert.equal(formatEscalationReason('offline'), 'Équipe hors horaires (mode repli)');
assert.equal(formatEscalationReason('rule:transfer_human'), 'Règle appliquée (transfer_human)');
assert.equal(formatEscalationReason(null), 'Transfert au conseiller');

console.log('✓ Tous les tests decision-trace passent avec succès');
