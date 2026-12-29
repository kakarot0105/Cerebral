import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CliAgent, LIMIT_RE, parseRetryAfter } from '../src/agent.js';
import claude, { parseRateLimit } from '../src/adapters/claude.js';
import { parseRateLimits } from '../src/adapters/codex.js';
import { parseUsage } from '../src/adapters/agy.js';
import { acquireLock, baseMoved, loadConfig, paths, resolveBin, runRelay, stepPrompt } from '../src/relay.js';
import { secretPath } from '../src/secrets.js';
import { startDashboard } from '../src/dashboard.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-agent.js');
const git = (repo, ...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

function tempRepo() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-')));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'relay@test.local');
  git(repo, 'config', 'user.name', 'Relay Test');
  fs.writeFileSync(path.join(repo, 'README.md'), 'test\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  return repo;
}

// agents: { name: [mode, utilization] }
function config(agents, total, extra = {}) {
  const defs = {};
  for (const [name, [mode, util]] of Object.entries(agents)) {
    defs[name] = { type: 'claude', bin: process.execPath, pre: [FAKE, name, mode, String(util), String(total)], args: [] };
  }
  return loadConfig(null, { order: Object.keys(agents), agents: defs, cooldownMinutes: 0.02, stepTimeoutMinutes: 1, ...extra });
}

const handoffs = (repo) => fs.readFileSync(paths(repo).handoffs, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('usage parsers read the real formats', () => {
  const claudeInfo = { status: 'allowed', resetsAt: 1797307200, unifiedWindows: {
    five_hour: { utilization: 0.11, resetsAt: 1797307200, status: 'allowed' },
    seven_day: { utilization: 0.01, resetsAt: 1797854400, status: 'allowed' } } };
  assert.deepEqual(parseRateLimit(claudeInfo), { pct: 11, resetsAt: 1797307200000, limited: false, shared: { pct: 11, resetsAt: 1797307200000 } });
  assert.deepEqual(parseRateLimit({ status: 'rejected', resetsAt: 1797307200 }), { pct: 100, resetsAt: 1797307200000, limited: true, shared: null });

  // Running Sonnet, another model's full window does not count; its own does.
  const mixed = { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: 10 }, seven_day_opus: { utilization: 0.99, resetsAt: 20 } } };
  assert.equal(parseRateLimit(mixed, 'sonnet').pct, 20);
  assert.deepEqual(parseRateLimit(mixed, 'opus'), { pct: 99, resetsAt: 20000, limited: false, shared: { pct: 20, resetsAt: 10000 } });

  const codexInfo = { primary: { used_percent: 1.0, window_minutes: 43200, resets_at: 1799791544 }, secondary: null, rate_limit_reached_type: null };
  assert.deepEqual(parseRateLimits(codexInfo), { pct: 1, resetsAt: 1799791544000, limited: false });

  const agyOut = { command: { data: { groups: [{ buckets: [
    { window: 'weekly', remaining_fraction: 0.9, reset_time: '2026-12-22T02:28:04Z' },
    { window: '5h', remaining_fraction: 0.25, reset_time: '2026-12-15T07:28:04Z' }] }] } } };
  assert.deepEqual(parseUsage(agyOut), { pct: 75, resetsAt: Date.parse('2026-12-15T07:28:04Z'), limited: false });

  assert.equal(parseRetryAfter('Try again in 3 hours.', 0), 3 * 36e5);
  assert.equal(parseRetryAfter('no hint here', 0), null);
  assert.match('You have hit your limit', LIMIT_RE);
  assert.doesNotMatch('All 12 tests passed', LIMIT_RE);
  assert.doesNotMatch('expected status 429 but got 200', LIMIT_RE);
});

