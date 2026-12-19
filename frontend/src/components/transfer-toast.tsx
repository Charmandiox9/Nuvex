'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowUpFromLine, CheckCircle2, ChevronDown, ChevronUp,
  FileJson, Pause, Play, RotateCcw, X,
} from 'lucide-react';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/i18n/provider';
import type { Transfer } from '@/hooks/use-transfers';

export type ImportJobToast = {
  id: string;
  name?: string | null;
  url: string;
  state: string;
  error?: string | null;
};

type Props = {
  transfers: Transfer[];
  imports: ImportJobToast[];
  pause: (id: string) => void;
  retry: (id: string) => void;
  cancel: (id: string) => void;
  skip: (id: string) => Promise<void>;
  retryImport: (id: string) => Promise<void>;
  openTransfers: () => void;
  openImports: () => void;
};

const ACTIVE_UPLOAD = new Set(['queued', 'verifying', 'uploading', 'finishing']);
const PAUSABLE_UPLOAD = new Set(['queued', 'verifying', 'uploading']);

export function TransferToast({
  transfers, imports, pause, retry, cancel, skip, retryImport, openTransfers, openImports,
}: Props) {
  const { t, locale } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [retryingImportId, setRetryingImportId] = useState<string>();

  const activeUploads = useMemo(() => transfers.filter((item) => ACTIVE_UPLOAD.has(item.state)), [transfers]);
  const pausableUploads = useMemo(() => transfers.filter((item) => PAUSABLE_UPLOAD.has(item.state)), [transfers]);
  const interruptedUploads = useMemo(() => transfers.filter((item) => item.state === 'interrupted'), [transfers]);
  const duplicateUploads = useMemo(() => transfers.filter((item) => item.state === 'duplicate'), [transfers]);
  const activeImports = useMemo(() => imports.filter((item) => ['queued', 'processing'].includes(item.state)), [imports]);
  const failedImports = useMemo(() => imports.filter((item) => item.state === 'failed'), [imports]);

  const hasOngoing = activeUploads.length > 0 || interruptedUploads.length > 0 || duplicateUploads.length > 0 || activeImports.length > 0;
  const visibleTransfers = useMemo(
    () => transfers.filter((item) => !['cancelled', 'skipped'].includes(item.state)).slice(0, 20),
    [transfers],
  );
  const visibleImports = useMemo(
    () => imports.filter((item) => ['queued', 'processing', 'failed'].includes(item.state)).slice(0, 10),
    [imports],
  );

  useEffect(() => {
    if (hasOngoing) {
      setDismissed(false);
      return;
    }
    if (failedImports.length === 0 && visibleTransfers.length > 0) {
      setCollapsed(true);
      const timer = window.setTimeout(() => setDismissed(true), 4000);
      return () => window.clearTimeout(timer);
    }
  }, [hasOngoing, failedImports.length, visibleTransfers.length]);

  if (dismissed || (visibleTransfers.length === 0 && visibleImports.length === 0)) return null;

  const totalBytes = transfers.reduce((sum, item) => sum + (item.state === 'cancelled' || item.state === 'skipped' ? 0 : item.total), 0);
  const sentBytes = transfers.reduce((sum, item) => sum + (item.state === 'cancelled' || item.state === 'skipped' ? 0 : item.sent), 0);
  const percent = totalBytes > 0 ? Math.min(100, Math.round((sentBytes / totalBytes) * 100)) : 0;

  let headline = t('transfers.toastTitle');
  if (activeUploads.length > 0) headline = `${t('transfers.uploading')} (${activeUploads.length}) · ${percent}%`;
  else if (interruptedUploads.length > 0) headline = `${t('transfers.interrupted')} (${interruptedUploads.length})`;
  else if (duplicateUploads.length > 0) headline = t('transfers.pending', { count: duplicateUploads.length });
  else if (activeImports.length > 0) headline = t('transfers.importsActive', { count: activeImports.length });
  else if (failedImports.length > 0) headline = `${t('importUi.failed')} (${failedImports.length})`;
  else headline = `${t('transfers.completed')} (${visibleTransfers.length})`;

  return <aside className="transfer-toast" aria-label={t('transfers.toastTitle')} aria-live="polite">
    <header className="transfer-toast-head">
      <button type="button" className="transfer-toast-title" onClick={() => setCollapsed((value) => !value)}>
        {activeImports.length > 0 && activeUploads.length === 0
          ? <FileJson size={16} aria-hidden="true" />
          : activeUploads.length > 0 || interruptedUploads.length > 0 || duplicateUploads.length > 0
            ? <ArrowUpFromLine size={16} aria-hidden="true" />
            : failedImports.length > 0
              ? <AlertCircle size={16} aria-hidden="true" />
              : <CheckCircle2 size={16} aria-hidden="true" />}
        <span>{headline}</span>
        {collapsed ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
      <div className="transfer-toast-head-actions">
        {pausableUploads.length > 0 && <button type="button" className="icon-button"
          aria-label={t('transfers.pauseAll')} title={t('transfers.pauseAll')}
          onClick={() => pausableUploads.forEach((item) => pause(item.id))}><Pause size={15} /></button>}
        {interruptedUploads.length > 0 && <button type="button" className="icon-button"
          aria-label={t('transfers.resumeAll')} title={t('transfers.resumeAll')}
          onClick={() => interruptedUploads.forEach((item) => retry(item.id))}><Play size={15} /></button>}
        {(pausableUploads.length > 0 || interruptedUploads.length > 0) && <button type="button" className="icon-button"
          aria-label={t('transfers.cancelAll')} title={t('transfers.cancelAll')}
          onClick={() => [...pausableUploads, ...interruptedUploads].forEach((item) => cancel(item.id))}><X size={15} /></button>}
        {!hasOngoing && <button type="button" className="icon-button"
          aria-label={t('drive.close')} title={t('drive.close')}
          onClick={() => setDismissed(true)}><X size={15} /></button>}
      </div>
    </header>
    {activeUploads.length > 0 && totalBytes > 0 && (
      <progress className="transfer-toast-overall" aria-label={t('transfers.toastTitle')} value={sentBytes} max={totalBytes} />
    )}
    {!collapsed && <div className="transfer-toast-body">
      {visibleTransfers.map((item) => <div className="transfer-toast-item" key={item.id}>
        <div className="transfer-toast-item-info">
          <strong title={item.name}>{item.name}</strong>
          <small>{t('transfers.progress', { state: t(`transfers.${item.state}`), sent: formatBytes(item.sent, locale), total: formatBytes(item.total, locale) })}</small>
          {item.state !== 'completed' && (
            <progress aria-label={t('transfers.progressAria', { name: item.name })} value={item.sent} max={item.total || 1} />
          )}
          {item.error && <span className="error">{item.error}</span>}
          {item.state === 'duplicate' && <div className="transfer-toast-dup-actions">
            <button type="button" className="secondary" onClick={() => void skip(item.id)}>{t('transfers.skip')}</button>
            <button type="button" className="primary" onClick={() => retry(item.id)}>{t('transfers.keep')}</button>
          </div>}
        </div>
        <div className="transfer-toast-item-actions">
          {PAUSABLE_UPLOAD.has(item.state) && <button type="button" className="icon-button"
            aria-label={t('transfers.pauseAria', { name: item.name })} title={t('transfers.pause')}
            onClick={() => pause(item.id)}><Pause size={14} /></button>}
          {item.state === 'interrupted' && <button type="button" className="icon-button"
            aria-label={t('transfers.resumeAria', { name: item.name })} title={t('transfers.resume')}
            onClick={() => retry(item.id)}><Play size={14} /></button>}
          {(PAUSABLE_UPLOAD.has(item.state) || item.state === 'interrupted') && <button type="button" className="icon-button"
            aria-label={t('transfers.cancelAria', { name: item.name })} title={t('panel.cancel')}
            onClick={() => cancel(item.id)}><X size={14} /></button>}
        </div>
      </div>)}
      {visibleImports.map((item) => <div className="transfer-toast-item" key={item.id}>
        <div className="transfer-toast-item-info">
          <strong title={item.name || item.url}>{item.name || item.url}</strong>
          <small>{t(`importUi.${item.state === 'processing' ? 'processing' : item.state === 'failed' ? 'failed' : 'queued'}`)}</small>
          {item.error && <span className="error">{item.error}</span>}
        </div>
        <div className="transfer-toast-item-actions">
          {item.state === 'failed' && <button type="button" className="icon-button"
            disabled={retryingImportId === item.id}
            aria-label={t('panel.retry')} title={t('panel.retry')}
            onClick={async () => {
              setRetryingImportId(item.id);
              try { await retryImport(item.id); } finally { setRetryingImportId(undefined); }
            }}><RotateCcw size={14} /></button>}
        </div>
      </div>)}
    </div>}
    {!collapsed && <footer className="transfer-toast-foot">
      {visibleTransfers.length > 0 && <button type="button" className="text-button" onClick={openTransfers}>{t('transfers.open')}</button>}
      {visibleImports.length > 0 && <button type="button" className="text-button" onClick={openImports}>{t('drive.section.imports')}</button>}
    </footer>}
  </aside>;
}
