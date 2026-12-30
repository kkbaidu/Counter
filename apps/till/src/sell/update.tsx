// The app is stored on the till, so a new version waits until someone takes it.
// Reloading the page is not enough: the stored copy has to be told to make way.
import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { Icon } from '../ui.tsx';

let ready = false;
const watching = new Set<() => void>();
const apply = registerSW({
  immediate: true,
  onNeedRefresh() { ready = true; watching.forEach(tell => tell()); },
  // a till can stay open for days, so ask now and then
  onRegisteredSW(_, registration) {
    const check = () => { if (navigator.onLine) void registration?.update().catch(() => {}); };
    setInterval(check, 60 * 60 * 1000);
    addEventListener('online', check);
  },
});

/** `selling` holds the update back, because a sale not yet taken would be lost in the reload. */
export function Update({ selling }: { selling: boolean }) {
  const show = useSyncExternalStore(tell => { watching.add(tell); return () => watching.delete(tell); }, () => ready);
  if (!show) return null;
  return <div className="note update" role="status"><Icon name="arrows-clockwise" />
    <span><b>A new version is ready.</b>{selling && ' Finish this sale first.'}</span>
    <button disabled={selling} onClick={() => void apply(true)}>Update now</button></div>;
}
