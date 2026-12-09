// Small pieces shared by the Kanavoogle (platform admin) screens.
import { Badge } from '../../components/ui';

export const aud = (n: number) => `A$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const usd = (n: number) => `US$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const credits = (n: number) => `${Math.round(n).toLocaleString('en-AU')} credits`;

export type SchoolStatus = 'setup' | 'trial' | 'active' | 'suspended' | 'closed';

export function StatusBadge({ status }: { status: SchoolStatus }) {
  const map: Record<SchoolStatus, { tone: 'gray' | 'green' | 'amber' | 'red' | 'blue'; label: string }> = {
    setup: { tone: 'blue', label: 'Setting up' },
    trial: { tone: 'amber', label: 'Trial' },
    active: { tone: 'green', label: 'Active' },
    suspended: { tone: 'red', label: 'Suspended' },
    closed: { tone: 'gray', label: 'Closed' },
  };
  const s = map[status] ?? map.setup;
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** Allowance used, as a bar: used of (allowance + top-ups), with the number printed. */
export function AllowanceBar({ used, allowance, topUp, available }: { used: number; allowance: number; topUp: number; available: number }) {
  const total = allowance + topUp;
  const spent = Math.max(0, total - available);
  const pct = total > 0 ? Math.min(100, Math.round((spent / total) * 100)) : 0;
  const tone = available <= 0 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-cyan-600';
  return (
    <div className="min-w-[140px]">
      <div className="h-2 rounded-full bg-gray-100 overflow-hidden" title={`${spent} of ${total} credits used this month`}>
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[11px] text-gray-500 font-body mt-1">
        {available <= 0 ? <span className="text-red-600 font-semibold">Used up</span> : `${available.toLocaleString('en-AU')} left`} · {used.toLocaleString('en-AU')}/{allowance.toLocaleString('en-AU')}
        {topUp > 0 ? ` + ${topUp.toLocaleString('en-AU')} top-up` : ''}
      </div>
    </div>
  );
}

export interface PlanRef {
  code: string;
  name: string;
}

export interface SchoolPlanSummary {
  plan: PlanRef | null;
  status: SchoolStatus;
  trialEndsAt: string | null;
  readOnly: boolean;
  seats: { licensed: number; grace: number; used: number };
  ai: { period: string; resetsOn: string; allowanceCredits: number; usedCredits: number; topUpCredits: number; availableCredits: number; state: 'ok' | 'low' | 'exhausted' };
  features: { aiQuestions: boolean; aiMarking: boolean; aiFeedback: boolean };
}
