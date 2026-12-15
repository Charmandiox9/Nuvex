'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronRight, Folder, FolderPlus, Home, LoaderCircle } from 'lucide-react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api, gql } from '@/lib/api';
import { message } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import { Pagination } from '@/components/pagination';
import { Skeleton } from '@/components/skeleton';
import { destinationQuery, folderPathQuery } from '@/graphql/entries';
import type { Entry, Page } from '@/types/entry';
import './imports.css';

const pickerPageSize = 24;

export function ImportDestination({ initialId, selectedId, selectedName, onSelect }: {
  initialId: string;
  selectedId: string;
  selectedName: string;
  onSelect: (id: string, name: string) => void;
}) {
  const { t } = useI18n();
  const [path, setPath] = useState<Entry[]>([]);
  const initializedFor = useRef<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [folderName, setFolderName] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const currentId = path.at(-1)?.id ?? '';
  const currentName = path.at(-1)?.name ?? t('drive.section.files');
  const folderPath = useQuery({
    queryKey: ['import-folder-path', initialId],
    queryFn: () => gql<{ folderPath: Entry[] }>(folderPathQuery, { id: initialId }).then(result => result.folderPath),
    enabled: Boolean(initialId),
  });

  useEffect(() => {
    if (initializedFor.current === initialId) return;
    if (!initialId) {
      initializedFor.current = initialId;
      setPath([]);
    } else if (folderPath.data) {
      initializedFor.current = initialId;
      setPath(folderPath.data);
    }
  }, [folderPath.data, initialId]);

  const entries = useInfiniteQuery({
    queryKey: ['import-destinations', currentId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => gql<{ entries: Page }>(destinationQuery, { id: currentId, cursor: pageParam })
      .then(result => result.entries),
    getNextPageParam: last => last.nextCursor,
  });
  const loadedFolders = entries.data?.pages.flatMap(result => result.items.filter(entry => entry.kind === 'folder')) ?? [];
  const pages = Math.max(1, Math.ceil(loadedFolders.length / pickerPageSize));
  const lastEntryPage = entries.data?.pages.at(-1)?.items ?? [];
  const hasMoreFolders = Boolean(entries.hasNextPage && !lastEntryPage.some(entry => entry.kind === 'file'));
  const destinationReady = !initialId || initializedFor.current === initialId;
  const visiblePage = Math.min(page, pages);
  const rows = loadedFolders.slice((visiblePage - 1) * pickerPageSize, visiblePage * pickerPageSize);

  async function goToPage(target: number) {
    if (target < 1 || target === visiblePage) return;
    if (target > pages && target === pages + 1) {
      if (!hasMoreFolders || entries.isFetchingNextPage) return;
      await entries.fetchNextPage();
    }
    setPage(target);
  }
  function navigate(target?: Entry) {
    initializedFor.current = initialId;
    setPath(target ? [...path, target] : []);
    setPage(1);
    setError('');
  }
  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name || creating) return;
    setCreating(true);
    setError('');
    try {
      const created = await api<Entry>('/folders', 'POST', { name, parentId: currentId });
      setFolderName('');
      await entries.refetch();
      onSelect(created.id, created.name);
    } catch (cause) { setError(message(cause)); }
    finally { setCreating(false); }
  }

  return <section className="import-destination" aria-labelledby="import-destination-title">
    <div className="import-destination-heading">
      <div>
        <h3 id="import-destination-title">{t('importUi.destination')}</h3>
        <p>{t('importUi.destinationHint')}</p>
      </div>
      <div className="import-destination-badge">
        <small>{t('importUi.savingTo')}</small>
        <span className="import-selected-destination">{selectedName}</span>
      </div>
    </div>
    <nav className="import-folder-path" aria-label={t('importUi.folderPath')}>
      <button type="button" className="text-button" onClick={() => navigate()}><Home size={15} /> {t('drive.section.files')}</button>
      {path.map((folder, index) => <span key={folder.id} className="import-path-segment">
        <ChevronRight size={14} aria-hidden="true" />
        <button type="button" className="text-button" onClick={() => { initializedFor.current = initialId; setPath(path.slice(0, index + 1)); setPage(1); }}>{folder.name}</button>
      </span>)}
    </nav>
    <div className="import-folder-browser">
      <div className="import-folder-browser-heading">
        <strong><Folder size={16} /> {currentName}</strong>
        <button type="button"
          className={destinationReady && currentId !== selectedId ? 'primary' : 'secondary'}
          aria-pressed={currentId === selectedId}
          disabled={!destinationReady}
          onClick={() => onSelect(currentId, currentName)}>
          {t('importUi.chooseDestination')}
        </button>
      </div>
      {((folderPath.isLoading && initialId && !destinationReady) || entries.isLoading) && <div className="import-folder-skeleton" role="status" aria-label={t('importUi.loading')}>
        <Skeleton width="42%" height={14} />
        <Skeleton width="58%" height={14} />
        <Skeleton width="35%" height={14} />
      </div>}
      {folderPath.error && !destinationReady && <p role="alert" className="error">{t('importUi.destinationLoadFailed')} {message(folderPath.error)}</p>}
      {entries.error && <p role="alert" className="error">{message(entries.error)}</p>}
      {rows.length === 0 && !entries.isLoading
        ? <p className="import-folder-empty">{t('importUi.emptyFolders')}</p>
        : <div className="import-folder-list">{rows.map(folder => <button type="button" className="import-folder-row" key={folder.id}
          onClick={() => navigate(folder)}><Folder size={17} /><span>{folder.name}</span><ChevronRight size={16} /></button>)}</div>}
      <Pagination page={visiblePage} pages={pages} hasNext={hasMoreFolders}
        busy={entries.isFetchingNextPage} onSelect={target => void goToPage(target)} />
    </div>
    <form className="import-create-folder" onSubmit={createFolder}>
      <label htmlFor="import-new-folder">{t('importUi.createFolder')}</label>
      <div className="import-create-row">
        <input id="import-new-folder" value={folderName} maxLength={200} onChange={event => setFolderName(event.target.value)} />
        <button type="submit" className="secondary" disabled={!folderName.trim() || creating || !destinationReady}>
          {creating ? <LoaderCircle size={16} className="import-spinner" /> : <FolderPlus size={16} />}
          {t('importUi.create')}
        </button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  </section>;
}
