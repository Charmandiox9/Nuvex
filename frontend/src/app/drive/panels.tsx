'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Clock, Copy, FileJson, KeyRound, Languages, Link2, LoaderCircle, Monitor, Palette, RefreshCw, Trash2, Upload } from 'lucide-react';
import { sileo } from 'sileo';
import { api } from '@/lib/api';
import { message } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import { ThemeToggle } from '@/components/theme-toggle';
import { LanguageToggle } from '@/components/language-toggle';
import { Pagination, pageCount, pageSlice } from '@/components/pagination';
import { Skeleton } from '@/components/skeleton';
import type { Locale } from '@/i18n/catalogs';
import { BulkRevoke, PasswordPanel, TwoFactorPanel } from './security';
import { Audit } from './audit';
import { ImportDestination } from './import-destination';

const linkStates = ['active', 'expired', 'exhausted', 'revoked'] as const;
type Link = { status: typeof linkStates[number]; allowDownload: boolean; id: string; entryId: string; expiresAt: string; revokedAt?: string; remaining: number; maxUses: number; entryName?: string; lastRedeemedAt?: string };
type Session = { id: string; device: string | null; browser: string | null; lastSeenAt: string | null; current: boolean; createdAt: string; expiresAt: string };
type ImportItem = { id: string; name?: string; url: string; state: string; error?: string };
const date = (iso: string, locale: Locale) => new Date(iso).toLocaleString(locale);
const LINK_PAGE = 6;
const SESSION_PAGE = 4;
const IMPORT_PAGE = 5;
const IMPORT_REVIEW_PAGE = 8;

export function LinkPanel() {
  const { t, locale } = useI18n();
  const cache = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [confirmId, setConfirmId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const links = useInfiniteQuery({
    queryKey: ['links', status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(LINK_PAGE) });
      if (status) params.set('status', status);
      if (pageParam) params.set('cursor', pageParam);
      return api<{ items: Link[]; nextCursor?: string }>('/shares/page?' + params);
    },
    getNextPageParam: last => last.nextCursor,
    staleTime: 0,
    refetchInterval: query => query.state.data?.pages.some(p => p.items.some(link =>
      link.status === 'active' || link.status === 'exhausted')) ? 60_000 : false,
  });
  const all = links.data?.pages.flatMap(item => item.items) ?? [];
  const pages = pageCount(all.length, LINK_PAGE);
  const current = Math.min(page, pages);
  const rows = pageSlice(all, current, LINK_PAGE);
  function resetConfirmation() {
    setConfirmId('');
    setError('');
  }
  async function selectPage(target: number) {
    if (busy) return;
    resetConfirmation();
    if (target > pages && (await links.fetchNextPage()).isError) return;
    setPage(target);
  }
  async function renew(id: string) {
    setBusy(true);
    setError('');
    try {
      await api('/shares/' + id + '/renew', 'POST');
      await Promise.all([cache.invalidateQueries({ queryKey: ['links'] }), cache.invalidateQueries({ queryKey: ['active-shares'] })]);
      sileo.success({ title: t('panel.linkRenewed') });
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function revoke(id: string) {
    setBusy(true);
    setError('');
    try {
      await api('/shares/' + id, 'DELETE');
      resetConfirmation();
      await cache.invalidateQueries({ queryKey: ['links'] });
      void cache.invalidateQueries({ queryKey: ['active-shares'] });
      void cache.invalidateQueries({ queryKey: ['audit'] });
      sileo.success({ title: t('panel.linkRevoked') });
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <h2><Link2 size={20} /> {t('panel.linksTitle')}</h2>
    <BulkRevoke scope="links" />
    <label htmlFor="link-status">{t('panel.linkStatus')}</label>
    <select id="link-status" value={status} disabled={busy} onChange={event => {
      resetConfirmation(); setStatus(event.target.value); setPage(1);
    }}>
      <option value="">{t('panel.allLinks')}</option>
      {linkStates.map(state => <option key={state} value={state}>{t('panel.' + state)}</option>)}
    </select>
    {links.isPending && <div className="stack" role="status" aria-label={t('panel.loadingLinks')}>
      <Skeleton width="62%" height={15} />
      <Skeleton width="48%" height={13} />
    </div>}
    {links.error && <p className="error" role="alert">{message(links.error)} <button className="secondary" onClick={() => void links.refetch()}>{t('panel.retry')}</button></p>}
    {links.isSuccess && !all.length && <p>{t(status ? 'panel.noMatchingLinks' : 'panel.linksEmpty')}</p>}
    {rows.map(link => <article className="transfer" key={link.id}>
      <div><strong>{link.entryName ?? t('panel.sharedLink')}</strong>
        <small>{t('panel.' + link.status)} · {t(link.allowDownload ? 'panel.downloadAllowed' : 'panel.previewOnly')}</small>
        <small>{t('panel.expires', { date: date(link.expiresAt, locale) })} · {t('panel.usesLeft', { remaining: link.remaining, max: link.maxUses })}</small>
        {link.lastRedeemedAt && <small>{t('panel.lastRedeem', { date: date(link.lastRedeemedAt, locale) })}</small>}
      </div>
      {confirmId === link.id ? <div className="stack">
        <strong>{t('panel.confirmRevoke')}</strong>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={resetConfirmation}>{t('panel.cancel')}</button>
          <button className="primary" disabled={busy} onClick={() => void revoke(link.id)}>{t(busy ? 'panel.revoking' : 'panel.revokeNow')}</button>
        </div>
      </div> : <div className="actions">
        <button type="button" className="icon-button" disabled={busy} aria-label={t('panel.copyLink')} title={t('panel.copyLink')}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(`${location.origin}/s/${link.id}`);
              sileo.success({ title: t('panel.linkCopied') });
            } catch { /* Clipboard may be unavailable outside secure context. */ }
          }}><Copy size={16} /></button>
        {link.status !== 'revoked' && <button type="button" className="secondary" disabled={busy} onClick={() => void renew(link.id)}>
          <Clock size={15} /> {t('panel.renewLink')}
        </button>}
        {(link.status === 'active' || link.status === 'exhausted') &&
          <button className="secondary" disabled={busy} onClick={() => { setError(''); setConfirmId(link.id); }}>{t('panel.revoke')}</button>}
      </div>}
    </article>)}
    <Pagination page={current} pages={pages} hasNext={links.hasNextPage} busy={busy || links.isFetchingNextPage} onSelect={target => void selectPage(target)} />
  </section>;
}

