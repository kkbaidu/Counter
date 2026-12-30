// The way in: sign in, the 6-digit code, first-time setup and backup codes.
import QRCode from 'qrcode';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { call, NO_NET, tooMany, Unreachable, type Reply } from './api.ts';
import { Icon, Note, useEnter, useOnline } from '../ui.tsx';

export function Door({ screen, children }: { screen: string; children: ReactNode }) {
  const online = useOnline();
  const ref = useEnter<HTMLDivElement>('.form>*', screen);
  return <div className="door">
    <div className="shot"><p>See your shop from anywhere.</p></div>
    <main className="side-form"><div className="form" ref={ref}>
      <span className="logo" aria-hidden="true"><Icon name="storefront" bold /></span>
      {!online && <Note kind="warn" icon="cloud-slash">No internet. This part needs it. Your tills keep selling.</Note>}
      {children}
    </div></main>
  </div>;
}

/** Sends a form once at a time and turns the answer into a sentence. */
function useSend(wrong: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  async function send(path: string, body: object, done: (r: Reply) => void) {
    setBusy(true);
    setError(null);
    try {
      const r = await call(path, body);
      if (r.ok) done(r);
      else if (r.status === 429) setError(<Note kind="bad" icon="hourglass">{tooMany(r)}</Note>);
      else setError(<Note kind="bad" icon="warning-circle">{r.status < 500 ? wrong : 'Something went wrong. Try again.'}</Note>);
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      setError(<Note kind="warn" icon="cloud-slash">{NO_NET}</Note>);
    }
    setBusy(false);
  }
  return { busy, error, send };
}
const field = (e: FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) ?? '').trim();

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  const online = useOnline();
  return <button className="primary" disabled={busy || !online}>{children}</button>;
}

function Password({ autoComplete }: { autoComplete: string }) {
  const [shown, setShown] = useState(false);
  return <div className="secret">
    <input id="password" name="password" type={shown ? 'text' : 'password'} autoComplete={autoComplete} required />
    <button type="button" className="round" aria-label={shown ? 'Hide characters' : 'Show characters'} onClick={() => setShown(!shown)}><Icon name={shown ? 'eye-slash' : 'eye'} /></button>
  </div>;
}

export function SignIn({ onPassword }: { onPassword: (password: string, needsCode: boolean) => void }) {
  const { busy, error, send } = useSend('Email or password is wrong.');
  return <Door screen="signin"><form className="stack" onSubmit={e => {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get('password'));
    void send('/api/auth/sign-in/email', { email: field(e, 'email'), password }, r => onPassword(password, !!r.data?.twoFactorRedirect));
  }}>
    <h1>Sign in</h1>{error}
    <label className="f">Email<input name="email" type="email" autoComplete="username" spellCheck={false} placeholder="you@example.com" required /></label>
    <div className="f"><label htmlFor="password"><b>Password</b></label><Password autoComplete="current-password" /></div>
    <Submit busy={busy}>Sign in</Submit>
    <p className="muted small">Forgot your password? Ask whoever set up your account.</p>
  </form></Door>;
}

const CodeField = () => <label className="f">6-digit code
  <input className="digits" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" required autoFocus /></label>;

export function Code({ onDone }: { onDone: () => void }) {
  const [backup, setBackup] = useState(false);
  const { busy, error, send } = useSend('That code did not work. Check it and try again.');
  return <Door screen={backup ? 'backup-entry' : 'code'}><form className="stack" key={String(backup)} onSubmit={e => {
    e.preventDefault();
    void send(`/api/auth/two-factor/${backup ? 'verify-backup-code' : 'verify-totp'}`, { code: field(e, 'code') }, onDone);
  }}>
    <h1>{backup ? 'Use a backup code' : 'Enter your code'}</h1>
    <p className="muted">{backup ? 'Type one of the codes you saved. It works once.' : 'Open your authenticator app and type the code for Counter.'}</p>
    {error}
    {backup ? <label className="f">Backup code<input name="code" autoComplete="off" spellCheck={false} required autoFocus /></label> : <CodeField />}
    <Submit busy={busy}>Continue</Submit>
    <button type="button" className="plain" onClick={() => setBackup(!backup)}>{backup ? 'Use the app instead' : 'Use a backup code'}</button>
  </form></Door>;
}