test('relays through three agents at the usage threshold', async () => {
  const repo = tempRepo();
  const log = [];
  const state = await runRelay({ task: 'three steps', repo, log: (l) => log.push(l),
    config: config({ a: ['ok', 0.96], b: ['ok', 0.97], c: ['ok', 0.5] }, 3) });

  assert.equal(state.status, 'done');
  assert.equal(state.step, 3);
  assert.match(state.branch, /^cerebral\//);
  assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), state.branch);
  const h = handoffs(repo);
  assert.deepEqual(h.map((x) => `${x.from}>${x.to}`), ['a>b', 'b>c']);
  assert.match(h[0].reason, /usage 96% reached the 95% threshold/);
  assert.ok(h.every((x) => x.ts && x.commit));
  assert.deepEqual(['1', '2', '3'].map((n) => fs.readFileSync(path.join(repo, 'work', `${n}.txt`), 'utf8').trim()), ['a', 'b', 'c']);
  assert.equal(git(repo, 'status', '--porcelain'), '');
  const subjects = git(repo, 'log', '--format=%s');
  assert.match(subjects, /relay\(a\): step 1/);
  assert.match(subjects, /relay: handoff a -> b/);
  assert.match(fs.readFileSync(paths(repo).handoff, 'utf8'), /## Relay log\n- .*a -> b/);
  assert.equal(fs.existsSync(paths(repo).lock), false);
  assert.equal(git(repo, 'log', 'main', '--format=%s'), 'init'); // main untouched
});

// Three agents on one login that differ only in --model, then one on another.
function sharedLogin(mode, util, total) {
  const cfg = config({ fable: [mode, util], opus: [mode, util], sonnet: [mode, util], codex: ['ok', 0.1] }, total);
  for (const n of ['fable', 'opus', 'sonnet']) {
    cfg.agents[n].pre = [FAKE, 'claude', mode, util, String(total)];
    cfg.agents[n].args = ['--model', n];
  }
  return cfg;
}

for (const [mode, util, what] of [['ok', '0.96', 'nearly full'], ['stream-limit', '1', 'hit']]) {
  test(`an account-wide window that is ${what} skips every agent on that login`, async () => {
    const repo = tempRepo();
    const state = await runRelay({ task: 'x', repo, log: () => {}, config: sharedLogin(mode, util, 2) });
    assert.equal(state.status, 'done');
    const h = handoffs(repo);
    assert.equal(`${h[0].from}>${h[0].to}`, 'fable>codex');
    assert.match(h[0].reason, /shared with opus, sonnet$/);
    assert.equal(state.agents.opus.steps + state.agents.sonnet.steps, 0);
    assert.ok(state.agents.opus.exhaustedUntil >= Date.parse(h[0].ts));
  });
}

for (const mode of ['ok', 'stream-limit']) {
  test(`a full window for one model only stops that model (${mode})`, async () => {
    const repo = tempRepo();
    const cfg = sharedLogin(mode, 'opus:0.96', 2);
    cfg.order = ['opus', 'sonnet'];
    const state = await runRelay({ task: 'x', repo, log: () => {}, config: cfg });
    assert.equal(state.status, 'done');
    const h = handoffs(repo);
    assert.deepEqual(h.map((x) => `${x.from}>${x.to}`), ['opus>sonnet']);
    assert.doesNotMatch(h[0].reason, /shared with/);
  });
}

test('limit errors hand off, then the relay sleeps and returns to the first reset agent', async () => {
  const repo = tempRepo();
  const log = [];
  const state = await runRelay({ task: 'two steps', repo, log: (l) => log.push(l),
    config: config({ a: ['limit-once', 0.1], b: ['limit', 0.1] }, 2) });

  assert.equal(state.status, 'done');
  const h = handoffs(repo);
  assert.deepEqual(h.slice(0, 2).map((x) => `${x.from}>${x.to}`), ['a>b', 'b>null']);
  assert.equal(h[0].reason, 'limit error');
  assert.equal(h[0].usage.source, 'limit-error');
  assert.ok(log.some((l) => l.includes('Sleeping until')));
  const woke = fs.readFileSync(path.join(repo, '.relay', 'fake-saw-wake'), 'utf8');
  assert.match(woke, /picked this work back up after sleeping \d+ min/);
  assert.match(woke, /\(main\) has not moved/);
  assert.equal(state.wake, null);
  assert.deepEqual(['1', '2'].map((n) => fs.readFileSync(path.join(repo, 'work', `${n}.txt`), 'utf8').trim()), ['a', 'a']);
});

