// Kanavoogle: AI usage and Claude cost this month (or any month), by school,
// feature and model, and the exchange rate used to compare cost with revenue.
import { useState } from 'react';
import type { Page } from '../../types';
import { apiSend, ApiRequestError, useApiData } from '../../lib/api';
import { Alert, Button, Card, Input, PageHeader, PageStatus, Stat } from '../../components/ui';
import { aud, usd } from './shared';

interface Props { setPage: (p: Page) => void; }

interface Row { key: string; name: string; calls: number; fallbacks: number; inputTokens: number; outputTokens: number; costUsd: number; costAud: number }
interface Usage {
  period: string;
  usdToAud: number;
  total: { calls: number; fallbacks: number; costUsd: number; costAud: number };
  bySchool: Row[];
  byFeature: Row[];
  byModel: Row[];
  credits: { note: string; totalCredits: number };
}

const SAMPLE: Usage = {
  period: '2026-12', usdToAud: 1.5, total: { calls: 89, fallbacks: 0, costUsd: 3.1, costAud: 4.65 },
  bySchool: [{ key: 'a', name: 'Riverside High School (Sample)', calls: 77, fallbacks: 0, inputTokens: 0, outputTokens: 0, costUsd: 2.7, costAud: 4.05 }],
  byFeature: [{ key: 'item_author', name: 'Writing questions', calls: 18, fallbacks: 0, inputTokens: 0, outputTokens: 0, costUsd: 1.9, costAud: 2.85 }],
  byModel: [{ key: 'claude-opus-5-5', name: 'claude-opus-5-5', calls: 25, fallbacks: 0, inputTokens: 0, outputTokens: 0, costUsd: 2.4, costAud: 3.6 }],
  credits: { note: '1 credit = US$0.01 of Claude usage at list price', totalCredits: 310 },
};

function Breakdown({ title, rows, mono = false }: { title: string; rows: Row[]; mono?: boolean }) {
  const max = Math.max(0.0001, ...rows.map((r) => r.costUsd));
  return (
    <Card>
      <h2 className="font-display font-semibold text-gray-900 mb-3">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-gray-500 font-body">No AI requests in this month.</p> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-baseline justify-between text-sm font-body">
                <span className={`text-gray-900 ${mono ? 'font-mono text-xs' : ''}`}>{r.name}</span>
                <span className="text-gray-900 font-semibold">{aud(r.costAud)} <span className="text-xs font-normal text-gray-400">{usd(r.costUsd)}</span></span>
              </div>
              <div className="h-2 rounded-full bg-gray-100 mt-1 overflow-hidden"><div className="h-full bg-cyan-600" style={{ width: `${Math.max(2, (r.costUsd / max) * 100)}%` }} /></div>
              <div className="text-[11px] text-gray-500 font-body mt-0.5">
                {r.calls.toLocaleString('en-AU')} requests{r.fallbacks ? ` · ${r.fallbacks} answered by a fallback model` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function PlatformUsage(_props: Props) {
  const [period, setPeriod] = useState('');
  const usage = useApiData<Usage>(`/platform/usage${period ? `?period=${period}` : ''}`, SAMPLE);
  const [rate, setRate] = useState('');
  const [message, setMessage] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (!usage.ready) return <PageStatus error={usage.error} onRetry={usage.reload} />;
  const u = usage.data;
  const saveRate = async () => {
    try {
      await apiSend('PUT', '/platform/settings', { usdToAud: Number(rate) });
      setMessage({ tone: 'green', text: 'Exchange rate saved.' });
      setRate('');
      usage.reload();
    } catch (err) {
      setMessage({ tone: 'red', text: err instanceof ApiRequestError ? err.message : 'Could not save' });
    }
  };
  return (
    <div className="p-8 max-w-6xl">
      <PageHeader
        eyebrow="Kanavoogle"
        accent="cyan"
        title="AI Usage & Revenue"
        subtitle={`Claude usage for ${u.period}, priced at list price. ${u.credits.note}.`}
        actions={<Input type="month" value={period || u.period} onChange={(e) => setPeriod(e.target.value)} className="max-w-[170px]" />}
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Stat label="Claude cost" value={aud(u.total.costAud)} hint={usd(u.total.costUsd)} />
        <Stat label="AI requests" value={u.total.calls.toLocaleString('en-AU')} />
        <Stat label="Credits used" value={u.credits.totalCredits.toLocaleString('en-AU')} />
        <Stat label="Answered by a fallback model" value={u.total.calls ? `${Math.round((u.total.fallbacks / u.total.calls) * 100)}%` : '0%'} hint="When a model declines, the API retries on its fallback" />
      </div>
      <div className="grid lg:grid-cols-3 gap-6">
        <Breakdown title="By school" rows={u.bySchool} />
        <Breakdown title="By feature" rows={u.byFeature} />
        <Breakdown title="By model" rows={u.byModel} mono />
      </div>
      <Card className="mt-6 max-w-xl">
        <h2 className="font-display font-semibold text-gray-900 mb-1">Exchange rate</h2>
        <p className="text-sm text-gray-500 font-body mb-3">Claude bills in US dollars; plans are priced in Australian dollars. Currently US$1 = A${u.usdToAud}.</p>
        <div className="flex gap-2">
          <Input type="number" step="0.01" min={0.1} max={10} placeholder={String(u.usdToAud)} value={rate} onChange={(e) => setRate(e.target.value)} className="max-w-[140px]" />
          <Button variant="secondary" disabled={!rate} onClick={saveRate}>Save</Button>
        </div>
        {message && <div className="mt-3"><Alert tone={message.tone}>{message.text}</Alert></div>}
      </Card>
    </div>
  );
}
