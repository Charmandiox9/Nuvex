'use client';

import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { api } from '@/lib/api';
import { message } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import { Pagination } from '@/components/pagination';

type AuditItem = { id: string; action: string; target?: string; createdAt: string };
type AuditPage = { items: AuditItem[]; nextCursor?: string };

const PAGE_SIZE = 8;

const actions: Record<string, string> = {
  'auth.verified': 'audit.action.verified',
  'auth.recovery': 'audit.action.recovery',
  'auth.password.changed': 'audit.action.password',
  'auth.recovery.regenerated': 'audit.action.recoveryRegenerated',
  'auth.totp.enrolled': 'audit.action.totpEnrolled',
  'auth.totp.disabled': 'audit.action.totpDisabled',
  'auth.sessions.revoked': 'audit.action.sessionsRevoked',
  'auth.confirmed': 'audit.action.confirmed',
  'auth.session.revoked': 'audit.action.sessionRevoked',
  'share.created.preview': 'audit.action.linkPreview',
  'share.created.download': 'audit.action.linkDownload',
  'share.revoked': 'audit.action.linkRevoked',
  'share.revoked.all': 'audit.action.linksRevoked',
  'file.trashed': 'audit.action.trashed',
  'file.restored': 'audit.action.restored',
  'file.purged': 'audit.action.purged',
  'file.purge.requested': 'audit.action.purge',
  'share.redeemed': 'audit.action.redeemed',
};

export function Audit() {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['audit', actionFilter], staleTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api<AuditPage>('/audit?limit=' + PAGE_SIZE
      + (actionFilter ? '&action=' + encodeURIComponent(actionFilter) : '')
      + (pageParam ? '&cursor=' + encodeURIComponent(pageParam) : '')),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const loaded = query.data?.pages ?? [];
  const pages = Math.max(loaded.length, 1);
  const current = Math.min(page, pages);
  const rows = loaded[current - 1]?.items ?? [];
  const label = (action: string) => (actions[action] ? t(actions[action]) : action);

  async function goToPage(target: number) {
    if (target < 1 || target === current) return;
    if (target <= pages) { setPage(target); return; }
    if (!query.hasNextPage || query.isFetchingNextPage) return;
    await query.fetchNextPage();
    setPage(target);
  }

  return <section className="panel">
    <h2><History size={20} /> {t('audit.title')}</h2>
    <label htmlFor="audit-action-filter">{t('audit.filterAction')}</label>
    <select id="audit-action-filter" value={actionFilter} onChange={event => { setActionFilter(event.target.value); setPage(1); }}>
      <option value="">{t('audit.filterAll')}</option>
      <option value="auth.">{t('audit.filterAuth')}</option>
      <option value="share.">{t('audit.filterShares')}</option>
      <option value="file.">{t('audit.filterFiles')}</option>
    </select>
    {query.error && <p className="error" role="alert">{message(query.error)}</p>}
    {query.isSuccess && rows.length === 0 && <p>{t('audit.empty')}</p>}
    {rows.map((row) => <article className="transfer" key={row.id}>
      <div>
        <strong>{label(row.action)}</strong>
        <small>{new Date(row.createdAt).toLocaleString(locale)}{row.target ? ' · ' + row.target : ''}</small>
      </div>
    </article>)}
    <Pagination page={current} pages={pages} hasNext={Boolean(query.hasNextPage)}
      busy={query.isFetchingNextPage} onSelect={(target) => void goToPage(target)} />
  </section>;
}
