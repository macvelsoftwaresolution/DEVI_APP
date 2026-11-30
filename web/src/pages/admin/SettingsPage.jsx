import React, { useState } from 'react';
import { LogOut, Moon, Sun } from 'lucide-react';
import { API_BASE_URL, adminFetch, getAdminToken, logoutAdmin } from '../../config/api';
import { applyTheme, getSavedTheme } from '../../utils/theme';
import { useAdminData, PageHead, Avatar } from '../../components/admin/ui';

// Reads the expiry time from the stored admin token
const sessionExpiry = () => {
  try {
    const payload = JSON.parse(atob(getAdminToken().split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.exp
      ? new Date(payload.exp * 1000).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
      : null;
  } catch {
    return null;
  }
};

const REQUESTED_BY = { user: 'User (in the app)', admin: 'Admin', retention: 'Automatic (retention)' };

// Every deleted account and guest (Phase D): who asked, when, how many alerts. No personal data.
function DeletionLog() {
  const { data, error, loading } = useAdminData('/api/dashboard/deletions');
  const rows = data?.data || [];
  return (
    <div className="adm-card">
      <div className="adm-card-head">
        <div>
          <h2>Deletion log</h2>
          <div className="sub">Accounts and guests deleted, latest 200. {data?.missing ? 'Run db/phase-d.sql to start the log.' : ''}</div>
        </div>
      </div>
      {loading && !data ? (
        <div className="adm-skel" style={{ height: 80 }} />
      ) : error ? (
        <div className="adm-card-body muted">{error}</div>
      ) : rows.length === 0 ? (
        <div className="adm-card-body muted">Nothing deleted yet.</div>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr><th>When</th><th>Type</th><th>Asked by</th><th>Alerts deleted</th><th>Kept (legal hold)</th><th>Note</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.at).toLocaleString()}</td>
                  <td>{r.kind === 'guest' ? 'Guest' : 'Account'}</td>
                  <td>{REQUESTED_BY[r.requested_by] || r.requested_by}{r.admin ? ` (${r.admin})` : ''}</td>
                  <td>{r.alerts_deleted}</td>
                  <td>{r.alerts_kept_on_hold}</td>
                  <td className="muted">{r.reason || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  const { data } = useAdminData('/api/admin/verify');
  const [theme, setTheme] = useState(getSavedTheme);

  const pickTheme = (next) => {
    applyTheme(next);
    setTheme(next);
    // The layout keeps its own copy of the theme for the top bar button
    window.dispatchEvent(new Event('devi:theme'));
  };

  return (
    <>
      <PageHead title="Settings" subtitle="Your admin account and panel preferences" />

      <div className="adm-stack" style={{ maxWidth: 720 }}>
        <div className="adm-card">
          <div className="adm-card-head"><h2>Account</h2></div>
          <div className="adm-card-body">
            <div className="adm-person" style={{ marginBottom: 16 }}>
              <Avatar name={data?.username || 'Admin'} large />
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{data?.username || '…'}</div>
                <div className="muted">{data ? (data.account === 'operator' ? 'Operator account' : 'Admin login from the server settings') : 'Administrator'}</div>
              </div>
            </div>
            {data && !data.twoFactor && (
              <div className="adm-alert" style={{ marginBottom: 16 }}>
                This login has no 2FA. On the server run npm run admin:2fa, put the key in .env and in an
                authenticator app, and restart.
              </div>
            )}
            <dl className="adm-dl">
              <dt>Two-factor sign in</dt><dd>{data ? (data.twoFactor ? 'On (authenticator app)' : 'Off') : '–'}</dd>
              <dt>Session expires</dt><dd>{sessionExpiry() || '–'} (IST)</dd>
              <dt>API server</dt><dd className="mono">{API_BASE_URL}</dd>
            </dl>
          </div>
        </div>

        <div className="adm-card">
          <div className="adm-card-head">
            <div>
              <h2>Appearance</h2>
              <div className="sub">Saved in this browser</div>
            </div>
          </div>
          <div className="adm-card-body">
            <div className="adm-tabs">
              <button className={theme === 'light' ? 'on' : ''} onClick={() => pickTheme('light')}>
                <Sun size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Light
              </button>
              <button className={theme === 'dark' ? 'on' : ''} onClick={() => pickTheme('dark')}>
                <Moon size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Dark
              </button>
            </div>
          </div>
        </div>

        <div className="adm-card">
          <div className="adm-card-head">
            <div>
              <h2>Sign out</h2>
              <div className="sub">End this admin session on this browser</div>
            </div>
            <button
              className="adm-btn"
              onClick={() => {
                if (window.confirm('Sign out of the admin panel?')) logoutAdmin();
              }}
            >
              <LogOut size={16} /> Logout
            </button>
          </div>
        </div>

        <DeletionLog />

        {data?.account === 'operator' && (
          <div className="adm-card">
            <div className="adm-card-head">
              <div>
                <h2>Sign out everywhere</h2>
                <div className="sub">End your sessions on every browser, this one included. Use it if a device was lost or shared.</div>
              </div>
              <button
                className="adm-btn"
                onClick={async () => {
                  if (!window.confirm('Sign out of the admin panel on every browser?')) return;
                  const res = await adminFetch('/api/admin/logout-all', { method: 'POST' });
                  if (res.ok) logoutAdmin();
                  else window.alert('Could not sign out everywhere. Please try again.');
                }}
              >
                <LogOut size={16} /> Sign out everywhere
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
