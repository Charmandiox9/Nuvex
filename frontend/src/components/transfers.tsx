import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ArrowUpFromLine, FileJson, Pause, RotateCcw, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Pagination, pageCount, pageSlice } from '@/components/pagination';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import type { Transfer } from '@/hooks/use-transfers';
import { selectTransfers, matchesTransferFilter, type TransferFilter } from './transfer-list';
import './transfer-list.css';

export function Transfers({ transfers, cancel, pause, retry, skip }: {
  transfers: Transfer[]; skip: (id: string) => Promise<void>; cancel: (id: string) => void; pause?: (id: string) => void; retry: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<TransferFilter>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const filtered = useMemo(() => selectTransfers(transfers, filter, search), [transfers, filter, search]);
  const pages = pageCount(filtered.length, pageSize);
  const visible = pageSlice(filtered, Math.min(page, pages), pageSize);
  useEffect(() => setPage(1), [filter, search, pageSize]);
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  const interrupted = filtered.filter(item => item.state === 'interrupted');
  const duplicates = filtered.filter(item => item.state === 'duplicate');
  return <section className="panel">
    <h2><ArrowUpFromLine size={20} /> {t('transfers.title')}</h2>
    {transfers.length > 0 && <div className="transfer-list-tools">
      <label className="transfer-search">
        <Search size={17} aria-hidden="true" />
        <span className="sr-only">{t('transferList.search')}</span>
        <input type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder={t('transferList.searchPlaceholder')} />
      </label>
      <label className="transfer-filter">
        <span>{t('transferList.filter')}</span>
        <select value={filter} onChange={event => setFilter(event.target.value as TransferFilter)}>
          {(['all', 'active', 'queued', 'duplicate', 'interrupted', 'completed', 'stopped'] as const).map(key =>
            <option key={key} value={key}>{t(`transferList.${key}`, { count: transfers.filter(item => matchesTransferFilter(item, key)).length })}</option>)}
        </select>
      </label>
      {interrupted.length > 1 && <button type="button" className="secondary transfer-retry-all"
        onClick={() => interrupted.forEach(item => retry(item.id))}>
        <RotateCcw size={16} aria-hidden="true" /> {t('transferList.retryAll', { count: interrupted.length })}
      </button>}
      {duplicates.length > 1 && <div className="actions">
        <button type="button" className="secondary" onClick={() => { duplicates.forEach(item => void skip(item.id)); }}>
          {t('transferList.skipAll', { count: duplicates.length })}
        </button>
        <button type="button" className="primary" onClick={() => duplicates.forEach(item => retry(item.id))}>
          {t('transferList.keepAll', { count: duplicates.length })}
        </button>
      </div>}
      <p className="transfer-list-count" role="status">{t('transferList.results', { shown: visible.length, total: filtered.length })}</p>
    </div>}
    {transfers.length === 0 && <p>{t('transfers.empty')}</p>}
    {transfers.length > 0 && filtered.length === 0 && <p className="transfer-list-empty">{t(search ? 'transferList.noSearchResults' : 'transferList.noFilterResults')}</p>}
    {visible.map((item) => <article className="transfer" key={item.id}>
      <div><strong>{item.name}</strong><small>{t('transfers.progress', { state: t(`transfers.${item.state}`), sent: formatBytes(item.sent, locale), total: formatBytes(item.total, locale) })}</small></div>
      <progress aria-label={t('transfers.progressAria', { name: item.name })} value={item.total === 0 && item.state === 'completed' ? 1 : item.sent} max={item.total || 1} />
      {item.state === 'duplicate' && <div className="duplicate-choice">
        <p>{t('transfers.match', { name: item.duplicateName ?? item.name })}</p>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => void skip(item.id)}>{t('transfers.skip')}</button>
          <button type="button" className="primary" onClick={() => retry(item.id)}>{t('transfers.keep')}</button>
        </div>
      </div>}
      {item.error && <span className="error">{item.error}</span>}
      {item.state === 'interrupted' && <button type="button" className="secondary" aria-label={t('transfers.retryAria', { name: item.name })} onClick={() => retry(item.id)}>{t('transfers.retry')}</button>}
      {pause && ['queued', 'verifying', 'uploading'].includes(item.state) && <button type="button" className="icon-button" aria-label={t('transfers.pauseAria', { name: item.name })} title={t('transfers.pause')} onClick={() => pause(item.id)}><Pause size={16} /></button>}
      {['queued', 'verifying', 'uploading', 'interrupted'].includes(item.state) && <button type="button" className="icon-button" aria-label={t('transfers.cancelAria', { name: item.name })} onClick={() => cancel(item.id)}><X size={16} /></button>}
    </article>)}
    {filtered.length > 0 && <div className="transfer-list-footer">
      <label className="transfer-page-size"><span>{t('transferList.pageSize')}</span>
        <select aria-label={t('transferList.pageSize')} value={pageSize} onChange={event => setPageSize(Number(event.target.value))}>
          {[8, 16, 32].map(size => <option key={size} value={size}>{size}</option>)}
        </select>
      </label>
      <Pagination page={page} pages={pages} onSelect={setPage} />
    </div>}
  </section>;
}

