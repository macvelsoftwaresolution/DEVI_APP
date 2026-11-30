import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronRight, MapPin, Phone, ExternalLink, Video, MessageCircle, Scale } from 'lucide-react';
import { adminFetch } from '../../config/api';
import { useAdminData, StatusBadge, UserTypeBadge, Avatar, Empty, shortId, mapsUrl } from '../../components/admin/ui';

const WHATSAPP_REASON_TEXT = {
  TOKEN_EXPIRED: 'WhatsApp access token expired (renew it on the server)',
  CREDENTIALS_MISSING: 'WhatsApp is not configured on the server',
  NOT_ON_WHATSAPP: 'number is not on WhatsApp',
  TEMPLATE_PROBLEM: 'message template rejected or paused by Meta',
  RATE_LIMITED: 'WhatsApp rate limit reached',
  TIMEOUT: 'WhatsApp did not respond in time',
  NETWORK: 'server could not reach WhatsApp',
  RECIPIENT_LIMIT: 'this number already got 3 SOS alerts in the last hour (spam protection)',
  FOREIGN_NEEDS_LOGIN: 'number outside India: Instant SOS cannot reach it, the user must be signed in',
  IP_LIMIT: 'too many SOS from one network in a minute: not sent to this unverified number, call the user',
  CONTROL_ROOM_NOT_CONFIGURED: 'control room WhatsApp number is not set on the server (ADMIN_WHATSAPP)',
};

const RESOLVED_BY_TEXT = { user: 'User (marked safe)', admin: 'Admin' };

// Meta's delivery status of the SOS WhatsApp to one recipient, from the server (whatsappSends.service.js)
const WHATSAPP_STATUS = {
  read: ['green', 'WhatsApp read'],
  delivered: ['green', 'WhatsApp delivered'],
  sent: ['amber', 'WhatsApp sent, not delivered yet (phone off or offline)'],
  accepted: ['amber', 'WhatsApp accepted by Meta, no status yet'],
  failed: ['red', 'WhatsApp failed'],
};

// Legal hold (Phase D): a held alert is never deleted, by retention or by the user deleting their account
async function setLegalHold(alertId, hold, reload) {
  let reason = '';
  if (hold) {
    reason = (window.prompt('Why is this alert held? (e.g. police case number, court order)') || '').trim();
    if (!reason) return;
  } else if (!window.confirm('Remove the legal hold? The alert can then be deleted by retention or by the user.')) {
    return;
  }
  const res = await adminFetch(`/api/dashboard/incidents/${encodeURIComponent(alertId)}/legal-hold`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hold, reason }),
  });
  const json = await res.json().catch(() => ({}));
  window.alert(json.message || (res.ok ? 'Saved.' : 'Could not save. Please try again.'));
  if (res.ok) reload();
}

function WhatsAppLine({ line }) {
  if (!line) return <div className="adm-cell-sub muted">No WhatsApp recorded</div>;
  const [color, text] = WHATSAPP_STATUS[line.status] || ['amber', line.status];
  return (
    <div className="adm-cell-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
      <span className={`adm-badge ${color}`}><MessageCircle size={12} /> {text}</span>
      {line.attempts > 1 && <span className="muted">{line.attempts} tries</span>}
      {line.reason && <span className="muted">{line.reason}</span>}
    </div>
  );
}

