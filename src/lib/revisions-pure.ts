/**
 * Helpers purs pour les états Brouillon / Publié et l'historique des révisions.
 * Sans dépendance Supabase pour être testable directement sous Node.
 */

export type PublishStatus = 'draft' | 'published';
export type RevisionEntityType = 'rule' | 'workflow' | 'article';
export type RevisionAction = 'create' | 'save_draft' | 'publish' | 'unpublish' | 'update' | 'delete';

export function normalizePublishStatus(raw: unknown, fallback: PublishStatus = 'published'): PublishStatus {
  if (raw === 'draft') return 'draft';
  if (raw === 'published') return 'published';
  return fallback;
}

/**
 * Détermine si une entité est active en production (`includeDrafts = false`)
 * ou en banc de test brouillon (`includeDrafts = true`).
 */
export function isEntityVisibleInRuntime(
  publishStatus: string | null | undefined,
  includeDrafts = false
): boolean {
  if (includeDrafts) return true;
  return publishStatus !== 'draft';
}

const ACTION_LABELS: Record<string, string> = {
  create: 'Création',
  save_draft: 'Brouillon enregistré',
  publish: 'Publication',
  unpublish: 'Dépublication (passage en brouillon)',
  update: 'Modification',
  delete: 'Suppression'
};

export function formatRevisionAction(action: string): string {
  return ACTION_LABELS[action] ?? action;
}
