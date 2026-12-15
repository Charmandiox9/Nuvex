'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Maximize, Minimize, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { api, content, gql } from '@/lib/api';
import { message } from '@/lib/format';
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
};

const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function MediaViewer({ items, index, onClose, onIndexChange, hasNextPage = false, onNeedMore }: Props) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(100);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [error, setError] = useState('');
  const overlay = useRef<HTMLDivElement>(null);
  const videoFrame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const startTouch = useRef<{ x: number; y: number } | undefined>(undefined);
  const current = items[index];

  const details = useQuery({
    queryKey: ['viewer', current?.id],
    queryFn: () => gql<{ entry: Entry }>(previewQuery, { id: current!.id }).then((data) => data.entry),
    enabled: Boolean(current),
    refetchInterval: (query) => {
      const status = (query.state.data as Entry | undefined)?.mediaStatus;
      return status === 'queued' || status === 'processing' ? 2500 : false;
    },
  });
  const entry = details.data ?? current;
  const isVideo = Boolean(entry?.mime.startsWith('video/'));
  const isImage = Boolean(entry?.mime.startsWith('image/'));
  const isAudio = Boolean(entry?.mime.startsWith('audio/'));
  const imageReady = Boolean(entry && (entry.mediaStatus === 'ready' || entry.hasPreview));
  const videoReady = entry?.mediaStatus === 'ready';
  const needsAction = Boolean(entry && ['failed', 'needs-transcode'].includes(entry.mediaStatus));

  const go = useCallback((delta: number) => {
    const next = index + delta;
    if (next < 0 || next >= items.length) return;
    setZoom(100);
    setError('');
    onIndexChange(next);
  }, [index, items.length, onIndexChange]);

  useEffect(() => { setZoom(100); setPlaybackRate(1); setError(''); }, [current?.id]);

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

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === videoFrame.current);
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.fullscreenElement) { event.preventDefault(); void document.exitFullscreen(); }
        else onClose();
      }
      const inControl = event.target instanceof Element
        && event.target.closest('video, audio, select, input, textarea, [contenteditable="true"]');
      if (!inControl && event.key === 'ArrowRight') go(1);
      else if (!inControl && event.key === 'ArrowLeft') go(-1);
      else if ((event.key === '+' || event.key === '=') && isImage) setZoom(value => Math.min(300, value + 25));
      else if (event.key === '-' && isImage) setZoom(value => Math.max(100, value - 25));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, isImage, onClose]);

  useEffect(() => {
    if (hasNextPage && index >= items.length - 2) onNeedMore?.();
  }, [hasNextPage, index, items.length, onNeedMore]);

  async function retry() {
    if (!entry) return;
    setError('');
    try {
      await api('/entries/' + entry.id + '/process' + (isVideo ? '?video=1' : ''), 'POST');
      await details.refetch();
    } catch (failure) { setError(message(failure)); }
  }

  async function toggleFullscreen() {
    const target = videoFrame.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await target.requestFullscreen();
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
      <span className="lightbox-title" title={entry.name}>{entry.name}</span>
      <span className={styles.position} aria-live="polite">{t('viewer.position', { current: index + 1, total: items.length })}</span>
      <div className={`actions ${styles.tools}`}>
        {isImage && imageReady && <>
          <button type="button" className="icon-button" aria-label={t('viewer.zoomIn')} title={t('viewer.zoomIn')} disabled={zoom >= 300} onClick={() => setZoom(value => Math.min(300, value + 25))}><ZoomIn size={18} /></button>
          <button type="button" className="icon-button" aria-label={t('viewer.zoomOut')} title={t('viewer.zoomOut')} disabled={zoom <= 100} onClick={() => setZoom(value => Math.max(100, value - 25))}><ZoomOut size={18} /></button>
          <button type="button" className="icon-button" aria-label={t('viewer.zoomReset')} title={t('viewer.zoomReset')} disabled={zoom === 100} onClick={() => setZoom(100)}>{zoom}%</button>
        </>}
        <a className="icon-button" href={content(entry.id)} aria-label={t('drive.downloadOriginal')} title={t('drive.downloadOriginal')}><Download size={18} /></a>
      </div>
    </header>
    <div className="lightbox-stage">
      {items.length > 1 && <button type="button" className="lightbox-nav" aria-label={t('viewer.prev')} title={t('viewer.prev')} disabled={index === 0} onClick={() => go(-1)}><ChevronLeft size={28} /></button>}
      <div className={`lightbox-media ${styles.media} ${zoom > 100 ? styles.zoomed : ''}`}>
        {isImage && imageReady && <img className={styles.image} src={content(entry.id, 'preview')} alt={entry.name} style={{ width: `${zoom}%` }} />}
        {isVideo && videoReady && <div className={`video-frame ${styles.videoFrame}`} ref={videoFrame}>
          <video ref={video} key={entry.id} src={content(entry.id, 'preview')} controls playsInline preload="metadata"
            onLoadedMetadata={(event) => { event.currentTarget.playbackRate = playbackRate; }} />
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
            <button type="button" className="icon-button" onClick={() => void toggleFullscreen()}
              aria-label={t(isFullscreen ? 'viewer.exitFullscreen' : 'viewer.fullscreen')}
              title={t(isFullscreen ? 'viewer.exitFullscreen' : 'viewer.fullscreen')}>
              {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
            </button>
          </div>
        </div>}
        {isAudio && <audio key={entry.id} src={content(entry.id, 'preview')} controls preload="metadata" />}
        {isVideo && !videoReady && entry.hasPreview && <img className={styles.image} src={content(entry.id, 'thumb')} alt={entry.name} />}
        {(isImage && !imageReady) || (isVideo && !videoReady) ? <p className="lightbox-status" role="status">{entry.mediaStatus === 'failed' ? t('drive.previewFailed') : t('drive.preparing')}</p> : null}
        {needsAction && <button type="button" className="secondary" onClick={() => void retry()}><RotateCcw size={16} /> {entry.mediaStatus === 'failed' ? t('drive.retryPreview') : t('drive.prepareVideo')}</button>}
      </div>
      {items.length > 1 && <button type="button" className="lightbox-nav" aria-label={t('viewer.next')} title={t('viewer.next')} disabled={index === items.length - 1} onClick={() => go(1)}><ChevronRight size={28} /></button>}
    </div>
    {error && <p className="lightbox-error" role="alert">{error}</p>}
  </div>;
}
