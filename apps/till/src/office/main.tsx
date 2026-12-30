import '@fontsource-variable/plus-jakarta-sans';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/duotone';
import '../base.css';
import './office.css';
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { call, NO_NET, Unreachable, type Business } from './api.ts';
import { Code, Door, Setup, SignIn } from './door.tsx';
import { Tills } from './tills.tsx';
import { Note } from '../ui.tsx';

type Screen =
  | { at: 'loading' | 'signin' | 'code' | 'unreachable' | 'not-owner' }
  | { at: 'setup' }
  | { at: 'tills'; business: Business; name: string };

function App() {
  const [screen, setScreen] = useState<Screen>({ at: 'loading' });
  const [password, setPassword] = useState<string | null>(null);
  const [dark, setDark] = useState(() => (localStorage.getItem('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark');
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);

  /** Where does this person belong? The server says. */
  const find = useCallback(async () => {
    try {
      const r = await call('/owner/me');
      if (r.status === 401) return setScreen({ at: 'signin' });
      if (!r.ok) return setScreen({ at: 'unreachable' });
      if (!r.data.twoFactor) return setScreen({ at: 'setup' });
      setPassword(null);
      const business = r.data.businesses[0];
      setScreen(business ? { at: 'tills', business, name: r.data.name } : { at: 'not-owner' });
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      setScreen({ at: 'unreachable' });
    }
  }, []);
  useEffect(() => { void find(); }, [find]);

  const signOut = useCallback(() => {
    setPassword(null);
    void call('/api/auth/sign-out', {}).catch(() => {}).then(() => setScreen({ at: 'signin' }));
  }, []);

  switch (screen.at) {
    case 'loading': return <p className="loading">Opening…</p>;
    case 'signin': return <SignIn onPassword={(typed, needsCode) => { setPassword(typed); if (needsCode) setScreen({ at: 'code' }); else void find(); }} />;
    case 'code': return <Code onDone={() => void find()} />;
    case 'setup': return <Setup password={password} onDone={() => void find()} />;
    case 'tills': return <Tills business={screen.business} name={screen.name} dark={dark} onSignOut={signOut}
      onTheme={() => { localStorage.setItem('theme', dark ? 'light' : 'dark'); setDark(!dark); }} />;
    case 'not-owner': return <Door screen="not-owner"><h1>Owners only</h1>
      <p className="muted">This account is not an owner of a shop. Ask the owner.</p>
      <button className="primary" onClick={signOut}>Sign out</button></Door>;
    case 'unreachable': return <Door screen="unreachable"><h1>No connection</h1>
      <Note kind="warn" icon="cloud-slash">{NO_NET}</Note>
      <button className="primary" onClick={() => void find()}>Try again</button></Door>;
  }
}

createRoot(document.getElementById('app')!).render(<App />);