test('a limit reported in the stream is detected with its reset time', async () => {
  const agent = new CliAgent('a', { bin: process.execPath, pre: [FAKE, 'a', 'stream-limit', '1', '1'] }, claude);
  const res = await agent.start('x', os.tmpdir());
  assert.equal(res.limitHit, true);
  assert.equal(agent.usage().pct, 100);
  assert.ok(agent.usage().resetsAt > Date.now());
});

test('a hung agent is killed at the timeout and the next one takes over', async () => {
  const repo = tempRepo();
  const state = await runRelay({ task: 'one step', repo, log: () => {},
    config: config({ a: ['hang', 0.1], b: ['ok', 0.1] }, 1, { stepTimeoutMinutes: 0.01 }) });
  assert.equal(state.status, 'done');
  assert.match(handoffs(repo)[0].reason, /timed out/);
});

test('test mode forces a handoff after every step', async () => {
  const repo = tempRepo();
  const state = await runRelay({ task: 'three steps', repo, testMode: true, log: () => {},
    config: config({ a: ['ok', 0.11], b: ['ok', 0.01], c: ['ok', 0.02] }, 3, { threshold: 5 }) });
  assert.equal(state.status, 'done');
  const h = handoffs(repo);
  assert.deepEqual(h.map((x) => `${x.from}>${x.to}`), ['a>b', 'b>c']);
  assert.match(h[0].reason, /usage 11% reached the 5% threshold/);
  assert.match(h[1].reason, /test mode: forced handoff/);
});

test('a rejected model name falls back to the CLI default and is logged', async () => {
  const repo = tempRepo();
  const cfg = config({ a: ['badmodel', 0.1] }, 2);
  cfg.agents.a.args = ['--model', 'old-1'];
  const log = [];
  const state = await runRelay({ task: 'two steps', repo, config: cfg, log: (l) => log.push(l) });
  assert.equal(state.status, 'done');
  assert.equal(state.step, 2);
  assert.equal(state.agents.a.modelFallback, 'old-1');
  assert.equal(log.filter((l) => l.includes('rejected the model "old-1"')).length, 1); // dropped once, stays dropped
  assert.match(fs.readFileSync(paths(repo).handoff, 'utf8'), /a rejected the model "old-1"/);
  assert.equal(fs.existsSync(paths(repo).handoffs), false); // not a handoff
});

