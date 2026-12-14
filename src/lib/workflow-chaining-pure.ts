/**
 * Helpers purs pour l'enchaînement de parcours (action `launch_workflow`).
 * Protège contre les boucles infinies et borne la profondeur d'exécution.
 */

export const MAX_WORKFLOW_CHAIN_DEPTH = 3;

export function canChainWorkflow(
  visitedIds: ReadonlySet<string>,
  targetId: string,
  maxDepth = MAX_WORKFLOW_CHAIN_DEPTH
): boolean {
  const cleanId = (targetId ?? '').trim();
  if (!cleanId) return false;
  if (visitedIds.has(cleanId)) return false;
  // visitedIds contient déjà le parcours racine (taille >= 1) : on borne à maxDepth parcours au total
  if (visitedIds.size >= maxDepth) return false;
  return true;
}

export function resolveChainedWorkflow<T extends { id: string; name: string }>(
  rows: readonly T[],
  targetRef: string
): T | null {
  const clean = (targetRef ?? '').trim();
  if (!clean) return null;
  const byId = rows.find((r) => r.id === clean);
  if (byId) return byId;
  const lower = clean.toLowerCase();
  return rows.find((r) => (r.name ?? '').trim().toLowerCase() === lower) ?? null;
}
