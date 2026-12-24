import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decode } from '@toon-format/toon';
import { inHerdr } from './harness.js';

const herdBin = fileURLToPath(new URL('../../bin/herd.js', import.meta.url));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'herd-e2e-feedback-'));
let home;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(base, 'home-'));
});

after(() => fs.rmSync(base, { recursive: true, force: true }));

function herd(args, env = {}) {
  return spawnSync(process.execPath, [herdBin, ...args], {
    encoding: 'utf8',
    cwd: base,
    env: { ...process.env, HERD_HOME: home, HERDR_ENV: '', HERDR_PANE_ID: 'w1:p1', HERD_ID: '', ...env },
  });
}

function seedFinishedAgent(entry) {
  const session = path.join(home, 'sessions', process.env.HERDR_PANE_ID.replace(/[^A-Za-z0-9_-]/g, '-'));
  fs.mkdirSync(session, { recursive: true });
  const agent = { id: 'h1-task', tier: 'fast', mode: 'read', worktree: null, ...entry };
  fs.writeFileSync(path.join(session, 'ledger.json'), JSON.stringify({ version: 1, counter: 1, tabs: [], agents: [agent] }));
}

const live = () => ({ HERDR_ENV: '1', HERDR_PANE_ID: process.env.HERDR_PANE_ID });

const records = () => fs.readFileSync(path.join(home, 'feedback.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);

test('a failing command is logged and points to feedback', () => {
  const result = herd(['collect', 'h1-task']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /herd feedback/);
  const [record] = records();
  assert.equal(record.type, 'failure');
  assert.equal(record.command, 'collect');
  assert.deepEqual(record.args, ['h1-task']);
  assert.equal(record.code, 'not_in_herdr');
  assert.equal(record.session, 'w1:p1');
});

test('argument errors and unknown commands are logged', () => {
  assert.equal(herd(['reap', '--force']).status, 2);
  assert.equal(herd(['merge']).status, 2);
  assert.deepEqual(records().map((record) => record.code), ['usage', 'unknown_command']);
});

test('repeats of one error share a fingerprint', () => {
  herd(['spawn', '--tier', 'fast', '--task', 'a.md', '--provider', 'nobody1']);
  herd(['spawn', '--tier', 'fast', '--task', 'b.md', '--provider', 'nobody2']);
  const [first, second] = records();
  assert.equal(first.code, 'unknown_provider');
  assert.equal(first.fingerprint, second.fingerprint);
});

test('feedback attaches this pane\'s recent failures once each', () => {
  herd(['merge']);
  herd(['merge']);
  herd(['list'], { HERDR_PANE_ID: 'w1:p2' });
  const result = herd(['feedback', 'wanted', 'a merge command', '--kind', 'missing', '--impact', 'workaround']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(decode(result.stdout).attachedFailures, 1);
  const feedback = records().at(-1);
  assert.equal(feedback.type, 'feedback');
  assert.equal(feedback.message, 'wanted a merge command');
  assert.equal(feedback.kind, 'missing');
  assert.equal(feedback.impact, 'workaround');
  assert.deepEqual(feedback.related.map((failure) => failure.command), ['merge']);
});

test('feedback rejects empty text and unknown kinds without logging', () => {
  assert.equal(herd(['feedback']).status, 2);
  assert.equal(herd(['feedback', 'text', '--kind', 'bug']).status, 2);
  assert.ok(!fs.existsSync(path.join(home, 'feedback.jsonl')));
});

test('an unwritable log leaves the original error intact', () => {
  fs.mkdirSync(path.join(home, 'feedback.jsonl'));
  const result = herd(['merge']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown command: merge/);
});

test('a failed agent seen by wait is logged', { skip: !inHerdr }, () => {
  seedFinishedAgent({ state: 'failed', error: 'agent exited without a valid report' });
  const result = herd(['wait', 'h1-task'], live());
  assert.equal(result.status, 0, result.stderr);
  const [record] = records();
  assert.equal(record.command, 'wait');
  assert.equal(record.code, 'failed');
  assert.equal(record.message, 'agent exited without a valid report');
});

test('a recap that reap cannot save is logged', { skip: !inHerdr }, () => {
  seedFinishedAgent({ state: 'closed' });
  const project = fs.mkdtempSync(path.join(base, 'project-'));
  fs.writeFileSync(path.join(project, '.herd'), '');
  const result = spawnSync(process.execPath, [herdBin, 'reap'], {
    encoding: 'utf8',
    cwd: project,
    env: { ...process.env, ...live(), HERD_HOME: home },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(decode(result.stdout).recapError);
  const [record] = records();
  assert.equal(record.command, 'reap');
  assert.equal(record.code, 'recap_failed');
});
