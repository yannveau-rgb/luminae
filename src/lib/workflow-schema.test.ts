import assert from 'node:assert';
import {
  validateVisualWorkflow,
  parseAndValidateWorkflowJson,
  LUMINAE_WORKFLOW_FORMAT,
  CURRENT_WORKFLOW_SCHEMA_VERSION,
  type SingleWorkflowPackage,
  type MultiWorkflowPackage
} from './workflow-schema.ts';
import { VISUAL_WORKFLOW_TEMPLATES, conditionEdge, type FlowEdge, type VisualWorkflow } from './visual-workflow.ts';

function testWorkflowValidation() {
  // 1. Template valide
  const tmpl = VISUAL_WORKFLOW_TEMPLATES[0];
  const checklist = validateVisualWorkflow(tmpl);
  assert.strictEqual(checklist.hasTrigger, true, 'Doit avoir un trigger');
  assert.strictEqual(checklist.canPublish, true, 'Le template standard doit être publiable');
  console.log('ok     validation template complet');

  // 2. Workflow sans trigger
  const invalidWf: VisualWorkflow = {
    ...tmpl,
    nodes: tmpl.nodes.filter((n) => n.type !== 'trigger')
  };
  const invalidChecklist = validateVisualWorkflow(invalidWf);
  assert.strictEqual(invalidChecklist.hasTrigger, false, 'Doit détecter l’absence de trigger');
  assert.strictEqual(invalidChecklist.canPublish, false, 'Ne doit pas être publiable sans trigger');
  console.log('ok     détection absence de déclencheur');

  // 3. Workflow avec message vide
  const emptyMsgWf: VisualWorkflow = {
    ...tmpl,
    nodes: tmpl.nodes.map((n) => (n.type === 'message' ? { ...n, data: { ...n.data, message: '' } } : n))
  };
  const emptyChecklist = validateVisualWorkflow(emptyMsgWf);
  assert.strictEqual(emptyChecklist.noEmptyMessages, false, 'Doit détecter le message vide');
  assert.strictEqual(emptyChecklist.canPublish, false, 'Ne doit pas publier avec un message vide');
  console.log('ok     détection message vide');
}

function testWorkflowImportExport() {
  const tmpl = VISUAL_WORKFLOW_TEMPLATES[0];

  // 1. Format export unitaire
  const singlePkg: SingleWorkflowPackage = {
    format: LUMINAE_WORKFLOW_FORMAT,
    version: CURRENT_WORKFLOW_SCHEMA_VERSION,
    metadata: {
      exportedAt: new Date().toISOString(),
      sourceApp: 'luminae',
      author: 'Admin Test'
    },
    type: 'visual',
    workflow: tmpl
  };

  const jsonStr = JSON.stringify(singlePkg);
  const parsed = parseAndValidateWorkflowJson(jsonStr);
  assert.strictEqual(parsed.success, true, 'L’import doit réussir');
  assert.strictEqual(parsed.packageType, 'single', 'Doit être un single package');
  assert.strictEqual(parsed.singlePackage?.workflow.id, tmpl.id);
  console.log('ok     import export JSON unitaire versionné');

  // 2. Format export multiple
  const multiPkg: MultiWorkflowPackage = {
    format: LUMINAE_WORKFLOW_FORMAT,
    version: CURRENT_WORKFLOW_SCHEMA_VERSION,
    metadata: {
      exportedAt: new Date().toISOString(),
      sourceApp: 'luminae'
    },
    workflows: [
      { type: 'visual', data: VISUAL_WORKFLOW_TEMPLATES[0] },
      { type: 'visual', data: VISUAL_WORKFLOW_TEMPLATES[1] }
    ]
  };

  const multiJson = JSON.stringify(multiPkg);
  const parsedMulti = parseAndValidateWorkflowJson(multiJson);
  assert.strictEqual(parsedMulti.success, true);
  assert.strictEqual(parsedMulti.packageType, 'multi');
  assert.strictEqual(parsedMulti.multiPackage?.workflows.length, 2);
  console.log('ok     import export JSON catalogue multiple');

  // 3. Rétrocompatibilité JSON brut hérité
  const legacyJson = JSON.stringify(tmpl);
  const parsedLegacy = parseAndValidateWorkflowJson(legacyJson);
  assert.strictEqual(parsedLegacy.success, true);
  assert.strictEqual(parsedLegacy.packageType, 'single');
  console.log('ok     rétrocompatibilité JSON direct hérité');

  // 4. JSON invalide
  const invalidJson = parseAndValidateWorkflowJson('{ bad json ');
  assert.strictEqual(invalidJson.success, false);
  console.log('ok     rejet syntaxe invalide');
}

function testConditionBranches() {
  // Les deux nommages de branches coexistent en base : ils doivent mener au même endroit.
  const legacy: FlowEdge[] = [
    { id: 'a', source: 'c', sourceHandle: 'open', target: 'day' },
    { id: 'b', source: 'c', sourceHandle: 'closed', target: 'night' }
  ];
  const current: FlowEdge[] = [
    { id: 'a', source: 'c', sourceHandle: 'true', target: 'day' },
    { id: 'b', source: 'c', sourceHandle: 'false', target: 'night' }
  ];
  for (const edges of [legacy, current, [...current].reverse()]) {
    assert.strictEqual(conditionEdge(edges, 'c', true)?.target, 'day');
    assert.strictEqual(conditionEdge(edges, 'c', false)?.target, 'night');
  }
  // Branche manquante : ne jamais suivre la branche opposée.
  assert.strictEqual(conditionEdge([current[0]], 'c', false), null);
  // Flèche sans nom : suivie dans les deux cas.
  assert.strictEqual(conditionEdge([{ id: 'x', source: 'c', target: 'next' }], 'c', false)?.target, 'next');
  console.log('ok     branches de condition (true/false et open/closed)');
}

function testDiagnosticWorkflowTemplate() {
  const diagTmpl = VISUAL_WORKFLOW_TEMPLATES.find((t) => t.id === 'vwf_auto_diagnostics');
  assert.ok(diagTmpl, 'Le modèle vwf_auto_diagnostics doit exister');
  const checklist = validateVisualWorkflow(diagTmpl);
  assert.strictEqual(checklist.canPublish, true, 'Le modèle diagnostic doit être publiable');
  const actionTypes = diagTmpl.nodes
    .filter((n) => n.type === 'action')
    .map((n) => n.data.actionType);
  assert.ok(actionTypes.includes('trigger_speed_test'));
  assert.ok(actionTypes.includes('trigger_media_test'));
  assert.ok(actionTypes.includes('trigger_technical_diagnostic'));
  console.log('ok     validation workflow diagnostic interactif');
}

testWorkflowValidation();
testWorkflowImportExport();
testConditionBranches();
testDiagnosticWorkflowTemplate();

console.log('\nTous les tests de validation de workflows passent avec succès.');
