import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { AuthError, requireAgent } from '@/lib/auth';
import { InboxShell } from '@/components/inbox/shell';
import { AccessDenied } from '@/components/access-denied';

export const dynamic = 'force-dynamic';

export default async function AdminPage({
  searchParams
}: {
  searchParams?: Promise<{ tab?: string; view?: string }>;
}) {
  let agent;
  try {
    agent = await requireAgent('admin');
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.code === 'no_session') redirect('/login');
      if (err.code === 'not_admin') redirect('/inbox');
      return <AccessDenied message={err.message} />;
    }
    throw err;
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const initialTab = resolvedParams?.tab || resolvedParams?.view || 'overview';
  if (initialTab === 'guide') redirect('/guide');

  return (
    <Suspense fallback={<div className="flex h-screen items-center justify-center bg-mist text-sm text-ink-400">Chargement…</div>}>
      <InboxShell agent={agent} selectedId={null} initialView={initialTab} />
    </Suspense>
  );
}
