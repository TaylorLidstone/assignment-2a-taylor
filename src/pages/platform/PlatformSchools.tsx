// Kanavoogle: every school, its plan, seats, AI allowance, Claude cost and
// revenue, plus adding a new school (which makes its admin's setup link).
import { useState } from 'react';
import type { Page } from '../../types';
import { apiSend, ApiRequestError, selectPlatformSchool, useApiData } from '../../lib/api';
import { Alert, Button, Card, copyText, EmptyState, Field, Input, Modal, PageHeader, PageStatus, Select, Stat } from '../../components/ui';
import { AllowanceBar, aud, StatusBadge, type SchoolStatus } from './shared';

interface Props { setPage: (p: Page) => void; }

interface Overview {
  period: string;
  schools: { total: number; byStatus: Record<SchoolStatus, number> };
  students: number;
  revenue: { annualContractValue: number; monthly: number };
  claude: { costUsd: number; costAud: number; calls: number };
  margin: { monthlyAud: number };
  alerts: { school: string; id: string; text: string; tone: 'amber' | 'red' }[];
}

interface Row {
  id: string;
  name: string;
  walletPrefix: string;
  status: SchoolStatus;
  plan: { code: string; name: string } | null;
  seats: { licensed: number; grace: number; used: number };
  ai: { allowanceCredits: number; usedCredits: number; topUpCredits: number; availableCredits: number; state: string };
  claudeCostAud: number;
  monthlyRevenue: number;
  annualContractValue: number;
  marginAud: number;
}

const SAMPLE_OVERVIEW: Overview = {
  period: '2026-12',
  schools: { total: 2, byStatus: { setup: 0, trial: 0, active: 2, suspended: 0, closed: 0 } },
  students: 17,
  revenue: { annualContractValue: 540, monthly: 45 },
  claude: { costUsd: 3.1, costAud: 4.65, calls: 89 },
  margin: { monthlyAud: 40.35 },
  alerts: [],
};
const SAMPLE_ROWS: { period: string; schools: Row[] } = {
  period: '2026-12',
  schools: [
    { id: 'a', name: 'Riverside High School (Sample)', walletPrefix: 'RVS', status: 'active', plan: { code: 'standard', name: 'Standard' }, seats: { licensed: 30, grace: 5, used: 12 }, ai: { allowanceCredits: 2300, usedCredits: 270, topUpCredits: 0, availableCredits: 2030, state: 'ok' }, claudeCostAud: 4.05, monthlyRevenue: 37.5, annualContractValue: 450, marginAud: 33.45 },
    { id: 'b', name: 'Bayview College (Sample)', walletPrefix: 'BVC', status: 'active', plan: { code: 'starter', name: 'Starter' }, seats: { licensed: 10, grace: 2, used: 4 }, ai: { allowanceCredits: 520, usedCredits: 40, topUpCredits: 0, availableCredits: 480, state: 'ok' }, claudeCostAud: 0.6, monthlyRevenue: 7.5, annualContractValue: 90, marginAud: 6.9 },
  ],
};

