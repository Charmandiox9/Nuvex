'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, FileText, Maximize, Minimize, Pencil, RotateCcw, RotateCw, Save, X, ZoomIn, ZoomOut } from 'lucide-react';
import { sileo } from 'sileo';
import { api, content, gql } from '@/lib/api';
import { formatBytes, message } from '@/lib/format';
import { previewQuery } from '@/graphql/entries';
import type { Entry } from '@/types/entry';
import { useI18n } from '@/i18n/provider';
import styles from './media-viewer.module.css';

type Props = {
  items: Entry[];
  index: number;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  hasNextPage?: boolean;
  onNeedMore?: () => void;
  fetchEntry?: boolean;
  canDownload?: boolean;
  resolveUrl?: (entry: Entry, mode?: 'preview' | 'thumb' | 'download') => string;
};

const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MIN_ZOOM = 25;
const MAX_ZOOM = 300;
const ZOOM_STEP = 25;
const MAX_TEXT_PREVIEW_BYTES = 512_000;
const MAX_PDF_PREVIEW_BYTES = 25_000_000;
const textExtensions = /\.(txt|md|markdown|json|csv|tsv|log|yaml|yml|xml|ini|conf|env|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|css|scss|html|sql|sh)$/i;

export function isTextPreviewable(entry: Pick<Entry, 'mime' | 'name'>) {
  return entry.mime.startsWith('text/')
    || entry.mime === 'application/json'
    || entry.mime === 'application/xml'
    || entry.mime === 'application/javascript'
    || textExtensions.test(entry.name);
}