export function Settings() {
  const cache = useQueryClient();
  const { t, locale } = useI18n();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<Session[]>('/auth/sessions') });
  const deepseek = useQuery({ queryKey: ['deepseek'], queryFn: () => api<{ configured: boolean }>('/imports/deepseek') });
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState(false);
  const [sessionPage, setSessionPage] = useState(1);
  const sessionRows = sessions.data ?? [];
  const sessionPages = pageCount(sessionRows.length, SESSION_PAGE);
  const currentSession = Math.min(sessionPage, sessionPages);
  const visibleSessions = pageSlice(sessionRows, currentSession, SESSION_PAGE);
  async function action(path: string, method: string, payload?: unknown) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await api(path, method, payload);
      setKey('');
      setConfirmDeleteKey(false);
      sileo.success({ title: t('panel.done') });
      await Promise.all([sessions.refetch(), deepseek.refetch(), cache.invalidateQueries({ queryKey: ['audit'] })]);
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="settings-grid">
      <section className="panel">
        <h2><Palette size={20} /> {t('panel.appearance')}</h2>
        <ThemeToggle />
      </section>
      <section className="panel">
        <h2><Languages size={20} /> {t('panel.language')}</h2>
        <LanguageToggle />
      </section>
      <PasswordPanel />
      <TwoFactorPanel />
      <section className="panel">
        <h2><Monitor size={20} /> {t('panel.sessions')}</h2>
        {sessions.error && <p className="error">{message(sessions.error)}</p>}
        {visibleSessions.map((session) => <article className="transfer" key={session.id}>
          <div>
            <strong>{session.current ? t('panel.thisSession') : t('panel.otherSession')}</strong>
            <small>{[session.device, session.browser].filter(Boolean).join(' · ') || t('security.unknownDevice')}</small>
            <small>{t('security.activity', { date: date(session.lastSeenAt ?? session.createdAt, locale) })}</small>
            <small>{t('security.started', { date: date(session.createdAt, locale) })} · {t('panel.expiresAt', { date: date(session.expiresAt, locale) })}</small>
          </div>
          {!session.current && <button className="secondary" onClick={() => action('/auth/sessions/' + session.id, 'DELETE')}>{t('panel.closeSession')}</button>}
        </article>)}
        <Pagination page={currentSession} pages={sessionPages} onSelect={setSessionPage} />
        <BulkRevoke scope="sessions" />
      </section>
      <Audit />
      <section className="panel settings-wide">
        <h2><KeyRound size={20} /> {t('panel.deepseek')}</h2>
        <p>{deepseek.data?.configured ? t('panel.deepseekOn') : t('panel.deepseekOff')}</p>
        <form className="settings-form" onSubmit={(event) => { event.preventDefault(); void action('/imports/deepseek', 'PUT', { key }); }}>
          <label htmlFor="deepseek-key">{t('panel.apiKey')}</label>
          <input id="deepseek-key" type="password" value={key} disabled={busy} onChange={(event) => setKey(event.target.value)} minLength={10} maxLength={250} required autoComplete="off" />
          <button className="primary" disabled={busy}>{deepseek.data?.configured ? t('panel.replaceKey') : t('panel.saveKey')}</button>
          {deepseek.data?.configured && <>
            <button type="button" className="secondary" disabled={busy} onClick={() => action('/imports/deepseek/test', 'POST')}>{t('panel.test')}</button>
            {confirmDeleteKey ? <div className="actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDeleteKey(false)}>{t('panel.cancel')}</button>
              <button type="button" className="danger" disabled={busy} onClick={() => action('/imports/deepseek', 'DELETE')}>{t('panel.deleteKey')}</button>
            </div> : <button type="button" className="icon-button" disabled={busy} aria-label={t('panel.deleteKey')} title={t('panel.deleteKey')} onClick={() => setConfirmDeleteKey(true)}><Trash2 size={17} /></button>}
          </>}
        </form>
      </section>
    </div>
  </>;
}

