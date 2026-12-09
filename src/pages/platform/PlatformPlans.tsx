// Kanavoogle: the plans schools buy. Price per student per year, a monthly
// AI allowance (credits; 1 credit = US$0.01 of Claude use), top-up packs,
// which AI features are included, and per-teacher AI limits.
import { useState } from 'react';
import type { Page } from '../../types';
import { apiSend, ApiRequestError, useApiData } from '../../lib/api';
import { Alert, Badge, Button, Card, Field, Input, Modal, PageHeader, PageStatus, Textarea } from '../../components/ui';
import { aud } from './shared';

interface Props { setPage: (p: Page) => void; }

interface Plan {
  id: string;
  code: string;
  name: string;
  description?: string;
  pricePerStudentPerYearCents: number;
  includedMonthlyCredits: number;
  includedCreditsPerSeat: number;
  topUpPack: { credits: number; priceCents: number };
  defaultSeats: number;
  graceSeats: number;
  trialDays: number;
  features: { aiQuestions: boolean; aiMarking: boolean; aiFeedback: boolean };
  aiLimits: { maxItemsPerJob: number; dailyJobsPerUser: number };
  active: boolean;
  schools: number;
}

const blank: Omit<Plan, 'id' | 'schools'> = {
  code: '', name: '', description: '', pricePerStudentPerYearCents: 1500, includedMonthlyCredits: 2000, includedCreditsPerSeat: 10,
  topUpPack: { credits: 1000, priceCents: 2000 }, defaultSeats: 100, graceSeats: 0, trialDays: 30,
  features: { aiQuestions: true, aiMarking: true, aiFeedback: true }, aiLimits: { maxItemsPerJob: 10, dailyJobsPerUser: 20 }, active: true,
};

function PlanEditor({ plan, onClose, onSaved }: { plan: Plan | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Omit<Plan, 'id' | 'schools'>>(plan ?? blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const num = (value: string) => (value === '' ? 0 : Number(value));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (plan) await apiSend('PUT', `/platform/plans/${plan.id}`, form);
      else await apiSend('POST', '/platform/plans', form);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not save the plan');
      setBusy(false);
    }
  };
  const perSeatExample = form.includedMonthlyCredits + form.includedCreditsPerSeat * 200;
  return (
    <Modal title={plan ? `Edit ${plan.name}` : 'New plan'} onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button accent="cyan" busy={busy} onClick={save}>Save plan</Button></>}>
      <div className="grid sm:grid-cols-6 gap-4">
        <Field label="Name" className="sm:col-span-3"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Code" className="sm:col-span-3" hint="Lowercase, can't change later"><Input value={form.code} disabled={Boolean(plan)} onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} /></Field>
        <Field label="Description" className="sm:col-span-6"><Textarea rows={2} value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <Field label="Price per student per year (A$)" className="sm:col-span-2"><Input type="number" min={0} step="0.01" value={form.pricePerStudentPerYearCents / 100} onChange={(e) => setForm({ ...form, pricePerStudentPerYearCents: Math.round(num(e.target.value) * 100) })} /></Field>
        <Field label="Default student places" className="sm:col-span-2"><Input type="number" min={0} value={form.defaultSeats} onChange={(e) => setForm({ ...form, defaultSeats: num(e.target.value) })} /></Field>
        <Field label="Grace places" className="sm:col-span-1"><Input type="number" min={0} value={form.graceSeats} onChange={(e) => setForm({ ...form, graceSeats: num(e.target.value) })} /></Field>
        <Field label="Trial days" className="sm:col-span-1"><Input type="number" min={0} value={form.trialDays} onChange={(e) => setForm({ ...form, trialDays: num(e.target.value) })} /></Field>
        <Field label="AI credits included each month" className="sm:col-span-3"><Input type="number" min={0} value={form.includedMonthlyCredits} onChange={(e) => setForm({ ...form, includedMonthlyCredits: num(e.target.value) })} /></Field>
        <Field label="…plus credits per student place" className="sm:col-span-3" hint={`e.g. 200 places → ${perSeatExample.toLocaleString('en-AU')} credits (US$${(perSeatExample / 100).toFixed(2)} of Claude use) a month`}>
          <Input type="number" min={0} value={form.includedCreditsPerSeat} onChange={(e) => setForm({ ...form, includedCreditsPerSeat: num(e.target.value) })} />
        </Field>
        <Field label="Top-up pack: credits" className="sm:col-span-3"><Input type="number" min={0} value={form.topUpPack.credits} onChange={(e) => setForm({ ...form, topUpPack: { ...form.topUpPack, credits: num(e.target.value) } })} /></Field>
        <Field label="Top-up pack: price (A$)" className="sm:col-span-3"><Input type="number" min={0} step="0.01" value={form.topUpPack.priceCents / 100} onChange={(e) => setForm({ ...form, topUpPack: { ...form.topUpPack, priceCents: Math.round(num(e.target.value) * 100) } })} /></Field>
        <div className="sm:col-span-6 flex flex-wrap gap-4 text-sm text-gray-700 font-body">
          {(['aiQuestions', 'aiMarking', 'aiFeedback'] as const).map((f) => (
            <label key={f} className="flex items-center gap-2">
              <input type="checkbox" checked={form.features[f]} onChange={(e) => setForm({ ...form, features: { ...form.features, [f]: e.target.checked } })} />
              {f === 'aiQuestions' ? 'AI question writing' : f === 'aiMarking' ? 'AI marking help' : 'AI feedback drafts'}
            </label>
          ))}
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Offered to new schools</label>
        </div>
        <Field label="Questions per AI job" className="sm:col-span-3"><Input type="number" min={1} max={50} value={form.aiLimits.maxItemsPerJob} onChange={(e) => setForm({ ...form, aiLimits: { ...form.aiLimits, maxItemsPerJob: num(e.target.value) } })} /></Field>
        <Field label="AI jobs per teacher per day" className="sm:col-span-3"><Input type="number" min={1} value={form.aiLimits.dailyJobsPerUser} onChange={(e) => setForm({ ...form, aiLimits: { ...form.aiLimits, dailyJobsPerUser: num(e.target.value) } })} /></Field>
        {error && <div className="sm:col-span-6"><Alert>{error}</Alert></div>}
      </div>
    </Modal>
  );
}

