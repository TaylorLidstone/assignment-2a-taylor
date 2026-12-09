// Kanavoogle: one school's subscription (plan, student places, status),
// AI allowance and top-ups, its admins and setup links, and this month's AI
// usage. "Open as admin" acts in the school (asks for a reason; logged).
import { useEffect, useState } from 'react';
import type { Page } from '../../types';
import { apiSend, ApiRequestError, selectedPlatformSchool, useApiData } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Alert, Badge, Button, Card, copyText, Field, Input, PageHeader, PageStatus, Select, Stat, Textarea } from '../../components/ui';
import { AllowanceBar, aud, credits, StatusBadge, usd, type SchoolStatus } from './shared';

interface Props { setPage: (p: Page) => void; }

interface Detail {
  id: string;
  name: string;
  walletPrefix: string;
  status: SchoolStatus;
  plan: { code: string; name: string } | null;
  trialEndsAt: string | null;
  seats: { licensed: number; grace: number; used: number };
  ai: { period: string; resetsOn: string; allowanceCredits: number; usedCredits: number; topUpCredits: number; availableCredits: number; state: string };
  claudeCostUsd: number;
  claudeCostAud: number;
  monthlyRevenue: number;
  annualContractValue: number;
  marginAud: number;
  costPerStudentAud: number | null;
  subscription: { planId: string | null; seatsLicensed: number; graceSeats: number; pricePerStudentPerYear: number; periodStart: string | null; periodEnd: string | null; billingContact: { name: string; email: string }; notes: string };
  people: Record<string, number>;
  admins: { id: string; name: string; email: string; status: string; lastLogin: string | null }[];
  invites: { id: string; name: string; email: string; expires: string }[];
  usage: { feature: string; model: string; calls: number; fallbacks: number; inputTokens: number; outputTokens: number; costUsd: number }[];
  topUps: { credits: number; price: number; invoiceRef: string; note: string; date: string }[];
}

const FEATURE_NAMES: Record<string, string> = { item_author: 'Writing questions', item_validate: 'Checking questions', mark_suggest: 'Marking suggestions', feedback_draft: 'Feedback drafts' };

function LinkBox({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3">
      <div className="flex gap-2">
        <Input readOnly value={url} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
        <Button variant="secondary" onClick={async () => setCopied(await copyText(url))}>{copied ? 'Copied' : 'Copy'}</Button>
      </div>
      <p className="text-[11px] text-gray-400 font-body mt-1">Shown once. It works once, for 7 days.</p>
    </div>
  );
}

