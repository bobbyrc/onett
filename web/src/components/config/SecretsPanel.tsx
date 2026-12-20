// The Secrets panel on the Config page (owners only). It is write-only: it shows each name, whether
// it is set, where the value comes from and what the config refers it by, but it never asks for
// or shows a value. Set and Replace take a new value in a password field that is cleared after
// the save. See docs/api.md (GET/PUT/DELETE /secrets).
import { useState, type FormEvent } from 'react';
import { useDeleteSecret, usePutSecret, useSecrets } from '../../queries';
import { SECRET_NAME_RE as NAME_RE, isShadowed, secretStatus, sortSecrets, sourceLabel, valueProblem } from '../../lib/secrets';
import { cx } from '../../lib/format';
import type { SecretView } from '../../types';
import { Button } from '../Button';
import { Empty } from '../Empty';
import { ErrorLine } from '../ErrorLine';
import { Field } from '../Field';
import { Modal } from '../Modal';


export function SecretsPanel() {
  const secrets = useSecrets();
  const put = usePutSecret();
  const remove = useDeleteSecret();

  // The name whose value form is open ('' with `adding` for a brand-new name) and its input.
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  // The secret the delete dialog is asking about; null while it is closed.
  const [deleting, setDeleting] = useState<SecretView | null>(null);

  const closeForm = () => {
    setEditing(null);
    setAdding(false);
    setNewName('');
    setValue('');
  };

  const save = (name: string) => {
    setFailure(null);
    setNotice(null);
    put.mutate(
      { name, value },
      {
        onSuccess: (saved) => {
          closeForm();
          setNotice(
            saved.shadowed
              ? `${saved.name} is saved, but the daemon's own environment defines it and wins. Remove it there to use the saved value.`
              : `${saved.name} is saved.`,
          );
        },
        onError: setFailure,
      },
    );
  };

  const submit = (event: FormEvent, name: string) => {
    event.preventDefault();
    save(name);
  };

  const removeSecret = (name: string) => {
    setFailure(null);
    setNotice(null);
    remove.mutate(name, {
      onSuccess: () => setNotice(`${name} is removed.`),
      onError: setFailure,
    });
  };

  const list = sortSecrets(secrets.data?.secrets ?? []);
  const nameProblem = newName !== '' && !NAME_RE.test(newName) ? 'Use capital letters, digits and underscores.' : null;
  const valueIssue = value === '' ? null : valueProblem(value);

  const valueForm = (name: string) => (
    <form className="secret-form" onSubmit={(event) => submit(event, name)}>
      <Field
        label={`New value for ${name}`}
        hint={valueIssue ? <span className="field-error">{valueIssue}</span> : 'Stored in secrets.env. It is never shown again.'}
      >
        <input
          type="password"
          autoComplete="new-password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoFocus
        />
      </Field>
      {value === '' ? <span className="why">Type the value to save it.</span> : null}
      <div className="form-footer">
        <Button variant="ghost" onClick={closeForm}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={put.isPending || value === '' || valueIssue !== null}>
          {put.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </form>
  );

  return (
    <section className="secrets-panel" aria-label="Secrets">
      <p className="muted">
        Tokens, webhook URLs and keys live in <span className="mono">secrets.env</span>, next to the config. They can be
        set here but never read back. A saved secret applies at once, including to chat bots and notifiers.
      </p>
      {secrets.error ? (
        <div className="retry-row">
          <ErrorLine error={secrets.error} />
          <Button onClick={() => void secrets.refetch()}>Try again</Button>
        </div>
      ) : null}
      <ErrorLine error={failure} />
      {notice ? (
        <p className="secrets-notice st tone-ok" role="status">
          <span className="st-mark" aria-hidden="true" />
          {notice}
        </p>
      ) : null}

      {secrets.isPending ? (
        <div className="secrets-skel" role="status">
          <span className="sr-only">Loading secrets…</span>
          <span className="skel" />
        </div>
      ) : list.length === 0 ? (
        <Empty>No secrets yet. The config does not refer to any, and secrets.env is empty.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Status</th>
                <th scope="col">Source</th>
                <th scope="col">Used by</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s: SecretView) => (
                <tr key={s.name}>
                  <td className="mono" data-label="Name">{s.name}</td>
                  <td data-label="Status">
                    <span className={cx('st', s.set ? 'tone-ok' : s.referenced_by.length > 0 ? 'tone-warn' : 'tone-muted')}>
                      <span className="st-mark" aria-hidden="true" />
                      {secretStatus(s)}
                    </span>
                    {!s.set && s.referenced_by.length > 0 ? (
                      <div className="muted small">
                        {s.referenced_by.length === 1 ? 'A setting needs it.' : `${s.referenced_by.length} settings need it.`}
                      </div>
                    ) : null}
                    {isShadowed(s) ? <div className="muted small">shadowed by the daemon&apos;s environment</div> : null}
                  </td>
                  <td data-label="Source">{sourceLabel(s) || <span className="muted">—</span>}</td>
                  <td data-label="Used by">
                    {s.referenced_by.length === 0 ? (
                      <span className="muted">—</span>
                    ) : (
                      s.referenced_by.map((path) => (
                        <div key={path} className="mono small">
                          {path}
                        </div>
                      ))
                    )}
                  </td>
                  <td data-label="Actions">
                    <div className="secrets-actions">
                      <button
                        type="button"
                        className="link-button small"
                        aria-expanded={editing === s.name}
                        onClick={() => {
                          setValue('');
                          setAdding(false);
                          setEditing(editing === s.name ? null : s.name);
                        }}
                      >
                        {s.set ? 'Replace' : 'Set'}
                      </button>
                      {s.source === 'file' ? (
                        <Button
                          variant="danger"
                          disabled={remove.isPending && remove.variables === s.name}
                          onClick={() => setDeleting(s)}
                        >
                          Delete
                        </Button>
                      ) : null}
                      {s.source === 'environment' ? (
                        <span className="why">Set in the daemon&apos;s own environment; it cannot be deleted here.</span>
                      ) : null}
                    </div>
                    {editing === s.name ? valueForm(s.name) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="secrets-add">
        {adding ? (
          <form className="secret-form" onSubmit={(event) => submit(event, newName)}>
            <Field
              label="Name"
              hint={
                nameProblem ? (
                  <span className="field-error">{nameProblem}</span>
                ) : (
                  'Capital letters, digits and underscores, such as TELEGRAM_BOT_TOKEN.'
                )
              }
            >
              <input
                type="text"
                className="mono"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                aria-invalid={nameProblem ? true : undefined}
                autoFocus
              />
            </Field>
            <Field
              label="Value"
              hint={valueIssue ? <span className="field-error">{valueIssue}</span> : 'Stored in secrets.env. It is never shown again.'}
            >
              <input
                type="password"
                autoComplete="new-password"
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            </Field>
            {!NAME_RE.test(newName) ? (
              <span className="why">Enter a name in capitals, such as TELEGRAM_BOT_TOKEN.</span>
            ) : value === '' ? (
              <span className="why">Type the value to save it.</span>
            ) : null}
            <div className="form-footer">
              <Button variant="ghost" onClick={closeForm}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={put.isPending || !NAME_RE.test(newName) || value === '' || valueIssue !== null}
              >
                Save
              </Button>
            </div>
          </form>
        ) : (
          <Button
            onClick={() => {
              setEditing(null);
              setValue('');
              setAdding(true);
            }}
          >
            Add a secret
          </Button>
        )}
      </div>

      <Modal open={deleting !== null} title={deleting ? `Delete ${deleting.name}?` : ''} onClose={() => setDeleting(null)}>
        {deleting ? (
          <div className="secrets-confirm">
            <p>
              The value of <span className="mono">{deleting.name}</span> is removed from secrets.env. It cannot be read back, so
              this cannot be undone.
            </p>
            {deleting.referenced_by.length > 0 ? (
              <>
                <p>These settings use it and will stop working until it is set again:</p>
                <ul>
                  {deleting.referenced_by.map((path) => (
                    <li key={path} className="mono small">
                      {path}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {/* "Keep" comes first on purpose: the dialog focuses the first control, so Enter does not delete. */}
            <div className="form-footer">
              <Button variant="ghost" onClick={() => setDeleting(null)}>
                Keep {deleting.name}
              </Button>
              <Button
                variant="danger-fill"
                onClick={() => {
                  removeSecret(deleting.name);
                  setDeleting(null);
                }}
              >
                Delete {deleting.name}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