export function TransferSummary({ transfers, open, activeImports = 0, openImports }: {
  transfers: Transfer[];
  open: () => void;
  activeImports?: number;
  openImports?: () => void;
}) {
  const { t } = useI18n();
  const queued = transfers.filter(({ state }) => state === 'queued').length;
  const active = transfers.filter(({ state }) => ['verifying', 'uploading', 'finishing'].includes(state)).length;
  const interrupted = transfers.filter(({ state }) => state === 'interrupted').length;
  const count = transfers.filter(({ state }) => state === 'duplicate').length;
  const summary = count ? t('transfers.pending', { count }) : active || queued || interrupted ? t('transfers.summary', { active, queued, interrupted }) : '';
  const label = summary || t('drive.section.transfers');
  return <>
    <span className="sr-only" role="status">{transfers.length > 0 && (summary || t('transfers.idle'))}</span>
    {transfers.length > 0 && <button type="button" className="secondary transfer-summary" aria-label={`${t('transfers.open')}. ${label}`} onClick={open}>
      <ArrowUpFromLine size={16} aria-hidden="true" /> {label}
    </button>}
    {activeImports > 0 && openImports && <button type="button" className="secondary transfer-summary" onClick={openImports}>
      <FileJson size={16} aria-hidden="true" /> {t('transfers.importsActive', { count: activeImports })}
    </button>}
  </>;
}

const counters = ['workers', 'waiting', 'active', 'longestActiveSeconds', 'completed', 'failed'] as const;
type Metrics = Record<typeof counters[number], number>;

export function WorkerMetrics() {
  const { t, locale } = useI18n();
  const { data, isError, refetch } = useQuery({
    queryKey: ['worker-metrics'],
    queryFn: () => api<Metrics>('/worker/metrics'),
    refetchInterval: query => query.state.data?.active || query.state.data?.waiting ? 5000 : 30_000,
  });
  const format = new Intl.NumberFormat(locale);
  return <section className="panel">
    <h2>{t('worker.title')}</h2>
    {isError ? <div className="actions">
      <p role="alert" className="error">{t('worker.error')}</p>
      <button type="button" className="secondary" onClick={() => void refetch()}>{t('panel.retry')}</button>
    </div> : !data ? <p role="status">{t('worker.loading')}</p> : <>
      {data.workers === 0 && <p role="status">{t('worker.offline')}</p>}
      <dl className="worker-metrics">
        {counters.map(key => <div key={key}><dt>{t(`worker.${key}`)}</dt><dd>{format.format(data[key])}</dd></div>)}
      </dl>
    </>}
  </section>;
}
