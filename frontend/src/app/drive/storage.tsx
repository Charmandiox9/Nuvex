'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyCheck, Files, Folder, HardDrive, Layers, PieChart, RotateCcw, Trash2 } from 'lucide-react';
import { sileo } from 'sileo';
import { api } from '@/lib/api';
import { formatBytes, message } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import { drivePath } from './routes';

type StorageOverview = {
  used: string;
  quota: string;
  trashBytes: string;
  failedMediaCount: number;
  volume: { availableBytes: string; totalBytes: string; measuredAt: string } | null;
  largestFiles: { id: string; name: string; parentId: string; size: string }[];
  categories: { category: string; bytes: string; count: number }[];
  duplicateGroups: { hash: string; size: string; files: { id: string; name: string; parentId: string; updatedAt: string }[] }[];
};

export function StoragePanel({ openTrash }: { openTrash: () => void }) {
  const { t, locale } = useI18n();
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const overview = useQuery({
    queryKey: ['storage-overview'], queryFn: () => api<StorageOverview>('/storage/overview'), refetchInterval: 60_000,
  });
  if (overview.isPending) return <p role="status">{t('storage.loading')}</p>;
  if (!overview.data) return <section className="panel stack">
    <p className="error" role="alert">{message(overview.error)}</p>
    <div><button type="button" className="secondary" onClick={() => void overview.refetch()}>{t('storage.retry')}</button></div>
  </section>;

  const { used, quota, trashBytes, failedMediaCount, volume, largestFiles, categories, duplicateGroups } = overview.data;
  const quotaText = t('drive.quotaUsed', { used: formatBytes(used, locale), quota: formatBytes(quota, locale) });
  const totalActiveBytes = categories.reduce((sum, item) => sum + Number(item.bytes), 0) || 1;

  async function retryFailed() {
    setBusy(true);
    setActionError('');
    try {
      const result = await api<{ queued: number }>('/entries/retry-failed-media', 'POST');
      sileo.success({ title: t('storage.retriedMedia', { count: result.queued }) });
      await Promise.all([overview.refetch(), cache.invalidateQueries({ queryKey: ['entries'] })]);
    } catch (cause) { setActionError(message(cause)); }
    finally { setBusy(false); }
  }

  async function trashExtras(ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    setActionError('');
    try {
      await api('/entries/batch', 'POST', { action: 'trash', ids });
      sileo.success({ title: t('drive.trashed') });
      await Promise.all([overview.refetch(), cache.invalidateQueries({ queryKey: ['entries'] }), cache.invalidateQueries({ queryKey: ['quota'] })]);
    } catch (cause) { setActionError(message(cause)); }
    finally { setBusy(false); }
  }

  return <div className="settings-grid storage-overview">
    {overview.isError && <p className="error settings-wide" role="alert">{t('storage.refreshFailed')}</p>}
    {actionError && <p className="error settings-wide" role="alert">{actionError}</p>}
    <section className="panel" aria-labelledby="storage-quota">
      <h2 id="storage-quota"><PieChart size={20} aria-hidden="true" /> {t('storage.quota')}</h2>
      <p className="storage-value">{quotaText}</p>
      {Number(quota) > 0 && <meter min={0} max={Number(quota)} value={Number(used)} aria-label={t('storage.quota')} aria-valuetext={quotaText} />}
      <p>{t('storage.quotaDetails')}</p>
    </section>
    <section className="panel" aria-labelledby="storage-volume">
      <h2 id="storage-volume"><HardDrive size={20} aria-hidden="true" /> {t('storage.volume')}</h2>
      {volume ? <>
        <p className="storage-value">{t('storage.available', { size: formatBytes(volume.availableBytes, locale) })}</p>
        <p>{t('storage.total', { size: formatBytes(volume.totalBytes, locale) })}</p>
        <p>{t('storage.measuredAt', { date: new Date(volume.measuredAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }) })}</p>
      </> : <p>{t('storage.volumeUnavailable')}</p>}
    </section>
    <section className="panel" aria-labelledby="storage-trash">
      <h2 id="storage-trash"><Trash2 size={20} aria-hidden="true" /> {t('storage.trash')}</h2>
      <p className="storage-value">{formatBytes(trashBytes, locale)}</p>
      <p>{t('storage.trashDetails')}</p>
      <button type="button" className="secondary" onClick={openTrash}>{t('storage.openTrash')}</button>
    </section>
    <section className="panel" aria-labelledby="storage-categories">
      <h2 id="storage-categories"><Layers size={20} aria-hidden="true" /> {t('storage.categories')}</h2>
      {categories.length > 0 ? <ol className="storage-files" role="list">
        {categories.map((cat) => <li className="transfer" key={cat.category}>
          <div>
            <strong>{t('storage.cat.' + cat.category)}</strong>
            <small>{t('storage.catCount', { count: cat.count })} · {Math.round((Number(cat.bytes) / totalActiveBytes) * 100)}%</small>
          </div>
          <span>{formatBytes(cat.bytes, locale)}</span>
        </li>)}
      </ol> : <p>{t('storage.empty')}</p>}
    </section>
    <section className="panel" aria-labelledby="storage-largest">
      <h2 id="storage-largest"><Files size={20} aria-hidden="true" /> {t('storage.largest')}</h2>
      {largestFiles.length > 0 ? <ol className="storage-files" role="list">
        {largestFiles.map((file) => <li className="transfer" key={file.id}>
          <Link className="storage-file-link" href={drivePath('files', file.parentId)} title={t('storage.openLocation')}>
            <Folder size={15} aria-hidden="true" />
            <strong>{file.name}</strong>
          </Link>
          <span>{formatBytes(file.size, locale)}</span>
        </li>)}
      </ol> : <p>{t('storage.empty')}</p>}
    </section>
    {failedMediaCount > 0 && <section className="panel" aria-labelledby="storage-failed-media">
      <h2 id="storage-failed-media"><RotateCcw size={20} aria-hidden="true" /> {t('storage.failedMedia')}</h2>
      <p>{t('storage.failedMediaHint', { count: failedMediaCount })}</p>
      <button type="button" className="secondary" disabled={busy} onClick={() => void retryFailed()}>
        <RotateCcw size={16} /> {t('storage.retryFailedMedia')}
      </button>
    </section>}
    <section className="panel settings-wide" aria-labelledby="storage-duplicates">
      <h2 id="storage-duplicates"><CopyCheck size={20} aria-hidden="true" /> {t('storage.duplicates')}</h2>
      {duplicateGroups.length > 0 ? <div className="stack">
        {duplicateGroups.map((group) => <article className="transfer" key={group.hash}>
          <div>
            <strong>{t('storage.duplicateGroup', { count: group.files.length, size: formatBytes(group.size, locale) })}</strong>
            <div className="storage-duplicate-links">
              {group.files.map(file => (
                <Link key={file.id} className="storage-file-link" href={drivePath('files', file.parentId)} title={t('storage.openLocation')}>
                  <Folder size={13} aria-hidden="true" />
                  <span>{file.name}</span>
                </Link>
              ))}
            </div>
          </div>
          <button type="button" className="secondary" disabled={busy} onClick={() => void trashExtras(group.files.slice(1).map(file => file.id))}>
            {t('storage.trashExtraCopies')}
          </button>
        </article>)}
      </div> : <p>{t('storage.duplicatesEmpty')}</p>}
    </section>
  </div>;
}