export default function PlatformPlans(_props: Props) {
  const list = useApiData<{ plans: Plan[] }>('/platform/plans', { plans: [] });
  const [editing, setEditing] = useState<Plan | null | 'new'>(null);
  if (!list.ready) return <PageStatus error={list.error} onRetry={list.reload} />;
  return (
    <div className="p-8 max-w-6xl">
      <PageHeader eyebrow="Kanavoogle" accent="cyan" title="Plans" subtitle="What schools pay, and how much AI each plan includes. Schools keep the price they signed at; allowances follow the plan." actions={<Button accent="cyan" onClick={() => setEditing('new')}>+ New plan</Button>} />
      <div className="grid md:grid-cols-3 gap-4">
        {list.data.plans.map((p) => (
          <Card key={p.id}>
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-display font-bold text-lg text-gray-900">{p.name}</h2>
                <p className="text-xs text-gray-500 font-body">{p.description}</p>
              </div>
              {!p.active && <Badge>Retired</Badge>}
            </div>
            <div className="font-display font-bold text-2xl text-gray-900 mt-3">{aud(p.pricePerStudentPerYearCents / 100)}<span className="text-sm font-body font-normal text-gray-500"> per student per year</span></div>
            <ul className="mt-3 space-y-1 text-sm text-gray-700 font-body">
              <li>{p.includedMonthlyCredits.toLocaleString('en-AU')} AI credits a month{p.includedCreditsPerSeat ? ` + ${p.includedCreditsPerSeat} per student place` : ''}</li>
              <li>Top-up: {p.topUpPack.credits.toLocaleString('en-AU')} credits for {aud(p.topUpPack.priceCents / 100)}</li>
              <li>{[p.features.aiQuestions && 'Question writing', p.features.aiMarking && 'Marking help', p.features.aiFeedback && 'Feedback drafts'].filter(Boolean).join(' · ') || 'No AI'}</li>
              <li className="text-gray-500">{p.aiLimits.maxItemsPerJob} questions per job · {p.aiLimits.dailyJobsPerUser} jobs per teacher per day · {p.trialDays}-day trial</li>
            </ul>
            <div className="flex items-center justify-between mt-4">
              <span className="text-xs text-gray-500 font-body">{p.schools} school{p.schools === 1 ? '' : 's'}</span>
              <Button variant="secondary" onClick={() => setEditing(p)}>Edit</Button>
            </div>
          </Card>
        ))}
      </div>
      {editing && <PlanEditor plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={list.reload} />}
    </div>
  );
}