export default function SosDetailPage() {
  const { alertId } = useParams();
  const { data, error, loading, reload } = useAdminData(`/api/dashboard/incidents/${encodeURIComponent(alertId)}`);
  const inc = data?.incident;

  if (loading && !data) return <div className="adm-skel" style={{ height: 320 }} />;
  if (!inc) {
    return (
      <div className="adm-card">
        <Empty text={error || 'SOS record not found'} />
        <div style={{ textAlign: 'center', paddingBottom: 24 }}><Link to="/admin/sos" className="adm-btn">Back to SOS Alerts</Link></div>
      </div>
    );
  }

  const hasFix = inc.latitude != null && inc.longitude != null;
  const wa = inc.whatsapp;

  return (
    <>
      <div className="adm-breadcrumb">
        <Link to="/admin/sos">SOS Alerts</Link> <ChevronRight size={14} /> <span className="mono">{shortId(inc.id)}</span>
      </div>
      <div className="adm-page-head">
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            SOS {shortId(inc.id)} <StatusBadge status={inc.status} />
          </h1>
          <p>Sent {inc.displayTime}</p>
        </div>
        <button
          className="adm-btn"
          title="A held alert is never deleted: not by retention, not when the user deletes their account."
          onClick={() => setLegalHold(inc.id, !inc.legalHold, reload)}
        >
          <Scale size={16} /> {inc.legalHold ? 'Remove legal hold' : 'Legal hold'}
        </button>
      </div>

      {inc.legalHold && (
        <div className="adm-card" style={{ marginBottom: 16 }}>
          <div className="adm-card-body">
            <strong>On legal hold</strong>: this alert and its evidence are never deleted.
            <div className="muted" style={{ marginTop: 4 }}>
              {inc.legalHold.reason} · by {inc.legalHold.by || '–'} · {inc.legalHold.at ? new Date(inc.legalHold.at).toLocaleString() : '–'}
            </div>
          </div>
        </div>
      )}

      <div className="adm-grid detail">
        <div className="adm-stack">
          <div className="adm-card">
            <div className="adm-card-head"><h2>Alert details</h2></div>
            <div className="adm-card-body">
              <dl className="adm-dl">
                <dt>SOS ID</dt><dd className="mono">{inc.id}</dd>
                <dt>Status</dt><dd><StatusBadge status={inc.status} /></dd>
                <dt>Sent at</dt><dd>{inc.displayTime}</dd>
                {inc.status === 'RESOLVED' && (
                  <>
                    <dt>Resolved at</dt><dd>{inc.resolvedTime || '–'}</dd>
                    <dt>Resolved by</dt><dd>{RESOLVED_BY_TEXT[inc.resolvedBy] || inc.resolvedBy || '–'}</dd>
                  </>
                )}
                <dt>Location</dt><dd>{inc.location}</dd>
                <dt>Coordinates</dt>
                <dd className="mono">{hasFix ? `${inc.latitude.toFixed(5)}, ${inc.longitude.toFixed(5)}` : 'No GPS fix'}</dd>
                <dt>GPS accuracy</dt><dd>{inc.accuracy ? `±${Math.round(inc.accuracy)} m` : 'Unknown'}</dd>
              </dl>
              {hasFix && (
                <a href={mapsUrl(inc.latitude, inc.longitude)} target="_blank" rel="noopener noreferrer" className="adm-btn" style={{ marginTop: 18 }}>
                  <MapPin size={16} /> Open in Google Maps <ExternalLink size={14} />
                </a>
              )}
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-head"><h2>Evidence</h2></div>
            <div className="adm-card-body">
              {inc.evidenceUrl ? (
                <video src={inc.evidenceUrl} controls preload="metadata" style={{ width: '100%', maxHeight: 420, borderRadius: 8, background: '#000' }} />
              ) : (
                <Empty text="No video evidence uploaded for this SOS" icon={<Video size={32} />} />
              )}
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-head"><h2>Operator notes</h2></div>
            <div className="adm-card-body">
              {inc.operatorNotes ? (
                <pre style={{ whiteSpace: 'pre-wrap', font: 'inherit', color: 'var(--a-text-2)' }}>{inc.operatorNotes}</pre>
              ) : (
                <span className="muted">No notes</span>
              )}
            </div>
          </div>
        </div>

        <div className="adm-stack">
          <div className="adm-card">
            <div className="adm-card-head"><h2>User</h2></div>
            <div className="adm-card-body">
              <div className="adm-person" style={{ marginBottom: 14 }}>
                <Avatar name={inc.user.name} large />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{inc.user.name}</div>
                  <div style={{ marginTop: 4 }}><UserTypeBadge isGuest={inc.user.isGuest} /></div>
                </div>
              </div>
              <dl className="adm-dl" style={{ gridTemplateColumns: '80px 1fr' }}>
                <dt>{inc.user.isGuest ? 'Guest ID' : 'Phone'}</dt><dd className="mono">{inc.user.phone || '–'}</dd>
                <dt>Address</dt><dd>{inc.user.address || '–'}</dd>
              </dl>
              <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
                {inc.user.id && <Link to={`/admin/users/${inc.user.id}`} className="adm-btn sm">View profile</Link>}
                {inc.user.phone && !inc.user.isGuest && (
                  <a href={`tel:${inc.user.phone}`} className="adm-btn sm"><Phone size={14} /> Call</a>
                )}
              </div>
            </div>
          </div>

          <div className="adm-card">
            <div className="adm-card-head"><h2>Guardians</h2><span className="muted">{inc.guardians.length}</span></div>
            {inc.guardians.length === 0 && <div className="adm-card-body muted">No guardians saved</div>}
            {inc.guardians.map((g) => (
              <div key={g.id} className="adm-list-row">
                <Avatar name={g.name} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="adm-cell-main">{g.name}</div>
                  <div className="adm-cell-sub mono">{g.phone}</div>
                  {g.ackTime && <div className="adm-cell-sub">Acknowledged on call, {g.ackTime}</div>}
                  <WhatsAppLine line={g.whatsapp} />
                </div>
                <a href={`tel:${g.phone}`} className="adm-btn icon sm ghost" aria-label={`Call ${g.name}`}><Phone size={15} /></a>
              </div>
            ))}
          </div>

          {inc.otherWhatsapp?.length > 0 && (
            <div className="adm-card">
              <div className="adm-card-head"><h2>WhatsApp to other numbers</h2><span className="muted">{inc.otherWhatsapp.length}</span></div>
              <div className="adm-card-body muted" style={{ fontSize: 12, paddingBottom: 0 }}>
                Numbers not on the saved guardian list (guest SOS, control room, or a guardian removed since). Only a fingerprint of the number is kept.
              </div>
              {inc.otherWhatsapp.map((line, i) => (
                <div key={i} className="adm-list-row">
                  <div style={{ flex: 1, minWidth: 0 }}><WhatsAppLine line={line} /></div>
                </div>
              ))}
            </div>
          )}

          {inc.otherAcks?.length > 0 && (
            <div className="adm-card">
              <div className="adm-card-head"><h2>Also acknowledged on call</h2><span className="muted">{inc.otherAcks.length}</span></div>
              {inc.otherAcks.map((a) => (
                <div key={a.phone} className="adm-list-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="adm-cell-main mono">{a.phone}</div>
                    <div className="adm-cell-sub">{a.time}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {wa && (
            <div className="adm-card">
              <div className="adm-card-head">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><MessageCircle size={16} /> WhatsApp</h2>
                <span className={`adm-badge ${wa.status === 'ALL_SENT' ? 'green' : 'amber'}`}>{wa.sent}/{wa.total} sent</span>
              </div>
              {wa.status !== 'ALL_SENT' && (
                <div className="adm-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                  {(wa.results || []).filter((r) => !r.sent).map((r) => (
                    <div key={r.phone} className="muted">
                      Not sent to guardian +{r.phone}: {WHATSAPP_REASON_TEXT[r.reason] || r.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
