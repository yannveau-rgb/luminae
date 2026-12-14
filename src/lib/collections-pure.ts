/**
 * Règles pures d'accès et de visibilité des collections de connaissances.
 * Sans dépendance Supabase pour rester testable directement sous Node.
 */

export function isArticleAccessibleToBot(params: {
  articleCollectionId: string | null;
  articleScope: 'global' | 'scoped';
  articleLegacyBotIds: string[];
  botId: string;
  botCollectionIds: ReadonlySet<string>;
  overrideCollectionIds?: ReadonlySet<string> | null;
}): boolean {
  const { articleCollectionId, articleScope, articleLegacyBotIds, botId, botCollectionIds, overrideCollectionIds } =
    params;

  if (!botId) return false;

  if (overrideCollectionIds && overrideCollectionIds.size > 0) {
    return Boolean(articleCollectionId && overrideCollectionIds.has(articleCollectionId));
  }

  if (articleCollectionId) {
    return botCollectionIds.has(articleCollectionId);
  }

  return articleScope === 'global' || articleLegacyBotIds.includes(botId);
}

export function isCollectionPublicForBots(params: {
  isPublicHelpCenter: boolean;
  collectionId: string;
  targetBotCollectionIds: ReadonlySet<string>;
}): boolean {
  if (!params.isPublicHelpCenter) return false;
  return params.targetBotCollectionIds.has(params.collectionId);
}