test('a gutted HANDOFF.md is restored and the relay carries on', async () => {
  const repo = tempRepo();
  const log = [];
  const state = await runRelay({ task: 'two steps', repo, log: (l) => log.push(l), config: config({ a: ['clobber-once', 0.1] }, 2) });
  assert.equal(state.status, 'done');
  assert.ok(log.some((l) => l.includes('previous version was restored')));
  const md = fs.readFileSync(paths(repo).handoff, 'utf8');
  assert.match(md, /## Goal\ntwo steps/);
  assert.match(md, /## Ruled out/);
  assert.match(md, /removed or gutted HANDOFF.md during step 1/);
});

test('after a mid-edit cutoff the next agent is pointed at the partial commit', async () => {
  const repo = tempRepo();
  const state = await runRelay({ task: 'two steps', repo, log: () => {}, config: config({ a: ['cutoff-once', 0.1], b: ['ok', 0.1] }, 2) });
  assert.equal(state.status, 'done');
  assert.equal(state.interrupted, null);
  const wip = git(repo, 'log', '--format=%h %s', '--grep=interrupted (wip)').split(' ')[0];
  assert.match(git(repo, 'show', '--stat', wip), /work\/partial\.txt/);
  const prompt = fs.readFileSync(path.join(repo, '.relay', 'fake-saw-cutoff'), 'utf8');
  assert.match(prompt, /step 1, by a\) was cut off before it finished \(usage limit\)/);
  assert.ok(prompt.includes(`git show ${wip}`));
  assert.doesNotMatch(stepPrompt('g'), /was cut off/);
});

test('on wake-up the relay notices that the base branch moved and runs the wake-up check', async () => {
  const repo = tempRepo();
  const start = git(repo, 'rev-parse', 'HEAD');
  const cfg = (extra) => config({ a: ['ok', 0.1] }, 2, extra);
  const first = await runRelay({ task: 'two steps', repo, log: () => {}, config: cfg({ maxSteps: 1 }) });
  assert.equal(first.status, 'max-steps');
  assert.equal(first.base.commit, start);
  assert.equal(baseMoved(repo, first.base), null);

  git(repo, 'checkout', '-q', 'main');
  fs.writeFileSync(path.join(repo, 'elsewhere.txt'), 'someone else\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'main moves on');
  git(repo, 'checkout', '-q', first.branch);

  const log = [];
  const state = await runRelay({ repo, log: (l) => log.push(l), config: cfg({ wakeCheck: 'node -e "process.exit(3)"' }) });
  assert.equal(state.status, 'done');
  assert.ok(log.some((l) => /main moved from/.test(l)));
  const prompt = fs.readFileSync(path.join(repo, '.relay', 'fake-saw-wake'), 'utf8');
  assert.match(prompt, /\(main\) moved from [0-9a-f]{9} to [0-9a-f]{9} \(1 new commit\)/);
  assert.match(prompt, /it FAILED/);
  const md = fs.readFileSync(paths(repo).handoff, 'utf8');
  assert.match(md, /main had moved from/);
  assert.match(md, /wake-up check .* FAILED before any agent ran/);
});

test('a new task after a merged one starts with fresh notes', async () => {
  const repo = tempRepo();
  const run = (task, total) => runRelay({ task, repo, log: () => {},
    config: config({ a: ['ok', 0.1] }, total, { branch: `cerebral/${total}` }) });
  const notes = () => fs.readFileSync(paths(repo).handoff, 'utf8');
  const first = await run('first task', 1);
  assert.equal(first.status, 'done');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-edit', first.branch);
  assert.match(notes(), /STATUS: DONE/); // the merge brought the finished notes along

  const second = await run('second task', 2);
  assert.equal(second.status, 'done');
  assert.equal(second.step, 2);
  assert.notEqual(second.goal, first.goal);
  assert.match(notes(), /## Goal\nsecond task\n/);
  assert.doesNotMatch(notes(), /first task/);
});

test('an unfinished task keeps its notes, with or without the local relay state', async () => {
  const repo = tempRepo();
  const run = (task, maxSteps) => runRelay({ task, repo, log: () => {}, config: config({ a: ['ok', 0.1] }, 3, { maxSteps }) });
  const notes = () => fs.readFileSync(paths(repo).handoff, 'utf8');
  const first = await run('long task', 1);
  assert.equal(first.status, 'max-steps');

  const resumed = await run(undefined, 2);
  assert.equal(resumed.branch, first.branch);
  assert.match(notes(), /- step 2 by a\n- step 1 by a/);

  // Another clone has the committed notes but no .relay folder.
  fs.rmSync(paths(repo).dir, { recursive: true });
  const elsewhere = await runRelay({ task: 'long task', repo, log: () => {},
    config: config({ a: ['ok', 0.1] }, 3, { branch: 'cerebral/elsewhere' }) });
  assert.equal(elsewhere.status, 'done');
  assert.equal(elsewhere.step, 1);
  assert.match(notes(), /- step 3 by a\n- step 2 by a\n- step 1 by a/);
});

test('a different task does not inherit unfinished notes', async () => {
  const repo = tempRepo();
  const cfg = (total, extra) => config({ a: ['ok', 0.1] }, total, extra);
  await runRelay({ task: 'long task', repo, log: () => {}, config: cfg(3, { maxSteps: 1 }) });
  const state = await runRelay({ task: 'long', repo, log: () => {}, config: cfg(1, { branch: 'cerebral/other' }) });
  assert.equal(state.step, 1);
  assert.match(fs.readFileSync(paths(repo).handoff, 'utf8'), /## Goal\nlong\n/);
});

test('extra instructions from the config reach the agent prompt', () => {
  assert.match(stepPrompt('g', 'Use tx to search earlier sessions.'), /Use tx to search earlier sessions\.$/);
  assert.match(stepPrompt('g'), /Ruled out/);
});

test('stops when every agent is broken', async () => {
  const repo = tempRepo();
  const cfg = config({ a: ['ok', 0.1], b: ['ok', 0.1] }, 1);
  cfg.agents.a.bin = cfg.agents.b.bin = '/nonexistent/agent-binary';
  const state = await runRelay({ task: 'x', repo, config: cfg, log: () => {} });
  assert.equal(state.status, 'failed');
  assert.equal(fs.existsSync(paths(repo).lock), false);
});

test('bin candidates: an existing absolute path wins, else the command name', () => {
  assert.equal(resolveBin('codex'), 'codex');
  assert.equal(resolveBin(['/nonexistent/codex', 'codex']), 'codex');
  assert.equal(resolveBin([process.execPath, 'codex']), process.execPath);
});

test('only one relay can hold the lock; a dead holder is replaced', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-lock-')), 'lock');
  const release = acquireLock(file);
  assert.throws(() => acquireLock(file), /already running/);
  release();
  fs.writeFileSync(file, '999999');
  acquireLock(file)();
  assert.equal(fs.existsSync(file), false);
});

test('refuses an existing branch and never commits secret files', async () => {
  const repo = tempRepo();
  await assert.rejects(runRelay({ task: 'x', repo, log: () => {}, config: config({ a: ['ok', 0.1] }, 1, { branch: 'main' }) }), /already exists/);
  // Left behind in the working tree before the step commit, as an agent might.
  const cfg = config({ a: ['ok', 0.1] }, 1);
  cfg.agents.a.pre = ['-e', `require('fs').writeFileSync('.env','SECRET=1');require('fs').writeFileSync('id.pem','x');process.argv.splice(1,0,'x');require(${JSON.stringify(FAKE)})`, 'a', 'ok', '0.1', '1'];
  const state = await runRelay({ task: 'y', repo, log: () => {}, config: cfg });
  assert.equal(state.status, 'done');
  const tracked = git(repo, 'ls-files');
  assert.doesNotMatch(tracked, /\.env|id\.pem/);
  assert.match(tracked, /work\/1\.txt/);
  assert.ok(fs.existsSync(path.join(repo, '.env')));
});

test('tells secret files from safe ones by name', () => {
  const repo = tempRepo();
  for (const f of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.staging', '.env.example.local', '.env.bak',
    '.env-prod', '.env_prod', '.ENV.Production', 'prod.env', '.envrc', 'apps/web/.env.test', 'a.pem', 'a.key', 'a.p12', 'a.pfx', 'a.p8',
    'a.jks', 'a.keystore', 'a.ppk', 'id_rsa', 'deploy/id_ed25519', '.netrc', '.pgpass', '.git-credentials', '.htpasswd', '.pypirc',
    'credentials.json', 'client_secret_123.json', 'service-account.json', 'serviceAccountKey.json', '.streamlit/secrets.toml',
    'prod.tfvars', 'terraform.tfstate', 'terraform.tfstate.backup', '.aws/credentials', '.docker/config.json']) {
    assert.equal(secretPath(repo, f), f, `${f} should be blocked`);
  }
  for (const f of ['.env.example', '.env.sample', '.env.template', '.env.dist', '.env.production.example', 'example.env', 'apps/web/.env.example',
    'env.js', 'src/environment.ts', '.environment', 'env.d.ts', 'id_rsa.pub', 'keys.js', 'monkey', 'config.json', 'credentials.js',
    'src/credentials/index.js', 'terraform.tfvars.example', 'package.json', '.npmrc']) {
    assert.equal(secretPath(repo, f), null, `${f} should be allowed`);
  }
  assert.equal(secretPath(repo, 'app/.env/nested/file.txt'), 'app/.env');

  fs.writeFileSync(path.join(repo, '.npmrc'), 'engine-strict=true\n//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
  assert.equal(secretPath(repo, '.npmrc'), null);
  fs.writeFileSync(path.join(repo, '.npmrc'), '//registry.npmjs.org/:_authToken=npm_abc123\n');
  assert.equal(secretPath(repo, '.npmrc'), '.npmrc');
});

test('commits templates but not secrets, even ones the agent staged or that were tracked', async () => {
  const repo = tempRepo();
  fs.writeFileSync(path.join(repo, '.env.staging'), 'OLD=1');
  fs.writeFileSync(path.join(repo, 'old.pem'), 'old');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'secrets tracked before the relay');
  const agent = `
    const fs = require('fs');
    const git = (...a) => require('child_process').execFileSync('git', a);
    fs.mkdirSync('apps/[web]', { recursive: true });
    for (const f of ['.env', '.env.production', 'apps/[web]/.env.production', 'credentials.json', 'id_rsa', 'staged.key', '.env.example', 'apps/[web]/.env.example', 'apps/[web]/page.js']) fs.writeFileSync(f, 'x');
    git('add', 'staged.key', '.env.production');
    fs.writeFileSync('.env.staging', 'NEW=1');
    fs.unlinkSync('old.pem');
    process.argv.splice(1, 0, 'x');
    require(${JSON.stringify(FAKE)});`;
  const cfg = config({ a: ['ok', 0.1] }, 1);
  cfg.agents.a.pre = ['-e', agent, 'a', 'ok', '0.1', '1'];
  const log = [];
  const state = await runRelay({ task: 'y', repo, log: (l) => log.push(l), config: cfg });
  assert.equal(state.status, 'done');

  const files = git(repo, 'ls-tree', '-r', '-z', '--name-only', 'HEAD').split('\0').filter(Boolean);
  assert.deepEqual(files.filter((f) => !f.startsWith('work/')).sort(),
    ['.env.example', '.env.staging', 'HANDOFF.md', 'README.md', 'apps/[web]/.env.example', 'apps/[web]/page.js']);
  assert.equal(git(repo, 'show', 'HEAD:.env.staging'), 'OLD=1'); // the edit stays out of history
  assert.equal(fs.readFileSync(path.join(repo, '.env.production'), 'utf8'), 'x'); // nothing is deleted from disk
  for (const f of ['.env.production', 'staged.key', 'apps/[web]/.env.production']) {
    assert.equal(log.filter((l) => l === `Not committed, looks like a secret: ${f}`).length, 1, f);
  }
});

test('refuses to start on a dirty working tree', async () => {
  const repo = tempRepo();
  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'x');
  await assert.rejects(runRelay({ task: 'x', repo, config: config({ a: ['ok', 0.1] }, 1), log: () => {} }), /not clean/);
  assert.equal(fs.existsSync(paths(repo).lock), false);
});

test('an agent can run under a pseudo-terminal', { skip: process.platform !== 'darwin' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-pty-'));
  fs.writeFileSync(path.join(dir, 'HANDOFF.md'), 'STATUS: IN PROGRESS\n## Done\n');
  const agent = new CliAgent('a', { bin: process.execPath, pre: [FAKE, 'a', 'ok', '0.42', '1'], pty: true }, claude);
  const res = await agent.start('x', dir, { timeoutMs: 20000 });
  assert.equal(res.exitCode, 0);
  assert.equal(agent.usage().pct, 42);
});

test('dashboard serves the page and the state', async () => {
  const repo = tempRepo();
  await runRelay({ task: 'one step', repo, log: () => {}, config: config({ a: ['ok', 0.3] }, 1) });
  const server = await startDashboard(repo, 0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const data = await (await fetch(`${base}/api/state`)).json();
  assert.equal(data.state.status, 'done');
  assert.equal(data.state.agents.a.usage.pct, 30);
  assert.match(data.handoffMd, /STATUS: DONE/);
  assert.match(await (await fetch(base)).text(), /Cerebral/);
  server.close();
});
