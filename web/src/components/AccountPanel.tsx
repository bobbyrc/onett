import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, changePassword } from '../api';
import { signOut, useMe } from '../auth';
import { errorMessage } from '../lib/format';
import { setThemePref, themePref, type ThemePref } from '../lib/theme';
import { Button } from './Button';
import { Field } from './Field';
import { Modal } from './Modal';

const MIN_PASSWORD = 12;
const NOTICE_MS = 3_000;

const THEMES: { pref: ThemePref; label: string }[] = [
  { pref: 'light', label: 'Light' },
  { pref: 'dark', label: 'Dark' },
  { pref: 'system', label: 'System' },
];

/**
 * The account button in the top bar and the menu it opens: who is signed in, the theme switch
 * (light, dark or the system's, remembered in this browser), sign-out and change-password.
 * `children` go in the menu between the theme and the account's actions: the shell puts the
 * pause switch there for phones. The dialog is portalled to the body so it is not placed inside
 * the menu.
 */
export function AccountPanel({ children }: { children?: ReactNode }) {
  const me = useMe();
  const details = useRef<HTMLDetailsElement>(null);
  const [theme, setTheme] = useState<ThemePref>(themePref);
  const [changing, setChanging] = useState(false);
  const [notice, setNotice] = useState(false);
  const themeLabel = useId();

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(false), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // While the menu is open, Escape and a click outside it close it. Escape puts focus back on
  // the button, since the control that had it is gone. The handlers ask the element itself
  // whether it is open: its toggle event arrives a moment after it opens, and an Escape pressed
  // in that moment must still close it.
  useEffect(() => {
    const close = () => details.current?.removeAttribute('open');
    const onPointerDown = (event: PointerEvent) => {
      if (details.current?.open && !details.current.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details.current?.open) return;
      close();
      details.current?.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  if (!me) return null;

  return (
    <div className="account">
      <details ref={details}>
        <summary aria-label={`Account: ${me.username}`}>
          <span className="account-button-name">{me.username}</span>
        </summary>
        <div className="menu">
          <p className="account-name">
            {me.username}
            <span className="account-role">
              {' '}
              (<span className="sr-only">role: </span>
              {me.role})
            </span>
          </p>
          <div className="menu-group">
            <span className="menu-label" id={themeLabel}>
              Theme
            </span>
            <div className="segmented" role="group" aria-labelledby={themeLabel}>
              {THEMES.map(({ pref, label }) => (
                <button
                  key={pref}
                  type="button"
                  className={pref === theme ? 'on' : undefined}
                  aria-pressed={pref === theme}
                  onClick={() => {
                    setThemePref(pref);
                    setTheme(pref);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {children}
          <div className="menu-actions">
            <button
              type="button"
              className="link-button"
              onClick={() => {
                details.current?.removeAttribute('open');
                setNotice(false);
                setChanging(true);
              }}
            >
              Change password
            </button>
            <button type="button" className="link-button" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>
      </details>
      {notice ? (
        <p className="account-notice" role="status">
          Password changed.
        </p>
      ) : null}
      {changing
        ? createPortal(
            <ChangePassword
              onClose={() => setChanging(false)}
              onSaved={() => {
                setChanging(false);
                setNotice(true);
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

/**
 * The words for a refused password change. 403 is a wrong current password, 429 is the lockout
 * after too many tries, and 422 carries the server's own reason (for example, too short). A 401
 * never gets here as a password problem: it means the session ended, and the app signs out.
 */
function passwordChangeMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 403) return 'The current password is wrong.';
  if (err instanceof ApiError && err.status === 429) return 'Too many attempts. Try again in a few minutes.';
  return errorMessage(err);
}

function ChangePassword({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (next !== confirm) return setError('The passwords do not match.');
    if (next.length < MIN_PASSWORD) return setError(`The password must be at least ${MIN_PASSWORD} characters.`);
    setBusy(true);
    try {
      await changePassword(current, next);
      onSaved();
    } catch (err) {
      setBusy(false);
      setError(passwordChangeMessage(err));
    }
  };

  return (
    <Modal open title="Change password" onClose={onClose}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <Field label="Current password">
          <input
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </Field>
        <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
          <input
            type="password"
            autoComplete="new-password"
            required
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        </Field>
        <Field label="Confirm">
          <input
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
        {error ? (
          <p className="error-line" role="alert">
            {error}
          </p>
        ) : null}
        <div className="row-actions">
          <Button type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}
