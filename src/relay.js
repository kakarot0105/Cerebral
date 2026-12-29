// The relay loop: run one agent at a time, one step per run, and hand the
// work to the next agent when the current one is near or at its usage limit.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CliAgent } from './agent.js';
import claude from './adapters/claude.js';
import agy from './adapters/agy.js';
import codex from './adapters/codex.js';
import { secretPath } from './secrets.js';

export const ADAPTERS = { claude, agy, codex };

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export function loadConfig(file = path.join(ROOT, 'relay.config.json'), overrides = {}) {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'relay.config.json'), 'utf8'));
  const user = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const agents = { ...base.agents };
  for (const src of [user.agents, overrides.agents]) {
    for (const [name, cfg] of Object.entries(src || {})) agents[name] = { ...agents[name], ...cfg };
  }
  return { ...base, ...user, ...overrides, agents };
}

export const paths = (repo) => ({
  dir: path.join(repo, '.relay'),
  logs: path.join(repo, '.relay', 'logs'),
  state: path.join(repo, '.relay', 'state.json'),
  lock: path.join(repo, '.relay', 'lock'),
  handoffs: path.join(repo, '.relay', 'handoffs.jsonl'),
  handoff: path.join(repo, 'HANDOFF.md'),
});

const git = (repo, ...args) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// Where the relay branch started: the branch it was cut from and that commit.
function recordBase(repo) {
  const commit = git(repo, 'rev-parse', 'HEAD');
  let branch = null;
  let upstream = null;
  try { branch = git(repo, 'symbolic-ref', '--quiet', '--short', 'HEAD'); } catch { /* detached HEAD */ }
  if (branch) { try { upstream = git(repo, 'rev-parse', '--abbrev-ref', `${branch}@{upstream}`); } catch { /* no remote */ } }
  return { branch, upstream, commit, seen: commit };
}

// Has the base moved since we last looked? Fetches it first when it has a
// remote; a failed fetch just means we compare against what is known locally.
export function baseMoved(repo, base) {
  if (!base?.branch) return null;
  if (base.upstream) {
    const [remote, ...rest] = base.upstream.split('/');
    try {
      execFileSync('git', ['fetch', '-q', remote, rest.join('/')], { cwd: repo, stdio: 'ignore', timeout: 30000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    } catch { /* offline or no access */ }
  }
  for (const ref of [base.upstream && `refs/remotes/${base.upstream}`, `refs/heads/${base.branch}`]) {
    if (!ref) continue;
    let tip;
    try { tip = git(repo, 'rev-parse', '--verify', '--quiet', ref); } catch { continue; }
    if (tip === base.seen) continue;
    let count = 0;
    try { count = Number(git(repo, 'rev-list', '--count', `${base.seen}..${tip}`)); } catch { /* history rewritten */ }
    return { ref: ref.replace(/^refs\/(remotes|heads)\//, ''), from: base.seen.slice(0, 9), to: tip.slice(0, 9), tip, count };
  }
  return null;
}

// What to check when the relay picks the work back up after a sleep or a restart.
function wakeUp(repo, state, config, why) {
  const moved = baseMoved(repo, state.base);
  if (moved) state.base.seen = moved.tip;
  let check = null;
  if (config.wakeCheck) {
    try { execSync(config.wakeCheck, { cwd: repo, stdio: 'pipe', timeout: 10 * 6e4 }); check = { cmd: config.wakeCheck, ok: true }; }
    catch (err) { check = { cmd: config.wakeCheck, ok: false, tail: String(err.stdout || '').concat(String(err.stderr || '')).trim().slice(-600) }; }
  }
  return { why, base: state.base?.branch || null, moved: moved && { ref: moved.ref, from: moved.from, to: moved.to, count: moved.count }, check };
}

// NUL-separated, so unusual file names arrive unquoted.
const gitFiles = (repo, ...args) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: Infinity }).split('\0').filter(Boolean);

const onDisk = (file) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));

// Commits everything except secret files, which stay in the working tree.
// onSkip gets each path left out. Removing a tracked secret is committed.
function commit(repo, message, onSkip = () => {}) {
  const secrets = (files) => [...new Set(files.map((f) => secretPath(repo, f)).filter(Boolean))];
  const changed = gitFiles(repo, 'ls-files', '-z', '--modified', '--others', '--exclude-standard');
  const skip = secrets(changed.filter((f) => onDisk(path.join(repo, f))));
  git(repo, 'add', '-A', '--', '.', ...skip.map((f) => `:(exclude,literal)${f}`));
  // An agent may have staged one itself.
  const staged = secrets(gitFiles(repo, 'diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d', '-z'));
  if (staged.length) git(repo, 'reset', '-q', '--', ...staged.map((f) => `:(literal)${f}`));
  for (const f of new Set([...skip, ...staged])) onSkip(f);
  if (!git(repo, 'diff', '--cached', '--name-only')) return null;
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', '--short', 'HEAD');
}

