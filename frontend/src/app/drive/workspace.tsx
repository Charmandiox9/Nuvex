'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { animate, stagger } from 'animejs';
import {
  Film, ArrowLeft, ArrowUpFromLine, ChevronRight, Copy, Download, Eye, FileJson, FilePlus2, Folder, FolderInput, FolderPlus, FolderUp,
  Grid2X2, HardDrive, Image as ImageIcon, ImageOff, Images, Link2, List, ListChecks, LogOut, PanelLeftClose,
  PanelLeftOpen, Pencil, RotateCcw, Search, SlidersHorizontal, Settings as SettingsIcon, Trash2, X, type LucideIcon,
} from 'lucide-react';
import { sileo } from 'sileo';
import { ApiError, api, content, gql } from '@/lib/api';
import { formatBytes, message } from '@/lib/format';
import { collectDroppedFiles } from '@/lib/dropped-files';
import { destinationQuery, driveQuery, folderPathQuery, previewQuery } from '@/graphql/entries';
import type { Entry, Page } from '@/types/entry';
import { Brand } from '@/components/brand';
import { FileVisual } from '@/components/file-visual';
import { Skeleton } from '@/components/skeleton';
import { isPdfPreviewable, isTextPreviewable, MediaViewer } from '@/components/media-viewer';
import { Pagination, pageCount } from '@/components/pagination';
import { RowMenu } from '@/components/row-menu';
import { Imports, LinkPanel, Settings } from './panels';
import { ConfirmationPassword } from './security';
import { StoragePanel } from './storage';
import { drivePath, driveRouteFromPathname, type DriveRoute, type DriveView } from './routes';
import { TransferSummary, Transfers, WorkerMetrics } from '@/components/transfers';
import { TransferToast, type ImportJobToast } from '@/components/transfer-toast';
import { SearchAssistant } from './search-assistant';
import { useListingOptions } from './use-listing-options';
import { useTransfers } from '@/hooks/use-transfers';
import { useI18n } from '@/i18n/provider';

const sections = [
  { id: 'files', key: 'drive.section.files', icon: Folder },
  { id: 'gallery', key: 'drive.section.gallery', icon: Images },
  { id: 'trash', key: 'drive.section.trash', icon: Trash2 },
  { id: 'links', key: 'drive.section.links', icon: Link2 },
  { id: 'transfers', key: 'drive.section.transfers', icon: ArrowUpFromLine },
  { id: 'imports', key: 'drive.section.imports', icon: FileJson },
  { id: 'storage', key: 'drive.storage', icon: HardDrive },
  { id: 'settings', key: 'drive.section.settings', icon: SettingsIcon },
] as const satisfies readonly { id: DriveView; key: string; icon: LucideIcon }[];
type Operation = 'folder' | 'note' | 'rename' | 'move' | 'copy' | 'restore' | 'purge' | 'share';
type ActiveShare = { id: string; entryId: string; expiresAt: string; remaining: number; maxUses: number; allowDownload: boolean };
const operationKeys: Record<Operation, string> = {
  folder: 'drive.op.folder', note: 'drive.op.note', rename: 'drive.op.rename', move: 'drive.op.move', copy: 'drive.op.copy',
  restore: 'drive.op.restore', purge: 'drive.op.purge', share: 'drive.op.share',
};
const operationIcons: Record<Operation, LucideIcon> = {
  folder: FolderPlus, note: FilePlus2, rename: Pencil, move: FolderInput, copy: Copy,
  restore: RotateCcw, purge: Trash2, share: Link2,
};
const isProcessing = (entry: Entry) => ['queued', 'processing'].includes(entry.mediaStatus);
const PAGE_SIZE = 24;
const isViewableMedia = (row: Entry) => {
  if (row.kind !== 'file') return false;
  if (row.mime.startsWith('audio/') || isTextPreviewable(row) || isPdfPreviewable(row)) return true;
  return (row.mime.startsWith('image/') || row.mime.startsWith('video/')) && (row.mediaStatus === 'ready' || row.hasPreview);
};

