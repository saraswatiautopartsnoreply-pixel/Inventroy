import { useMemo, useState } from 'react';
import { KeyRound, Plus, Search, Trash2, UsersRound, ShieldCheck } from 'lucide-react';
import { warehouses } from '../data.js';
import { Modal } from '../components/Modal.jsx';

const roles = ['Admin', 'Store Manager', 'Sales Person', 'Packer'];
const roleDescriptions = {
  Admin: 'Full access and registration approvals',
  'Store Manager': 'Manages stock and orders at the assigned warehouse',
  'Sales Person': 'Searches stock and submits sales for approval',
  Packer: 'Handles orders and packing at the assigned warehouse',
};
const initials = name => String(name || '?').trim().split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase();

export function Team({ users, currentUserId, canManage, onRoleChange, onWarehouseChange, onApprove, onDelete, onInvite, onResetPassword }) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('all');
  const [status, setStatus] = useState('all');
  const [warehouse, setWarehouse] = useState('all');
  const [resetUser, setResetUser] = useState(null);
  const filtered = useMemo(() => users.filter(user => {
    const text = [user.name, user.email, user.phone, user.role, user.warehouse].join(' ').toLowerCase();
    return text.includes(query.trim().toLowerCase()) && (role === 'all' || user.role === role) &&
      (warehouse === 'all' || user.warehouse === warehouse) &&
      (status === 'all' || (status === 'pending' ? user.approved === false : status === 'active' ? user.active !== false && user.approved !== false : user.active === false && user.approved !== false));
  }), [users, query, role, status, warehouse]);
  const pending = users.filter(user => user.approved === false).length;
  const active = users.filter(user => user.active !== false && user.approved !== false).length;
  const clearFilters = () => { setQuery(''); setRole('all'); setStatus('all'); setWarehouse('all'); };
  return <div className="team-workspace">
    <section className="page-heading team-heading"><div><div className="team-eyebrow"><ShieldCheck size={15} /> Administration</div><h1>Team</h1><p>Manage members, access and warehouse assignments.</p></div>
      {canManage && <button className="button button-primary" onClick={onInvite}><Plus size={17} /> Add team member</button>}</section>
    <section className="team-summary" aria-label="Team overview">
      <div className="team-summary-title"><span><UsersRound size={21} /></span><div><strong>Team directory</strong><small>Access management</small></div></div>
      <div><small>Total members</small><b>{users.length}</b></div>
      <div><small>Active accounts</small><b>{active}</b></div>
      <button type="button" className="team-pending" onClick={() => setStatus('pending')}><small>Pending approval</small><b>{pending}</b></button>
    </section>
    <section className="team-directory">
      <div className="team-toolbar">
        <label className="team-search"><Search size={16} /><input aria-label="Search team members" placeholder="Search name, email or phone" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <select aria-label="Filter by role" value={role} onChange={event => setRole(event.target.value)}><option value="all">All roles</option>{roles.map(value => <option key={value}>{value}</option>)}</select>
        <select aria-label="Filter by warehouse" value={warehouse} onChange={event => setWarehouse(event.target.value)}><option value="all">All warehouses</option>{warehouses.map(location => <option key={location.code} value={location.code}>{location.code} · {location.name}</option>)}</select>
        <select aria-label="Filter by status" value={status} onChange={event => setStatus(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="pending">Pending approval</option><option value="inactive">Inactive</option></select>
      </div>
      <div className="team-table-caption"><strong>Members</strong><span>{filtered.length} of {users.length}</span>{(query || role !== 'all' || warehouse !== 'all' || status !== 'all') && <button type="button" onClick={clearFilters}>Clear filters</button>}</div>
      <div className="team-table table-scroll"><table className="team-data-table">
        <thead><tr><th>Member</th><th>Role</th><th>Warehouse</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{filtered.map(user => <tr key={user.id}>
          <td data-label="Member"><div className="team-person"><span className="avatar">{initials(user.name)}</span><div><strong>{user.name}</strong>{user.id === currentUserId && <span className="you-label">You</span>}<small>{user.email}</small>{user.phone && <small>{user.phone}</small>}</div></div></td>
          <td data-label="Role"><select aria-label={'Role for ' + user.name} value={user.role} disabled={!canManage} onChange={event => onRoleChange(user.id, event.target.value)}>{roles.map(value => <option key={value}>{value}</option>)}</select></td>
          <td data-label="Warehouse"><select aria-label={'Warehouse for ' + user.name} value={user.warehouse || 'KG'} disabled={!canManage} onChange={event => onWarehouseChange(user.id, event.target.value)}>{warehouses.map(location => <option key={location.code} value={location.code}>{location.code} · {location.name}</option>)}</select></td>
          <td data-label="Status"><span className={'team-status ' + (user.approved === false ? 'pending' : user.active === false ? 'inactive' : 'active')}><i />{user.approved === false ? 'Pending' : user.active === false ? 'Inactive' : 'Active'}</span></td>
          <td data-label="Actions"><div className="team-actions">{canManage && <>
            {user.approved === false && <button type="button" className="button button-primary button-small" onClick={() => onApprove(user.id)}>Approve</button>}
            <button type="button" className="team-action" onClick={() => setResetUser(user)} aria-label={'Reset password for ' + user.name} title="Reset password"><KeyRound size={16} /><span>Reset</span></button>
            {user.id !== currentUserId && <button type="button" className="team-action danger" onClick={() => onDelete(user)} aria-label={'Delete ' + user.name} title="Delete member"><Trash2 size={16} /></button>}
          </>}</div></td>
        </tr>)}</tbody>
      </table>{!filtered.length && <div className="team-empty"><strong>No members found</strong><span>{users.length ? 'Try changing your search or filters.' : 'Add a team member to get started.'}</span>{users.length > 0 && <button className="button button-quiet" onClick={clearFilters}>Clear filters</button>}</div>}</div>
    </section>
    <details className="team-role-guide"><summary>Role permissions</summary><div>{roles.map(value => <article key={value}><strong>{value}</strong><span>{roleDescriptions[value]}</span></article>)}</div></details>
    {resetUser && <PasswordResetModal user={resetUser} onClose={() => setResetUser(null)} onSave={async (password, adminPassword) => { await onResetPassword(resetUser, password, adminPassword); setResetUser(null); }} />}
  </div>;
}

function PasswordResetModal({ user, onClose, onSave }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async event => {
    event.preventDefault();
    if (password !== confirm) { setError('New passwords do not match.'); return; }
    if (new TextEncoder().encode(password).length > 72) { setError('The new password must be at most 72 UTF-8 bytes.'); return; }
    setSaving(true); setError('');
    try { await onSave(password, adminPassword); }
    catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  };
  return <Modal title="Reset account password" onClose={onClose}><form className="team-reset-form" onSubmit={submit}>
    <div className="team-reset-target"><strong>{user.name}</strong><span>{user.email}</span></div>
    <p>Existing sessions will be signed out. Existing passkeys remain available.</p>
    <label className="field"><span>New password</span><input autoFocus type="password" autoComplete="new-password" minLength={12} required value={password} onChange={event => setPassword(event.target.value)} placeholder="At least 12 characters" /></label>
    <label className="field"><span>Confirm new password</span><input type="password" autoComplete="new-password" required value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
    <label className="field"><span>Your admin password</span><input type="password" autoComplete="current-password" required value={adminPassword} onChange={event => setAdminPassword(event.target.value)} /></label>
    {error && <div className="form-error" role="alert">{error}</div>}
    <footer className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={saving}>{saving ? 'Resetting…' : 'Reset password'}</button></footer>
  </form></Modal>;
}

export function TeamForm({ user, error, onSave, onCancel }) {
  const [form, setForm] = useState(user);
  return <form className="team-form" onSubmit={event => { event.preventDefault(); onSave(form); }}>
    <label className="field"><span>Full name</span><input required autoFocus value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Name" /></label>
    <label className="field"><span>Phone number</span><input value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} placeholder="Optional" /></label>
    <label className="field"><span>Work email</span><input required type="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} placeholder="you@company.com" /></label>
    <label className="field"><span>Role</span><select value={form.role} onChange={event => setForm({ ...form, role: event.target.value })}>{roles.map(role => <option key={role}>{role}</option>)}</select></label>
    <label className="field"><span>Warehouse</span><select value={form.warehouse} onChange={event => setForm({ ...form, warehouse: event.target.value })}>{warehouses.map(location => <option key={location.code} value={location.code}>{location.code} · {location.name}</option>)}</select></label>
    <label className="field"><span>Temporary password <small>At least 12 characters</small></span><input required minLength={12} type="password" autoComplete="new-password" value={form.password || ''} onChange={event => setForm({ ...form, password: event.target.value })} /></label>
    {error && <div className="form-error">{error}</div>}<p className="helper-text">This admin-created account is approved immediately.</p>
    <footer className="modal-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button><button className="button button-primary"><Plus size={16} /> Add member</button></footer>
  </form>;
}