type Enrolment = { qr: string; key: string; backupCodes: string[] };

/** `password` is what was just typed; after a reload it has to be asked for again. */
export function Setup({ password, onDone }: { password: string | null; onDone: () => void }) {
  const [typed, setTyped] = useState(password);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState<'no' | 'show' | 'copied'>('no');
  const { busy, error, send } = useSend('That code did not work. Check it and try again.');
  const asked = useRef('');

  useEffect(() => {
    // once per password: a second request would replace the key already on screen
    if (!typed || asked.current === typed) return;
    asked.current = typed;
    void (async () => {
      try {
        let r = await call('/api/auth/two-factor/enable', { password: typed });
        while (r.status === 429) {
          setProblem(tooMany(r));
          await new Promise(ok => setTimeout(ok, r.retryAfter * 1000));
          r = await call('/api/auth/two-factor/enable', { password: typed });
        }
        if (!r.ok) { setTyped(null); return setProblem('That password is wrong.'); }
        const secret = new URL(r.data.totpURI).searchParams.get('secret')!;
        setProblem('');
        setEnrolment({ qr: await QRCode.toDataURL(r.data.totpURI, { margin: 0, width: 344 }), key: secret.match(/.{1,4}/g)!.join(' '), backupCodes: r.data.backupCodes });
      } catch (e) {
        if (!(e instanceof Unreachable)) throw e;
        asked.current = '';
        setTyped(null);
        setProblem(NO_NET);
      }
    })();
  }, [typed]);

  if (saved !== 'no') return <Door screen="backup">
    <h1>Save your backup codes</h1>
    <p className="muted">If you lose your phone, each code gets you in once. Keep them somewhere safe. You won’t see them again.</p>
    <ul className="codes">{enrolment!.backupCodes.map(c => <li key={c}>{c}</li>)}</ul>
    <button className="wide-btn" onClick={() => void navigator.clipboard.writeText(enrolment!.backupCodes.join('\n')).then(() => setSaved('copied'))}>{saved === 'copied' ? 'Copied' : 'Copy codes'}</button>
    <button className="primary" onClick={onDone}>I’ve saved them</button>
  </Door>;

  if (!typed) return <Door screen="again"><form className="stack" onSubmit={e => { e.preventDefault(); setProblem(''); setTyped(String(new FormData(e.currentTarget).get('password'))); }}>
    <h1>Type your password again</h1><p className="muted">Then you can set up your authenticator app.</p>
    {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
    <div className="f"><label htmlFor="password"><b>Password</b></label><Password autoComplete="current-password" /></div>
    <Submit busy={false}>Continue</Submit>
  </form></Door>;

  return <Door screen="setup"><form className="stack" onSubmit={e => {
    e.preventDefault();
    void send('/api/auth/two-factor/verify-totp', { code: field(e, 'code') }, () => setSaved('show'));
  }}>
    <h1>Protect your account</h1>
    <p className="muted">Scan this with an authenticator app, such as Google Authenticator, then type the code it shows.</p>
    {problem && <Note kind="warn" icon="hourglass">{problem}</Note>}
    {enrolment ? <><img className="qr" src={enrolment.qr} alt="QR code for your authenticator app" />
      <p className="muted small">Can’t scan it? Type this key into the app:</p><p className="key">{enrolment.key}</p></> : <p className="muted">Getting your key…</p>}
    {error}
    <CodeField />
    <Submit busy={busy || !enrolment}>Turn on</Submit>
  </form></Door>;
}
