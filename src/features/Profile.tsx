import { LogOut } from 'lucide-react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { Button, PageHeading, Panel } from '../components/ui/Shared';
import { createProfileDetails } from './profileDetails';

export function ProfilePage() {
  const auth = useAuth();
  const isDemo = auth.mode === 'demo';

  if (auth.mode === 'invalid') {
    return <Navigate to="/dashboard" replace />;
  }

  if (!auth.user) {
    return <Navigate to="/dashboard" replace />;
  }

  const details = createProfileDetails(auth.user, auth.mode);

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ACCOUNT / IDENTITY"
        title="Profile"
        subtitle={
          isDemo
            ? 'Read-only details for this local browser demo account.'
            : 'Read-only identity and access details from the current Cognito session.'
        }
        actions={
          <Button variant="danger" onClick={() => void auth.logout()}>
            <LogOut size={14} />
            Sign out
          </Button>
        }
      />

      <Panel
        title="Account information"
        description={
          isDemo
            ? 'Profile details are stored locally for this browser demo account and cannot be edited here.'
            : 'Profile attributes are supplied by Cognito and cannot be edited in OpsSentinel.'
        }
      >
        <dl className="detail-list">
          {details.account.map((item) => (
            <Detail
              key={item.label}
              label={item.label}
              value={item.value}
              monospace={item.monospace}
            />
          ))}
        </dl>
      </Panel>

      <Panel
        title="Access"
        description={
          isDemo
            ? 'This local demo session is separate from AWS authentication and API access.'
            : 'AWS mode requires the Cognito role and API scope on the current session.'
        }
      >
        <dl className="detail-list">
          {details.access.map((item) => (
            <Detail
              key={item.label}
              label={item.label}
              value={item.value}
              monospace={item.monospace}
            />
          ))}
        </dl>
      </Panel>
    </div>
  );
}

function Detail({
  label,
  value,
  monospace = false,
}: {
  label: string;
  value: string;
  monospace?: boolean;
}) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={monospace ? 'mono' : undefined}>{value}</dd>
    </>
  );
}
