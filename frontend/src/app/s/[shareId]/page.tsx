'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Download, File, Folder, LockKeyhole, ArrowRight } from 'lucide-react';
import { Brand } from '@/components/brand';
import { isPdfPreviewable, isTextPreviewable, MediaViewer } from '@/components/media-viewer';
import { Pagination } from '@/components/pagination';
import { Skeleton } from '@/components/skeleton';
import { ApiError, api } from '@/lib/api';
import { formatBytes, message } from '@/lib/format';
import type { Entry, Page } from '@/types/entry';
import { useI18n } from '@/i18n/provider';

type SharePage = Page & { rootId: string; entry: Entry; expiresAt: string; allowDownload: boolean };
const PAGE_SIZE = 24;

export default function SharePageView() {
  const { shareId } = useParams<{ shareId: string }>();
  const { t, locale } = useI18n();
  const cache = useQueryClient();
  const scope = '/guest/' + encodeURIComponent(shareId);
  const [path, setPath] = useState<Entry[]>([]);
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<Entry>();
  const [viewerIndex, setViewerIndex] = useState<number>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const query = useInfiniteQuery({
    gcTime: 0, staleTime: 0,
    queryKey: ['guest', shareId, path.at(-1)?.id], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      const entry = path.at(-1)?.id;
      if (entry) params.set('entry', entry);
      if (pageParam) params.set('cursor', pageParam);
      params.set('limit', String(PAGE_SIZE));
      return api<SharePage>(scope + '?' + params);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: query => {
      if (query.state.error instanceof ApiError && query.state.error.status === 403) return false;
      return query.state.data ? 5000 : 30_000;
    },
  });
  const data = query.data?.pages[0];
  useEffect(() => {
    if (!data || !(query.error instanceof ApiError) || query.error.status !== 403) return;
    setPath([]);
    setPage(1);
    setPreview(undefined);
    setViewerIndex(undefined);
    setReady(false);
    setError(message(query.error));
    void cache.resetQueries({ queryKey: ['guest', shareId] });
  }, [cache, data, query.error, shareId]);
  const loaded = query.data?.pages ?? [];
  const pages = Math.max(loaded.length, 1);
  const current = Math.min(page, pages);
  const rows = data?.entry.kind === 'file' ? [data.entry] : loaded[current - 1]?.items ?? [];
  async function goToPage(target: number) {
    if (target < 1 || target === current) return;
    if (target <= pages) { setPage(target); return; }
    if (!query.hasNextPage || query.isFetchingNextPage) return;
    await query.fetchNextPage();
    setPage(target);
  }
  const fileUrl = (row: Entry, mode: string) => '/api/v1' + scope + '/content/' + row.id + '?mode=' + mode;
  const canPreviewRow = (row: Entry) => row.kind === 'file' && (
    row.mime.startsWith('image/') || row.mime.startsWith('video/') || row.mime.startsWith('audio/')
    || (Boolean(data?.allowDownload) && (isTextPreviewable(row) || isPdfPreviewable(row)))
  );
  const viewerItems = rows.filter(canPreviewRow);
  function openViewer(row: Entry) {
    const idx = viewerItems.findIndex(item => item.id === row.id);
    if (idx >= 0) setViewerIndex(idx);
  }
  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get('code');
    setBusy(true); setError('');
    try { await api(scope + '/redeem', 'POST', { code }); await query.refetch(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function prepare(row: Entry) {
    if (row.mime.startsWith('audio/') || (data?.allowDownload && (isTextPreviewable(row) || isPdfPreviewable(row) || row.mediaStatus === 'ready' || row.hasPreview))) {
      openViewer(row);
      return;
    }
    setPreview(row); setReady(false); setError(''); setBusy(true);
    try {
      const response = await api<{ ready: boolean; error?: string }>(scope + '/preview/' + row.id, 'POST');
      if (response.error) throw new Error(response.error);
      setReady(response.ready);
      if (response.ready) openViewer(row);
      else setError(t('guest.previewPending'));
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <main className="guest">
    <header><Brand /></header>
    <section className="panel guest-panel">
      {query.isPending && <div className="stack" role="status" aria-label={t('guest.checking')}>
        <Skeleton width="45%" height={20} />
        <Skeleton width="72%" height={14} />
        <Skeleton width="100%" height={42} rounded={9} />
      </div>}
      {!data && query.error && (!(query.error instanceof ApiError) || query.error.status !== 403) && <p className="error" role="alert">{message(query.error)}</p>}
      {!data && query.error instanceof ApiError && query.error.status === 403 && <>
        <div className="login-icon"><LockKeyhole size={20} /></div>
        <h1>{t('guest.title')}</h1>
        <p>{t('guest.hint')}</p>
        <form className="stack" onSubmit={redeem}>
          <label htmlFor="guest-code">{t('guest.code')}</label>
          <input id="guest-code" name="code" required minLength={6} maxLength={32} spellCheck={false} autoComplete="one-time-code" />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{t('guest.open')} <ArrowRight size={16} /></button>
        </form>
      </>}
      {data && !query.error && <>
        {path.length > 0 && <nav className="folder-trail" aria-label={t('drive.location')}>
          <button type="button" className="text-button" onClick={() => { setPath([]); setPage(1); setPreview(undefined); setError(''); }}>
            <ArrowLeft size={16} /> {t('guest.root')}
          </button>
          {path.slice(0, -1).map((folder, index) => <button type="button" key={folder.id} className="text-button"
            onClick={() => { setPath(path.slice(0, index + 1)); setPage(1); setPreview(undefined); setError(''); }}>
            <ChevronRight size={14} /><span>{folder.name}</span>
          </button>)}
        </nav>}
        <h1>{data.entry.name}</h1>
        <p>{t('guest.accessUntil', { time: new Date(data.expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
        {data.allowDownload && data.entry.kind === 'folder' && <div className="actions">
          <a className="secondary" href={'/api/v1' + scope + '/archive' + (path.length ? '?entry=' + encodeURIComponent(path.at(-1)!.id) : '')}>
            <Download size={16} /> {t('drive.downloadFolder')}
          </a>
        </div>}
        {error && <p className="error" role="status">{error}</p>}
        {data.entry.kind === 'folder' && !loaded.some((item) => item.items.length) && <p>{t('guest.folderEmpty')}</p>}
        {rows.map((row) => <article className="transfer" key={row.id}>
          <div className="actions">
            {row.kind === 'folder'
              ? <Folder size={18} />
              : row.hasPreview && (row.mime.startsWith('image/') || row.mime.startsWith('video/'))
                ? <img className="guest-thumb" src={fileUrl(row, 'thumb')} alt="" />
                : <File size={18} />}
            <strong>{row.name}</strong>
            {row.kind === 'file' && <small>{formatBytes(row.size, locale)}</small>}
          </div>
          <div className="actions">
            {row.kind === 'folder' && <button className="secondary" onClick={() => { setPreview(undefined); setViewerIndex(undefined); setError(''); setPath([...path, row]); setPage(1); }}>{t('guest.openFolder')}</button>}
            {canPreviewRow(row) && <button className="secondary" disabled={busy} onClick={() => void prepare(row)}>{preview?.id === row.id && !ready ? t('guest.checkPreview') : t('guest.preview')}</button>}
            {data.allowDownload && row.kind === 'file' && <a className="secondary" href={fileUrl(row, 'download')}><Download size={16} /> {t('guest.download')}</a>}
          </div>
        </article>)}
        <Pagination page={current} pages={pages} hasNext={Boolean(query.hasNextPage)}
          busy={query.isFetchingNextPage} onSelect={(target) => void goToPage(target)} />
        {viewerIndex !== undefined && viewerItems[viewerIndex] && <MediaViewer
          items={viewerItems}
          index={viewerIndex}
          fetchEntry={false}
          canDownload={data.allowDownload}
          resolveUrl={(entry, mode) => fileUrl(entry, mode === 'thumb' ? 'thumb' : (mode ?? 'preview'))}
          onClose={() => setViewerIndex(undefined)}
          onIndexChange={setViewerIndex} />}
      </>}
      {data && query.error && <p className="error" role="alert">{message(query.error)}</p>}
    </section>
  </main>;
}
