// A school admin's one-time setup link (#/setup/<token>), made by Kanavoogle
// when it adds a school. They choose a password here; the usual setup (2FA)
// follows, then they set the school up.
import { useEffect, useState, type FormEvent } from 'react';
import { apiGet, apiSend, ApiRequestError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Alert, Button, Card, Field, Input } from '../components/ui';

export function inviteTokenFromHash(): string | null {
  const match = window.location.hash.match(/^#\/setup\/([A-Za-z0-9_-]{20,})$/);
  return match ? match[1] : null;
}

export default function InviteSetup({ token, onDone }: { token: string; onDone: () => void }) {
  const { refresh } = useAuth();
  const [invite, setInvite] = useState<{ school: string; email: string; firstName: string; lastName: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<typeof invite>(`/signup/invite/${token}`).then((result) => {
      if (result.kind === 'ok') setInvite(result.data);
      else setProblem(result.kind === 'error' ? result.error.message : result.reason);
    });
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError("The passwords don't match");
    setBusy(true);
    setError(null);
    try {
      await apiSend('POST', `/signup/invite/${token}`, { password });
      await refresh();
      onDone();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'That didn’t work');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FC] flex items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <div className="text-xs font-mono font-semibold uppercase tracking-widest text-cyan-700 mb-1">Kanavoogle · Digital Skills Wallet</div>
        {problem ? (
          <>
            <h1 className="font-display font-bold text-2xl text-gray-900 mb-2">This link can't be used</h1>
            <Alert>{problem}</Alert>
            <Button variant="secondary" className="mt-4" onClick={onDone}>Go to sign in</Button>
          </>
        ) : !invite ? (
          <p className="text-sm text-gray-500 font-body py-8 text-center">Checking your link…</p>
        ) : (
          <form onSubmit={submit}>
            <h1 className="font-display font-bold text-2xl text-gray-900">Set up {invite.school}</h1>
            <p className="text-sm text-gray-500 font-body mt-1 mb-5">
              Welcome, {invite.firstName}. Kanavoogle has made you this school's admin. Choose a password for <strong>{invite.email}</strong>. Next you'll
              set up two-factor sign-in, then your school's details, staff and classes.
            </p>
            <div className="space-y-4">
              <Field label="Password" hint="At least 10 characters">
                <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} />
              </Field>
              <Field label="Confirm password">
                <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
              </Field>
              {error && <Alert>{error}</Alert>}
              <Button type="submit" accent="cyan" busy={busy} className="w-full">Create my account</Button>
              <p className="text-[11px] text-gray-400 font-body text-center">This link works once and expires 7 days after it was made.</p>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
