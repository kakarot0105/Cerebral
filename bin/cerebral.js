#!/usr/bin/env node
import path from 'node:path';
import { loadConfig, runRelay } from '../src/relay.js';
import { snapshot, startDashboard } from '../src/dashboard.js';

const HELP = `Cerebral: agent relay

  cerebral run "<task>" [options]   Start a relay on a task (or resume the same task)
  cerebral resume [options]         Continue the unfinished relay in the repo
  cerebral dashboard [options]      Serve the dashboard only
  cerebral status [options]         Print the current state

Options
  --repo <path>       Target git repository (default: current folder)
  --config <file>     Config file (default: relay.config.json next to this tool)
  --order a,b,c       Agent order, e.g. claude,agy,codex
  --threshold <n>     Hand off at this usage percentage (default 95)
  --test              Test mode: 5% threshold and a handoff after every step
  --port <n>          Dashboard port (default 4317)
  --no-dashboard      Do not serve the dashboard while running
`;

const argv = process.argv.slice(2);
const cmd = argv.shift();
const opts = {};
const rest = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--test' || a === '--no-dashboard') opts[a.slice(2)] = true;
  else if (a.startsWith('--')) opts[a.slice(2)] = argv[++i];
  else rest.push(a);
}

const repo = path.resolve(opts.repo || '.');
const overrides = {};
if (opts.order) overrides.order = opts.order.split(',').map((s) => s.trim()).filter(Boolean);
if (opts.test) Object.assign(overrides, { threshold: 5, stepTimeoutMinutes: 10 });
if (opts.threshold) overrides.threshold = Number(opts.threshold);
if (opts.port) overrides.port = Number(opts.port);

try {
  const config = loadConfig(opts.config, overrides);
  if (cmd === 'run' || cmd === 'resume') {
    const task = cmd === 'run' ? rest.join(' ').trim() : undefined;
    if (cmd === 'run' && !task) throw new Error('Give the task in quotes: cerebral run "<task>"');
    let server = null;
    if (!opts['no-dashboard']) {
      try {
        server = await startDashboard(repo, config.port);
        console.log(`Dashboard: http://127.0.0.1:${config.port}`);
      } catch (err) { console.log(`Dashboard not started (${err.code || err.message}).`); }
    }
    const stopper = new AbortController();
    process.on('SIGINT', () => { console.log('\nStopping after saving work…'); stopper.abort(); });
    process.on('SIGTERM', () => stopper.abort());
    const state = await runRelay({ task, repo, config, testMode: Boolean(opts.test), signal: stopper.signal });
    server?.close();
    process.exit(state.done ? 0 : 1);
  } else if (cmd === 'dashboard') {
    await startDashboard(repo, config.port);
    console.log(`Dashboard: http://127.0.0.1:${config.port}  (Ctrl+C to stop)`);
  } else if (cmd === 'status') {
    const { running, state, handoffs } = snapshot(repo);
    if (!state) console.log('No relay has run in this repo yet.');
    else {
      console.log(`${running ? state.status : `not running (last status: ${state.status})`} · step ${state.step} · branch ${state.branch}`);
      for (const name of state.order) {
        const a = state.agents[name];
        const u = a.usage || {};
        console.log(`  ${name.padEnd(8)} ${u.pct == null ? 'usage unknown' : `${u.pct}%`}${u.resetsAt ? `, resets ${new Date(u.resetsAt).toLocaleString()}` : ''}${state.active === name && running ? '  <- active' : ''}`);
      }
      console.log(`  ${handoffs.length} handoff(s)`);
    }
  } else {
    console.log(HELP);
    process.exit(cmd && cmd !== 'help' && cmd !== '--help' ? 1 : 0);
  }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
