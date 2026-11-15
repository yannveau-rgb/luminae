/**
 * Lecture complète d'une requête Supabase, page par page.
 *
 * PostgREST plafonne chaque réponse (`max_rows`, 1 000 par défaut) et TRONQUE
 * SANS ERREUR : sans pagination, un indicateur devient faux à la 1 001ᵉ ligne.
 *
 *  - On s'arrête sur une page VIDE et non sur une page « courte » : si le
 *    plafond du projet hébergé est inférieur à `PAGE`, une page courte ne
 *    signifie pas la fin des données.
 *  - Les lignes portant un `id` sont dédoublonnées : une insertion concurrente
 *    entre deux pages décale l'offset et peut faire relire une ligne.
 *  - Garde-fou : au-delà de `maxRows`, on lève une erreur plutôt que de
 *    renvoyer un résultat partiel présenté comme complet.
 *
 * La requête passée doit être triée sur une colonne unique (`.order('id')`).
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  { pageSize = 1000, maxRows = 200_000 }: { pageSize?: number; maxRows?: number } = {}
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  // L'offset avance du nombre de lignes REÇUES : avec un plafond serveur plus
  // bas que `pageSize`, avancer de `pageSize` sauterait des lignes.
  for (let offset = 0; ; ) {
    const { data, error } = await page(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return rows;
    offset += data.length;
    for (const row of data) {
      const id = (row as { id?: unknown }).id;
      if (typeof id === 'string') {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      rows.push(row);
    }
    if (rows.length > maxRows) throw new Error(`Lecture interrompue au-delà de ${maxRows} lignes.`);
  }
}