function AddSchool({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const plans = useApiData<{ plans: { id: string; code: string; name: string; defaultSeats: number; active: boolean }[] }>('/platform/plans', { plans: [] });
  const [form, setForm] = useState({ name: '', shortName: '', walletPrefix: '', plan: '', seats: '', trial: true, first: '', last: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; expires: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const noPlans = plans.ready && !plans.data.plans.some((p) => p.active);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await apiSend<{ setupUrl: string; expiresAt: string }>('POST', '/platform/schools', {
        name: form.name,
        shortName: form.shortName,
        walletPrefix: form.walletPrefix,
        plan: form.plan || plans.data.plans.find((p) => p.active)?.id,
        seats: form.seats ? Number(form.seats) : undefined,
        trial: form.trial,
        admin: { firstName: form.first, lastName: form.last, email: form.email },
      });
      setLink({ url: result.setupUrl, expires: new Date(result.expiresAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'long' }) });
      onAdded();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not add the school');
    } finally {
      setBusy(false);
    }
  };

  if (link) {
    return (
      <Modal title="School added" onClose={onClose} footer={<Button accent="cyan" onClick={onClose}>Done</Button>}>
        <p className="text-sm text-gray-600 font-body mb-3">
          Send this setup link to <strong>{form.email}</strong>. It works once, until {link.expires}. They choose a password, set up 2FA, then set the school up.
        </p>
        <div className="flex gap-2">
          <Input readOnly value={link.url} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
          <Button variant="secondary" onClick={async () => setCopied(await copyText(link.url))}>{copied ? 'Copied' : 'Copy'}</Button>
        </div>
        <p className="text-[11px] text-gray-400 font-body mt-2">The link isn't shown again. You can make a new one from the school's page.</p>
      </Modal>
    );
  }

  return (
    <Modal
      title="Add a school"
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button accent="cyan" busy={busy} disabled={noPlans || !form.name || !form.walletPrefix || !form.email || !form.first || !form.last} onClick={submit}>Add school and make setup link</Button>
        </>
      }
    >
      {noPlans && <div className="mb-4"><Alert tone="amber">There are no plans yet. Create one under Kanavoogle → Plans first: every school is on a plan.</Alert></div>}
      <div className="grid sm:grid-cols-6 gap-4">
        <Field label="School name" className="sm:col-span-4"><Input value={form.name} onChange={set('name')} placeholder="e.g. Kelvin Grove State College" /></Field>
        <Field label="Short name" className="sm:col-span-2"><Input value={form.shortName} onChange={set('shortName')} placeholder="KGSC" /></Field>
        <Field label="Wallet prefix" className="sm:col-span-2" hint="2–6 letters, unique. Wallet IDs start with it.">
          <Input value={form.walletPrefix} maxLength={6} onChange={(e) => setForm({ ...form, walletPrefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} />
        </Field>
        <Field label="Plan" className="sm:col-span-2">
          <Select value={form.plan} onChange={set('plan')}>
            {plans.data.plans.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Student places" className="sm:col-span-2" hint="Blank: the plan's default">
          <Input type="number" min={0} value={form.seats} onChange={set('seats')} />
        </Field>
        <label className="sm:col-span-6 flex items-center gap-2 text-sm text-gray-700 font-body">
          <input type="checkbox" checked={form.trial} onChange={(e) => setForm({ ...form, trial: e.target.checked })} /> Start with the plan's free trial
        </label>
        <div className="sm:col-span-6 text-xs font-semibold text-gray-700 font-body -mb-2">School admin (gets the setup link)</div>
        <Field label="First name" className="sm:col-span-2"><Input value={form.first} onChange={set('first')} /></Field>
        <Field label="Last name" className="sm:col-span-2"><Input value={form.last} onChange={set('last')} /></Field>
        <Field label="Email" className="sm:col-span-2"><Input type="email" value={form.email} onChange={set('email')} /></Field>
        {error && <div className="sm:col-span-6"><Alert>{error}</Alert></div>}
      </div>
    </Modal>
  );
}

export default function PlatformSchools({ setPage }: Props) {
  const overview = useApiData<Overview>('/platform/overview', SAMPLE_OVERVIEW);
  const list = useApiData<{ period: string; schools: Row[] }>('/platform/schools', SAMPLE_ROWS);
  const [adding, setAdding] = useState(false);
  if (!overview.ready || !list.ready) return <PageStatus error={overview.error ?? list.error} onRetry={() => { overview.reload(); list.reload(); }} />;
  const o = overview.data;
  const open = (id: string) => {
    selectPlatformSchool(id);
    setPage('platform-school');
  };

  return (
    <div className="p-8 max-w-7xl">
      <PageHeader
        eyebrow="Kanavoogle"
        accent="cyan"
        title="Schools"
        subtitle={`${o.schools.total} school${o.schools.total === 1 ? '' : 's'} · ${o.students.toLocaleString('en-AU')} active students · figures for ${o.period}`}
        actions={<Button accent="cyan" onClick={() => setAdding(true)}>+ Add school</Button>}
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Stat label="Revenue this month" value={aud(o.revenue.monthly)} hint={`${aud(o.revenue.annualContractValue)} a year under contract`} />
        <Stat label="Claude cost this month" value={aud(o.claude.costAud)} hint={`US$${o.claude.costUsd.toFixed(2)} · ${o.claude.calls.toLocaleString('en-AU')} AI requests`} />
        <Stat label="Margin this month" value={aud(o.margin.monthlyAud)} tone={o.margin.monthlyAud < 0 ? 'red' : 'emerald'} hint="Revenue minus Claude cost" />
        <Stat label="Need attention" value={o.alerts.length} tone={o.alerts.some((a) => a.tone === 'red') ? 'red' : o.alerts.length ? 'amber' : 'gray'} hint={o.alerts.length ? 'See below' : 'Nothing right now'} />
      </div>
      {o.alerts.length > 0 && (
        <Card className="mb-6">
          <h2 className="font-display font-semibold text-gray-900 mb-3">Needs attention</h2>
          <ul className="space-y-1.5">
            {o.alerts.map((a, i) => (
              <li key={i} className="flex items-center gap-2 text-sm font-body">
                <span className={`w-2 h-2 rounded-full ${a.tone === 'red' ? 'bg-red-500' : 'bg-amber-500'}`} />
                <button className="font-semibold text-gray-900 hover:underline" onClick={() => open(a.id)}>{a.school}</button>
                <span className="text-gray-600">{a.text}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card padded={false}>
        {list.data.schools.length === 0 ? (
          <EmptyState icon="🏢" title="No schools yet">Add a school to make its admin's setup link.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm font-body">
              <thead>
                <tr className="text-left text-xs text-gray-500 border-b border-[#E8EAF0]">
                  <th className="px-4 py-3 font-semibold">School</th>
                  <th className="px-4 py-3 font-semibold">Plan</th>
                  <th className="px-4 py-3 font-semibold">Students</th>
                  <th className="px-4 py-3 font-semibold">AI allowance (credits)</th>
                  <th className="px-4 py-3 font-semibold text-right">Revenue / month</th>
                  <th className="px-4 py-3 font-semibold text-right">Claude cost</th>
                  <th className="px-4 py-3 font-semibold text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {list.data.schools.map((s) => (
                  <tr key={s.id} className="border-b border-[#F0F1F5] last:border-0 hover:bg-gray-50/60">
                    <td className="px-4 py-3">
                      <button onClick={() => open(s.id)} className="font-semibold text-gray-900 hover:underline text-left">{s.name}</button>
                      <div className="flex items-center gap-2 mt-0.5"><StatusBadge status={s.status} /><span className="text-[11px] text-gray-400 font-mono">{s.walletPrefix}</span></div>
                    </td>
                    <td className="px-4 py-3 text-gray-700">{s.plan?.name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={s.seats.licensed && s.seats.used >= s.seats.licensed ? 'text-red-600 font-semibold' : 'text-gray-700'}>{s.seats.used}</span>
                      <span className="text-gray-400"> / {s.seats.licensed || '∞'}</span>
                    </td>
                    <td className="px-4 py-3"><AllowanceBar used={s.ai.usedCredits} allowance={s.ai.allowanceCredits} topUp={s.ai.topUpCredits} available={s.ai.availableCredits} /></td>
                    <td className="px-4 py-3 text-right text-gray-900">{aud(s.monthlyRevenue)}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{aud(s.claudeCostAud)}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${s.marginAud < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{aud(s.marginAud)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-[11px] text-gray-400 font-body mt-3">
        Revenue: student places × price per student per year, ÷ 12, plus AI top-ups invoiced this month (schools on a trial aren't counted). Claude cost: list price of every AI request, converted at the rate on AI Usage &amp; Revenue.
      </p>
      {adding && <AddSchool onClose={() => setAdding(false)} onAdded={() => { overview.reload(); list.reload(); }} />}
    </div>
  );
}