type Candidate = { url: string; name: string; checked: boolean; kind?: string };
type PendingImportBatch = {
  parentId: string;
  destinationName: string;
  items: { url: string; name?: string }[];
  sentCount: number;
  status: 'running' | 'paused' | 'failed';
  error?: string;
};
const IMPORT_BATCH_SIZE = 50;
const IMPORT_QUEUE_KEY = 'nuvex-import-batch';

function readPendingBatch(): PendingImportBatch | undefined {
  try {
    const raw = localStorage.getItem(IMPORT_QUEUE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as PendingImportBatch;
    if (!parsed || !Array.isArray(parsed.items) || typeof parsed.sentCount !== 'number' || parsed.sentCount >= parsed.items.length) return undefined;
    return parsed.status === 'running' ? { ...parsed, status: 'paused' } : parsed;
  } catch {
    return undefined;
  }
}

export function Imports({ parentId, folderName }: { parentId: string; folderName: string }) {
  const { t } = useI18n();
  const jsonPicker = useRef<HTMLInputElement>(null);
  const pauseRequested = useRef(false);
  const [pendingBatch, setPendingBatch] = useState<PendingImportBatch | undefined>();
  const [json, setJson] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [destinationId, setDestinationId] = useState(parentId);
  const [destinationName, setDestinationName] = useState(folderName);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidatePage, setCandidatePage] = useState(1);
  const [jobSearch, setJobSearch] = useState('');
  const [jobStatus, setJobStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const jobs = useQuery({ queryKey: ['imports'], queryFn: () => api<ImportItem[]>('/imports'), refetchInterval: query => query.state.data?.some(item => ['queued', 'processing'].includes(item.state)) ? 4000 : false });
  const deepseek = useQuery({ queryKey: ['deepseek'], queryFn: () => api<{ configured: boolean }>('/imports/deepseek') });
  const [showConsent, setShowConsent] = useState(false);
  const [jobPage, setJobPage] = useState(1);
  const jobRows = jobs.data ?? [];
  const filteredJobs = jobRows.filter(item => (!jobStatus || item.state === jobStatus)
    && (!jobSearch.trim() || (item.name ?? item.url).toLowerCase().includes(jobSearch.trim().toLowerCase())
      || item.url.toLowerCase().includes(jobSearch.trim().toLowerCase())));
  const jobPages = pageCount(filteredJobs.length, IMPORT_PAGE);
  const currentJobPage = Math.min(jobPage, jobPages);
  const visibleJobs = pageSlice(filteredJobs, currentJobPage, IMPORT_PAGE);
  const selected = candidates.filter((item) => item.checked);
  const filteredCandidates = candidates.filter(item => !candidateSearch.trim()
    || item.url.toLowerCase().includes(candidateSearch.trim().toLowerCase())
    || item.name.toLowerCase().includes(candidateSearch.trim().toLowerCase()));
  const candidatePages = pageCount(filteredCandidates.length, IMPORT_REVIEW_PAGE);
  const currentCandidatePage = Math.min(candidatePage, candidatePages);
  const visibleCandidates = pageSlice(filteredCandidates, currentCandidatePage, IMPORT_REVIEW_PAGE);
  const visibleSelected = visibleCandidates.filter(item => item.checked).length;
  const suggestionUrls = selected.slice(0, 30).map((item) => item.url);
  const stateKey: Record<string, string> = { queued: 'panel.state.queued', processing: 'panel.state.processing', completed: 'panel.state.completed', failed: 'panel.state.failed' };

  useEffect(() => {
    setPendingBatch(readPendingBatch());
  }, []);
  useEffect(() => {
    setDestinationId(parentId);
    setDestinationName(folderName);
  }, [parentId, folderName]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shared = params.get('url') || params.get('text');
    if (shared) setJson(current => current || JSON.stringify({ shared }, null, 2));
  }, []);

  async function run(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try { await action(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  async function inspect(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      let parsed;
      try { parsed = JSON.parse(json); } catch { throw new Error(t('panel.invalidJson')); }
      const result = await api<{ urls: string[] }>('/imports/inspect', 'POST', { json: parsed });
      setCandidates(result.urls.map((url) => ({ url, name: '', checked: true })));
      if (!result.urls.length) setError(t('panel.noValidLinks'));
    });
  }
  function persistBatch(next: PendingImportBatch | undefined) {
    setPendingBatch(next);
    try {
      if (next) localStorage.setItem(IMPORT_QUEUE_KEY, JSON.stringify(next));
      else localStorage.removeItem(IMPORT_QUEUE_KEY);
    } catch { /* Ignore storage quota errors. */ }
  }
  async function processBatch(initial: PendingImportBatch) {
    pauseRequested.current = false;
    setError('');
    setBusy(true);
    let current: PendingImportBatch = { ...initial, status: 'running', error: undefined };
    persistBatch(current);
    try {
      while (current.sentCount < current.items.length) {
        if (pauseRequested.current) {
          persistBatch({ ...current, status: 'paused', error: undefined });
          return;
        }
        const chunk = current.items.slice(current.sentCount, current.sentCount + IMPORT_BATCH_SIZE);
        await api('/imports', 'POST', { parentId: current.parentId, items: chunk });
        current = { ...current, sentCount: current.sentCount + chunk.length };
        persistBatch(current);
      }
      persistBatch(undefined);
      setCandidates([]);
      setShowConsent(false);
      await jobs.refetch();
      sileo.success({ title: t('panel.importQueued') });
    } catch (cause) {
      persistBatch({ ...current, status: 'failed', error: message(cause) });
    } finally {
      setBusy(false);
    }
  }
  function loadJsonFile(file: File | undefined) {
    if (!file) return;
    void run(async () => {
      if (file.size > 5_000_000) throw new Error(t('panel.jsonTooBig'));
      setJson(await file.text()); setCandidates([]); setShowConsent(false);
    });
  }
  return <>
    <section className="panel">
      <h2><FileJson size={20} /> {t('panel.importTitle')}</h2>
      <ImportDestination initialId={parentId} selectedId={destinationId} selectedName={destinationName}
        onSelect={(id, name) => { setDestinationId(id); setDestinationName(name); }} />
      <form onSubmit={inspect} className="stack">
        <label htmlFor="import-json">{t('panel.jsonContent')}</label>
        <textarea id="import-json" rows={5} required value={json}
          onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
          onDrop={(event) => {
            const file = event.dataTransfer.files?.[0];
            if (!file) return;
            event.preventDefault();
            loadJsonFile(file);
          }}
          onChange={(event) => { setJson(event.target.value); setShowConsent(false); setCandidates([]); }}
          placeholder={'{ "foto": "https://ejemplo.com/foto.jpg" }'} />
        <input ref={jsonPicker} type="file" hidden accept=".json,application/json" aria-label={t('panel.openJson')} onChange={(event) => {
          loadJsonFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }} />
        <div className="import-json-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => jsonPicker.current?.click()}><Upload size={16} /> {t('panel.openJson')}</button>
          <button className="secondary" disabled={busy}>{t('panel.findLinks')}</button>
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {pendingBatch && <div className="import-batch-status stack" role="status">
        <strong>{t('importUi.batchProgress', { folder: pendingBatch.destinationName, sent: pendingBatch.sentCount, total: pendingBatch.items.length })}</strong>
        <progress value={pendingBatch.sentCount} max={pendingBatch.items.length} />
        {pendingBatch.error && <p className="error" role="alert">{pendingBatch.error}</p>}
        <div className="actions">
          {pendingBatch.status === 'running' ? (
            <button type="button" className="secondary" onClick={() => { pauseRequested.current = true; }}>{t('importUi.pauseBatch')}</button>
          ) : (
            <button type="button" className="primary" disabled={busy} onClick={() => void processBatch(pendingBatch)}>{t('importUi.resumeBatch')}</button>
          )}
          <button type="button" className="secondary" disabled={pendingBatch.status === 'running'} onClick={() => persistBatch(undefined)}>{t('importUi.discardBatch')}</button>
        </div>
      </div>}
      {candidates.length > 0 && <div className="candidate-list">
        <div className="import-result-meta">
          <span>{t('importUi.reviewCount', { selected: selected.length, total: candidates.length })}</span>
          <span>{t('importUi.pageCount', { page: currentCandidatePage, pages: candidatePages })}</span>
        </div>
        <div className="import-review-tools">
          <input type="search" aria-label={t('importUi.searchCandidates')} value={candidateSearch}
            onChange={event => { setCandidateSearch(event.target.value); setCandidatePage(1); setShowConsent(false); }}
            placeholder={t('importUi.searchCandidates')} />
          <button type="button" className="secondary" onClick={() => {
            setShowConsent(false);
            const selectVisible = visibleSelected !== visibleCandidates.length;
            const urls = new Set(visibleCandidates.map(item => item.url));
            setCandidates(rows => rows.map(row => urls.has(row.url) ? { ...row, checked: selectVisible } : row));
          }}>{t(visibleSelected === visibleCandidates.length ? 'importUi.clearVisible' : 'importUi.selectVisible')}</button>
        </div>
        {visibleCandidates.length === 0 && <p>{t('importUi.noCandidateMatches')}</p>}
        <div className="import-candidate-list">{visibleCandidates.map((item, index) => <article className="import-candidate" key={item.url}>
          <label><input type="checkbox" checked={item.checked} onChange={(event) => {
            setShowConsent(false);
            setCandidates((rows) => rows.map((row) => row.url === item.url ? { ...row, checked: event.target.checked } : row));
          }} /> <span>{item.url}{item.kind && <small>{item.kind}</small>}</span></label>
          <input aria-label={t('panel.fileName', { index: (currentCandidatePage - 1) * IMPORT_REVIEW_PAGE + index + 1 })} placeholder={t('panel.optionalName')} maxLength={200} value={item.name} onChange={(event) => {
            setCandidates((rows) => rows.map((row) => row.url === item.url ? { ...row, name: event.target.value } : row));
          }} />
        </article>)}</div>
        <Pagination page={currentCandidatePage} pages={candidatePages} onSelect={setCandidatePage} />
        <div className="actions">
          <button className="primary" disabled={!selected.length || busy} onClick={() => void processBatch({
            parentId: destinationId,
            destinationName,
            items: selected.map(({ url, name }) => ({ url, ...(name.trim() ? { name } : {}) })),
            sentCount: 0,
            status: 'running',
          })}>{t(selected.length === 1 ? 'panel.saveFilesOne' : 'panel.saveFilesOther', { count: selected.length })}</button>
          {deepseek.data?.configured && <button className="secondary" disabled={!selected.length || busy} onClick={() => setShowConsent(!showConsent)}>{t('panel.suggestDeepseek')}</button>}
        </div>
        {deepseek.data?.configured && <p>{t('panel.deepseekHint')} {t('importUi.deepseekLimit')}</p>}
        {showConsent && <div className="consent">
          <p>{t('panel.consentText')}</p>
          <ul>{suggestionUrls.map((url) => <li key={url}>{url}</li>)}</ul>
          <button className="secondary" disabled={busy} onClick={() => run(async () => {
            const suggestions = await api<{ items: { url: string; name: string; kind: string }[] }>('/imports/deepseek/suggest', 'POST', { urls: suggestionUrls });
            setCandidates((rows) => rows.map((row) => ({ ...row, ...suggestions.items.find((item) => item.url === row.url) })));
            setShowConsent(false);
          })}>{t('panel.confirmSend')}</button>
        </div>}
      </div>}
    </section>
    <section className="panel">
      <h2><RefreshCw size={19} /> {t('panel.recentImports')}</h2>
      {jobs.error && <p className="error">{message(jobs.error)}</p>}
      <div className="import-job-toolbar">
        <input type="search" aria-label={t('importUi.searchImports')} placeholder={t('importUi.searchImports')}
          value={jobSearch} onChange={event => { setJobSearch(event.target.value); setJobPage(1); }} />
        <select aria-label={t('importUi.filterState')} value={jobStatus} onChange={event => { setJobStatus(event.target.value); setJobPage(1); }}>
          <option value="">{t('importUi.allStates')}</option>
          {Object.entries(stateKey).map(([state, key]) => <option key={state} value={state}>{t(key)}</option>)}
        </select>
      </div>
      {jobRows.length > 0 && <div className="import-state-summary" role="group" aria-label={t('importUi.filterState')}>
        {(['queued', 'processing', 'completed', 'failed'] as const).map(state => {
          const count = jobRows.filter(item => item.state === state).length;
          if (!count) return null;
          const active = jobStatus === state;
          return <button key={state} type="button" aria-pressed={active}
            className={`import-state-pill import-state-${state}${active ? ' is-active' : ''}`}
            onClick={() => { setJobStatus(active ? '' : state); setJobPage(1); }}>
            {state === 'queued' && <Clock size={14} aria-hidden="true" />}
            {state === 'processing' && <LoaderCircle size={14} className="import-spinner" aria-hidden="true" />}
            {state === 'completed' && <CheckCircle2 size={14} aria-hidden="true" />}
            {state === 'failed' && <AlertCircle size={14} aria-hidden="true" />}
            <span>{t(stateKey[state])} ({count})</span>
          </button>;
        })}
      </div>}
      {jobRows.length === 0 && <p>{t('panel.noImports')}</p>}
      {jobRows.length > 0 && filteredJobs.length === 0 && <p>{t('importUi.noMatches')}</p>}
      {visibleJobs.map((item) => <article className="transfer" key={item.id}>
        <div>
          <strong>{item.name || item.url}</strong>
          <div className="import-job-meta">
            <span className={`import-state-badge import-state-${item.state}`}>
              {item.state === 'queued' && <Clock size={13} aria-hidden="true" />}
              {item.state === 'processing' && <LoaderCircle size={13} className="import-spinner" aria-hidden="true" />}
              {item.state === 'completed' && <CheckCircle2 size={13} aria-hidden="true" />}
              {item.state === 'failed' && <AlertCircle size={13} aria-hidden="true" />}
              {t(stateKey[item.state] ?? item.state)}
            </span>
            {item.error && <small className="import-job-error">{item.error}</small>}
          </div>
        </div>
        {item.state === 'failed' && <button className="secondary" onClick={() => run(async () => {
          await api('/imports/' + item.id + '/retry', 'POST'); await jobs.refetch();
        })}>{t('panel.retry')}</button>}
      </article>)}
      {filteredJobs.length > 0 && <Pagination page={currentJobPage} pages={jobPages} onSelect={setJobPage} />}
    </section>
  </>;
}
