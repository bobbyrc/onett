import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { loadAuthState, useMe } from '../auth';
import { Button } from '../components/Button';
import { ErrorLine } from '../components/ErrorLine';
import { Field } from '../components/Field';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { RelTime } from '../components/RelTime';
import { Table, type Column } from '../components/Table';
import { useCreateUser, useDeleteUser, useSetUserPassword, useSetUserRole, useUsers } from '../queries';
import type { Role, User } from '../types';
import './settings.css';
import './Users.css';

const ROLES: Role[] = ['viewer', 'operator', 'owner'];
const ROLE_NAMES: Record<Role, string> = {
  viewer: 'Viewer',
  operator: 'Operator',
  owner: 'Owner',
};
const ROLE_LABELS: Record<Role, string> = {
  viewer: 'Viewer — reads operational data and can change their own password',
  operator: 'Operator — also approves merges, retries and cancels tasks, chats',
  owner: 'Owner — also changes settings, users and triggers',
};
const ROLE_ABOUT: Record<Role, string> = {
  viewer: 'Reads everything. Can change their own password.',
  operator: 'Also approves merges, retries and cancels tasks, and chats.',
  owner: 'Also changes settings, users and triggers.',
};

/** The server refuses to remove the only owner, so that row gets no Remove button. */
export function canRemove(user: User, users: User[]): boolean {
  return user.role !== 'owner' || users.filter((u) => u.role === 'owner').length > 1;
}

