// One class runs every agent CLI as a headless child process. The per-agent
// files in adapters/ only say how to build the command line and how to read
// usage out of that CLI's output.
import { spawn, execFileSync } from 'node:child_process';

// Fallback: wording the CLIs use when a usage limit is hit. Only applied to a
// run that failed, so code or logs that merely mention "429" don't trigger it.
export const LIMIT_RE =
  /(usage|rate|session|weekly|daily|5-hour) limit|hit your limit|limit (reached|exceeded)|quota (exceeded|exhausted)|out of (credits|quota)|RESOURCE_EXHAUSTED|rate_limit_exceeded|too many requests/i;

// A process and all its descendants. Needed because a pty wrapper puts the
// agent in its own session, out of reach of a process-group kill.
function processTree(root) {
  let rows = [];
  try {
    rows = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  } catch { /* ps unavailable: fall back to the group kill */ }
  const tree = [root];
  for (let i = 0; i < tree.length; i++) for (const [pid, ppid] of rows) if (ppid === tree[i]) tree.push(pid);
  return tree;
}

function killAll(pids, signal) {
  try { process.kill(-pids[0], signal); } catch { /* group already gone */ }
  for (const pid of pids) { try { process.kill(pid, signal); } catch { /* already gone */ } }
}

// Wording the CLIs use when the model named with --model is not accepted.
export const MODEL_RE =
  /unrecognized_model|invalid model|issue with the selected model|model \S+ is not recognized|unknown model|model_not_found|model.{0,40}(does not exist|not found)/i;

const UNIT_MS = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5 };

// "try again in 3 hours" -> timestamp. Null when the message gives no delay.
export function parseRetryAfter(text, now = Date.now()) {
  const m = /(?:try again|retry|resets?|available)\s+(?:in|after)\s+(?:about\s+)?(\d+(?:\.\d+)?)\s*(second|minute|hour|day)s?/i.exec(text);
  return m ? now + Number(m[1]) * UNIT_MS[m[2].toLowerCase()] : null;
}

export class CliAgent {
  constructor(name, cfg, adapter) {
    this.name = name;
    this.cfg = cfg;
    this.adapter = adapter;
    this.child = null;
    this.limitHit = false;
    this._status = 'idle';
    this._usage = { pct: null, resetsAt: null, source: 'none', updatedAt: null };
    this.onUsage = null;
  }

  status() { return this._status; }
  usage() { return { ...this._usage }; }

  setUsage(u) {
    this._usage = { ...this._usage, ...u, updatedAt: Date.now() };
    this.onUsage?.(this.usage());
  }

  stop(signal = 'SIGTERM') {
    if (!this.child?.pid) return;
    const pids = processTree(this.child.pid);
    killAll(pids, signal);
    // Anything still alive after 5 s is killed outright, even if the direct
    // child has already exited.
    if (signal !== 'SIGKILL') setTimeout(() => killAll(pids, 'SIGKILL'), 5000).unref();
  }

  // Runs the agent on `task` inside `repo` and resolves when it exits:
  // { exitCode, timedOut, limitHit, tail }. If the CLI rejects the model
  // named in the config, the run is repeated once without --model so the CLI
  // uses its own default; the result then carries `droppedModel`.
  async start(task, repo, opts) {
    let res = await this.run(task, repo, opts);
    const args = this.cfg.args || [];
    const i = args.indexOf('--model');
    if (i >= 0 && res.exitCode !== 0 && !res.timedOut && !res.limitHit && MODEL_RE.test(res.tail.join('\n'))) {
      const droppedModel = args[i + 1];
      this.cfg = { ...this.cfg, args: args.filter((_, k) => k !== i && k !== i + 1) };
      res = { ...(await this.run(task, repo, opts)), droppedModel };
    }
    return res;
  }

  run(task, repo, { timeoutMs = 30 * 6e4, log } = {}) {
    const argv = [...(this.cfg.pre || []), ...this.adapter.argv(task, this.cfg)];
    let cmd = this.cfg.bin;
    let args = argv;
    // Some CLIs hang without a terminal; macOS `script` gives them one.
    if (this.cfg.pty) { args = ['-q', '/dev/null', cmd, ...argv]; cmd = 'script'; }

    this.limitHit = false;
    this._status = 'running';
    const startedAt = Date.now();
    const tail = [];
    const keep = (line) => { tail.push(line); if (tail.length > 60) tail.shift(); };

    return new Promise((resolve) => {
      let timedOut = false;
      let settled = false;
      const child = spawn(cmd, args, { cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;

      const timer = setTimeout(() => {
        timedOut = true;
        this.stop('SIGTERM');
      }, timeoutMs);

      const finish = async (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.child = null;
        try { await this.adapter.afterRun?.(this, startedAt); } catch { /* usage is best effort */ }
        if (!this.limitHit && exitCode !== 0 && !timedOut) {
          const text = tail.join('\n');
          if (LIMIT_RE.test(text)) {
            this.limitHit = true;
            this.setUsage({ pct: 100, resetsAt: parseRetryAfter(text), shared: null, source: 'limit-error' });
          }
        }
        this._status = this.limitHit ? 'limited' : 'idle';
        resolve({ exitCode, timedOut, limitHit: this.limitHit, tail });
      };

      const lines = (stream, onLine) => {
        let buf = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          log?.write(chunk);
          buf += chunk;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            // Under a pty, `script` echoes "^D\b\b" and lines end in \r\n.
            onLine(buf.slice(0, i).replace(/\r$/, '').replace(/^(\^D)?\x08+/, ''));
            buf = buf.slice(i + 1);
          }
        });
        stream.on('end', () => { if (buf) onLine(buf); });
      };
      lines(child.stdout, (line) => {
        keep(line);
        try { this.adapter.onLine?.(line, this); } catch { /* unparseable line */ }
      });
      lines(child.stderr, keep);

      child.on('error', (err) => { keep(`spawn error: ${err.message}`); finish(127); });
      child.on('close', (code) => finish(code ?? 1));
    });
  }
}
