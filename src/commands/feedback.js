import { EXIT, HerdError } from '../errors.js';
import { recordFeedback } from '../feedback-log.js';
import { print } from '../output.js';

const KINDS = ['missing', 'broken', 'confusing', 'idea'];
const IMPACTS = ['blocked', 'workaround', 'friction'];

export const summary = 'Record a problem with herd itself or a feature it needs, for later review';
export const usage = `herd feedback <what you tried and what happened> [--kind <${KINDS.join('|')}>] [--impact <${IMPACTS.join('|')}>]`;
export const options = {
  kind: { type: 'string' },
  impact: { type: 'string' },
};

function choice(value, allowed, flag) {
  if (value === undefined || allowed.includes(value)) return value ?? null;
  throw new HerdError('usage', `--${flag} must be one of ${allowed.join(', ')}`, { exitCode: EXIT.usage, help: [usage] });
}

export function run(values, words) {
  const message = words.join(' ').trim();
  if (!message) throw new HerdError('usage', 'a description is required', { exitCode: EXIT.usage, help: [usage] });
  const { file, related } = recordFeedback({
    message,
    kind: choice(values.kind, KINDS, 'kind'),
    impact: choice(values.impact, IMPACTS, 'impact'),
  });
  print({ recorded: file, attachedFailures: related.length });
}
