// Antigravity CLI. Headless: `agy -p <prompt> --output-format stream-json`
// (flags from `agy --help`, v1.5.31). Signed in, it ran fine without a
// terminal; set "pty": true in the config if it ever hangs without one.
// Usage comes from `agy usage --json`: remaining fraction and reset time for
// each quota window.
import { execFile } from 'node:child_process';
import { LIMIT_RE } from '../agent.js';

// `agy usage --json` output -> { pct, resetsAt (ms), limited } or null.
// Reports the fullest window across all model groups.
export function parseUsage(out) {
  const buckets = (out?.command?.data?.groups || []).flatMap((g) => g.buckets || [])
    .filter((b) => typeof b.remaining_fraction === 'number');
  const low = buckets.sort((a, b) => a.remaining_fraction - b.remaining_fraction)[0];
  if (!low) return null;
  return {
    pct: Math.round((1 - low.remaining_fraction) * 100),
    resetsAt: Date.parse(low.reset_time) || null,
    limited: low.remaining_fraction <= 0,
  };
}

export default {
  verified: true,
  argv: (prompt, cfg) => ['-p', prompt, '--output-format', 'stream-json', ...(cfg.args || [])],
  onLine(line, agent) {
    if (!line.startsWith('{"event":"result"')) return;
    const { result } = JSON.parse(line);
    if (result?.status !== 'SUCCESS' && LIMIT_RE.test(line)) {
      agent.limitHit = true;
      agent.setUsage({ pct: 100, source: 'limit-error' });
    }
  },
  afterRun(agent) {
    return new Promise((resolve) => {
      execFile(agent.cfg.bin, ['usage', '--json'], { timeout: 30000 }, (err, stdout) => {
        try {
          const u = parseUsage(JSON.parse(stdout.slice(stdout.indexOf('{'))));
          if (u) {
            if (u.limited) agent.limitHit = true;
            agent.setUsage({ pct: u.pct, resetsAt: u.resetsAt, source: 'usage-command' });
          }
        } catch { /* keep the last reading */ }
        resolve();
      });
    });
  },
};
