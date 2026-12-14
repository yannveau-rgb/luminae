/**
 * Émission d'événements Realtime « Broadcast » vers les clients connectés.
 * Appelée côté serveur (clé service role).
 *
 * Canaux utilisés :
 *  - conv:{conversationId} → messages, statut, saisie (widget + agents)
 *  - inbox:all             → mise à jour de la boîte de réception
 *  - agent:{agentId}       → notifications personnelles
 */
export async function broadcast(topic: string, event: string, payload: unknown): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) return;

  try {
    // `private: true` est INDISPENSABLE : sans lui, le message part sur le canal
    // public homonyme, que n'importe quel détenteur de la clé anonyme (publique,
    // elle est dans le widget) peut écouter — y compris `inbox:all`, qui donne
    // l'identifiant de chaque conversation. Les canaux privés sont filtrés par
    // les policies de `realtime.messages` (migrations 0010, 0014, 0015).
    // Un abonné privé ne reçoit QUE les diffusions privées : client et serveur
    // doivent donc changer ensemble (c'est leur désaccord qui avait fait croire,
    // en août 2026, que le temps réel privé ne fonctionnait pas).
    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        apikey: anon,
        Authorization: `Bearer ${service}`
      },
      body: JSON.stringify({ messages: [{ topic, event, payload, private: true }] })
    });
    if (!res.ok) console.error('[broadcast] refus', res.status, topic, event);
  } catch (err) {
    // Le temps réel ne doit jamais faire échouer une route API.
    console.error('[broadcast] échec', err);
  }
}
