import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles, X } from 'lucide-react';
import Link from 'next/link';
import { useI18n } from '@/i18n/provider';
import { api } from '@/lib/api';
import { drivePath } from './routes';

const options = {
  type: { '': 'filterTypeAll', image: 'filterImage', video: 'filterVideo', audio: 'filterAudio', folder: 'folder', file: 'filterFile' },
  date: { '': 'filterDateAny', week: 'filterDateWeek', month: 'filterDateMonth', year: 'filterDateYear' },
  size: { '': 'filterSizeAny', small: 'filterSizeSmall', medium: 'filterSizeMedium', large: 'filterSizeLarge' },
  sort: { name: 'sortName', recent: 'sortRecent', size: 'sortSize' },
};
type Proposal = { q: string } & { [K in keyof typeof options]: keyof typeof options[K] };

export function SearchAssistant({ apply }: { apply: (proposal: Proposal) => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [proposal, setProposal] = useState<Proposal>();
  const key = useQuery({
    queryKey: ['deepseek'], queryFn: () => api<{ configured: boolean }>('/imports/deepseek'), enabled: open,
  });
  useEffect(() => () => request.current?.abort(), []);

  async function suggest(event: FormEvent) {
    event.preventDefault();
    if (busy || !prompt.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const result = await api<Proposal>('/imports/deepseek/filters', 'POST', { prompt, confirmed: true }, controller.signal);
      if (!controller.signal.aborted) setProposal(result);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <>
    <button type="button" className="icon-button assistant-open" title={t('ai.title')} aria-label={t('ai.title')}
      aria-haspopup="dialog" onClick={() => { setOpen(true); dialog.current?.showModal(); }}><Sparkles size={18} /></button>
    <dialog ref={dialog} aria-labelledby="assistant-title" onClose={() => {
      request.current?.abort();
      setOpen(false); setBusy(false); setFailed(false); setProposal(undefined); setPrompt('');
    }}>
      <div className="dialog-inner stack">
        <h2 id="assistant-title">{t('ai.title')}</h2>
        <button type="button" className="icon-button dialog-close" aria-label={t('drive.close')} onClick={() => dialog.current?.close()}><X size={18} /></button>
        {key.isError ? <button className="secondary" onClick={() => void key.refetch()}>{t('panel.retry')}</button>
          : !key.data ? <p role="status">{t('ai.loading')}</p>
          : !key.data.configured ? <>
            <p>{t('ai.setup')}</p><Link className="primary" href={drivePath('settings')}>{t('drive.section.settings')}</Link>
          </> : <form className="stack" onSubmit={suggest}>
            <label htmlFor="filter-prompt">{t('ai.query')}</label>
            <textarea id="filter-prompt" rows={3} placeholder={t('ai.example')} value={prompt} required maxLength={300}
              readOnly={busy} onChange={event => { setPrompt(event.target.value); setProposal(undefined); setFailed(false); }} />
            {proposal ? <>
              <strong role="status">{t('ai.review')}</strong>
              <ul>
                {proposal.q && <li>{t('ai.name', { name: proposal.q })}</li>}
                <li>{t('drive.' + options.type[proposal.type])}</li>
                <li>{t('drive.' + options.date[proposal.date])}</li>
                <li>{t('drive.' + options.size[proposal.size])}</li>
                <li>{t('drive.sortAria')} · {t('drive.' + options.sort[proposal.sort])}</li>
              </ul>
              <button type="button" className="primary" onClick={() => { apply(proposal); dialog.current?.close(); }}>{t('ai.apply')}</button>
            </> : <>
              <p>{t('ai.disclosure')}</p>
              {failed && <p role="alert" className="error">{t('ai.failed')}</p>}
              <button className="primary" disabled={busy || !prompt.trim()}>{t(busy ? 'ai.loading' : 'ai.send')}</button>
            </>}
          </form>}
      </div>
    </dialog>
  </>;
}
