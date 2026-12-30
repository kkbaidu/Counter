import { useState } from 'react';
import { Icon } from '../ui.tsx';

/** A product's photo, or a plain basket when there is none or it has not reached this till. */
export function Photo({ src, className = '' }: { src?: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return <span className={`ph-box ${className}`}>
    {src && failed !== src ? <img src={src} alt="" crossOrigin="anonymous" onError={() => setFailed(src)} /> : <Icon name="basket" />}
  </span>;
}

/** Fetches every photo once, so the tiles still show with no internet. */
export async function keepPhotos(urls: (string | null)[]) {
  if (!('caches' in window)) return;
  const cache = await caches.open('photos');
  await Promise.all(urls.map(async url => url && !(await cache.match(url)) && cache.add(url).catch(() => {})));
}
