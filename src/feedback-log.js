import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { herdHome } from './paths.js';

const RECENT_MS = 24 * 60 * 60000;
const RECENT_LIMIT = 5;
const TEXT_LIMIT = 500;

export function feedbackLogPath() {
  return path.join(herdHome(), 'feedback.jsonl');
}

const clip = (text) => String(text).slice(0, TEXT_LIMIT);

export function fingerprint(command, code, message) {
  const template = String(message)
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\\/\s'":]+)+[\\/]?/g, '<path>')
    .replace(/\bh\d+-[a-z0-9-]+/g, '<agent>')
    .replace(/\b(?=[a-f]*\d)[0-9a-f]{7,}\b/g, '<hex>')
    .replace(/\d+/g, '<n>');
  return createHash('sha256').update(`${command}|${code}|${template}`).digest('hex').slice(0, 12);
}

function append(type, fields) {
  const record = {
    at: new Date().toISOString(),
    type,
    session: process.env.HERDR_PANE_ID ?? null,
    agent: process.env.HERD_ID ?? null,
    cwd: process.cwd(),
    ...fields,
  };
  const file = feedbackLogPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
  return file;
}

export function recordFailure({ command, args = [], code, message, stack }) {
  try {
    append('failure', {
      command,
      args: args.map(clip),
      code,
      message: clip(message),
      fingerprint: fingerprint(command, code, message),
      ...(stack ? { stack } : {}),
    });
  } catch (err) {
    process.stderr.write(`herd could not write ${feedbackLogPath()}: ${err.message}\n`);
  }
}

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function recentFailures() {
  const file = feedbackLogPath();
  if (!fs.existsSync(file)) return [];
  const session = process.env.HERDR_PANE_ID ?? null;
  const since = Date.now() - RECENT_MS;
  const latest = new Map();
  for (const record of fs.readFileSync(file, 'utf8').split('\n').map(parse)) {
    if (record?.type !== 'failure' || record.session !== session || Date.parse(record.at) < since) continue;
    const { at, command, code, message, fingerprint: id } = record;
    latest.delete(id);
    latest.set(id, { at, command, code, message, fingerprint: id });
  }
  return [...latest.values()].slice(-RECENT_LIMIT);
}

export function recordFeedback({ message, kind, impact }) {
  const related = recentFailures();
  const file = append('feedback', { kind, impact, message, related });
  return { file, related };
}
