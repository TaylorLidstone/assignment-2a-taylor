// A school's Kanavoogle plan, seats and monthly AI allowance, as school admins see it.
import { Alert, Badge, Card } from './ui';
import { AllowanceBar, StatusBadge, type SchoolPlanSummary } from '../pages/platform/shared';

const longDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });

/** Sample plan for the design preview (same shape as `plan` from /admin/school and /admin/overview). */
export const SAMPLE_PLAN: SchoolPlanSummary = {
  plan: { code: 'standard', name: 'Standard' },
  status: 'active',
  trialEndsAt: null,
  readOnly: false,
  seats: { licensed: 60, grace: 5, used: 11 },
  ai: { period: '2026-12', resetsOn: '2027-01-01', allowanceCredits: 2600, usedCredits: 940, topUpCredits: 0, availableCredits: 1660, state: 'ok' },
  features: { aiQuestions: true, aiMarking: true, aiFeedback: true },
};

/** The "Plan & usage" card on School settings. */
export function PlanUsageCard({ plan }: { plan: SchoolPlanSummary }) {
  const seatPct = plan.seats.licensed > 0 ? Math.round((plan.seats.used / plan.seats.licensed) * 100) : 0;
  const included = [
    plan.features.aiQuestions && 'AI question writing',
    plan.features.aiMarking && 'AI marking help',
    plan.features.aiFeedback && 'AI feedback drafts',
  ].filter(Boolean) as string[];
  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <h2 className="font-display font-semibold text-gray-900">Plan &amp; usage</h2>
        <Badge tone="blue">{plan.plan?.name ?? 'No plan'}</Badge>
        <StatusBadge status={plan.status} />
      </div>
      <p className="text-sm text-gray-500 font-body mb-4">
        Your school&apos;s subscription with Kanavoogle. It is charged per student per year and includes a monthly AI allowance.
      </p>
      <dl className="grid sm:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#E8EAF0] px-4 py-3">
          <dt className="text-xs text-gray-500 font-body">Student seats</dt>
          <dd className="font-display text-xl font-semibold text-gray-900 mt-0.5">
            {plan.seats.used.toLocaleString('en-AU')} <span className="text-sm font-body font-normal text-gray-500">of {plan.seats.licensed.toLocaleString('en-AU')} used</span>
          </dd>
          <div className="h-2 rounded-full bg-gray-100 overflow-hidden mt-2">
            <div className={`h-full ${seatPct >= 100 ? 'bg-red-500' : seatPct >= 95 ? 'bg-amber-500' : 'bg-blue-600'}`} style={{ width: `${Math.min(100, seatPct)}%` }} />
          </div>
          <p className="text-[11px] text-gray-500 font-body mt-1">
            Active students count towards seats.{plan.seats.grace > 0 ? ` ${plan.seats.grace} extra grace seats let new students join while you sort out more.` : ''}
          </p>
        </div>
        <div className="rounded-xl border border-[#E8EAF0] px-4 py-3">
          <dt className="text-xs text-gray-500 font-body">AI credits this month</dt>
          <dd className="font-display text-xl font-semibold text-gray-900 mt-0.5">
            {plan.ai.availableCredits.toLocaleString('en-AU')} <span className="text-sm font-body font-normal text-gray-500">left</span>
          </dd>
          <div className="mt-2">
            <AllowanceBar used={plan.ai.usedCredits} allowance={plan.ai.allowanceCredits} topUp={plan.ai.topUpCredits} available={plan.ai.availableCredits} />
          </div>
          <p className="text-[11px] text-gray-500 font-body mt-1">
            The allowance resets on {longDate(plan.ai.resetsOn)}. Top-up credits are used after the allowance and last until the end of your subscription year.
          </p>
        </div>
      </dl>
      <p className="text-xs text-gray-500 font-body mt-4">
        Included: {included.length ? included.join(', ') : 'no AI features'}. Contact Kanavoogle to change your plan, add seats or buy more AI credits.
      </p>
    </Card>
  );
}

/** Warnings for school admins: allowance running low or used up, seats nearly full, trial ending, access paused. */
export function PlanBanners({ plan }: { plan: SchoolPlanSummary }) {
  const banners: { tone: 'amber' | 'red'; text: string }[] = [];
  if (plan.status === 'suspended') banners.push({ tone: 'red', text: 'Your school’s access is paused. Everything is read-only and AI is off. Contact Kanavoogle to restore it.' });
  else if (plan.readOnly) banners.push({ tone: 'red', text: 'Your trial has ended, so the app is read-only. Contact Kanavoogle to choose a plan.' });
  else if (plan.status === 'trial' && plan.trialEndsAt) {
    const days = Math.ceil((new Date(`${plan.trialEndsAt}T00:00:00`).getTime() - Date.now()) / 86_400_000);
    if (days <= 14) banners.push({ tone: 'amber', text: `Your trial ends on ${longDate(plan.trialEndsAt)} (${days} day${days === 1 ? '' : 's'}). Contact Kanavoogle to choose a plan.` });
  }
  if (plan.ai.state === 'exhausted') {
    banners.push({ tone: 'red', text: `This month’s AI allowance is used up, so AI is paused until ${longDate(plan.ai.resetsOn)}. Contact Kanavoogle for a top-up to turn it back on sooner.` });
  } else if (plan.ai.state === 'low') {
    banners.push({ tone: 'amber', text: `Over 80% of this month’s AI allowance is used (${plan.ai.availableCredits.toLocaleString('en-AU')} credits left). AI pauses when it runs out, until ${longDate(plan.ai.resetsOn)}.` });
  }
  const seatsLeft = plan.seats.licensed + plan.seats.grace - plan.seats.used;
  if (plan.seats.licensed > 0 && seatsLeft <= 0) banners.push({ tone: 'red', text: 'All student seats are in use, so new students can’t join. Contact Kanavoogle to add seats.' });
  else if (plan.seats.licensed > 0 && plan.seats.used >= plan.seats.licensed * 0.95) {
    banners.push({ tone: 'amber', text: `${plan.seats.used} of ${plan.seats.licensed} student seats are in use. Contact Kanavoogle before you run out.` });
  }
  if (!banners.length) return null;
  return (
    <div className="space-y-2 mb-6">
      {banners.map((b) => <Alert key={b.text} tone={b.tone}>{b.text}</Alert>)}
    </div>
  );
}