function checkout(repo, branch) {
  let exists = true;
  try { git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`); } catch { exists = false; }
  git(repo, 'checkout', '-q', ...(exists ? [branch] : ['-b', branch]));
}

// "bin" may be a list of candidates: the first absolute path that exists
// wins, otherwise the first plain command name (looked up on PATH).
export function resolveBin(bin) {
  const list = [].concat(bin);
  return list.find((b) => path.isAbsolute(b) && fs.existsSync(b)) || list.find((b) => !path.isAbsolute(b)) || list[0];
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function writeJson(file, data) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Only one relay may run in a repo. A lock left by a dead process is replaced.
export function acquireLock(file) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => { try { fs.unlinkSync(file); } catch { /* already released */ } };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let pid = 0;
      try { pid = Number(fs.readFileSync(file, 'utf8')); } catch { continue; } // holder just released it
      if (pid && alive(pid)) throw new Error(`Another relay is already running in this repo (pid ${pid}).`);
      try { fs.unlinkSync(file); } catch { /* someone else removed the stale lock */ }
    }
  }
  throw new Error('Could not acquire the relay lock.');
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, Math.max(0, ms));
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

const HANDOFF_TEMPLATE = (goal) => `# HANDOFF

STATUS: IN PROGRESS

## Goal
${goal}

## Done
(nothing yet)

## Next steps
(first agent: break the goal into small steps and list them here)

## Decisions
(none yet)

## Ruled out
(nothing yet)

## How to run tests
(unknown yet)

## Notes for the next agent
(none yet)

## Relay log
`;

const cutOffNote = (c) => c ? `

IMPORTANT: the previous step (step ${c.step}, by ${c.agent}) was cut off before it finished (${c.reason}). HANDOFF.md still describes the state before that step. ${c.commit ? `Whatever it had changed was committed as ${c.commit}, marked "interrupted (wip)"` : 'It left no file changes'}. Before anything else, run \`git status\`${c.commit ? ` and \`git show ${c.commit}\`` : ''} and read the end of .relay/logs/ for that step. Then either finish that half-done work or undo it, bring HANDOFF.md in line with what is really in the repo, and only then carry on.` : '';

const wakeNote = (w) => {
  if (!w) return '';
  const base = w.moved
    ? `While it was away, the branch this work started from (${w.moved.ref}) moved from ${w.moved.from} to ${w.moved.to}${w.moved.count ? ` (${w.moved.count} new commit${w.moved.count === 1 ? '' : 's'})` : ' (its history was rewritten)'}. Do not merge, rebase or switch branches. Run \`git log --oneline ${w.moved.from}..${w.moved.to}\` and \`git diff --stat ${w.moved.from}..${w.moved.to}\`, and work out whether those changes touch anything this work depends on. Record what you find under "Notes for the next agent". If they conflict with the plan, make resolving that the first item under "Next steps" and stop there.`
    : w.base ? `The branch this work started from (${w.base}) has not moved.` : '';
  const check = !w.check ? 'Before editing anything, run the tests listed under "How to run tests".'
    : w.check.ok ? `The relay ran \`${w.check.cmd}\` before starting you and it passed.`
    : `The relay ran \`${w.check.cmd}\` before starting you and it FAILED:\n${w.check.tail}`;
  return `

IMPORTANT: the relay has just picked this work back up ${w.why}. ${base} ${check} If something fails before you have changed anything, the cause is outside this step (the repository or its environment changed), not the handoff notes: say so in HANDOFF.md and fix that first.`;
};

