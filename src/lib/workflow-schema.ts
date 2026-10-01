/**
 * Définition standard et versionnée pour l'import / export de Workflows Luminae.
 * Format inspiré des standards Crisp & Intercom, enrichi pour la souveraineté.
 */

import type { VisualWorkflow } from './visual-workflow';
import type { WorkflowRule } from './workflow-types';

export const LUMINAE_WORKFLOW_FORMAT = 'luminae-workflows';
export const CURRENT_WORKFLOW_SCHEMA_VERSION = 1;

export interface WorkflowExportMetadata {
  exportedAt: string;
  sourceApp: 'luminae';
  author?: string;
  notes?: string;
}

/** Fichier export d'un workflow unique (visuel ou règle classique) */
export interface SingleWorkflowPackage {
  format: 'luminae-workflows';
  version: number;
  metadata: WorkflowExportMetadata;
  type: 'visual' | 'rule';
  workflow: VisualWorkflow | WorkflowRule;
}

/** Fichier export multi-workflows (sauvegarde complète du catalogue) */
export interface MultiWorkflowPackage {
  format: 'luminae-workflows';
  version: number;
  metadata: WorkflowExportMetadata;
  workflows: Array<{
    type: 'visual' | 'rule';
    data: VisualWorkflow | WorkflowRule;
  }>;
}

export type ConflictResolutionMode = 'replace' | 'duplicate' | 'skip';

export interface WorkflowConflict {
  id: string;
  name: string;
  existingId: string;
  type: 'visual' | 'rule';
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  nodeId?: string;
  element: string;
  message: string;
}

export interface WorkflowValidationChecklist {
  isValid: boolean;
  canPublish: boolean;
  hasTrigger: boolean;
  hasActions: boolean;
  allBranchesConnected: boolean;
  noEmptyMessages: boolean;
  issues: ValidationIssue[];
}

/**
 * Valide en profondeur un workflow visuel avant publication.
 */
export function validateVisualWorkflow(wf: VisualWorkflow): WorkflowValidationChecklist {
  const issues: ValidationIssue[] = [];

  const triggers = wf.nodes.filter((n) => n.type === 'trigger');
  const hasTrigger = triggers.length > 0;
  if (!hasTrigger) {
    issues.push({
      severity: 'error',
      element: 'Déclencheur',
      message: 'Aucun bloc déclencheur configuré dans le workflow.'
    });
  } else if (triggers.length > 1) {
    issues.push({
      severity: 'warning',
      element: 'Déclencheur multiple',
      message: 'Plusieurs déclencheurs sont présents. Le premier sera le point d’entrée principal.'
    });
  }

  let hasActions = false;
  let allBranchesConnected = true;
  let noEmptyMessages = true;

  for (const node of wf.nodes) {
    if (node.type === 'action') {
      hasActions = true;
      if (!node.data.actionType) {
        issues.push({
          severity: 'error',
          nodeId: node.id,
          element: node.title,
          message: 'Type d’action non défini.'
        });
      }
    }

    if (node.type === 'message') {
      hasActions = true;
      if (!node.data.message || !node.data.message.trim()) {
        noEmptyMessages = false;
        issues.push({
          severity: 'error',
          nodeId: node.id,
          element: node.title,
          message: 'Le message est vide.'
        });
      }
    }

    if (node.type === 'buttons') {
      const opts = node.data.options || [];
      if (opts.length === 0) {
        issues.push({
          severity: 'error',
          nodeId: node.id,
          element: node.title,
          message: 'Aucune option de choix configurée.'
        });
      }
      for (const opt of opts) {
        const hasEdge = wf.edges.some((e) => e.source === node.id && e.sourceHandle === opt.id);
        const hasDirectTarget = !!opt.targetNodeId;
        if (!hasEdge && !hasDirectTarget) {
          allBranchesConnected = false;
          issues.push({
            severity: 'warning',
            nodeId: node.id,
            element: `Option « ${opt.label} »`,
            message: 'Branche non connectée à un bloc suivant.'
          });
        }
      }
    }

    // Vérifier les blocs orphelins (sans connexion entrante sauf trigger)
    if (node.type !== 'trigger') {
      const hasIncomingEdge = wf.edges.some((e) => e.target === node.id);
      const hasTargetNodeRef = wf.nodes.some((n) => n.data.options?.some((o) => o.targetNodeId === node.id));
      if (!hasIncomingEdge && !hasTargetNodeRef) {
        issues.push({
          severity: 'warning',
          nodeId: node.id,
          element: node.title,
          message: 'Bloc orphelin sans déclencheur ni branche entrante.'
        });
      }
    }
  }

  const hasCriticalErrors = issues.some((i) => i.severity === 'error');

  return {
    isValid: !hasCriticalErrors,
    canPublish: !hasCriticalErrors && hasTrigger,
    hasTrigger,
    hasActions,
    allBranchesConnected,
    noEmptyMessages,
    issues
  };
}

/**
 * Valide un payload JSON importé contre le format Luminae.
 */
export function parseAndValidateWorkflowJson(rawJson: string): {
  success: boolean;
  packageType: 'single' | 'multi' | null;
  singlePackage?: SingleWorkflowPackage;
  multiPackage?: MultiWorkflowPackage;
  error?: string;
} {
  try {
    const data = JSON.parse(rawJson);
    if (!data || typeof data !== 'object') {
      return { success: false, packageType: null, error: 'JSON invalide ou vide.' };
    }

    // Détection format moderne versionné
    if (data.format === LUMINAE_WORKFLOW_FORMAT) {
      if (Array.isArray(data.workflows)) {
        return { success: true, packageType: 'multi', multiPackage: data as MultiWorkflowPackage };
      }
      if (data.workflow) {
        return { success: true, packageType: 'single', singlePackage: data as SingleWorkflowPackage };
      }
    }

    // Rétrocompatibilité : JSON direct d'un VisualWorkflow (tableau de nodes)
    if (Array.isArray(data.nodes)) {
      const single: SingleWorkflowPackage = {
        format: LUMINAE_WORKFLOW_FORMAT,
        version: 1,
        metadata: {
          exportedAt: new Date().toISOString(),
          sourceApp: 'luminae',
          notes: 'Import direct hérité'
        },
        type: 'visual',
        workflow: data as VisualWorkflow
      };
      return { success: true, packageType: 'single', singlePackage: single };
    }

    // Rétrocompatibilité : JSON direct d'une règle classique (trigger + actions)
    if (data.trigger && Array.isArray(data.actions)) {
      const single: SingleWorkflowPackage = {
        format: LUMINAE_WORKFLOW_FORMAT,
        version: 1,
        metadata: {
          exportedAt: new Date().toISOString(),
          sourceApp: 'luminae'
        },
        type: 'rule',
        workflow: data as WorkflowRule
      };
      return { success: true, packageType: 'single', singlePackage: single };
    }

    return {
      success: false,
      packageType: null,
      error: 'Le format du fichier JSON n’est pas reconnu comme un workflow Luminae valide.'
    };
  } catch (err: any) {
    return { success: false, packageType: null, error: `Erreur de syntaxe JSON : ${err.message}` };
  }
}
