// Codex CLI. Headless: `codex exec --sandbox workspace-write --json <prompt>`
// (flags checked against `codex exec --help`).
// Usage comes from the `rate_limits` object Codex writes into its session log
// (~/.codex/sessions/**/rollout-*.jsonl): used_percent and resets_at per
// window. Only session logs are read, never auth.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// rate_limits -> { pct, resetsAt (ms), limited } or null.
export function parseRateLimits(rl) {
  if (!rl) return null;
  const windows = [rl.primary, rl.secondary].filter((w) => typeof w?.used_percent === 'number');
  const top = windows.sort((a, b) => b.used_percent - a.used_percent)[0];
  if (!top) return null;
  return {
    pct: Math.round(top.used_percent),
    resetsAt: top.resets_at ? top.resets_at * 1000 : null,
    limited: Boolean(rl.rate_limit_reached_type),
  };
}

function lastRateLimits(text) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const at = lines[i].indexOf('"rate_limits":{');
    if (at < 0) continue;
    try {
      const found = find(JSON.parse(lines[i]));
      if (found) return found;
    } catch { /* partial line */ }
  }
  return null;
}

function find(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.rate_limits && typeof node.rate_limits === 'object') return node.rate_limits;
  for (const v of Object.values(node)) { const f = find(v); if (f) return f; }
  return null;
}

function newestRollout(dir, since) {
  let best = null;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
        const m = fs.statSync(p).mtimeMs;
        if (m >= since && (!best || m > best.m)) best = { p, m };
      }
    }
  };
  try { walk(dir); } catch { /* no sessions yet */ }
  return best?.p;
}

function apply(agent, rl) {
  const u = parseRateLimits(rl);
  if (!u) return;
  if (u.limited) agent.limitHit = true;
  agent.setUsage({ pct: u.limited ? 100 : u.pct, resetsAt: u.resetsAt, source: 'session-log' });
}

export default {
  verified: true,
  argv: (prompt, cfg) => ['exec', ...(cfg.args || []), prompt],
  onLine(line, agent) {
    if (line.includes('"rate_limits":{')) apply(agent, lastRateLimits(line));
  },
  afterRun(agent, startedAt) {
    const dir = agent.cfg.sessionsDir || path.join(os.homedir(), '.codex', 'sessions');
    const file = newestRollout(dir, startedAt - 1000);
    if (file) apply(agent, lastRateLimits(fs.readFileSync(file, 'utf8')));
  },
};