export const stepPrompt = (goal, extra = '', cutOff = null, wake = null) => `You are one agent in a relay of coding agents working on this repository. Another agent may take over after you at any time, with no memory of your session. HANDOFF.md is the only shared memory, so read HANDOFF.md and continue.

Goal: ${goal}${cutOffNote(cutOff)}${wakeNote(wake)}

Do this now:
1. Read HANDOFF.md, including "Decisions" and "Ruled out". Do not redo or undo earlier work, and do not retry an approach listed under "Ruled out" unless you record why it is worth another try. If the notes are not enough, the full output of every earlier step is in .relay/logs/ (one file per step).
2. If "Next steps" is empty or a placeholder, break the goal into small concrete steps and write them there.
3. Do exactly ONE step: the first one under "Next steps". Run the tests if there are any.
4. Update HANDOFF.md so that an agent with no memory of your session can continue without re-discovering anything:
   - move that step to "Done", naming the files you changed;
   - correct "Next steps", each one concrete enough to act on;
   - record every choice you made and why under "Decisions";
   - under "Ruled out" list every approach you tried or considered and rejected, and why, so nobody retries a dead end;
   - keep "How to run tests" accurate, with the exact commands;
   - under "Notes for the next agent" write what you learned that is not obvious from the code: where things live, pitfalls, anything left half-finished.
   Add to these sections; never delete what earlier agents wrote under "Done", "Decisions" or "Ruled out".
5. If nothing is left to do, change the status line to "STATUS: DONE".

Then stop. Do not commit, push or switch branches; the relay does that. Do not edit the "Relay log" section.${extra ? `\n\n${extra}` : ''}`;

