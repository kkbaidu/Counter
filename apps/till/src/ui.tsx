import gsap from 'gsap';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';

export const Icon = ({ name, bold }: { name: string; bold?: boolean }) =>
  <i className={`${bold ? 'ph-bold' : 'ph-duotone'} ph-${name}`} aria-hidden="true" />;

const watch = (changed: () => void) => {
  addEventListener('online', changed);
  addEventListener('offline', changed);
  return () => { removeEventListener('online', changed); removeEventListener('offline', changed); };
};
export const useOnline = () => useSyncExternalStore(watch, () => navigator.onLine);

/** Fades children in. Always finishes, even if frames are throttled. Does nothing with reduced motion. */
export function useEnter<T extends HTMLElement>(selector: string, key: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden || !ref.current) return;
    const context = gsap.context(() => {
      const t = gsap.from(selector, { y: 14, opacity: 0, duration: .45, stagger: .05, ease: 'power2.out' });
      setTimeout(() => t.progress(1), 1200);
    }, ref);
    return () => context.revert();
  }, [selector, key]);
  return ref;
}

export function Dialog({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // opening moves focus to the close button, so say where it should be instead
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
  }, []);
  // if the one who opened it keeps it (to ask "are you sure?"), it comes back after the browser shut it
  const closed = () => { onClose(); setTimeout(() => { if (ref.current && !ref.current.open) ref.current.showModal(); }); };
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby="dtitle" onClose={closed} onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="dhead"><h2 id="dtitle">{title}</h2>
      <button className="round" aria-label="Close" onClick={onClose}><Icon name="x" bold /></button></div>
    <div className="stack">{children}</div>
  </dialog>;
}

export const Note = ({ kind = '', icon, children }: { kind?: 'bad' | 'warn' | ''; icon: string; children: ReactNode }) =>
  <p className={`note ${kind}`} role={kind === 'bad' ? 'alert' : 'status'}><Icon name={icon} /><span>{children}</span></p>;
