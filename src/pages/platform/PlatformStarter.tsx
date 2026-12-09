// Kanavoogle: the starter question set schools import into their own banks
// (as "needs review": each school's teachers approve what their students see).
import { useState } from 'react';
import type { Page } from '../../types';
import { apiSend, ApiRequestError, useApiData } from '../../lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, PageStatus, Select, SKILL_OPTIONS, Textarea } from '../../components/ui';

interface Props { setPage: (p: Page) => void; }

interface Starter {
  id: string;
  subject: string;
  skill: string;
  skillLabel: string;
  complexity: number;
  type: 'multiple_choice' | 'short_response';
  prompt: string;
  options: { key: string; text: string }[];
  correctOption: string;
  modelAnswer: string;
  rubric: string;
  points: number;
  published: boolean;
  version: number;
  schools: number;
}

function Editor({ item, onClose, onSaved }: { item: Starter | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    subject: item?.subject ?? 'General Capabilities',
    skill: item?.skill ?? 'critical-thinking',
    complexity: String(item?.complexity ?? 2),
    type: item?.type ?? 'multiple_choice',
    prompt: item?.prompt ?? '',
    options: item?.options.map((o) => o.text) ?? ['', '', '', ''],
    correctOption: item?.correctOption ?? 'A',
    modelAnswer: item?.modelAnswer ?? '',
    rubric: item?.rubric ?? '',
    points: String(item?.points ?? 1),
    published: item?.published ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, complexity: Number(form.complexity), points: Number(form.points) };
      if (item) await apiSend('PUT', `/platform/starter-items/${item.id}`, body);
      else await apiSend('POST', '/platform/starter-items', body);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not save');
      setBusy(false);
    }
  };
  return (
    <Modal title={item ? 'Edit starter question' : 'New starter question'} onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button accent="cyan" busy={busy} onClick={save}>Save</Button></>}>
      <div className="grid sm:grid-cols-4 gap-4">
        <Field label="Subject" className="sm:col-span-2"><Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
        <Field label="Skill"><Select value={form.skill} onChange={(e) => setForm({ ...form, skill: e.target.value })}>{SKILL_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select></Field>
        <Field label="Complexity"><Select value={form.complexity} onChange={(e) => setForm({ ...form, complexity: e.target.value })}>{[1, 2, 3, 4, 5].map((c) => <option key={c} value={c}>{c}</option>)}</Select></Field>
        <Field label="Type" className="sm:col-span-2">
          <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as Starter['type'], points: e.target.value === 'multiple_choice' ? '1' : '3' })}>
            <option value="multiple_choice">Multiple choice</option>
            <option value="short_response">Short response</option>
          </Select>
        </Field>
        <Field label="Marks"><Input type="number" min={1} max={10} value={form.points} onChange={(e) => setForm({ ...form, points: e.target.value })} /></Field>
        <label className="flex items-end gap-2 text-sm text-gray-700 font-body pb-2"><input type="checkbox" checked={form.published} onChange={(e) => setForm({ ...form, published: e.target.checked })} /> Published</label>
        <Field label="Question" className="sm:col-span-4"><Textarea rows={3} value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} /></Field>
        {form.type === 'multiple_choice' ? (
          <>
            {form.options.map((o, i) => (
              <Field key={i} label={`Option ${'ABCDEF'[i]}`} className="sm:col-span-2">
                <Input value={o} onChange={(e) => setForm({ ...form, options: form.options.map((x, j) => (j === i ? e.target.value : x)) })} />
              </Field>
            ))}
            <Field label="Correct option"><Select value={form.correctOption} onChange={(e) => setForm({ ...form, correctOption: e.target.value })}>{form.options.map((_, i) => <option key={i} value={'ABCDEF'[i]}>{'ABCDEF'[i]}</option>)}</Select></Field>
          </>
        ) : (
          <>
            <Field label="Model answer" className="sm:col-span-2"><Textarea rows={3} value={form.modelAnswer} onChange={(e) => setForm({ ...form, modelAnswer: e.target.value })} /></Field>
            <Field label="Marking guide" className="sm:col-span-2"><Textarea rows={3} value={form.rubric} onChange={(e) => setForm({ ...form, rubric: e.target.value })} /></Field>
          </>
        )}
        {error && <div className="sm:col-span-4"><Alert>{error}</Alert></div>}
      </div>
    </Modal>
  );
}

export default function PlatformStarter(_props: Props) {
  const list = useApiData<{ items: Starter[] }>('/platform/starter-items', { items: [] });
  const [skill, setSkill] = useState('');
  const [editing, setEditing] = useState<Starter | null | 'new'>(null);
  if (!list.ready) return <PageStatus error={list.error} onRetry={list.reload} />;
  const items = list.data.items.filter((i) => !skill || i.skill === skill);
  return (
    <div className="p-8 max-w-6xl">
      <PageHeader
        eyebrow="Kanavoogle"
        accent="cyan"
        title="Starter questions"
        subtitle="Schools import these into their own question bank. They arrive as Needs review, so each school's teachers still approve every question their students see."
        actions={<Button accent="cyan" onClick={() => setEditing('new')}>+ New question</Button>}
      />
      <div className="flex items-center gap-3 mb-4">
        <Select value={skill} onChange={(e) => setSkill(e.target.value)} className="max-w-xs">
          <option value="">All skills ({list.data.items.length})</option>
          {SKILL_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </Select>
      </div>
      <Card padded={false}>
        {items.length === 0 ? <EmptyState icon="📚" title="No starter questions">Load the standard set with pnpm db:starter-items, or add one.</EmptyState> : (
          <ul>
            {items.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[#F0F1F5] last:border-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <Badge tone="purple">{i.skillLabel}</Badge>
                    <Badge>Complexity {i.complexity}</Badge>
                    <Badge>{i.type === 'multiple_choice' ? 'Multiple choice' : 'Short response'}</Badge>
                    {!i.published && <Badge tone="amber">Not published</Badge>}
                    <span className="text-[11px] text-gray-400 font-body">v{i.version} · imported by {i.schools} school{i.schools === 1 ? '' : 's'}</span>
                  </div>
                  <p className="text-sm text-gray-900 font-body">{i.prompt}</p>
                </div>
                <Button variant="ghost" onClick={() => setEditing(i)}>Edit</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <Editor item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={list.reload} />}
    </div>
  );
}