const isDone = (file) => /^STATUS:\s*DONE\b/im.test(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

// HANDOFF.md is committed, so merging a relay branch brings its notes along.
// Only notes for this same goal that are still unfinished may be continued.
function notesFit(file, goal) {
  if (!fs.existsSync(file) || isDone(file)) return false;
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return text.includes(`## Goal\n${goal.replace(/\r\n/g, '\n')}\n\n## `);
}

function appendRelayLog(file, line) {
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!/^## Relay log/m.test(text)) text = `${text.trimEnd()}\n\n## Relay log\n`;
  fs.writeFileSync(file, `${text.trimEnd()}\n- ${line}\n`);
}

// Agents started by the same command use the same login; `args` such as --model
// do not change that. A wrapper that switches accounts goes in `bin` or `pre`.
const sameLogin = (a, b) => JSON.stringify([a.type, a.bin, a.pre]) === JSON.stringify([b.type, b.bin, b.pre]);

const iso = (ms) => new Date(ms).toISOString();

export async function runRelay({ task, repo, config = loadConfig(), testMode = false, signal, log = console.log }) {
  repo = git(path.resolve(repo), 'rev-parse', '--show-toplevel');
  const p = paths(repo);
  fs.mkdirSync(p.logs, { recursive: true });
  const exclude = path.resolve(repo, git(repo, 'rev-parse', '--git-path', 'info/exclude'));
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  if (!(fs.existsSync(exclude) && fs.readFileSync(exclude, 'utf8').includes('.relay/'))) fs.appendFileSync(exclude, '\n.relay/\n');

  const release = acquireLock(p.lock);
  let state;
  let current = null;
  const save = () => writeJson(p.state, state);
  const skipped = new Set();
  const commitWork = (message) => commit(repo, message, (file) => {
    if (skipped.has(file)) return;
    skipped.add(file);
    log(`Not committed, looks like a secret: ${file}`);
  });
  const onAbort = () => current?.stop();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const prev = readJson(p.state);
    const resume = Boolean(prev) && !prev.done && (!task || task === prev.goal);
    if (!resume && !task) throw new Error('No task given and no unfinished relay to resume in this repo.');
    if (!resume && git(repo, 'status', '--porcelain')) {
      throw new Error('The working tree is not clean. Commit or stash your changes first.');
    }
    const threshold = config.threshold;
    const order = config.order;
    state = resume ? prev : { goal: task, step: 0, agents: {}, startedAt: Date.now(),
      branch: config.branch || `cerebral/${iso(Date.now()).replace(/[-:]/g, '').slice(0, 15)}` };
    Object.assign(state, { repo, order, threshold, testMode, status: 'running', done: false, pid: process.pid, sleepUntil: null });

    const agents = {};
    for (const name of order) {
      const cfg = config.agents[name];
      const adapter = ADAPTERS[cfg?.type || name];
      if (!cfg || !adapter) throw new Error(`No adapter configured for agent "${name}".`);
      const agent = new CliAgent(name, { ...cfg, bin: resolveBin(cfg.bin) }, adapter);
      const old = state.agents[name] || {};
      Object.assign(agent._usage, old.usage);
      state.agents[name] = { status: 'idle', steps: old.steps || 0, exhaustedUntil: old.exhaustedUntil || null,
        usage: agent.usage(), verified: adapter.verified !== false };
      agent.onUsage = (u) => { state.agents[name].usage = u; save(); };
      agents[name] = agent;
      if (adapter.verified === false) log(`Note: the ${name} adapter's flags are not verified against its --help yet.`);
    }

    if (!resume) { // never work on a branch that already exists, such as main
      let exists = true;
      try { git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${state.branch}`); } catch { exists = false; }
      if (exists) throw new Error(`Branch "${state.branch}" already exists. The relay needs a new branch of its own.`);
    }
    if (!resume) state.base = recordBase(repo);
    checkout(repo, state.branch);
    if (resume) commitWork('relay: recover work left by an interrupted run');
    const hadNotes = fs.existsSync(p.handoff);
    if (!hadNotes || (!resume && !notesFit(p.handoff, state.goal))) {
      fs.writeFileSync(p.handoff, HANDOFF_TEMPLATE(state.goal));
      if (hadNotes) log('HANDOFF.md was left over from an earlier task; starting this one with fresh notes.');
    }
    commitWork('relay: start');
    save();
    const noteWake = (why) => {
      state.wake = wakeUp(repo, state, config, why);
      const { moved, check } = state.wake;
      if (moved) {
        log(`${moved.ref} moved from ${moved.from} to ${moved.to} while the relay was away.`);
        appendRelayLog(p.handoff, `${iso(Date.now())}: picked up ${why}; ${moved.ref} had moved from ${moved.from} to ${moved.to}${moved.count ? ` (${moved.count} new commits)` : ''}.`);
      }
      if (check) {
        log(`Wake-up check \`${check.cmd}\` ${check.ok ? 'passed' : 'failed'}.`);
        appendRelayLog(p.handoff, `${iso(Date.now())}: wake-up check \`${check.cmd}\` ${check.ok ? 'passed' : 'FAILED before any agent ran'}.`);
      }
    };
    if (resume) noteWake('after being stopped and restarted');
    log(`Relay on branch ${state.branch}. Order: ${order.join(' -> ')}. Threshold ${threshold}%${testMode ? ' (test mode)' : ''}.`);

    const available = (n) => (state.agents[n].exhaustedUntil || 0) <= Date.now();
    const pick = (from) => {
      for (let i = 0; i < order.length; i++) {
        const n = order[(from + i) % order.length];
        if (available(n)) return n;
      }
      return null;
    };

    let idx = Math.max(0, order.indexOf(state.active));
    let failures = 0;   // consecutive failed runs of the current agent
    let idle = 0;       // consecutive successful steps that changed nothing
    let broken = 0;     // consecutive handoffs caused by errors or timeouts

    while (!isDone(p.handoff) && state.step < config.maxSteps && !signal?.aborted) {
      const name = pick(idx);
      if (!name) {
        const until = Math.min(...order.map((n) => state.agents[n].exhaustedUntil));
        Object.assign(state, { active: null, status: 'sleeping', sleepUntil: until });
        save();
        log(`All agents are exhausted. Sleeping until ${iso(until)}.`);
        const slept = Date.now();
        await sleep(until - Date.now() + 250, signal);
        Object.assign(state, { status: 'running', sleepUntil: null });
        if (!signal?.aborted) noteWake(`after sleeping ${Math.max(1, Math.round((Date.now() - slept) / 6e4))} min while every agent was at its limit`);
        idx = 0; // back to the first agent whose limit has reset
        continue;
      }
      idx = order.indexOf(name);
      const a = state.agents[name];
      if (a.exhaustedUntil) { // its limit has reset; old numbers are stale
        a.exhaustedUntil = null;
        agents[name].setUsage({ pct: null, resetsAt: null, shared: null, source: 'reset' });
      }

      state.step++;
      state.active = name;
      a.status = 'running';
      a.steps++;
      save();
      log(`Step ${state.step}: ${name} is working.`);
      const out = fs.createWriteStream(path.join(p.logs, `${String(state.step).padStart(3, '0')}-${name}.log`));
      current = agents[name];
      const notesBefore = fs.readFileSync(p.handoff, 'utf8');
      const res = await current.start(stepPrompt(state.goal, config.extraInstructions, state.interrupted, state.wake), repo, { timeoutMs: config.stepTimeoutMinutes * 6e4, log: out });
      current = null;
      out.end();
      if (res.droppedModel) {
        a.modelFallback = res.droppedModel;
        log(`${name} rejected the model "${res.droppedModel}"; using its default model instead.`);
        appendRelayLog(p.handoff, `${iso(Date.now())}: ${name} rejected the model "${res.droppedModel}" from the relay config; running on its default model until the config is fixed.`);
      }

      // Guard the shared memory: if an agent deleted or gutted HANDOFF.md, put
      // the previous version back so the next agent does not start blind.
      const notesAfter = fs.existsSync(p.handoff) ? fs.readFileSync(p.handoff, 'utf8') : '';
      if (!/^## Goal/m.test(notesAfter) || notesAfter.length < notesBefore.length / 2) {
        fs.writeFileSync(p.handoff, notesBefore);
        log(`${name} removed or gutted HANDOFF.md; the previous version was restored.`);
        appendRelayLog(p.handoff, `${iso(Date.now())}: ${name} removed or gutted HANDOFF.md during step ${state.step}; the previous version was restored. Check the working tree before continuing.`);
      }
      const ok = res.exitCode === 0 && !res.timedOut && !res.limitHit;
      const sha = commitWork(`relay(${name}): step ${state.step}${ok ? '' : ' interrupted (wip)'}`);
      // Tell whoever runs next that this step was cut off, and where its partial work is.
      if (ok) state.wake = null;
      state.interrupted = ok ? null : {
        agent: name, step: state.step, commit: sha || null,
        reason: res.limitHit ? 'usage limit' : res.timedOut ? 'timeout' : `exit code ${res.exitCode}`,
      };
      const u = agents[name].usage();
      a.status = res.limitHit ? 'limited' : 'idle';
      a.usage = u;
      if (signal?.aborted) break;
      failures = ok ? 0 : failures + 1;
      if (ok) { idle = sha ? 0 : idle + 1; broken = 0; }

      let reason = null;
      let until = null;
      const cooldown = Date.now() + config.cooldownMinutes * 6e4;
      if (res.limitHit) { reason = 'limit error'; until = u.resetsAt > Date.now() ? u.resetsAt : cooldown; }
      else if (res.timedOut) { reason = `timed out after ${config.stepTimeoutMinutes} min`; until = cooldown; broken++; }
      else if (!ok && failures >= 2) { reason = `failed twice (exit code ${res.exitCode})`; until = cooldown; broken++; }
      else if (ok && u.pct != null && u.pct >= threshold) {
        reason = `usage ${u.pct}% reached the ${threshold}% threshold`;
        if (!testMode) until = u.resetsAt > Date.now() ? u.resetsAt : cooldown;
      } else if (ok && testMode) {
        reason = `test mode: forced handoff (usage ${u.pct == null ? 'unknown' : `${u.pct}%`})`;
      }

      if (reason && !isDone(p.handoff)) {
        a.exhaustedUntil = until;
        failures = 0;
        // An account-wide limit also stops the agents that use the same login.
        const resting = until && u.shared?.pct >= threshold ? order.filter((n) => n !== name && sameLogin(config.agents[n], config.agents[name])) : [];
        for (const n of resting) {
          const reset = u.shared.resetsAt > Date.now() ? u.shared.resetsAt : cooldown;
          state.agents[n].exhaustedUntil = Math.max(state.agents[n].exhaustedUntil || 0, reset);
          agents[n].setUsage({ pct: u.shared.pct, resetsAt: reset, shared: u.shared, source: u.source });
        }
        if (resting.length) reason += `, shared with ${resting.join(', ')}`;
        const next = pick(idx + 1);
        const ts = iso(Date.now());
        const note = ok ? '' : ' The last step was interrupted; check the working tree before continuing.';
        appendRelayLog(p.handoff, `${ts}: ${name} -> ${next || 'nobody yet (all agents exhausted)'} (${reason}).${note}`);
        const hsha = commitWork(`relay: handoff ${name} -> ${next || 'none'} (${reason})`);
        fs.appendFileSync(p.handoffs, `${JSON.stringify({ ts, step: state.step, from: name, to: next, reason, usage: u, commit: hsha || sha })}\n`);
        log(`Handoff: ${name} -> ${next || 'none'} (${reason}).`);
        if (config.push) { try { git(repo, 'push', '-u', 'origin', state.branch); } catch (err) { log(`Push failed: ${err.message.split('\n')[0]}`); } }
        idx = (idx + 1) % order.length;
      }
      save();

      if (broken >= order.length) { state.status = 'failed'; log('Every agent failed in a row. Stopping.'); break; }
      if (idle >= 3) { state.status = 'stalled'; log('Three steps in a row changed nothing. Stopping.'); break; }
    }

    state.done = isDone(p.handoff);
    state.active = null;
    if (state.done) state.status = 'done';
    else if (signal?.aborted) state.status = 'stopped';
    else if (state.status === 'running') state.status = 'max-steps';
    if (config.push && state.done) { try { git(repo, 'push', '-u', 'origin', state.branch); } catch { /* reported at handoff */ } }
    save();
    log(`Relay finished: ${state.status} after ${state.step} step(s).`);
    return state;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    release();
  }
}