export function isPdfPreviewable(entry: Pick<Entry, 'mime' | 'name'>) {
  return entry.mime === 'application/pdf' || /\.pdf$/i.test(entry.name);
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function MediaViewer({
  items, index, onClose, onIndexChange, hasNextPage = false, onNeedMore,
  fetchEntry = true, canDownload = true, resolveUrl,
}: Props) {
  const { t, locale } = useI18n();
  const cache = useQueryClient();
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  const [duration, setDuration] = useState<number>();
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [textContent, setTextContent] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string>();
  const [docLoading, setDocLoading] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [error, setError] = useState('');
  const overlay = useRef<HTMLDivElement>(null);
  const videoFrame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const activeThumb = useRef<HTMLButtonElement>(null);
  const startTouch = useRef<{ x: number; y: number } | undefined>(undefined);
  const current = items[index];
  const urlFor = useCallback((item: Entry, mode?: 'preview' | 'thumb' | 'download') => (
    resolveUrl ? resolveUrl(item, mode) : content(item.id, mode)
  ), [resolveUrl]);

  const details = useQuery({
    queryKey: ['viewer', current?.id],
    queryFn: () => gql<{ entry: Entry }>(previewQuery, { id: current!.id }).then((data) => data.entry),
    enabled: Boolean(current) && fetchEntry,
    refetchInterval: (query) => {
      const status = (query.state.data as Entry | undefined)?.mediaStatus;
      return status === 'queued' || status === 'processing' ? 2500 : false;
    },
  });
  const entry = details.data ?? current;
  const isVideo = Boolean(entry?.mime.startsWith('video/'));
  const isImage = Boolean(entry?.mime.startsWith('image/'));
  const isAudio = Boolean(entry?.mime.startsWith('audio/'));
  const isText = Boolean(entry && canDownload && !isImage && !isVideo && !isAudio && isTextPreviewable(entry));
  const isPdf = Boolean(entry && canDownload && !isImage && !isVideo && !isAudio && isPdfPreviewable(entry));
  const imageReady = Boolean(entry && (entry.mediaStatus === 'ready' || entry.hasPreview));
  const videoReady = entry?.mediaStatus === 'ready';
  const needsAction = Boolean(fetchEntry && entry && ['failed', 'needs-transcode'].includes(entry.mediaStatus));

  const go = useCallback((delta: number) => {
    const next = index + delta;
    if (next < 0 || next >= items.length) return;
    setZoom(100);
    setRotation(0);
    setError('');
    onIndexChange(next);
  }, [index, items.length, onIndexChange]);

  useEffect(() => {
    setZoom(100);
    setRotation(0);
    setDimensions(undefined);
    setDuration(undefined);
    setPlaybackRate(1);
    setTextContent(undefined);
    setEditing(false);
    setDraft('');
    setPdfUrl(undefined);
    setVideoError(false);
    setError('');
  }, [current?.id]);

  useEffect(() => {
    activeThumb.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [index]);

  useEffect(() => {
    for (const neighbor of [items[index + 1], items[index - 1]]) {
      if (!neighbor || !neighbor.mime.startsWith('image/')) continue;
      if (neighbor.mediaStatus !== 'ready' && !neighbor.hasPreview) continue;
      const preload = new Image();
      preload.src = urlFor(neighbor, 'preview');
    }
  }, [index, items, urlFor]);

  useEffect(() => {
    if (!entry || (!isText && !isPdf)) return;
    const sizeBytes = Number(entry.size);
    const limit = isPdf ? MAX_PDF_PREVIEW_BYTES : MAX_TEXT_PREVIEW_BYTES;
    if (Number.isFinite(sizeBytes) && sizeBytes > limit) {
      setError(t('viewer.documentTooLarge'));
      return;
    }
    const controller = new AbortController();
    let objectUrl = '';
    setDocLoading(true);
    void (async () => {
      try {
        const response = await fetch(urlFor(entry, 'download'), { credentials: 'include', signal: controller.signal });
        if (!response.ok) throw new Error(String(response.status));
        if (isPdf) {
          const blob = new Blob([await response.arrayBuffer()], { type: 'application/pdf' });
          objectUrl = URL.createObjectURL(blob);
          if (!controller.signal.aborted) setPdfUrl(objectUrl);
        } else {
          const text = await response.text();
          if (!controller.signal.aborted) setTextContent(text);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError(message(failure));
      } finally {
        if (!controller.signal.aborted) setDocLoading(false);
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry, isPdf, isText, t, urlFor]);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    overlay.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const target = isVideo && videoReady ? videoFrame.current : overlay.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await target.requestFullscreen();
    } catch (failure) { setError(message(failure)); }
  }, [isVideo, videoReady]);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.fullscreenElement) { event.preventDefault(); void document.exitFullscreen(); }
        else if (editing) { event.preventDefault(); setEditing(false); }
        else onClose();
      }
      const inControl = event.target instanceof Element
        && event.target.closest('video, audio, select, input, textarea, [contenteditable="true"]');
      if (!inControl && event.key === 'ArrowRight') go(1);
      else if (!inControl && event.key === 'ArrowLeft') go(-1);
      else if (!inControl && (event.key === 'f' || event.key === 'F')) { event.preventDefault(); void toggleFullscreen(); }
      else if (!inControl && (event.key === 'r' || event.key === 'R') && isImage && imageReady) setRotation(deg => (deg + 90) % 360);
      else if ((event.key === '+' || event.key === '=') && isImage) setZoom(value => Math.min(MAX_ZOOM, value + ZOOM_STEP));
      else if (event.key === '-' && isImage) setZoom(value => Math.max(MIN_ZOOM, value - ZOOM_STEP));
      else if (!inControl && isVideo && video.current) {
        const key = event.key.toLowerCase();
        if (key === ' ' || key === 'k') {
          event.preventDefault();
          if (video.current.paused) void video.current.play();
          else video.current.pause();
        } else if (key === 'm') {
          video.current.muted = !video.current.muted;
        } else if (key === 'j') {
          video.current.currentTime = Math.max(0, video.current.currentTime - 10);
        } else if (key === 'l') {
          video.current.currentTime = Math.min(video.current.duration || Infinity, video.current.currentTime + 10);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [editing, go, imageReady, isImage, isVideo, onClose, toggleFullscreen]);

  useEffect(() => {
    if (hasNextPage && index >= items.length - 2) onNeedMore?.();
  }, [hasNextPage, index, items.length, onNeedMore]);

  async function saveText() {
    if (!entry || saving) return;
    setSaving(true);
    setError('');
    try {
      await api('/entries/' + entry.id + '/content', 'PUT', { content: draft });
      setTextContent(draft);
      setEditing(false);
      sileo.success({ title: t('drive.changesSaved') });
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['entries'] }),
        cache.invalidateQueries({ queryKey: ['quota'] }),
        cache.invalidateQueries({ queryKey: ['storage-overview'] }),
        cache.invalidateQueries({ queryKey: ['viewer', entry.id] }),
      ]);
    } catch (failure) { setError(message(failure)); }
    finally { setSaving(false); }
  }

  async function retry() {
    if (!entry) return;
    setVideoError(false);
    setError('');
    try {
      await api('/entries/' + entry.id + '/process' + (isVideo ? '?video=1' : ''), 'POST');
      await details.refetch();
    } catch (failure) { setError(message(failure)); }
  }

  function trapTab(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return;
    const focusable = overlay.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), select:not(:disabled), video[controls]',
    );
    if (!focusable?.length) { event.preventDefault(); overlay.current?.focus(); return; }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  if (!entry) return null;

  return <div className={`lightbox ${styles.viewer}`} role="dialog" aria-modal="true" aria-label={entry.name} tabIndex={-1}
    ref={overlay} onKeyDown={trapTab}
    onTouchStart={(event) => {
      if (zoom > 100) return;
      if (event.target instanceof Element && event.target.closest('video, audio, button, a, select, .video-frame')) return;
      startTouch.current = { x: event.touches[0]?.clientX ?? 0, y: event.touches[0]?.clientY ?? 0 };
    }}
    onTouchEnd={(event) => {
      const start = startTouch.current;
      if (!start) return;
      const touch = event.changedTouches[0];
      const deltaX = (touch?.clientX ?? start.x) - start.x;
      const deltaY = (touch?.clientY ?? start.y) - start.y;
      if (Math.abs(deltaX) > 50 && Math.abs(deltaX) > Math.abs(deltaY) * 1.25) go(deltaX < 0 ? 1 : -1);
      startTouch.current = undefined;
    }}>
    <header className={`lightbox-bar ${styles.toolbar}`}>
      <button type="button" className="icon-button" aria-label={t('drive.close')} title={t('drive.close')} onClick={onClose}><X size={20} /></button>
      <div className={styles.titleBlock}>
        <span className="lightbox-title" title={entry.name}>{entry.name}</span>
        <span className={styles.meta}>
          {formatBytes(entry.size, locale)}
          {dimensions && ` · ${dimensions.width}×${dimensions.height}`}
          {duration ? ` · ${formatDuration(duration)}` : ''}
        </span>
      </div>
      <span className={styles.position} aria-live="polite">{t('viewer.position', { current: index + 1, total: items.length })}</span>
      <div className={`actions ${styles.tools}`}>
        {isImage && imageReady && <>
          <button type="button" className="icon-button" aria-label={t('viewer.zoomIn')} title={t('viewer.zoomIn')} disabled={zoom >= MAX_ZOOM} onClick={() => setZoom(value => Math.min(MAX_ZOOM, value + ZOOM_STEP))}><ZoomIn size={18} /></button>
          <button type="button" className="icon-button" aria-label={t('viewer.zoomOut')} title={t('viewer.zoomOut')} disabled={zoom <= MIN_ZOOM} onClick={() => setZoom(value => Math.max(MIN_ZOOM, value - ZOOM_STEP))}><ZoomOut size={18} /></button>
          <button type="button" className="icon-button" aria-label={t('viewer.zoomReset')} title={t('viewer.zoomReset')} disabled={zoom === 100} onClick={() => setZoom(100)}>{zoom}%</button>
          <button type="button" className="icon-button" aria-label={t('viewer.rotate')} title={t('viewer.rotate')} onClick={() => setRotation(deg => (deg + 90) % 360)}><RotateCw size={18} /></button>
        </>}
        {isText && fetchEntry && canDownload && textContent !== undefined && !editing && (
          <button type="button" className="icon-button" aria-label={t('viewer.edit')} title={t('viewer.edit')}
            onClick={() => { setDraft(textContent); setEditing(true); }}><Pencil size={18} /></button>
        )}
        <button type="button" className="icon-button" onClick={() => void toggleFullscreen()}
          aria-label={t(isFullscreen ? 'viewer.exitFullscreen' : 'viewer.fullscreen')}
          title={t(isFullscreen ? 'viewer.exitFullscreen' : 'viewer.fullscreen')}>
          {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
        {canDownload && <a className="icon-button" href={urlFor(entry, 'download')} aria-label={t('drive.downloadOriginal')} title={t('drive.downloadOriginal')}><Download size={18} /></a>}
      </div>
    </header>
    <div className="lightbox-stage">
      {items.length > 1 && <button type="button" className="lightbox-nav" aria-label={t('viewer.prev')} title={t('viewer.prev')} disabled={index === 0} onClick={() => go(-1)}><ChevronLeft size={28} /></button>}
      <div className={`lightbox-media ${styles.media} ${zoom > 100 ? styles.zoomed : ''}`}>
        {isImage && imageReady && <img className={styles.image} src={urlFor(entry, 'preview')} alt={entry.name}
          style={{ width: `${zoom}%`, ...(rotation ? { transform: `rotate(${rotation}deg)` } : {}) }}
          onDoubleClick={() => setZoom(value => (value !== 100 ? 100 : 200))}
          onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />}
        {isVideo && videoReady && <div className={`video-frame ${styles.videoFrame}`} ref={videoFrame}>
          <video ref={video} key={entry.id} src={urlFor(entry, 'preview')} poster={entry.hasPreview ? urlFor(entry, 'thumb') : undefined}
            controls playsInline preload="metadata"
            onLoadedMetadata={(event) => {
              event.currentTarget.playbackRate = playbackRate;
              setDuration(event.currentTarget.duration);
            }}
            onError={() => {
              setVideoError(true);
              setError(t('viewer.videoPlaybackError'));
            }} />
          <div className={styles.videoTools}>
            <label>{t('viewer.speed')}
              <select value={playbackRate} aria-label={t('viewer.speed')} onChange={(event) => {
                const rate = Number(event.target.value);
                setPlaybackRate(rate);
                if (video.current) video.current.playbackRate = rate;
              }}>
                {playbackRates.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              </select>
            </label>
          </div>
        </div>}
        {isAudio && <audio key={entry.id} src={urlFor(entry, 'preview')} controls preload="metadata" />}
        {docLoading && <p className="lightbox-status" role="status">{t('viewer.documentLoading')}</p>}
        {isText && textContent !== undefined && (editing ? (
          <div className={styles.textEditorWrap}>
            <textarea className={styles.textEditor} value={draft} disabled={saving} maxLength={512_000}
              aria-label={entry.name} onChange={(event) => setDraft(event.target.value)} />
            <div className="actions">
              <button type="button" className="secondary" disabled={saving} onClick={() => setEditing(false)}>{t('panel.cancel')}</button>
              <button type="button" className="primary" disabled={saving} onClick={() => void saveText()}><Save size={16} /> {t('viewer.save')}</button>
            </div>
          </div>
        ) : <pre className={styles.textPreview}>{textContent}</pre>)}
        {isPdf && pdfUrl && <iframe className={styles.pdfPreview} title={entry.name} src={pdfUrl} />}
        {isVideo && !videoReady && entry.hasPreview && <img className={styles.image} src={urlFor(entry, 'thumb')} alt={entry.name} />}
        {(isImage && !imageReady) || (isVideo && !videoReady) ? <p className="lightbox-status" role="status">{entry.mediaStatus === 'failed' ? t('drive.previewFailed') : t('drive.preparing')}</p> : null}
        {(needsAction || (fetchEntry && videoError)) && <button type="button" className="secondary" onClick={() => void retry()}><RotateCcw size={16} /> {entry.mediaStatus === 'failed' ? t('drive.retryPreview') : t('drive.prepareVideo')}</button>}
      </div>
      {items.length > 1 && <button type="button" className="lightbox-nav" aria-label={t('viewer.next')} title={t('viewer.next')} disabled={index === items.length - 1} onClick={() => go(1)}><ChevronRight size={28} /></button>}
    </div>
    {items.length > 1 && <nav className={styles.filmstrip} aria-label={t('viewer.filmstrip')}>
      {items.map((item, itemIndex) => <button key={item.id} type="button"
        ref={itemIndex === index ? activeThumb : undefined}
        className={`${styles.filmstripItem} ${itemIndex === index ? styles.filmstripActive : ''}`}
        aria-label={item.name} aria-current={itemIndex === index ? 'true' : undefined}
        onClick={() => { setZoom(100); setRotation(0); setError(''); onIndexChange(itemIndex); }}>
        {(item.mime.startsWith('image/') || item.mime.startsWith('video/')) && (item.hasPreview || item.mediaStatus === 'ready')
          ? <img src={urlFor(item, 'thumb')} alt="" />
          : <FileText size={18} aria-hidden="true" />}
      </button>)}
    </nav>}
    {error && <p className="lightbox-error" role="alert">{error}</p>}
  </div>;
}
