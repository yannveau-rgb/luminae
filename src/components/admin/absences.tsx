'use client';

/** Déclaration et suivi des absences d'agents. */

import { useCallback, useEffect, useState } from 'react';
import type { Agent, AgentAbsence } from '@/lib/types';
import { Card, Field, FormNotice, SectionHeader, inputCls } from './parts';
import { Badge, Button } from '@/components/ui';
import { Icon } from '@/components/icons';

type AbsenceRow = AgentAbsence & { agent_name: string | null };

function fmtRange(starts: string, ends: string): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `${fmt(starts)} → ${fmt(ends)}`;
}

export function AbsencesPanel() {
  const [absences, setAbsences] = useState<AbsenceRow[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [agentId, setAgentId] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [a, g] = await Promise.all([
      fetch('/api/admin/absences', { cache: 'no-store' }),
      fetch('/api/admin/agents', { cache: 'no-store' })
    ]);
    if (a.ok) setAbsences((await a.json()).absences ?? []);
    if (g.ok) setAgents((await g.json()).agents ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!agentId && agents.length > 0) setAgentId(agents[0].id);
  }, [agents, agentId]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!agentId || !starts || !ends) return;
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/absences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agent_id: agentId,
        starts_at: new Date(starts).toISOString(),
        ends_at: new Date(ends).toISOString(),
        reason
      })
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      setStarts('');
      setEnds('');
      setReason('');
      setNotice({ kind: 'ok', text: 'Absence enregistrée.' });
      load();
    } else {
      setNotice({ kind: 'error', text: j.error ?? 'L’enregistrement a échoué.' });
    }
    setBusy(false);
  }

  async function remove(id: string) {
    const res = await fetch(`/api/admin/absences/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setAbsences((list) => list.filter((a) => a.id !== id));
    } else {
      setNotice({ kind: 'error', text: 'La suppression a échoué.' });
    }
  }

  const now = Date.now();

  return (
    <div>
      <SectionHeader title="Absences" description="Un agent absent n'est pas compté comme disponible pour l'escalade." />
      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      <Card className="mt-3">
        <h2 className="mb-4 text-sm font-semibold text-ink">Déclarer une absence</h2>
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-2">
          <Field label="Agent">
            <select className={inputCls} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.full_name ?? a.email}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Motif (optionnel)">
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Congés, formation…" />
          </Field>
          <Field label="Du">
            <input type="datetime-local" className={inputCls} value={starts} onChange={(e) => setStarts(e.target.value)} required />
          </Field>
          <Field label="Au">
            <input type="datetime-local" className={inputCls} value={ends} onChange={(e) => setEnds(e.target.value)} required />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" variant="primary" loading={busy} disabled={busy || !agentId || !starts || !ends}>
              {busy ? 'Enregistrement…' : 'Enregistrer l’absence'}
            </Button>
          </div>
        </form>
      </Card>

      <h2 className="mb-2 mt-6 text-sm font-semibold text-ink">Absences déclarées</h2>
      {loading ? (
        <p className="text-ui text-ink-500">Chargement…</p>
      ) : absences.length === 0 ? (
        <Card className="p-5 text-center text-ui text-ink-500">Aucune absence déclarée.</Card>
      ) : (
        <ul className="space-y-2">
          {absences.map((a) => {
            const active = new Date(a.starts_at).getTime() <= now && now < new Date(a.ends_at).getTime();
            return (
              <li key={a.id} className="flex items-center gap-3 rounded-xl border border-mist-300/70 bg-white px-4 py-3 shadow-card">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-ui font-medium text-ink">
                    {a.agent_name ?? 'Agent'}
                    {active && (
                      <Badge tone="warning" dot className="ml-2 align-middle">
                        En cours
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-ink-500">
                    {fmtRange(a.starts_at, a.ends_at)}
                    {a.reason ? ` — ${a.reason}` : ''}
                  </p>
                </div>
                <Button type="button" size="sm" variant="dangerGhost" onClick={() => remove(a.id)} className="shrink-0">
                  <Icon name="trash" className="h-3.5 w-3.5" />
                  Supprimer
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}