import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ArrowUpFromLine, X } from 'lucide-react';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import type { Transfer } from '@/hooks/use-transfers';

export function Transfers({ transfers, cancel, retry, skip }: {
  transfers: Transfer[]; skip: (id: string) => Promise<void>; cancel: (id: string) => void; retry: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  return <section className="panel">
    <h2><ArrowUpFromLine size={20} /> {t('transfers.title')}</h2>
    {transfers.length === 0 && <p>{t('transfers.empty')}</p>}
    {transfers.map((item) => <article className="transfer" key={item.id}>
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
      {['queued', 'verifying', 'uploading'].includes(item.state) && <button type="button" className="icon-button" aria-label={t('transfers.cancelAria', { name: item.name })} onClick={() => cancel(item.id)}><X size={16} /></button>}
    </article>)}
  </section>;
}

export function TransferSummary({ transfers, open }: { transfers: Transfer[]; open: () => void }) {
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
