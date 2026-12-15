// Claude Code. Headless: `claude -p <prompt> --output-format stream-json --verbose`.
// Usage comes from the `rate_limit_event` lines the CLI streams on every turn
// (utilization per window and the reset time), so no extra command is needed.
import { LIMIT_RE } from '../agent.js';

// rate_limit_info -> { pct, resetsAt (ms), limited } or null.
export function parseRateLimit(info) {
  if (!info) return null;
  const limited = Boolean(info.status) && !String(info.status).startsWith('allowed');
  const windows = Object.values(info.unifiedWindows || {}).filter((w) => typeof w?.utilization === 'number');
  if (typeof info.utilization === 'number') windows.push(info);
  const top = windows.sort((a, b) => b.utilization - a.utilization)[0];
  if (limited) return { pct: 100, resetsAt: info.resetsAt ? info.resetsAt * 1000 : null, limited };
  if (!top) return null;
  return { pct: Math.round(top.utilization * 100), resetsAt: top.resetsAt ? top.resetsAt * 1000 : null, limited };
}

export default {
  verified: true,
  argv: (prompt, cfg) => ['-p', prompt, '--output-format', 'stream-json', '--verbose', ...(cfg.args || [])],
  onLine(line, agent) {
    if (line[0] !== '{') return;
    const ev = JSON.parse(line);
    if (ev.type === 'rate_limit_event') {
      const u = parseRateLimit(ev.rate_limit_info);
      if (!u) return;
      if (u.limited) agent.limitHit = true;
      agent.setUsage({ pct: u.pct, resetsAt: u.resetsAt, source: 'stream' });
    } else if (ev.type === 'result' && ev.is_error && LIMIT_RE.test(String(ev.result || ''))) {
      agent.limitHit = true;
      agent.setUsage({ pct: 100, source: 'limit-error' });
    }
  },
};