/** Owner only. Lists the accounts and adds, re-roles, re-passwords and removes them. */
export function Users() {
  const me = useMe();
  const users = useUsers();
  const create = useCreateUser();
  const setRole = useSetUserRole();
  const setPassword = useSetUserPassword();
  const remove = useDeleteUser();

  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  // A short password is named only after its field is left, so typing does not nag.
  const [newPasswordLeft, setNewPasswordLeft] = useState(false);
  const newPasswordShort = newPasswordLeft && newPassword !== '' && newPassword.length < 12;
  const [newRole, setNewRole] = useState<Role>('operator');
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetPasswordLeft, setResetPasswordLeft] = useState(false);
  const resetPasswordShort = resetPasswordLeft && resetPassword !== '' && resetPassword.length < 12;
  const [removing, setRemoving] = useState<User | null>(null);
  // The name of the user whose role was just saved, so that row can say so for a moment.
  const [savedRole, setSavedRole] = useState<string | null>(null);
  // Errors from the row actions (a role or removal the server refused) show in that user's row.
  const [failure, setFailure] = useState<{ name: string; error: unknown } | null>(null);

  useEffect(() => {
    if (savedRole === null) return;
    const timer = window.setTimeout(() => setSavedRole(null), 2_400);
    return () => window.clearTimeout(timer);
  }, [savedRole]);

  const closeAdd = () => {
    create.reset();
    setAdding(false);
    setNewName('');
    setNewPassword('');
    setNewPasswordLeft(false);
    setNewRole('operator');
  };

  const submitNew = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { username: newName.trim(), password: newPassword, role: newRole },
      { onSuccess: closeAdd },
    );
  };

  const changeRole = (user: User, role: Role) => {
    if (role === user.role) return;
    setFailure(null);
    setRole.mutate(
      { name: user.username, role },
      {
        onSuccess: () => {
          setSavedRole(user.username);
          // Changing your own role changes what the UI may show, so ask the server again.
          if (user.username === me?.username) void loadAuthState();
        },
        onError: (error) => setFailure({ name: user.username, error }),
      },
    );
  };

  const savePassword = (user: User) => {
    setFailure(null);
    setPassword.mutate(
      { name: user.username, password: resetPassword },
      {
        onSuccess: () => {
          setPasswordFor(null);
          setResetPassword('');
          setResetPasswordLeft(false);
        },
        onError: (error) => setFailure({ name: user.username, error }),
      },
    );
  };

  const removeUser = (user: User) => {
    setFailure(null);
    remove.mutate(user.username, { onError: (error) => setFailure({ name: user.username, error }) });
  };

  const columns: Column<User>[] = [
    {
      key: 'username',
      header: 'Username',
      cell: (u) => (
        <>
          {u.username}
          {u.username === me?.username ? <span className="muted small users-you">(you)</span> : null}
        </>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      cell: (u) => {
        const saving = setRole.isPending && setRole.variables?.name === u.username;
        return (
          <span className="users-role">
            <select
              aria-label={`Role for ${u.username}`}
              value={u.role}
              disabled={saving}
              onChange={(event) => changeRole(u, event.target.value as Role)}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {ROLE_NAMES[role]}
                </option>
              ))}
            </select>
            <span role="status">
              {saving ? <span className="muted small">Saving…</span> : null}
              {!saving && savedRole === u.username ? (
                <span className="st tone-ok st-say">
                  <span className="st-mark" aria-hidden="true" />
                  Saved
                </span>
              ) : null}
            </span>
          </span>
        );
      },
    },
    { key: 'added', header: 'Added', cell: (u) => <RelTime value={u.created_at} /> },
    {
      key: 'actions',
      header: 'Actions',
      cell: (u) => {
        const editing = passwordFor === u.username;
        const removable = canRemove(u, users.data ?? []);
        const own = u.username === me?.username;
        return (
          <>
            <div className="users-row-actions">
              {/* Your own password is changed from the account panel, which asks for the current one. */}
              {!own ? (
                <button
                  type="button"
                  className="link-button small"
                  aria-expanded={editing}
                  onClick={() => {
                    setPasswordFor(editing ? null : u.username);
                    setResetPassword('');
                    setResetPasswordLeft(false);
                  }}
                >
                  Set password
                </button>
              ) : null}
              {removable ? (
                <Button variant="danger" onClick={() => setRemoving(u)}>
                  Remove
                </Button>
              ) : null}
              {own ? <span className="why">Change your own password from the account menu.</span> : null}
              {!removable ? <span className="why">The only owner cannot be removed.</span> : null}
            </div>
            {editing ? (
              <form
                className="users-password"
                onSubmit={(event) => {
                  event.preventDefault();
                  savePassword(u);
                }}
              >
                <Field
                  label={`New password for ${u.username}`}
                  hint={
                    resetPasswordShort ? (
                      <span className="field-error">Use at least 12 characters. This one has {resetPassword.length}.</span>
                    ) : (
                      'At least 12 characters.'
                    )
                  }
                >
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    autoFocus
                    value={resetPassword}
                    aria-invalid={resetPasswordShort || undefined}
                    onBlur={() => setResetPasswordLeft(true)}
                    onChange={(event) => setResetPassword(event.target.value)}
                  />
                </Field>
                <div className="form-footer">
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setPasswordFor(null);
                      setResetPasswordLeft(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={setPassword.isPending}>
                    {setPassword.isPending ? 'Saving…' : 'Set password'}
                  </Button>
                </div>
              </form>
            ) : null}
            {failure?.name === u.username ? (
              <div className="users-row-error">
                <ErrorLine error={failure.error} />
              </div>
            ) : null}
          </>
        );
      },
    },
  ];

  return (
    <div className="users-page">
      <PageHeader
        title="Users"
        actions={adding ? undefined : <Button variant="primary" onClick={() => setAdding(true)}>Add user</Button>}
      />
      <p className="muted users-lede">Everyone listed here can sign in to this onett. The role decides what they may do.</p>

      {adding ? (
        <form className="card users-add fx-enter" onSubmit={submitNew} aria-label="Add user">
          <h2 className="users-add-title">Add user</h2>
          <div className="users-form-row">
            <Field label="Username">
              <input
                type="text"
                name="username"
                autoComplete="off"
                autoFocus
                required
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
            </Field>
            <Field
              label="Password"
              hint={
                newPasswordShort ? (
                  <span className="field-error">Use at least 12 characters. This one has {newPassword.length}.</span>
                ) : (
                  'At least 12 characters.'
                )
              }
            >
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                required
                value={newPassword}
                aria-invalid={newPasswordShort || undefined}
                onBlur={() => setNewPasswordLeft(true)}
                onChange={(event) => setNewPassword(event.target.value)}
              />
            </Field>
            <Field label="Role" hint={ROLE_LABELS[newRole]}>
              <select value={newRole} onChange={(event) => setNewRole(event.target.value as Role)}>
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_NAMES[role]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <ErrorLine error={create.error} />
          <div className="form-footer">
            <Button variant="ghost" onClick={closeAdd}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {create.isPending ? 'Creating user…' : 'Create user'}
            </Button>
          </div>
        </form>
      ) : null}

      {users.error ? (
        <div className="retry-row">
          <ErrorLine error={users.error} />
          <Button onClick={() => void users.refetch()}>Try again</Button>
        </div>
      ) : null}
      {users.isPending ? (
        <div className="users-skel" role="status">
          <span className="sr-only">Loading users…</span>
          <span className="skel" />
          <span className="skel" />
          <span className="skel" />
        </div>
      ) : null}
      {users.isSuccess ? (
        <>
          <div className="users-table">
            <Table columns={columns} rows={users.data} rowKey={(u) => u.username} empty="No users yet." />
          </div>
          <dl className="users-roles" aria-label="What each role may do">
            {ROLES.map((role) => (
              <Fragment key={role}>
                <dt>{ROLE_NAMES[role]}</dt>
                <dd>{ROLE_ABOUT[role]}</dd>
              </Fragment>
            ))}
          </dl>
        </>
      ) : null}

      <Modal open={removing !== null} title={removing ? `Remove ${removing.username}?` : ''} onClose={() => setRemoving(null)}>
        {removing ? (
          <div className="users-confirm">
            <p>
              <strong>{removing.username}</strong> ({ROLE_NAMES[removing.role]}) will no longer be able to sign in. This cannot be undone: to give access back, add the account again with a new password.
            </p>
            <div className="form-footer">
              <Button variant="ghost" onClick={() => setRemoving(null)}>
                Keep {removing.username}
              </Button>
              <Button
                variant="danger-fill"
                disabled={remove.isPending}
                onClick={() => {
                  removeUser(removing);
                  setRemoving(null);
                }}
              >
                Remove {removing.username}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
