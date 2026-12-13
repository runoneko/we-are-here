import { useState } from 'react';
import { message, rpc } from '../api';
import { useSession } from '../auth';
import { ProfileForm, SignIn } from './Account';
import { Panel, useGoBack } from './Shell';
import { ShieldIcon, PeopleIcon } from './Icons';
import './profile-settings.css';

function Chevron() {
  return (
    <svg className="settings-chevron" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function ActionIcon({ type }: { type: 'logout' | 'delete' }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {type === 'logout'
        ? <path d="M10 4H5v16h5M10 12h10m-4-4 4 4-4 4" />
        : <path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />}
    </svg>
  );
}

export function ProfilePage(
  { embedded = false }: { embedded?: boolean } = {}
) {
  const {
    ready, userId, email, guest, profile,
    signOut, refreshProfile
  } = useSession();

  const back = useGoBack('/');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const wrap = (
    title: React.ReactNode,
    children: React.ReactNode
  ) => embedded
    ? <>{children}</>
    : <Panel title={title} onBack={back}>{children}</Panel>;

  if (!ready) {
    return wrap('Profile', <p className="muted">Loading…</p>);
  }

  if (!userId || guest) {
    return wrap('Sign in', <SignIn />);
  }

  return wrap('Your profile', (
    <div className="profile-settings">

      {profile && (
        <div className="settings-identity">
          <span className="settings-avatar">
            {Array.from(profile.displayName)[0]?.toUpperCase()}
          </span>
          <div className="settings-identity-text">
            <strong>{profile.displayName}</strong>
            <span>{email || 'Personal account'}</span>
          </div>
        </div>
      )}

      <section className="settings-profile">
        <h2>Personal information</h2>
        <ProfileForm />
      </section>

      <section className="settings-menu">

        <details className="settings-disclosure">
          <summary className="settings-row">
            <span className="settings-icon"><ShieldIcon /></span>
            <span>Privacy</span>
            <Chevron />
          </summary>
          <div className="settings-detail">
            <p>
              Your display name is shown only to administrators
              of communities you join or ask to join.
              Member lists are never public.
              We never show your email or location.
            </p>
            <a href="/privacy">Privacy Policy</a>
          </div>
        </details>

        {profile?.platformAdmin && (
          <a className="settings-row" href="/admin/review">
            <span className="settings-icon"><PeopleIcon /></span>
            <span>Review communities and reports</span>
            <Chevron />
          </a>
        )}

        <button
          type="button"
          className="settings-row"
          onClick={() => void signOut()}
        >
          <span className="settings-icon">
            <ActionIcon type="logout" />
          </span>
          <span>Sign out</span>
          <Chevron />
        </button>

      </section>

      <details className="settings-disclosure settings-delete">
        <summary className="settings-row">
          <span className="settings-icon">
            <ActionIcon type="delete" />
          </span>
          <span>Delete my We Are Here data</span>
          <Chevron />
        </summary>

        <div className="settings-detail">
          <p>
            Leaves every community, withdraws your requests
            and deletes your profile. Communities you own
            pass to your highest-ranked co-administrator,
            or are archived if nobody else is left.
            Your shared sign-in account is not deleted here.
          </p>

          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={async () => {
              if (!confirm(
                'Delete your We Are Here profile and leave all communities?'
              )) return;

              setBusy(true);
              setError('');

              try {
                await rpc('community_delete_me');
                await refreshProfile();
              } catch (x) {
                setError(message(x));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Deleting…' : 'Delete my data'}
          </button>

          {error && <p role="alert" className="error">{error}</p>}
        </div>
      </details>

    </div>
  ));
}
