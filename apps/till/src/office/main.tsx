import '@fontsource-variable/plus-jakarta-sans';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/duotone';
import '../base.css';
import './office.css';
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { call, NO_NET, Unreachable, type Business } from './api.ts';
import { Code, Door, Setup, SignIn } from './door.tsx';
import { Catalogue } from './catalogue.tsx';
import './products.css';
import '../staff.css';
import { Activity, Shifts, Staff } from './staff.tsx';
import '../stock.css';
import '../money.css';
import { CheckCount, ProductStock, ReceiveStock, StockPage } from './stock.tsx';
import { ConnectPaystack, CreditPage, CustomerPage, More, MomoPage, Reports, Today } from './money.tsx';
import { Tills } from './tills.tsx';
import { Icon, Note } from '../ui.tsx';

type Screen =
  | { at: 'loading' | 'signin' | 'code' | 'unreachable' | 'not-owner' }
  | { at: 'setup' }
  | { at: 'tills'; business: Business; name: string };

const PAGES = [['#today', 'house', 'Today'], ['#stock', 'stack', 'Stock'], ['#credit', 'notebook', 'Credit'], ['#reports', 'chart-bar', 'Reports'],
  ['#momo', 'device-mobile', 'MoMo'], ['#tills', 'devices', 'Tills'], ['#products', 'package', 'Products'], ['#staff', 'users', 'Staff'], ['#shifts', 'money', 'Shifts'], ['#activity', 'list-checks', 'Activity']] as const;

/** The frame around the signed-in pages. Which page is shown is in the address, so a reload stays put. */
function Shop({ business, name, dark, onTheme, onSignOut }: { business: Business; name: string; dark: boolean; onTheme: () => void; onSignOut: () => void }) {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const changed = () => setHash(location.hash);
    addEventListener('hashchange', changed);
    return () => removeEventListener('hashchange', changed);
  }, []);
  // '#stock/receive', '#stock/<product>' and '#count/<id>' all sit under Stock
  const [first, second] = hash.split('/');
  const page = first === '#count' ? '#stock' : first === '#more' ? '#more' : PAGES.find(p => p[0] === first)?.[0] ?? '#today';
  const view = { businessId: business.id, onSignOut };
  return <div className="shell">
    <nav className="nav many" aria-label="Screens">
      <span className="logo" aria-hidden="true"><Icon name="storefront" bold /></span>
      {PAGES.map(([to, icon, label], i) => <a key={to} href={to} className={i > 3 ? 'not-phone' : undefined} aria-current={to === page ? 'page' : undefined}><Icon name={icon} />{label}</a>)}
      {/* a phone has room for four screens and the rest */}
      <a href="#more" className="only-phone" aria-current={page === '#more' ? 'page' : undefined}><Icon name="dots-three-outline" />More</a>
      <span className="avatar" title={`Signed in: ${name}`}>{name.slice(0, 1).toUpperCase()}</span>
    </nav>
    <div className="stage">
      <header className="top">
        <div className="who"><b>{business.name}</b><span className="muted small hide">{name}</span></div>
        <button className="round" aria-label="Switch light or dark" onClick={onTheme}><Icon name={dark ? 'sun' : 'moon'} /></button>
        <button className="round" aria-label="Sign out" title="Sign out" onClick={onSignOut}><Icon name="sign-out" /></button>
      </header>
      <main><div className="page">
        {first === '#count' && second ? <CheckCount key={second} id={second} {...view} />
          : page === '#today' ? <Today {...view} />
          : page === '#credit' ? second ? <CustomerPage key={second} id={second} {...view} /> : <CreditPage {...view} />
          : page === '#reports' ? <Reports {...view} />
          : page === '#momo' ? second === 'paystack' ? <ConnectPaystack {...view} /> : <MomoPage {...view} />
          : page === '#more' ? <More links={PAGES.slice(4)} />
          : page === '#stock' ? second === 'receive' ? <ReceiveStock {...view} /> : second ? <ProductStock key={second} id={second} {...view} /> : <StockPage {...view} />
          : page === '#products' ? <Catalogue {...view} /> : page === '#staff' ? <Staff {...view} /> : page === '#shifts' ? <Shifts {...view} />
          : page === '#activity' ? <Activity {...view} /> : <Tills business={business} onSignOut={onSignOut} />}
      </div></main>
    </div>
  </div>;
}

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
    case 'tills': return <Shop business={screen.business} name={screen.name} dark={dark} onSignOut={signOut}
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
