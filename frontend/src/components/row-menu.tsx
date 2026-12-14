'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

type MenuPosition = { left: number; top: number };

export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  function show(x: number, y: number) {
    const margin = 8;
    const left = Math.max(margin, Math.min(x, window.innerWidth - 212 - margin));
    const top = Math.max(margin, Math.min(y, window.innerHeight - 414 - margin));
    setPosition({ left, top });
    setOpen(true);
  }

  useEffect(() => {
    const row = button.current?.closest('article');
    if (!row) return;
    let timer: number | undefined;
    let held = false;
    function cancel() { window.clearTimeout(timer); }
    function context(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('input, .row-menu, .result-location')) return;
      event.preventDefault();
      cancel();
      held = true;
      show(event.clientX, event.clientY);
    }
    function start(event: TouchEvent) {
      cancel();
      held = false;
      if (event.touches.length !== 1 || !(event.target instanceof Element) || !event.target.closest('.entry-button')) return;
      const { clientX, clientY } = event.touches[0];
      timer = window.setTimeout(() => { held = true; show(clientX, clientY); }, 500);
    }
    function end(event: TouchEvent) {
      cancel();
      if (held && event.cancelable) event.preventDefault();
      held = false;
    }
    row.addEventListener('contextmenu', context);
    row.addEventListener('touchstart', start, { passive: true });
    row.addEventListener('touchmove', cancel, { passive: true });
    row.addEventListener('touchcancel', cancel);
    row.addEventListener('touchend', end, { passive: false });
    return () => {
      cancel();
      row.removeEventListener('contextmenu', context);
      row.removeEventListener('touchstart', start);
      row.removeEventListener('touchmove', cancel);
      row.removeEventListener('touchcancel', cancel);
      row.removeEventListener('touchend', end);
    };
  }, []);

  useEffect(() => {
    if (!open || !position) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.type === 'scroll' && event.target === menu.current) return;
      if (event.type === 'pointerdown') {
        const target = event.target as Node | null;
        if (target && (menu.current?.contains(target) || button.current?.contains(target))) return;
      }
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        if (!items.length) return;
        event.preventDefault();
        const index = items.findIndex(item => item === document.activeElement);
        items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      }
      if (event.key === 'Escape') { setOpen(false); button.current?.focus(); }
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return <div className="row-menu">
    <button ref={button} type="button" className="icon-button row-menu-button" aria-haspopup="menu"
      aria-expanded={open} aria-label={label} onClick={event => {
        if (open) { setOpen(false); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        show(rect.right - 212, rect.bottom + 6);
      }}><MoreHorizontal size={18} /></button>
    {open && position && createPortal(
      <div ref={menu} className="row-menu-list" role="menu" aria-label={label}
        style={position}
        onClick={() => setOpen(false)}>{children}</div>,
      document.body,
    )}
  </div>;
}