export function DriveWorkspace({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const route = driveRouteFromPathname(pathname);
  return route ? <Drive route={route} /> : children;
}

function Drive({ route: { view, folderId } }: { route: DriveRoute }) {
  const router = useRouter();
  const cache = useQueryClient();
  const { t, locale } = useI18n();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  useEffect(() => { setSidebarOpen(localStorage.getItem('nuvex-sidebar') !== 'closed'); }, []);
  function toggleSidebar() {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    localStorage.setItem('nuvex-sidebar', next ? 'open' : 'closed');
  }
  const [lastFolderPath, setLastFolderPath] = useState<Entry[]>([]);
  const { filter, search, changeSearch, sort, typeFilter, dateFilter, sizeFilter, updateOptions, applyFilters } = useListingOptions();
  const searchBox = useRef<HTMLInputElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [compact, setCompact] = useState(false);
  const anchor = useRef<string | undefined>(undefined);
  const filterCount = [typeFilter, dateFilter, sizeFilter].filter(Boolean).length;
  useEffect(() => {
    const media = window.matchMedia('(max-width: 850px)');
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const gallery = view === 'gallery';
  const [fileLayout, setFileLayout] = useState<'list' | 'grid'>('list');
  const [galleryLayout, setGalleryLayout] = useState<'list' | 'grid'>('grid');
  const [layout, setLayout] = gallery ? [galleryLayout, setGalleryLayout] : [fileLayout, setFileLayout];
  const month = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }), [locale]);
  const [undoRows, setUndoRows] = useState<Entry[]>([]);
  const [trashError, setTrashError] = useState('');
  const [changingTrash, setChangingTrash] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<Entry>();
  const [viewerId, setViewerId] = useState<string>();
  const [op, setOp] = useState<{ name: Operation; rows: Entry[] }>();
  const [inspectShareRow, setInspectShareRow] = useState<Entry>();
  const [share, setShare] = useState<{ id: string; code: string; path: string; qr?: string }>();
  const [sending, setSending] = useState(false);
  const [iconTarget, setIconTarget] = useState<string>();
  const [needsPassword, setNeedsPassword] = useState(false);
  const [operationError, setOperationError] = useState('');
  const [suggested, setSuggested] = useState('');
  const [busy, setBusy] = useState(false);
  const [folderPage, setFolderPage] = useState(1);
  const [movePath, setMovePath] = useState<Entry[]>([]);
  const [restoreOriginal, setRestoreOriginal] = useState(true);
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [dropFolderId, setDropFolderId] = useState<string>();
  const [fileDragActive, setFileDragActive] = useState(false);
  const [selectionBox, setSelectionBox] = useState<{ left: number; top: number; width: number; height: number }>();
  const marquee = useRef<{ startX: number; startY: number; additive: boolean; base: string[]; moved: boolean } | undefined>(undefined);
  const listing = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);
  const iconPicker = useRef<HTMLInputElement>(null);
  const filters = useMemo<{ kind?: string; mimePrefix?: string; from?: string; minSize?: string; maxSize?: string; active: boolean }>(() => {
    const kind = typeFilter === 'folder' ? 'folder' : typeFilter === 'file' ? 'file' : undefined;
    const mimePrefix = typeFilter === 'image' ? 'image/' : typeFilter === 'video' ? 'video/' : typeFilter === 'audio' ? 'audio/' : undefined;
    const days = dateFilter === 'week' ? 7 : dateFilter === 'month' ? 30 : dateFilter === 'year' ? 365 : 0;
    let from: string | undefined;
    if (days) {
      const date = new Date();
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - days);
      from = date.toISOString();
    }
    const minSize = sizeFilter === 'medium' ? String(1024 ** 2) : sizeFilter === 'large' ? String(100 * 1024 ** 2 + 1) : undefined;
    const maxSize = sizeFilter === 'small' ? String(1024 ** 2 - 1) : sizeFilter === 'medium' ? String(100 * 1024 ** 2) : undefined;
    return { kind, mimePrefix, from, minSize, maxSize, active: Boolean(typeFilter || dateFilter || sizeFilter) };
  }, [typeFilter, dateFilter, sizeFilter]);
  const showListing = view === 'files' || view === 'gallery' || view === 'trash';
  const href = drivePath(view, folderId);
  const me = useQuery({
    queryKey: ['me'], queryFn: () => api('/auth/me'), staleTime: 0,
    refetchInterval: 60_000, refetchOnWindowFocus: 'always',
  });
  const expired = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (expired) {
      cache.clear();
      window.location.replace(href === '/drive' ? '/' : '/?' + new URLSearchParams({ next: href }));
    }
  }, [expired, href, cache]);
  const folderPath = useQuery({
    queryKey: ['folder-path', folderId],
    queryFn: () => gql<{ folderPath: Entry[] }>(folderPathQuery, { id: folderId }).then(data => data.folderPath),
    enabled: Boolean(me.data && folderId),
  });
  useEffect(() => {
    if (view !== 'files') return;
    if (!folderId) setLastFolderPath([]);
    else if (folderPath.data) setLastFolderPath(folderPath.data);
  }, [view, folderId, folderPath.data]);
  const path = view === 'files' ? (folderPath.data ?? []) : lastFolderPath;
  const parentId = view === 'files' ? (folderId ?? '') : (path.at(-1)?.id ?? '');
  const folderName = path.at(-1)?.name ?? t('drive.section.files');
  const folderReady = !folderId || Boolean(folderPath.data && !folderPath.isError);
  const entries = useQuery({
    queryKey: ['entries', view, parentId, filter, sort, typeFilter, dateFilter, sizeFilter, page],
    queryFn: () => gql<{ entries: Page }>(
      driveQuery,
      { view, parentId, search: filter, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE, sort, kind: filters.kind, mimePrefix: filters.mimePrefix, from: filters.from, minSize: filters.minSize, maxSize: filters.maxSize },
    ).then((data) => data.entries),
    placeholderData: keepPreviousData,
    enabled: Boolean(me.data && showListing && folderReady),
    refetchInterval: query => query.state.data?.items.some(isProcessing) ? 4500 : 60_000,
  });
  const quota = useQuery({ queryKey: ['quota'], queryFn: () => api<{ used: string; quota: string }>('/quota'), enabled: Boolean(me.data) });
  const activeShares = useQuery({
    queryKey: ['active-shares'],
    queryFn: () => api<{ items: ActiveShare[] }>('/shares/page?status=active&limit=100'),
    enabled: Boolean(me.data && view === 'files'),
  });
  const sharedIds = useMemo(() => new Set(activeShares.data?.items.map(item => item.entryId) ?? []), [activeShares.data]);
  const importJobs = useQuery({
    queryKey: ['imports'],
    queryFn: () => api<ImportJobToast[]>('/imports'),
    enabled: Boolean(me.data),
    refetchInterval: query => query.state.data?.some(item => ['queued', 'processing'].includes(item.state)) ? 4000 : false,
  });
  const activeImports = (importJobs.data ?? []).filter(item => ['queued', 'processing'].includes(item.state)).length;
  const [shareHours, setShareHours] = useState(24);
  const previewDetails = useQuery({
    queryKey: ['preview', preview?.id],
    queryFn: () => gql<{ entry: Entry }>(previewQuery, { id: preview!.id }).then((data) => data.entry),
    enabled: Boolean(preview), refetchInterval: query => query.state.data && isProcessing(query.state.data) ? 3500 : false,
  });
  const choosingFolder = Boolean(op && (['move', 'copy'].includes(op.name) || (op.name === 'restore' && !restoreOriginal)));
  const destination = movePath.at(-1)?.id ?? '';
  const destinations = useInfiniteQuery({
    queryKey: ['destinations', destination],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => gql<{ entries: Page }>(
      destinationQuery,
      { id: destination, cursor: pageParam },
    ).then((result) => result.entries),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(me.data && choosingFolder),
  });
  const destinationPages = destinations.data?.pages.length ?? 0;
  const destinationIndex = Math.min(folderPage, Math.max(destinationPages, 1));
  const destinationRows = destinations.data?.pages[destinationIndex - 1]?.items ?? [];

  useEffect(() => {
    setUndoRows([]); setTrashError('');
    setViewerId(undefined); setPreview(undefined); setOp(undefined); setInspectShareRow(undefined); setShare(undefined);
    setOperationError(''); setSuggested('');
  }, [view, folderId]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || !searchBox.current
        || document.querySelector('dialog[open]') || viewerId) return;
      event.preventDefault();
      searchBox.current.focus();
      searchBox.current.select();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [viewerId]);
  useEffect(() => { setPage(1); anchor.current = undefined; setSelected([]); }, [view, parentId, filter, sort, typeFilter, dateFilter, sizeFilter]);
  useEffect(() => { anchor.current = undefined; setSelected([]); }, [page]);
  useEffect(() => { setFolderPage(1); }, [destination]);
  useEffect(() => {
    if (!listing.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const items = Array.from(listing.current.querySelectorAll('.entries article'));
    const animation = animate(items, { opacity: [0, 1], translateY: [6, 0], duration: 240, delay: stagger(26), ease: 'outQuad' });
    return () => { animation.revert(); };
  }, [view, layout, parentId, page, entries.data]);
  useEffect(() => {
    if (!dialog.current) return;
    if (op || preview || inspectShareRow) {
      if (!dialog.current.open) dialog.current.showModal();
    } else if (dialog.current.open) dialog.current.close();
  }, [op, preview, inspectShareRow]);

  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ['audit'] });
    void cache.invalidateQueries({ queryKey: ['entries'] });
    void cache.invalidateQueries({ queryKey: ['quota'] });
    void cache.invalidateQueries({ queryKey: ['storage-overview'] });
    void cache.invalidateQueries({ queryKey: ['destinations'] });
    void cache.invalidateQueries({ queryKey: ['folder-path'] });
  };
  const transfers = useTransfers(refresh, t);
  const rows = entries.data?.items ?? [];
  const totalItems = entries.data?.totalCount;
  const totalPages = totalItems != null
    ? pageCount(totalItems, PAGE_SIZE)
    : Math.max(page + (entries.data?.nextCursor ? 1 : 0), 1);
  const pageIndex = Math.min(page, totalPages);
  const hasNext = pageIndex < totalPages || Boolean(entries.data?.nextCursor);
  const mediaItems = rows.filter(isViewableMedia);
  const viewerIndex = viewerId ? mediaItems.findIndex((item) => item.id === viewerId) : -1;
  const active = rows.filter((row) => selected.includes(row.id));
  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(row.id));
  const detail = previewDetails.data ?? preview;
  const busyMedia = detail && isProcessing(detail);
  const clearDialog = () => { setOp(undefined); setPreview(undefined); setInspectShareRow(undefined); setShare(undefined); setOperationError(''); setSuggested(''); };
  function openOp(name: Operation, rows: Entry[] = []) {
    setInspectShareRow(undefined);
    setMovePath(name === 'restore' ? [] : path);
    setRestoreOriginal(true);
    setSuggested('');
    setOperationError('');
    setNeedsPassword(false);
    setShareHours(24);
    setOp({ name, rows });
  }
  function goToPage(target: number) {
    if (target < 1 || target === pageIndex) return;
    setPage(Math.min(target, totalPages));
  }
  async function goToFolderPage(target: number) {
    if (target < 1 || target === destinationIndex) return;
    if (target <= destinationPages) { setFolderPage(target); return; }
    if (!destinations.hasNextPage || destinations.isFetchingNextPage) return;
    await destinations.fetchNextPage();
    setFolderPage(target);
  }

  function toggleRow(id: string, range: boolean) {
    const start = rows.findIndex(row => row.id === anchor.current);
    const end = rows.findIndex(row => row.id === id);
    if (range && start !== -1 && end !== -1) {
      const ids = rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(row => row.id);
      setSelected(previous => Array.from(new Set([...previous, ...ids])));
    } else {
      anchor.current = id;
      setSelected(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
    }
  }
  function openRow(row: Entry) {
    if (view === 'trash') return;
    if (isViewableMedia(row)) { setViewerId(row.id); return; }
    setPreview(row);
    setOperationError('');
  }
  function rowActions(row: Entry) {
    if (view === 'trash') return <>
      <button type="button" role="menuitem" className="row-menu-item" onClick={() => openOp('restore', [row])}>
        <RotateCcw size={16} /> {t('drive.op.restore')}
      </button>
      <button type="button" role="menuitem" className="row-menu-item danger-text" onClick={() => openOp('purge', [row])}>
        <Trash2 size={16} /> {t('drive.op.purge')}
      </button>
    </>;
    return <>
      {row.kind === 'folder'
        ? <Link role="menuitem" className="row-menu-item" href={drivePath('files', row.id)} prefetch={false}><Folder size={16} /> {t('drive.open')}</Link>
        : <button type="button" role="menuitem" className="row-menu-item" onClick={() => openRow(row)}><Eye size={16} /> {t('drive.open')}</button>}
      <button type="button" role="menuitem" className="row-menu-item" onClick={() => openOp('rename', [row])}>
        <Pencil size={16} /> {t('drive.op.rename')}
      </button>
      <button type="button" role="menuitem" className="row-menu-item" onClick={() => openOp('move', [row])}>
        <FolderInput size={16} /> {t('drive.op.move')}
      </button>
      <button type="button" role="menuitem" className="row-menu-item" onClick={() => openOp('copy', [row])}>
        <Copy size={16} /> {t('drive.op.copy')}
      </button>
      <button type="button" role="menuitem" className="row-menu-item" onClick={() => openOp('share', [row])}>
        <Link2 size={16} /> {t('drive.op.share')}
      </button>
      {row.kind === 'file'
        ? <a role="menuitem" className="row-menu-item" href={content(row.id)}><Download size={16} /> {t('drive.download')}</a>
        : <a role="menuitem" className="row-menu-item" href={'/api/v1/entries/' + row.id + '/archive'}><Download size={16} /> {t('drive.downloadFolder')}</a>}
      {row.kind === 'folder' && <>
        <button type="button" role="menuitem" className="row-menu-item" onClick={() => chooseIcon(row.id)}>
          <ImageIcon size={16} /> {t('drive.setIcon')}
        </button>
        {row.hasIcon && <button type="button" role="menuitem" className="row-menu-item" onClick={() => void removeIcon(row.id)}>
          <ImageOff size={16} /> {t('drive.removeIcon')}
        </button>}
      </>}
      <button type="button" role="menuitem" className="row-menu-item danger-text" disabled={changingTrash} onClick={() => void trashRows([row])}>
        <Trash2 size={16} /> {t('drive.moveToTrash')}
      </button>
    </>;
  }

  async function applyBatch(action: 'move' | 'copy' | 'purge' | 'restore' | 'trash', targets: Entry[], parentId?: string) {
    const { items } = await api<{ items: { id: string; status: number }[] }>('/entries/batch', 'POST', {
      action, ids: targets.map(row => row.id), parentId, confirmed: action === 'purge',
    });
    const done = new Set(items.filter(item => item.status >= 200 && item.status < 300).map(item => item.id));
    const failed = targets.filter(row => !done.has(row.id));
    const error = failed.length ? t('drive.batchFailed', { count: failed.length, names: failed.map(row => row.name).join(', ') }) : '';
    return { completed: targets.filter(row => done.has(row.id)), failed, error };
  }

  async function perform(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!op) return;
    const input = new FormData(event.currentTarget);
    const name = String(input.get('name') ?? '');
    setBusy(true);
    setOperationError('');
    setSuggested('');
    try {
      if (op.name === 'purge' && needsPassword) {
        event.currentTarget.reset();
        await api('/auth/reauth', 'POST', { currentPassword: input.get('currentPassword') });
        setNeedsPassword(false);
      }
      if (op.name === 'folder') {
        const created = await api<Entry>('/folders', 'POST', { name, parentId });
        const icon = input.get('icon');
        if (icon instanceof File && icon.size) await api('/entries/' + created.id + '/icon', 'POST', icon);
      } else if (op.name === 'note') {
        const trimmed = name.trim();
        const fileName = trimmed.includes('.') ? trimmed : `${trimmed}.md`;
        const file = new File([String(input.get('content') ?? '')], fileName, { type: 'text/markdown' });
        transfers.add([file], parentId);
        clearDialog();
        return;
      }
      else if (op.name === 'share') {
        setShare(await api<{ id: string; code: string; path: string; qr?: string }>('/shares', 'POST', {
          entryId: op.rows[0].id, hours: Number(input.get('hours')), uses: Number(input.get('uses')),
          allowDownload: input.get('downloads') === 'on',
          maxDownloads: input.get('maxDownloads') ? Number(input.get('maxDownloads')) : undefined,
        }));
        void cache.invalidateQueries({ queryKey: ['links'] });
        void cache.invalidateQueries({ queryKey: ['active-shares'] });
        return;
      } else if (op.rows.length > 1 && op.name !== 'rename') {
        const { failed, error } = await applyBatch(op.name, op.rows, choosingFolder ? destination : undefined);
        if (failed.length) {
          setOp({ ...op, rows: failed });
          setSelected(failed.map(row => row.id));
          setOperationError(error);
          return;
        }
      } else {
        for (const row of op.rows) {
          const path = '/entries/' + row.id;
          if (op.name === 'purge') await api(path + '/purge', 'POST', { confirmed: true });
          else {
            const data = {
              ...(name.trim() ? { name } : {}),
              ...(choosingFolder ? { parentId: destination } : {}),
              ...(input.get('overwrite') === 'on' ? { overwrite: true } : {}),
            };
            if (op.name === 'rename' || op.name === 'move') await api(path, 'PATCH', data);
            else await api(path + '/' + op.name, 'POST', data);
          }
        }
      }
      clearDialog(); setSelected([]);
      sileo.success({ title: op.name === 'purge' ? t('drive.queuedDelete') : t('drive.changesSaved') });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'auth.confirmRequired') setNeedsPassword(true);
      setOperationError(message(error));
      if (error instanceof ApiError) setSuggested(error.suggestedName ?? '');
    } finally { setBusy(false); refresh(); }
  }

  function chooseIcon(id: string) { setIconTarget(id); iconPicker.current?.click(); }
  async function uploadIcon(files: FileList | null) {
    const file = files?.[0];
    const target = iconTarget;
    if (!file || !target) return;
    setIconTarget(undefined);
    try {
      await api('/entries/' + target + '/icon', 'POST', file);
      sileo.success({ title: t('drive.iconSaved') });
      void cache.invalidateQueries({ queryKey: ['entries'] });
    } catch (error) { sileo.error({ title: message(error) }); }
  }
  async function removeIcon(id: string) {
    try {
      await api('/entries/' + id + '/icon', 'DELETE');
      sileo.success({ title: t('drive.iconRemoved') });
      void cache.invalidateQueries({ queryKey: ['entries'] });
    } catch (error) { sileo.error({ title: message(error) }); }
  }

  async function sendShare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!share) return;
    const to = String(new FormData(event.currentTarget).get('email') ?? '');
    setSending(true);
    try {
      await api('/shares/' + share.id + '/send', 'POST', { to, code: share.code });
      sileo.success({ title: t('drive.shareEmailSent') });
    } catch (error) { sileo.error({ title: message(error) }); }
    finally { setSending(false); }
  }

  async function trashRows(targets: Entry[]) {
    if (!targets.length || changingTrash) return;
    const moved: Entry[] = [];
    setChangingTrash(true);
    setTrashError('');
    try {
      if (targets.length > 1) {
        const { completed, error } = await applyBatch('trash', targets);
        moved.push(...completed);
        setTrashError(error);
      } else {
        await api('/entries/' + targets[0].id, 'DELETE');
        moved.push(targets[0]);
      }
    } catch (error) { setTrashError(message(error)); }
    finally {
      setSelected(ids => ids.filter(id => !moved.some(row => row.id === id)));
      setUndoRows(moved.reverse());
      setChangingTrash(false);
      refresh();
    }
  }
  async function undoTrash() {
    let pending = [...undoRows];
    setChangingTrash(true);
    setTrashError('');
    try {
      if (pending.length > 1) {
        const { failed, error } = await applyBatch('restore', pending);
        pending = failed;
        if (error) { setTrashError(error); return; }
      } else if (pending.length) {
        await api('/entries/' + pending[0].id + '/restore', 'POST', {});
        pending.shift();
      }
      sileo.success({ title: t('drive.changesSaved') });
    } catch (error) { setTrashError(message(error)); }
    finally {
      setUndoRows(pending);
      setChangingTrash(false);
      refresh();
    }
  }
  function trash() { return trashRows(active); }

  function draggedEntryIds(event: DragEvent<HTMLElement>) {
    const raw = event.dataTransfer.getData('application/x-nuvex-entry');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((id): id is string => typeof id === 'string');
      } catch {
        return [raw];
      }
    }
    return draggingIds;
  }
  async function moveDroppedEntries(ids: string[], targetParentId: string) {
    const filtered = ids.filter(id => id && id !== targetParentId);
    if (!filtered.length) return;
    try {
      if (filtered.length === 1) await api('/entries/' + filtered[0], 'PATCH', { parentId: targetParentId });
      else await api('/entries/batch', 'POST', { action: 'move', ids: filtered, parentId: targetParentId });
      setSelected([]);
      sileo.success({ title: t('drive.moved') });
      refresh();
    } catch (error) { sileo.error({ title: message(error) }); }
  }
  function startRowDrag(event: DragEvent<HTMLElement>, row: Entry) {
    if (view === 'trash') return;
    const ids = selected.includes(row.id) ? selected : [row.id];
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-nuvex-entry', JSON.stringify(ids));
    setDraggingIds(ids);
  }
  function endRowDrag() {
    setDraggingIds([]);
    setDropFolderId(undefined);
  }
  function overTarget(event: DragEvent<HTMLElement>, targetKey: string, allowFiles = true) {
    if (view === 'trash') return;
    const hasFiles = allowFiles && event.dataTransfer.types.includes('Files');
    const hasEntries = draggingIds.length > 0 && !draggingIds.includes(targetKey);
    if (!hasFiles && !hasEntries) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = hasFiles ? 'copy' : 'move';
    if (hasFiles && fileDragActive) setFileDragActive(false);
    if (dropFolderId !== targetKey) setDropFolderId(targetKey);
  }
  function overFolder(event: DragEvent<HTMLElement>, row: Entry) {
    if (row.kind !== 'folder') return;
    overTarget(event, row.id, true);
  }
  function leaveFolder(_event: DragEvent<HTMLElement>, targetKey: string) {
    if (dropFolderId === targetKey) setDropFolderId(undefined);
  }
  async function dropOnTarget(event: DragEvent<HTMLElement>, targetParentId: string, allowFiles = true) {
    if (view === 'trash') return;
    event.preventDefault();
    event.stopPropagation();
    setFileDragActive(false);
    setDropFolderId(undefined);
    if (allowFiles && event.dataTransfer.types.includes('Files')) {
      setDraggingIds([]);
      const files = await collectDroppedFiles(event.dataTransfer);
      if (files.length) transfers.add(files, targetParentId);
      return;
    }
    const ids = draggedEntryIds(event);
    setDraggingIds([]);
    await moveDroppedEntries(ids, targetParentId);
  }
  async function dropOnFolder(event: DragEvent<HTMLElement>, folder: Entry) {
    if (folder.kind !== 'folder') return;
    await dropOnTarget(event, folder.id, true);
  }
  async function dropOnTrash(event: DragEvent<HTMLElement>) {
    if (view === 'trash' || !draggingIds.length) return;
    event.preventDefault();
    event.stopPropagation();
    const ids = draggedEntryIds(event);
    setDraggingIds([]);
    setDropFolderId(undefined);
    const targets = rows.filter(row => ids.includes(row.id));
    if (targets.length) await trashRows(targets);
  }
  function workspaceDragOver(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (view !== 'trash' && folderReady && !fileDragActive) setFileDragActive(true);
  }
  function workspaceDragLeave(event: DragEvent<HTMLElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setFileDragActive(false);
  }
  function workspaceDrop(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setFileDragActive(false);
    if (view === 'trash' || !folderReady) return;
    void collectDroppedFiles(event.dataTransfer).then((files) => {
      if (files.length) transfers.add(files, parentId);
    });
  }

  useEffect(() => {
    if (!showListing || !folderReady || !rows.length) return;
    function onListingKey(event: KeyboardEvent) {
      if (document.querySelector('dialog[open]') || viewerId) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"], [role="menu"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setSelected(rows.map(row => row.id));
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const currentIdx = active.length ? rows.findIndex(row => row.id === active[active.length - 1].id) : -1;
        const nextIdx = currentIdx < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, currentIdx + delta));
        const nextRow = rows[nextIdx];
        if (nextRow) { anchor.current = nextRow.id; setSelected([nextRow.id]); }
        return;
      }
      if (event.key === 'F2' && view !== 'trash' && active.length === 1) {
        event.preventDefault();
        openOp('rename', active);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && view !== 'trash' && active.length > 0 && !changingTrash) {
        event.preventDefault();
        void trash();
        return;
      }
      if (event.key === 'Enter' && active.length === 1 && !target?.closest('a, button')) {
        const [item] = active;
        if (item.kind === 'folder' && view !== 'trash') {
          event.preventDefault();
          router.push(drivePath('files', item.id));
        } else if (view !== 'trash') {
          event.preventDefault();
          openRow(item);
        }
      }
    }
    window.addEventListener('keydown', onListingKey);
    return () => window.removeEventListener('keydown', onListingKey);
  }, [active, changingTrash, folderReady, router, rows, showListing, view, viewerId]);

  function startMarquee(event: React.MouseEvent<HTMLElement>) {
    if (event.button !== 0 || !showListing || !folderReady || !rows.length || document.querySelector('dialog[open]') || viewerId) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('.entries article, a, button, input, select, textarea, label, .selection, .listing-tools, .gallery-types, .pagination, .topbar, .sidebar, .row-menu')) return;
    marquee.current = {
      startX: event.clientX,
      startY: event.clientY,
      additive: event.shiftKey || event.ctrlKey || event.metaKey,
      base: selected,
      moved: false,
    };
  }

  useEffect(() => {
    function onMove(event: MouseEvent) {
      const state = marquee.current;
      if (!state) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      if (!state.moved && Math.hypot(dx, dy) <= 6) return;
      if (!state.moved) {
        state.moved = true;
        document.body.classList.add('is-marquee-selecting');
      }
      const left = Math.min(state.startX, event.clientX);
      const top = Math.min(state.startY, event.clientY);
      const right = Math.max(state.startX, event.clientX);
      const bottom = Math.max(state.startY, event.clientY);
      setSelectionBox({ left, top, width: right - left, height: bottom - top });
      const cards = listing.current?.querySelectorAll<HTMLElement>('.entries article[data-entry-id]') ?? [];
      const hits: string[] = [];
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom) {
          const id = card.dataset.entryId;
          if (id) hits.push(id);
        }
      }
      setSelected(state.additive ? Array.from(new Set([...state.base, ...hits])) : hits);
    }
    function onUp() {
      if (!marquee.current) return;
      marquee.current = undefined;
      setSelectionBox(undefined);
      document.body.classList.remove('is-marquee-selecting');
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.classList.remove('is-marquee-selecting');
    };
  }, []);

  if (expired || !me.data) return <main className="session-check"><Brand /><p role={me.error ? 'alert' : 'status'}>{me.error ? message(me.error) : t('drive.opening')}</p></main>;

  const filterControls = <>
    {!gallery && <select aria-label={t('drive.filterTypeAria')} value={typeFilter} onChange={(event) => { updateOptions({ type: event.target.value }); }}>
      <option value="">{t('drive.filterTypeAll')}</option>
      <option value="folder">{t('drive.folder')}</option>
      <option value="file">{t('drive.filterFile')}</option>
      <option value="image">{t('drive.filterImage')}</option>
      <option value="video">{t('drive.filterVideo')}</option>
      <option value="audio">{t('drive.filterAudio')}</option>
    </select>}
    <select aria-label={t('drive.filterDateAria')} value={dateFilter} onChange={(event) => { updateOptions({ date: event.target.value }); }}>
      <option value="">{t('drive.filterDateAny')}</option>
      <option value="week">{t('drive.filterDateWeek')}</option>
      <option value="month">{t('drive.filterDateMonth')}</option>
      <option value="year">{t('drive.filterDateYear')}</option>
    </select>
    <select aria-label={t('drive.filterSizeAria')} value={sizeFilter} onChange={(event) => { updateOptions({ size: event.target.value }); }}>
      <option value="">{t('drive.filterSizeAny')}</option>
      <option value="small">{t('drive.filterSizeSmall')}</option>
      <option value="medium">{t('drive.filterSizeMedium')}</option>
      <option value="large">{t('drive.filterSizeLarge')}</option>
    </select>
    {filters.active && <button type="button" className="text-button" onClick={() => { updateOptions({ type: '', date: '', size: '' }); }}>{t('drive.filterClear')}</button>}
    <select aria-label={t('drive.sortAria')} value={sort} onChange={(event) => updateOptions({ sort: event.target.value })}>
      <option value="name">{t('drive.sortName')}</option><option value="recent">{t('drive.sortRecent')}</option><option value="size">{t('drive.sortSize')}</option>
    </select>
  </>;

  return <main className={'drive' + (sidebarOpen ? '' : ' sidebar-collapsed')}>
    <aside className="sidebar">
      <Link href={drivePath('files')} className="brand-button"><Brand /></Link>
      <nav aria-label="Drive">
        {sections.map(({ id, key, icon: Icon }) => {
          const dropKey = id === 'files' ? 'nav-files' : id === 'trash' ? 'nav-trash' : '';
          const classes = [view === id ? 'nav-active' : '', dropKey && dropFolderId === dropKey ? 'row-drop' : ''].filter(Boolean).join(' ');
          return <Link key={id} href={drivePath(id, lastFolderPath.at(-1)?.id)}
            className={classes} aria-current={view === id ? 'page' : undefined}
            onDragOver={dropKey ? (event) => overTarget(event, dropKey, id === 'files') : undefined}
            onDragLeave={dropKey ? (event) => leaveFolder(event, dropKey) : undefined}
            onDrop={id === 'files' ? (event) => void dropOnTarget(event, '', true) : id === 'trash' ? (event) => void dropOnTrash(event) : undefined}>
            <Icon size={17} /> <span>{t(key)}</span>
          </Link>;
        })}
      </nav>
      <div className="sidebar-bottom">
        <div className="storage"><HardDrive size={15} /> <span>{t('drive.storage')}</span>
          <progress aria-label={t('drive.quotaAria')} value={Number(quota.data?.used ?? 0)} max={Number(quota.data?.quota ?? 1)} />
          <small>{quota.isPending ? <Skeleton width={110} height={10} /> : t('drive.quotaUsed', { used: formatBytes(quota.data?.used ?? 0, locale), quota: formatBytes(quota.data?.quota ?? 0, locale) })}</small>
        </div>
        <button className="text-button" onClick={async () => {
          try { await api('/auth/logout', 'POST'); cache.clear(); router.replace('/'); }
          catch (error) { sileo.error({ title: message(error) }); }
        }}><LogOut size={16} /> {t('drive.logout')}</button>
      </div>
    </aside>
    <section className="workspace" onMouseDown={startMarquee} onDragOver={workspaceDragOver} onDragLeave={workspaceDragLeave} onDrop={workspaceDrop}>
      {selectionBox && <div className="selection-box" aria-hidden="true" style={selectionBox} />}
      {fileDragActive && view !== 'trash' && <div className="drop-overlay" aria-hidden="true"><ArrowUpFromLine size={26} /><span>{t('drive.dropToUpload')}</span></div>}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <button className="icon-button" aria-label={t('drive.toggleSidebar')} title={t('drive.toggleSidebar')} onClick={toggleSidebar}>
              {sidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
            </button>
            <nav className="breadcrumbs" aria-label={t('drive.location')}>
              <Link href={drivePath('files')}>Drive</Link>
              <ChevronRight size={14} aria-hidden="true" />
              {folderId && folderReady ? <Link href={drivePath('files')}>{t(sections.find((item) => item.id === view)?.key ?? '')}</Link>
                : <span aria-current="page">{t(sections.find((item) => item.id === view)?.key ?? '')}</span>}
              {view === 'files' && folderId && folderReady && path.map((folder, index) => (
                index < path.length - 1
                  ? <Fragment key={folder.id}><ChevronRight size={14} aria-hidden="true" /><Link href={drivePath('files', folder.id)}>{folder.name}</Link></Fragment>
                  : <Fragment key={folder.id}><ChevronRight size={14} aria-hidden="true" /><span aria-current="page">{folder.name}</span></Fragment>
              ))}
            </nav>
          </div>
          <div className="topbar-tools">
            {showListing && <label className="search"><Search size={17} /><input ref={searchBox} type="search" maxLength={200} aria-keyshortcuts="Control+k Meta+k" aria-label={t('drive.searchAria')} placeholder={t('drive.searchPlaceholder')} value={search} onChange={(event) => { changeSearch(event.target.value); setSelected([]); }} /><kbd suppressHydrationWarning>{typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent) ? '⌘ K' : 'Ctrl K'}</kbd></label>}
            {view === 'files' && <SearchAssistant apply={applyFilters} />}
            <TransferSummary transfers={transfers.transfers} open={() => router.push(drivePath('transfers'))}
              activeImports={activeImports} openImports={() => router.push(drivePath('imports'))} />
          </div>
        </div>
      </header>
      <div className="workspace-body">
        <header className="workspace-heading">
          <div>
            {folderId && folderReady && <nav className="folder-trail" aria-label={t('drive.location')}>
              <Link href={drivePath('files')}
                className={dropFolderId === 'trail-root' ? 'row-drop' : undefined}
                onDragOver={(event) => overTarget(event, 'trail-root', true)}
                onDragLeave={(event) => leaveFolder(event, 'trail-root')}
                onDrop={(event) => void dropOnTarget(event, '', true)}><ArrowLeft size={16} />{t('drive.section.files')}</Link>
              {path.slice(0, -1).map(folder => <Link key={folder.id} href={drivePath('files', folder.id)}
                className={dropFolderId === folder.id ? 'row-drop' : undefined}
                onDragOver={(event) => overTarget(event, folder.id, true)}
                onDragLeave={(event) => leaveFolder(event, folder.id)}
                onDrop={(event) => void dropOnTarget(event, folder.id, true)}>
                <ChevronRight size={14} /><span>{folder.name}</span>
              </Link>)}
            </nav>}
            <h1>{folderId
              ? (folderReady ? folderName : t(folderPath.isError ? 'drive.folderUnavailable' : 'drive.folderOpening'))
              : t(sections.find((item) => item.id === view)?.key ?? '')}</h1>
          </div>
          <div className="actions">
            {view === 'files' && folderReady && <>
              <button className="secondary" onClick={() => openOp('note')}><FilePlus2 size={17} /> {t('drive.op.note')}</button>
              <button className="secondary" onClick={() => openOp('folder')}><FolderPlus size={17} /> {t('drive.op.folder')}</button>
              <button className="secondary" onClick={() => folderPicker.current?.click()}><FolderUp size={17} /> {t('drive.uploadFolder')}</button>
              <button className="primary" onClick={() => picker.current?.click()}><ArrowUpFromLine size={17} /> {t('drive.uploadFiles')}</button>
            </>}
          </div>
        </header>
        <input ref={picker} type="file" hidden multiple onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
          transfers.add(files, parentId);
        }} />
        <input ref={(element) => { folderPicker.current = element; element?.setAttribute('webkitdirectory', ''); }} type="file" hidden multiple onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
          transfers.add(files, parentId);
        }} />
        <input ref={iconPicker} type="file" accept="image/*" hidden onChange={(event) => {
          const files = event.currentTarget.files; event.currentTarget.value = '';
          void uploadIcon(files);
        }} />
        {folderId && folderPath.isError && <div className="panel stack">
          <p className="error" role="alert">{message(folderPath.error)}</p>
          <Link className="secondary" href={drivePath('files')}>{t('drive.section.files')}</Link>
        </div>}
        {showListing && folderReady && <div ref={listing}>
          {view === 'files' && <div className="gallery-types" role="group" aria-label={t('drive.filterTypeAria')}>
            {(['', 'folder', 'file'] as const).map(type => <button type="button" key={type} aria-pressed={typeFilter === type}
              onClick={() => updateOptions({ type })}>
              {type === 'folder' ? <Folder size={16} /> : type === 'file' ? <FilePlus2 size={16} /> : <Images size={16} />}
              {t(type === 'folder' ? 'drive.folder' : type === 'file' ? 'drive.filterFile' : 'drive.filterTypeAll')}
            </button>)}
          </div>}
          {gallery && <div className="gallery-types" role="group" aria-label={t('drive.filterTypeAria')}>
            {(['', 'image', 'video'] as const).map(type => <button type="button" key={type} aria-pressed={typeFilter === type}
              onClick={() => updateOptions({ type })}>
              {type === 'image' ? <ImageIcon size={16} /> : type === 'video' ? <Film size={16} /> : <Images size={16} />}
              {t(type === 'image' ? 'listing.images' : type === 'video' ? 'listing.videos' : 'drive.filterTypeAll')}
            </button>)}
          </div>}
          <div className="listing-tools">
            <span>{active.length ? t(active.length === 1 ? 'drive.selectedOne' : 'drive.selectedOther', { count: active.length }) : filter ? t('drive.resultsFor', { query: filter }) : t('listing.onPage', { count: rows.length })}</span>
            <div className="actions">
              {compact ? <>
                <button type="button" aria-haspopup="dialog" className="secondary" onClick={() => sheet.current?.showModal()}>
                  <SlidersHorizontal size={16} /> {t('drive.filters')}{filterCount > 0 && <strong> ({filterCount})</strong>}
                </button>
                <dialog ref={sheet} className="filter-sheet" aria-labelledby="filter-title">
                  <div className="dialog-inner stack">
                    <h2 id="filter-title">{t('drive.filtersAndSort')}</h2>
                    <button className="icon-button dialog-close" aria-label={t('drive.close')} onClick={() => sheet.current?.close()}><X size={18} /></button>
                    {filterControls}
                    <button className="primary" onClick={() => sheet.current?.close()}>{t('drive.showResults')}</button>
                  </div>
                </dialog>
              </> : filterControls}
              <div className="view-toggle">
                <button className="icon-button" aria-label={t('drive.viewList')} aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={17} /></button>
                <button className="icon-button" aria-label={t('drive.viewGrid')} aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><Grid2X2 size={16} /></button>
              </div>
            </div>
          </div>
          {active.length > 0 && <div className="selection actions">
            <button type="button" className="icon-button" aria-label={t('drive.clearSelection')} title={t('drive.clearSelection')}
              onClick={() => { anchor.current = undefined; setSelected([]); }}><X size={17} /></button>
            {!allSelected && <button type="button" className="icon-button" aria-label={t('drive.selectAll')} title={t('drive.selectAll')}
              onClick={() => setSelected(rows.map((row) => row.id))}><ListChecks size={17} /></button>}
            {(view === 'trash' ? ['restore', 'purge'] as const : ['rename', 'move', 'copy', 'share'] as const).map((action) => {
              if (['rename', 'share'].includes(action) && active.length !== 1) return null;
              const Icon = operationIcons[action];
              const label = t(operationKeys[action]);
              const labeled = ['move', 'share', 'restore', 'purge'].includes(action);
              return <button type="button" key={action}
                className={action === 'purge' ? 'secondary danger selection-chip' : labeled ? 'secondary selection-chip' : 'icon-button'}
                aria-label={label} title={label} onClick={() => openOp(action, active)}>
                <Icon size={17} />{labeled && <span>{label}</span>}
              </button>;
            })}
            {view !== 'trash' && <button type="button" className="secondary selection-chip" aria-label={t('drive.moveToTrash')} title={t('drive.moveToTrash')}
              disabled={changingTrash} onClick={() => void trash()}><Trash2 size={17} /><span>{t('drive.moveToTrash')}</span></button>}
            {view !== 'trash' && active.length === 1 && active[0].kind === 'file' && <a className="secondary selection-chip" href={content(active[0].id)}
              aria-label={t('drive.download')} title={t('drive.download')}><Download size={17} /><span>{t('drive.download')}</span></a>}
            {view !== 'trash' && active.length === 1 && active[0].kind === 'folder' && <a className="secondary selection-chip"
              href={'/api/v1/entries/' + active[0].id + '/archive'} aria-label={t('drive.downloadFolder')} title={t('drive.downloadFolder')}><Download size={17} /><span>{t('drive.downloadFolder')}</span></a>}
            {view !== 'trash' && active.length === 1 && active[0].kind === 'folder' && <>
              <button type="button" className="icon-button" aria-label={t('drive.setIcon')} title={t('drive.setIcon')}
                onClick={() => chooseIcon(active[0].id)}><ImageIcon size={17} /></button>
              {active[0].hasIcon && <button type="button" className="icon-button" aria-label={t('drive.removeIcon')} title={t('drive.removeIcon')}
                onClick={() => void removeIcon(active[0].id)}><ImageOff size={17} /></button>}
            </>}
          </div>}
          {(undoRows.length > 0 || trashError) && <div className="trash-notice actions">
            {undoRows.length > 0 && <>
              <span role="status">{t('drive.trashed')} · {undoRows.length}</span>
              <button className="text-button" disabled={changingTrash} onClick={() => void undoTrash()}>
                <RotateCcw size={16} />{t('drive.undo')}
              </button>
            </>}
            <button className="icon-button" disabled={changingTrash} aria-label={t('drive.close')}
              onClick={() => { setUndoRows([]); setTrashError(''); }}><X size={16} /></button>
            {trashError && <p role="alert" className="error">{trashError}</p>}
          </div>}
          {entries.error && <p className="error" role="alert">{message(entries.error)}</p>}
          {entries.isPending && <div className="skeleton-list" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <div className="skeleton-row" key={index}>
                <Skeleton width={36} height={36} rounded={7} />
                <span className="skeleton-lines"><Skeleton width="38%" /><Skeleton width="22%" height={10} /></span>
              </div>
            ))}
          </div>}
          {entries.isSuccess && !rows.length && <div className="empty">
            <div className="empty-icon">{view === 'trash' ? <Trash2 /> : view === 'gallery' ? <Images /> : <Folder />}</div>
            <h2>{filter || filters.active ? t('drive.emptyNoResults') : view === 'trash' ? t('drive.emptyTrash') : view === 'gallery' ? t('drive.emptyGallery') : t('drive.emptyFolder')}</h2>
            {view === 'files' && !filter && !filters.active && <p>{t('drive.emptyHint')}</p>}
          </div>}
          {rows.length > 0 && <div className={'entries ' + layout + '-view' + (gallery ? ' gallery-entries' : '')}>
            {layout === 'list' && <div className="list-columns">
              {(['name', 'size', 'recent'] as const).map(column => <button key={column} type="button"
                aria-pressed={sort === column} onClick={() => updateOptions({ sort: column })}>
                {t(column === 'recent' ? 'listing.modified' : column === 'size' ? 'drive.sortSize' : 'drive.sortName')}
                {sort === column && <span aria-hidden="true">{column === 'name' ? '↑' : '↓'}</span>}
              </button>)}
            </div>}
            {rows.map((row, index) => {
              const group = gallery && sort === 'recent' && layout === 'grid' ? month.format(new Date(row.updatedAt)) : '';
              const showGroup = group && (!index || month.format(new Date(rows[index - 1].updatedAt)) !== group);
              const label = <>
                <FileVisual row={row} />
                {gallery && row.mime.startsWith('video/') && <span className="gallery-video"><Film size={15} />{t('drive.filterVideo')}</span>}
                <span><strong title={row.name}>{row.name}{sharedIds.has(row.id) && <button type="button" className="entry-shared" title={t('drive.sharedBadge')} aria-label={t('drive.sharedBadge')} onClick={(event) => { event.preventDefault(); event.stopPropagation(); setInspectShareRow(row); }}><Link2 size={13} aria-hidden="true" /></button>}</strong><small><span className="entry-meta">{row.kind === 'folder' ? t('drive.folder') : formatBytes(row.size, locale)}</span>{row.mediaStatus === 'failed' ? ' · ' + t('drive.mediaFailed') : isProcessing(row) ? ' · ' + t('drive.processing') : ''}</small></span>
              </>;
              return <Fragment key={row.id}>
              {showGroup && <h2 className="gallery-month">{group}</h2>}
              <article
                data-entry-id={row.id}
                className={[selected.includes(row.id) ? 'row-selected' : '', draggingIds.includes(row.id) ? 'row-dragging' : '', dropFolderId === row.id ? 'row-drop' : ''].filter(Boolean).join(' ')}
                draggable={view !== 'trash'}
                onClickCapture={event => {
                  if ((event.shiftKey || event.ctrlKey || event.metaKey) && event.target instanceof Element && event.target.closest('.entry-button')) {
                    event.preventDefault();
                    event.stopPropagation();
                    toggleRow(row.id, event.shiftKey);
                  }
                }}
                onDragStart={(event) => startRowDrag(event, row)}
                onDragEnd={endRowDrag}
                onDragOver={(event) => overFolder(event, row)}
                onDragLeave={(event) => leaveFolder(event, row.id)}
                onDrop={(event) => void dropOnFolder(event, row)}>
                <input type="checkbox" aria-label={t('drive.selectAria', { name: row.name })} checked={selected.includes(row.id)}
                  onChange={event => toggleRow(row.id, event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey)} />
                {row.kind === 'folder' && view !== 'trash'
                  ? <Link className="entry-button" draggable={false} href={drivePath('files', row.id)} prefetch={false}>{label}</Link>
                  : <button className="entry-button" onClick={() => openRow(row)} disabled={view === 'trash'}>{label}</button>}
                {row.location != null && (view === 'files' || gallery) && <Link className="result-location"
                  href={drivePath('files', row.parentId)} prefetch={false} title={row.location || t('drive.section.files')}>
                  <Folder size={14} aria-hidden="true" /><span>{row.location || t('drive.section.files')}</span>
                </Link>}
                {layout === 'list' && view !== 'trash' && <div className="row-quick-actions">
                  <a className="icon-button" href={row.kind === 'file' ? content(row.id) : '/api/v1/entries/' + row.id + '/archive'}
                    aria-label={`${t(row.kind === 'file' ? 'drive.download' : 'drive.downloadFolder')}: ${row.name}`}
                    title={t(row.kind === 'file' ? 'drive.download' : 'drive.downloadFolder')}><Download size={15} /></a>
                  <button type="button" className="icon-button" aria-label={`${t('drive.op.share')}: ${row.name}`} title={t('drive.op.share')}
                    onClick={() => openOp('share', [row])}><Link2 size={15} /></button>
                  <button type="button" className="icon-button" aria-label={`${t('drive.op.rename')}: ${row.name}`} title={t('drive.op.rename')}
                    onClick={() => openOp('rename', [row])}><Pencil size={15} /></button>
                </div>}
                {layout === 'list' && <span className="entry-size">{row.kind === 'folder' ? '—' : formatBytes(row.size, locale)}</span>}
                <time dateTime={row.updatedAt}>{new Date(row.updatedAt).toLocaleDateString(locale)}</time>
                <RowMenu label={t('drive.rowActions')}>{rowActions(row)}</RowMenu>
              </article></Fragment>;
            })}
          </div>}
          <Pagination page={pageIndex} pages={totalPages} hasNext={hasNext}
            busy={entries.isFetching} onSelect={(target) => goToPage(target)} />
        </div>}
        {view === 'transfers' && <div className="panel-column"><Transfers transfers={transfers.transfers} cancel={transfers.cancel} pause={transfers.pause} retry={transfers.retry} skip={transfers.skip} /><WorkerMetrics /></div>}
        {view === 'imports' && <div className="panel-column"><Imports parentId={parentId} folderName={folderName} /></div>}
        {view === 'links' && <div className="panel-column"><LinkPanel /></div>}
        {view === 'storage' && <StoragePanel openTrash={() => router.push(drivePath('trash'))} />}
        {view === 'settings' && <Settings />}
      </div>
    </section>
    <dialog ref={dialog} onCancel={(event) => { if (busy) event.preventDefault(); else clearDialog(); }} onClose={clearDialog} aria-labelledby="dialog-title">
      <div className="dialog-inner">
        <button className="icon-button dialog-close" aria-label={t('drive.close')} disabled={busy} onClick={clearDialog}><X size={20} /></button>
        {op && <><h2 id="dialog-title">{t(operationKeys[op.name])}</h2>
          {share ? <div className="stack">
            <label htmlFor="share-link">{t('drive.shareLink')}</label><input id="share-link" readOnly value={location.origin + share.path} />
            <label htmlFor="share-code">{t('drive.shareCode')}</label><input id="share-code" readOnly value={share.code} />
            <button type="button" className="secondary" onClick={async () => {
              try {
                await navigator.clipboard.writeText(`${location.origin}${share.path}\n${t('drive.shareCode')}: ${share.code}`);
                sileo.success({ title: t('drive.shareCopied') });
              } catch { /* Clipboard may be unavailable outside secure context. */ }
            }}><Copy size={16} /> {t('drive.shareCopyAll')}</button>
            <p>{t('drive.shareHint')}</p>
            {share.qr && <img className="share-qr" src={share.qr} alt={t('drive.shareQrAlt')} width={160} height={160} />}
            <form className="settings-form" onSubmit={sendShare}>
              <label htmlFor="share-email">{t('drive.shareEmailLabel')}</label>
              <input id="share-email" name="email" type="email" required maxLength={200} autoComplete="off" />
              <button className="secondary" disabled={sending}>{t('drive.shareEmailSend')}</button>
            </form>
          </div> : <form className="stack" onSubmit={perform}>
            {(op.name === 'folder' || op.name === 'note' || op.name === 'rename' || ((choosingFolder || op.name === 'restore') && op.rows.length === 1)) &&
              <><label htmlFor="operation-name">{t('drive.name')}</label><input id="operation-name" key={suggested || op.name} name="name" defaultValue={suggested || op.rows[0]?.name || (op.name === 'note' ? 'nota.md' : '')} required maxLength={200} /></>}
            {op.name === 'note' && <>
              <label htmlFor="note-content">{t('drive.noteContent')}</label>
              <textarea id="note-content" name="content" rows={8} maxLength={500000} required placeholder={t('drive.notePlaceholder')} />
            </>}
            {op.name === 'folder' && <>
              <label htmlFor="folder-icon">{t('drive.folderIcon')}</label>
              <input id="folder-icon" name="icon" type="file" accept="image/*" />
            </>}
            {op.name === 'restore' && <label><input type="checkbox" checked={restoreOriginal} onChange={(event) => setRestoreOriginal(event.target.checked)} /> {t('drive.restoreOriginal')}</label>}
            {choosingFolder && <div className="folder-picker">
              <div className="actions"><strong>{movePath.at(-1)?.name ?? t('drive.section.files')}</strong>{movePath.length > 0 && <button type="button" className="text-button" onClick={() => setMovePath(movePath.slice(0, -1))}>{t('drive.upOneLevel')}</button>}</div>
              {destinations.error && <p className="error">{message(destinations.error)}</p>}
              {destinationRows.filter((row) => row.kind === 'folder' && !op.rows.some((entry) => entry.id === row.id)).map((row) =>
                <button className="secondary" type="button" key={row.id} onClick={() => setMovePath([...movePath, row])}><Folder size={16} /> {row.name}</button>)}
              <Pagination page={destinationIndex} pages={destinationPages} hasNext={Boolean(destinations.hasNextPage)}
                busy={destinations.isFetchingNextPage} onSelect={(target) => void goToFolderPage(target)} />
            </div>}
            {op.name === 'share' && <>
              <label htmlFor="share-hours">{t('drive.shareHours')}</label>
              <input name="hours" id="share-hours" type="number" min="1" max="720" value={shareHours} onChange={event => setShareHours(Number(event.target.value) || 1)} required />
              <small>{t('drive.shareExpiresPreview', { date: new Date(Date.now() + Math.max(1, Math.min(720, shareHours)) * 3600_000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}</small>
              <label htmlFor="share-uses">{t('drive.shareUses')}</label><input name="uses" id="share-uses" type="number" min="1" max="100" defaultValue="1" required />
              <label><input type="checkbox" name="downloads" /> {t('drive.allowDownloads')}</label>
              <label htmlFor="share-max-downloads">{t('drive.shareMaxDownloads')}</label>
              <input name="maxDownloads" id="share-max-downloads" type="number" min="1" max="10000" placeholder={t('drive.shareMaxDownloadsPlaceholder')} />
            </>}
            {op.name === 'purge' && needsPassword && <ConfirmationPassword />}
            {op.name === 'purge' && <p>{t(op.rows.length === 1 ? 'drive.purgeConfirmOne' : 'drive.purgeConfirmOther', { count: op.rows.length })}</p>}
            {!!suggested && ['move', 'rename', 'restore'].includes(op.name) && <label><input type="checkbox" name="overwrite" /> {t('drive.overwrite')}</label>}
            {operationError && <p className="error" role="alert">{operationError}</p>}
            <button className={op.name === 'purge' ? 'danger' : 'primary'} disabled={busy}>{busy ? t('drive.processing') : t(operationKeys[op.name])}</button>
          </form>}
        </>}
        {inspectShareRow && <div className="stack">
          <h2 id="dialog-title">{inspectShareRow.name}</h2>
          {(activeShares.data?.items ?? []).filter(item => item.entryId === inspectShareRow.id).map(link => (
            <article className="transfer" key={link.id}>
              <div>
                <strong>{t(link.allowDownload ? 'panel.downloadAllowed' : 'panel.previewOnly')}</strong>
                <small>{t('panel.expires', { date: new Date(link.expiresAt).toLocaleString(locale) })} · {t('panel.usesLeft', { remaining: link.remaining, max: link.maxUses })}</small>
              </div>
              <button type="button" className="secondary" disabled={busy} onClick={async () => {
                setBusy(true);
                setOperationError('');
                try {
                  await api('/shares/' + link.id, 'DELETE');
                  await Promise.all([cache.invalidateQueries({ queryKey: ['active-shares'] }), cache.invalidateQueries({ queryKey: ['links'] })]);
                  sileo.success({ title: t('panel.linkRevoked') });
                } catch (cause) { setOperationError(message(cause)); }
                finally { setBusy(false); }
              }}>{t('panel.revoke')}</button>
            </article>
          ))}
          {operationError && <p className="error" role="alert">{operationError}</p>}
          <div className="actions">
            <button type="button" className="primary" onClick={() => openOp('share', [inspectShareRow])}>
              <Link2 size={16} /> {t('drive.op.share')}
            </button>
          </div>
        </div>}
        {detail && <div className="preview">
          <h2 id="dialog-title">{detail.name}</h2>
          {detail.mime.startsWith('image/') && detail.mediaStatus === 'ready' && <img src={content(detail.id, 'preview')} alt={detail.name} />}
          {detail.mime.startsWith('video/') && detail.mediaStatus === 'ready' && <video src={content(detail.id, 'preview')} controls playsInline preload="metadata" />}
          {busyMedia && <p role="status">{t('drive.preparing')}</p>}
          {detail.mediaStatus === 'none' && <p>{t('drive.downloadable')}</p>}
          {detail.mediaStatus === 'failed' && <p>{t('drive.previewFailed')}</p>}
          {operationError && <p className="error" role="alert">{operationError}</p>}
          <div className="actions">
            <a className="secondary" href={content(detail.id)}><Download size={16} /> {t('drive.downloadOriginal')}</a>
            {['failed', 'needs-transcode'].includes(detail.mediaStatus) && <button className="primary" onClick={async () => {
              try { await api('/entries/' + detail.id + '/process' + (detail.mime.startsWith('video/') ? '?video=1' : ''), 'POST'); await previewDetails.refetch(); }
              catch (error) { setOperationError(message(error)); }
            }}>{detail.mediaStatus === 'failed' ? t('drive.retryPreview') : t('drive.prepareVideo')}</button>}
          </div>
        </div>}
      </div>
    </dialog>
    {viewerId && viewerIndex >= 0 && <MediaViewer items={mediaItems} index={viewerIndex}
      onClose={() => setViewerId(undefined)}
      onIndexChange={(index) => setViewerId(mediaItems[index]?.id)}
      hasNextPage={hasNext}
      onNeedMore={() => { if (!entries.isFetching && hasNext) setPage(current => current + 1); }} />}
    {view !== 'transfers' && <TransferToast
      transfers={transfers.transfers}
      imports={importJobs.data ?? []}
      pause={transfers.pause}
      retry={transfers.retry}
      cancel={transfers.cancel}
      skip={transfers.skip}
      retryImport={async (id) => {
        await api('/imports/' + id + '/retry', 'POST');
        await importJobs.refetch();
      }}
      openTransfers={() => router.push(drivePath('transfers'))}
      openImports={() => router.push(drivePath('imports'))}
    />}
  </main>;
}
