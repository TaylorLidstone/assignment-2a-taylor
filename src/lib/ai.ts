import { useApiData } from './api';

export interface AiStatus {
  mode: 'claude' | 'offline' | 'off';
  model: string | null;
  markingModel?: string | null;
  label: string;
  markingEnabled: boolean;
  /** What the school's plan includes. */
  features?: { aiQuestions: boolean; aiMarking: boolean; aiFeedback: boolean };
  /** The school's monthly AI allowance: ok, low, used up (exhausted), or paused (school suspended). */
  allowance?: { state: 'ok' | 'low' | 'exhausted' | 'paused'; availableCredits: number; resetsOn: string };
}

/** Whether AI is available here, and in which mode (real Claude, offline demo, or not set up). */
export function useAiStatus() {
  return useApiData<AiStatus>('/ai/status', {
    mode: 'offline',
    model: 'offline-demo',
    label: 'Offline demo (not real AI)',
    markingEnabled: true,
    features: { aiQuestions: true, aiMarking: true, aiFeedback: true },
    allowance: { state: 'ok', availableCredits: 2000, resetsOn: '2027-01-01' },
  });
}

export const AI_OFF_MESSAGE = "AI isn't set up on this server. Kanavoogle needs to add ANTHROPIC_API_KEY on the server.";

/** The date the allowance resets, e.g. "1 January". */
const resetDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long' });

/**
 * Why an AI button is disabled, or null if it can be used. `feature` is what
 * the button does; marking help also needs the school admin's opt-in.
 */
export function aiBlockedReason(status: AiStatus | null | undefined, feature: 'aiQuestions' | 'aiMarking' | 'aiFeedback'): string | null {
  if (!status) return 'Checking AI…';
  if (status.mode === 'off') return AI_OFF_MESSAGE;
  if (status.features && !status.features[feature]) {
    return `${feature === 'aiQuestions' ? 'AI question writing' : feature === 'aiMarking' ? 'AI marking help' : 'AI feedback drafts'} isn't included in your school's plan. Your school admin can ask Kanavoogle about upgrading.`;
  }
  if (status.allowance?.state === 'paused') return "Your school's access is paused, so AI is off. Your school admin can contact Kanavoogle.";
  if (status.allowance?.state === 'exhausted') {
    return `Your school's AI allowance for this month is used up. It resets on ${resetDate(status.allowance.resetsOn)}, or your school admin can ask Kanavoogle for a top-up.`;
  }
  return null;
}
