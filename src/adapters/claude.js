// Claude Code. Headless: `claude -p <prompt> --output-format stream-json --verbose`.
// Usage comes from the `rate_limit_event` lines the CLI streams on every turn
// (utilization per window and the reset time), so no extra command is needed.
import { LIMIT_RE } from '../agent.js';

// Windows every model on the login draws from. Any other window belongs to one model.
const ACCOUNT_WINDOWS = new Set(['five_hour', 'seven_day']);
const MODEL_WINDOWS = { seven_day_opus: 'opus', seven_day_sonnet: 'sonnet', seven_day_overage_included: 'fable' };

// A window for one model does not limit an agent that runs another one.
function applies(window, model) {
  const family = Object.values(MODEL_WINDOWS).find((f) => String(model || '').toLowerCase().includes(f));
  return !family || !MODEL_WINDOWS[window] || MODEL_WINDOWS[window] === family;
}

const ms = (seconds) => (seconds ? seconds * 1000 : null);
const fullest = (windows) => windows.sort((a, b) => b.utilization - a.utilization)[0];

// rate_limit_info -> { pct, resetsAt (ms), limited, shared } or null. `shared`
// is the fullest account-wide window, { pct, resetsAt }, or null: once that one
// is full, every agent on the same login is out, whatever its model.
export function parseRateLimit(info, model) {
  if (!info) return null;
  const limited = Boolean(info.status) && !String(info.status).startsWith('allowed');
  const windows = Object.entries(info.unifiedWindows || {}).map(([name, w]) => ({ ...w, name }));
  if (typeof info.utilization === 'number') windows.push({ ...info, name: info.rateLimitType });
  const usable = windows.filter((w) => typeof w.utilization === 'number' && applies(w.name, model));
  const account = fullest(usable.filter((w) => ACCOUNT_WINDOWS.has(w.name)));
  let shared = account ? { pct: Math.round(account.utilization * 100), resetsAt: ms(account.resetsAt) } : null;
  if (limited) {
    const hit = info.rateLimitType || windows.find((w) => w.status === 'rejected')?.name;
    if (ACCOUNT_WINDOWS.has(hit)) shared = { pct: 100, resetsAt: ms(info.resetsAt) };
    return { pct: 100, resetsAt: ms(info.resetsAt), limited, shared };
  }
  const top = fullest(usable);
  if (!top) return null;
  return { pct: Math.round(top.utilization * 100), resetsAt: ms(top.resetsAt), limited, shared };
}

const modelOf = (cfg) => { const i = (cfg.args || []).indexOf('--model'); return i < 0 ? null : cfg.args[i + 1]; };

export default {
  verified: true,
  argv: (prompt, cfg) => ['-p', prompt, '--output-format', 'stream-json', '--verbose', ...(cfg.args || [])],
  onLine(line, agent) {
    if (line[0] !== '{') return;
    const ev = JSON.parse(line);
    if (ev.type === 'rate_limit_event') {
      const u = parseRateLimit(ev.rate_limit_info, modelOf(agent.cfg));
      if (!u) return;
      if (u.limited) agent.limitHit = true;
      agent.setUsage({ pct: u.pct, resetsAt: u.resetsAt, shared: u.shared, source: 'stream' });
    } else if (ev.type === 'result' && ev.is_error && LIMIT_RE.test(String(ev.result || ''))) {
      if (agent.limitHit) return; // the stream already said which window and when it resets
      agent.limitHit = true;
      agent.setUsage({ pct: 100, shared: null, source: 'limit-error' });
    }
  },
};
