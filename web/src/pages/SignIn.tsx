import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api';
import { checkAuthState, setUp, signIn } from '../auth';
import { BrandMark } from '../components/BrandMark';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { cx, errorMessage } from '../lib/format';
import { usePageTitle } from '../lib/pageTitle';
import { setupCodeFromHash } from '../lib/setupCode';
import './settings.css';
import './SignIn.css';

const MIN_PASSWORD = 12;

/**
 * The sign-in sheet. With `setup` true it creates the first owner account instead: onett has
 * no users yet. Creating the first account needs the setup code from the address `onett open`
 * opens; without it the sheet says to run that command. `expired` shows that a signed-in session
 * ended and asks for sign-in again.
 */
export function SignIn({ setup, expired }: { setup: boolean; expired: boolean }) {
  const [mode, setMode] = useState<'setup' | 'signin'>(setup ? 'setup' : 'signin');
  // Follow the server's answer when it changes (for example after a reload of the sign-in state).
  useEffect(() => setMode(setup ? 'setup' : 'signin'), [setup]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [uncertainCreate, setUncertainCreate] = useState(false);
  const [checkingCreate, setCheckingCreate] = useState(false);
  const [checkTimedOut, setCheckTimedOut] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  // Field checks start only after the reader has left a field, so typing is not interrupted by a warning.
  const [passwordLeft, setPasswordLeft] = useState(false);
  const [confirmLeft, setConfirmLeft] = useState(false);
  const checkID = useRef(0);
  const creating = mode === 'setup';
  const passwordShort = creating && passwordLeft && password !== '' && password.length < MIN_PASSWORD;
  const confirmWrong = creating && confirmLeft && confirm !== '' && confirm !== password;
  usePageTitle(creating ? 'Create the owner account' : 'Sign in');
  // `onett open` puts the setup code after # in the address. It is read once, then removed
  // from the address bar so it does not stay in the page's address.
  const [code, setCode] = useState(() => setupCodeFromHash(window.location.hash));
  // A receipt is a distinct attempt even when the same code is pasted again.
  const receiptID = useRef(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    // A link pasted into a page that is already open changes only the hash, with no reload.
    const onHashChange = () => {
      const pasted = setupCodeFromHash(window.location.hash);
      if (pasted) {
        // Clear every received fragment immediately, even if it repeats the current code.
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        if (modeRef.current !== 'setup') return;
        receiptID.current++;
        setCode(pasted);
        setError(null);
        setNotice('Setup link received. Select Create account to continue.');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  useEffect(() => {
    if (code) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, [code]);
  const needsLink = creating && !code;

  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      setSlow(true);
      setStatusMessage('Still waiting for onett. Check your connection.');
    }, 5_000);
    return () => clearTimeout(timer);
  }, [busy]);

  const checkCreate = async () => {
    if (checkingCreate && !checkTimedOut) return;
    const id = ++checkID.current;
    setCheckTimedOut(false);
    setSlow(false);
    setStatusMessage('');
    setCheckingCreate(true);
    const timer = setTimeout(() => setCheckTimedOut(true), 5_000);
    try {
      const current = await checkAuthState();
      if (id !== checkID.current) return;
      setUncertainCreate(false);
      setError(null);
      setCheckingCreate(false);
      if (current.status === 'signed-out') {
        setMode('signin');
        setPassword('');
        setConfirm('');
      }
    } catch {
      if (id !== checkID.current) return;
      setError('Couldn’t check the connection. Try again.');
    } finally {
      clearTimeout(timer);
      if (id === checkID.current) setCheckingCreate(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setStatusMessage('');
    setNotice(null);
    if (creating) {
      if (password !== confirm) return setError('The passwords do not match.');
      if (password.length < MIN_PASSWORD) return setError(`The password must be at least ${MIN_PASSWORD} characters.`);
    }
    if (busy) return;
    setSlow(false);
    setBusy(true);
    const submittedReceiptID = receiptID.current;
    try {
      if (creating) await setUp(username, password, code);
      else await signIn(username, password);
      // On success the App switches to the signed-in screen and this sheet unmounts.
    } catch (err) {
      const ownerAlreadyExists =
        err instanceof ApiError && creating && modeRef.current === 'setup' && err.status === 409;
      // A 409 is authoritative even if a replacement link arrived while the request was pending:
      // the server has confirmed that setup is complete, so this tab must offer sign-in.
      setBusy(false);
      setSlow(false);
      setStatusMessage('');
      // A replaced link does not cancel the request. Once it settles, ignore errors tied to
      // that old receipt unless the server has authoritatively confirmed setup is complete.
      if (creating && !ownerAlreadyExists && (modeRef.current !== 'setup' || receiptID.current !== submittedReceiptID)) {
        if (!(err instanceof ApiError) || err.status >= 500) {
          setUncertainCreate(true);
          setError('Couldn’t confirm that the account was created.');
          setNotice(null);
        }
        return;
      }
      if (creating && (!(err instanceof ApiError) || err.status >= 500)) {
        setUncertainCreate(true);
        setError('Couldn’t confirm that the account was created.');
      } else if (!creating && (!(err instanceof ApiError) || err.status >= 500)) {
        setError('Couldn’t finish signing in. Check your connection and try again.');
      } else if (err instanceof ApiError && creating && err.status === 409) {
        // Someone else finished setup first: the owner exists, so this is a sign-in now.
        modeRef.current = 'signin';
        setMode('signin');
        setError(null);
        setNotice('An owner account already exists. Sign in.');
        setPassword('');
        setConfirm('');
      } else if (err instanceof ApiError && creating && err.status === 403) {
        setError('This setup link didn’t work.');
      } else if (err instanceof ApiError && !creating && err.status === 401) {
        setError('Wrong username or password.');
      } else if (err instanceof ApiError && !creating && err.status === 429) {
        setError('Too many attempts. Try again in a few minutes.');
      } else {
        setError(errorMessage(err));
      }
    }
  };

  return (
    <div className="connect">
      <main className="auth">
        <span className={cx('auth-wordmark', (busy || checkingCreate) && 'is-working')}>
          <BrandMark />
          onett
        </span>
        <p className="auth-tagline">A software factory that runs by itself.</p>
        <div className="card connect-card auth-card fx-enter">
          <p className="muted pending-status" role="status" aria-live="polite" aria-atomic="true">{statusMessage}</p>
          <form onSubmit={(event) => void submit(event)} aria-busy={busy}>
            {creating ? (
              <ol className="auth-steps" aria-label="Setting up onett">
                <li aria-current="step"><span className="auth-step-n">1</span>Create the owner account</li>
                <li><span className="auth-step-n">2</span>Add a project</li>
                <li><span className="auth-step-n">3</span>Give it a first task</li>
              </ol>
            ) : null}
            <h1>{creating ? 'Create the owner account' : 'Sign in'}</h1>

        {needsLink ? (
          <>
            <ol className="auth-howto">
              <li>On the machine running onett, run <code>onett open</code>.</li>
              <li>If it prints a link, open that link in this browser.</li>
            </ol>
            <p className="muted small">Already have the link? Paste it into this tab’s address bar; this page picks it up.</p>
          </>
        ) : (
          <>
            {creating ? (
              <p className="muted">
                This account can change settings and add other people. Create it before you make onett reachable from
                other machines.
              </p>
            ) : null}
            {!creating && expired ? <p className="muted">Your session ended. Sign in again.</p> : null}
            {notice ? <p className="auth-notice">{notice}</p> : null}
            <Field
              label="Username"
              hint={creating ? 'Lowercase letters, digits, dots, dashes and underscores.' : undefined}
            >
              <input
                type="text"
                name="username"
                autoComplete="username"
                autoFocus
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </Field>
            <Field
              label="Password"
              hint={
                passwordShort ? (
                  <span className="field-error">Use at least {MIN_PASSWORD} characters. This one has {password.length}.</span>
                ) : creating ? (
                  `At least ${MIN_PASSWORD} characters.`
                ) : undefined
              }
            >
              <input
                type="password"
                name="password"
                autoComplete={creating ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onBlur={() => setPasswordLeft(true)}
                aria-invalid={passwordShort || undefined}
              />
            </Field>
            {creating ? (
              <Field
                label="Confirm password"
                hint={confirmWrong ? <span className="field-error">The passwords do not match.</span> : undefined}
              >
                <input
                  type="password"
                  name="confirm"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  onBlur={() => setConfirmLeft(true)}
                  aria-invalid={confirmWrong || undefined}
                />
              </Field>
            ) : null}

            {error ? (
              <p className="error-line" role="alert">
                <span>
                  {error === 'This setup link didn’t work.' ? (
                    <>This setup link didn’t work. Run <code>onett open</code> on the machine running onett, then open the link it gives you.</>
                  ) : error}
                </span>
              </p>
            ) : null}
            {uncertainCreate || (checkingCreate && slow) ? (
              <Button type="button" variant="secondary" disabled={checkingCreate && !checkTimedOut} onClick={() => void checkCreate()}>
                Check connection
              </Button>
            ) : null}
            <Button type="submit" variant="primary" disabled={busy || uncertainCreate}>
              {busy ? (creating ? 'Creating account…' : 'Signing in…') : creating ? 'Create account' : 'Sign in'}
            </Button>
          </>
        )}
          </form>
        </div>
      </main>
    </div>
  );
}