export default function PlatformSchool({ setPage }: Props) {
  const id = selectedPlatformSchool();
  const detail = useApiData<Detail | null>(id ? `/platform/schools/${id}` : null, null);
  const plans = useApiData<{ plans: { id: string; name: string; pricePerStudentPerYearCents: number; active: boolean }[] }>('/platform/plans', { plans: [] });
  const { actAs } = useAuth();
  const [sub, setSub] = useState({ plan: '', seats: '', grace: '', status: '', trialEndsAt: '', contactName: '', contactEmail: '', notes: '' });
  const [message, setMessage] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [topUp, setTopUp] = useState({ credits: '', price: '', invoiceRef: '', note: '' });
  const [invite, setInvite] = useState({ first: '', last: '', email: '' });
  const [newLink, setNewLink] = useState<string | null>(null);

  const d = detail.data;
  useEffect(() => {
    if (d) {
      setSub({
        plan: d.subscription.planId ?? '',
        seats: String(d.subscription.seatsLicensed),
        grace: String(d.subscription.graceSeats),
        status: d.status,
        trialEndsAt: d.trialEndsAt ?? '',
        contactName: d.subscription.billingContact.name,
        contactEmail: d.subscription.billingContact.email,
        notes: d.subscription.notes,
      });
    }
  }, [d]);

  if (!id) return <PageStatus error={{ status: 404, code: 'none', message: 'Choose a school from the Schools list.' }} />;
  if (!detail.ready || !d) return <PageStatus error={detail.error} onRetry={detail.reload} />;

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      setMessage({ tone: 'green', text: done });
      detail.reload();
    } catch (err) {
      setMessage({ tone: 'red', text: err instanceof ApiRequestError ? err.message : 'That didn’t work' });
    } finally {
      setBusy(null);
    }
  };

  const saveSubscription = () =>
    run(
      'sub',
      () =>
        apiSend('PUT', `/platform/schools/${d.id}`, {
          plan: sub.plan || undefined,
          seatsLicensed: Number(sub.seats),
          graceSeats: Number(sub.grace),
          status: sub.status === 'setup' ? undefined : sub.status,
          trialEndsAt: sub.trialEndsAt || null,
          billingContact: { name: sub.contactName, email: sub.contactEmail },
          notes: sub.notes,
        }),
      'Subscription saved.',
    );

  const openAsAdmin = async () => {
    const reason = window.prompt(`Why are you opening ${d.name}? (Recorded in the school's audit log.)`);
    if (!reason?.trim()) return;
    await actAs(d.id, reason.trim());
    setPage('admin-overview');
  };

  return (
    <div className="p-8 max-w-6xl">
      <button onClick={() => setPage('platform-schools')} className="text-sm text-gray-500 hover:text-gray-800 font-body mb-3">← All schools</button>
      <PageHeader
        eyebrow="Kanavoogle · School"
        accent="cyan"
        title={d.name}
        subtitle={<span className="inline-flex items-center gap-2"><StatusBadge status={d.status} /> {d.plan?.name ?? 'No plan'} plan · wallet prefix <span className="font-mono">{d.walletPrefix}</span>{d.trialEndsAt && d.status === 'trial' ? ` · trial ends ${d.trialEndsAt}` : ''}</span>}
        actions={<Button accent="cyan" onClick={openAsAdmin}>Open as school admin</Button>}
      />
      {message && <div className="mb-4"><Alert tone={message.tone}>{message.text}</Alert></div>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Stat label="Students" value={`${d.seats.used} / ${d.seats.licensed || '∞'}`} tone={d.seats.licensed && d.seats.used >= d.seats.licensed ? 'red' : 'gray'} hint={`${d.people.teacher ?? 0} teachers · ${d.people.school_admin ?? 0} school admins`} />
        <Stat label="Revenue this month" value={aud(d.monthlyRevenue)} hint={`${aud(d.annualContractValue)} a year (${aud(d.subscription.pricePerStudentPerYear)} per student)`} />
        <Stat label="Claude cost this month" value={aud(d.claudeCostAud)} hint={`${usd(d.claudeCostUsd)}${d.costPerStudentAud !== null ? ` · ${aud(d.costPerStudentAud)} per student` : ''}`} />
        <Stat label="Margin this month" value={aud(d.marginAud)} tone={d.marginAud < 0 ? 'red' : 'emerald'} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <h2 className="font-display font-semibold text-gray-900 mb-4">Subscription</h2>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Plan">
              <Select value={sub.plan} onChange={(e) => setSub({ ...sub, plan: e.target.value })}>
                {plans.data.plans.map((p) => <option key={p.id} value={p.id}>{p.name} ({aud(p.pricePerStudentPerYearCents / 100)}/student/yr){p.active ? '' : ' · retired'}</option>)}
              </Select>
            </Field>
            <Field label="Status">
              <Select value={sub.status} onChange={(e) => setSub({ ...sub, status: e.target.value })}>
                {d.status === 'setup' && <option value="setup">Setting up</option>}
                <option value="trial">Trial</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended (read-only, no AI)</option>
                <option value="closed">Closed (no sign-in)</option>
              </Select>
            </Field>
            <Field label="Student places"><Input type="number" min={0} value={sub.seats} onChange={(e) => setSub({ ...sub, seats: e.target.value })} /></Field>
            <Field label="Grace places" hint="Extra students allowed before sign-ups stop"><Input type="number" min={0} value={sub.grace} onChange={(e) => setSub({ ...sub, grace: e.target.value })} /></Field>
            <Field label="Trial ends"><Input type="date" value={sub.trialEndsAt} onChange={(e) => setSub({ ...sub, trialEndsAt: e.target.value })} /></Field>
            <div />
            <Field label="Billing contact"><Input value={sub.contactName} onChange={(e) => setSub({ ...sub, contactName: e.target.value })} /></Field>
            <Field label="Billing email"><Input type="email" value={sub.contactEmail} onChange={(e) => setSub({ ...sub, contactEmail: e.target.value })} /></Field>
            <Field label="Notes (Kanavoogle only)" className="col-span-2"><Textarea rows={2} value={sub.notes} onChange={(e) => setSub({ ...sub, notes: e.target.value })} /></Field>
          </div>
          <p className="text-[11px] text-gray-400 font-body mt-3">A school keeps the price it signed at when its plan's price changes. Suspending or closing signs its people out.</p>
          <Button accent="cyan" className="mt-3" busy={busy === 'sub'} onClick={saveSubscription}>Save subscription</Button>
        </Card>

        <Card>
          <h2 className="font-display font-semibold text-gray-900 mb-1">AI allowance ({d.ai.period})</h2>
          <p className="text-xs text-gray-500 font-body mb-3">1 credit = US$0.01 of Claude usage. Resets {d.ai.resetsOn}; top-ups carry over.</p>
          <AllowanceBar used={d.ai.usedCredits} allowance={d.ai.allowanceCredits} topUp={d.ai.topUpCredits} available={d.ai.availableCredits} />
          <div className="grid grid-cols-3 gap-3 mt-4 text-sm font-body">
            <div><div className="text-xs text-gray-500">Monthly allowance</div><div className="font-semibold">{credits(d.ai.allowanceCredits)}</div></div>
            <div><div className="text-xs text-gray-500">Top-up balance</div><div className="font-semibold">{credits(d.ai.topUpCredits)}</div></div>
            <div><div className="text-xs text-gray-500">Available now</div><div className={`font-semibold ${d.ai.availableCredits <= 0 ? 'text-red-600' : ''}`}>{credits(d.ai.availableCredits)}</div></div>
          </div>
          <div className="border-t border-[#F0F1F5] mt-4 pt-4">
            <h3 className="text-sm font-semibold text-gray-900 font-body mb-2">Add a top-up (invoiced outside the app)</h3>
            <div className="grid grid-cols-4 gap-2">
              <Input placeholder="Credits" type="number" min={1} value={topUp.credits} onChange={(e) => setTopUp({ ...topUp, credits: e.target.value })} />
              <Input placeholder="Price A$" type="number" min={0} step="0.01" value={topUp.price} onChange={(e) => setTopUp({ ...topUp, price: e.target.value })} />
              <Input placeholder="Invoice #" value={topUp.invoiceRef} onChange={(e) => setTopUp({ ...topUp, invoiceRef: e.target.value })} />
              <Button
                variant="secondary"
                busy={busy === 'topup'}
                disabled={!topUp.credits}
                onClick={() =>
                  run('topup', async () => {
                    await apiSend('POST', `/platform/schools/${d.id}/top-ups`, { credits: Number(topUp.credits), priceCents: Math.round(Number(topUp.price || 0) * 100), invoiceRef: topUp.invoiceRef, note: topUp.note });
                    setTopUp({ credits: '', price: '', invoiceRef: '', note: '' });
                  }, 'Top-up added. AI works again straight away if it had paused.')
                }
              >
                Add
              </Button>
            </div>
            {d.topUps.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-gray-600 font-body">
                {d.topUps.map((t, i) => <li key={i}>{t.date}: {credits(t.credits)}{t.price ? ` for ${aud(t.price)}` : ''}{t.invoiceRef ? ` · ${t.invoiceRef}` : ''}</li>)}
              </ul>
            )}
          </div>
        </Card>

        <Card>
          <h2 className="font-display font-semibold text-gray-900 mb-3">School admins</h2>
          {d.admins.length === 0 ? <p className="text-sm text-gray-500 font-body">Nobody has accepted a setup link yet.</p> : (
            <ul className="space-y-2">
              {d.admins.map((a) => (
                <li key={a.id} className="flex items-center justify-between text-sm font-body">
                  <span><span className="font-semibold text-gray-900">{a.name}</span> <span className="text-gray-500">{a.email}</span></span>
                  <span className="text-xs text-gray-400">{a.status === 'active' ? (a.lastLogin ? `Last sign-in ${a.lastLogin}` : 'Not signed in yet') : <Badge>Deactivated</Badge>}</span>
                </li>
              ))}
            </ul>
          )}
          {d.invites.length > 0 && (
            <div className="mt-4">
              <div className="text-xs font-semibold text-gray-700 font-body mb-1">Setup links waiting</div>
              <ul className="space-y-1">
                {d.invites.map((i) => (
                  <li key={i.id} className="flex items-center justify-between text-sm font-body">
                    <span>{i.name} <span className="text-gray-500">{i.email}</span> <span className="text-xs text-gray-400">· until {i.expires}</span></span>
                    <button className="text-xs text-red-600 hover:underline" onClick={() => run('revoke', () => apiSend('POST', `/platform/schools/${d.id}/invites/${i.id}/revoke`), 'Setup link cancelled.')}>Cancel</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="border-t border-[#F0F1F5] mt-4 pt-4">
            <h3 className="text-sm font-semibold text-gray-900 font-body mb-2">Invite another school admin</h3>
            <div className="grid grid-cols-3 gap-2">
              <Input placeholder="First name" value={invite.first} onChange={(e) => setInvite({ ...invite, first: e.target.value })} />
              <Input placeholder="Last name" value={invite.last} onChange={(e) => setInvite({ ...invite, last: e.target.value })} />
              <Input placeholder="Email" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
            </div>
            <Button
              variant="secondary"
              className="mt-2"
              busy={busy === 'invite'}
              disabled={!invite.first || !invite.last || !invite.email}
              onClick={() =>
                run('invite', async () => {
                  const result = await apiSend<{ setupUrl: string }>('POST', `/platform/schools/${d.id}/invites`, { firstName: invite.first, lastName: invite.last, email: invite.email });
                  setNewLink(result.setupUrl);
                  setInvite({ first: '', last: '', email: '' });
                }, 'Setup link made. Copy it below and send it.')
              }
            >
              Make setup link
            </Button>
            {newLink && <LinkBox url={newLink} />}
          </div>
        </Card>

        <Card>
          <h2 className="font-display font-semibold text-gray-900 mb-3">AI usage this month</h2>
          {d.usage.length === 0 ? <p className="text-sm text-gray-500 font-body">No AI requests yet this month.</p> : (
            <table className="w-full text-sm font-body">
              <thead><tr className="text-left text-xs text-gray-500"><th className="py-1">Feature</th><th>Model</th><th className="text-right">Requests</th><th className="text-right">Cost</th></tr></thead>
              <tbody>
                {d.usage.map((u, i) => (
                  <tr key={i} className="border-t border-[#F0F1F5]">
                    <td className="py-1.5">{FEATURE_NAMES[u.feature] ?? u.feature}</td>
                    <td className="font-mono text-xs text-gray-600">{u.model}{u.fallbacks ? <span className="text-amber-600"> · {u.fallbacks} fallback</span> : null}</td>
                    <td className="text-right">{u.calls.toLocaleString('en-AU')}</td>
                    <td className="text-right">{usd(u.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
