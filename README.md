# Cerebral: agent relay

When one coding agent nears its usage limit, the next one continues the same
work automatically. Agents run one at a time, headless, through their own CLI
and their existing login:

1. Antigravity CLI (`agy`)
2. Claude Code (`claude`), on Fable, then Opus (`claude-opus`), then Sonnet (`claude-sonnet`)
3. Codex CLI (`codex`)

The order is configurable. The relay never reads or reuses stored credentials.

## Install

Needs macOS or Linux, Node 20 or newer and git. The relay itself has no
dependencies. To use it from inside Claude Code, see "Use it inside Claude
Code" below; to use it from a terminal:

```bash
git clone https://github.com/kakarot0105/Cerebral.git
cd Cerebral
npm link        # optional: makes the `cerebral` command available everywhere
```

Install and sign in to the agent CLIs you want to use, each with its own
account: `claude`, `agy`, `codex`. The relay uses whichever logins already
exist and skips an agent whose CLI is missing or fails. To use fewer agents,
set `"order"` in `relay.config.json` or pass `--order claude,codex`.

`"bin"` in the config can be a command name or a list of candidates; the
first absolute path that exists is used, otherwise the command on your PATH.

## Use from a terminal

```bash
node bin/cerebral.js run "Add input validation to the signup form" --repo ~/code/myapp
```

While it runs, the dashboard is at http://127.0.0.1:4317.

```bash
node bin/cerebral.js resume --repo ~/code/myapp      # continue an unfinished relay
node bin/cerebral.js status --repo ~/code/myapp      # one-line summary per agent
node bin/cerebral.js dashboard --repo ~/code/myapp   # dashboard only
```

Options: `--order claude,codex`, `--threshold 90`, `--port 5000`,
`--no-dashboard`, `--config my.json`, `--test`.

## How it works

- The relay creates a branch `cerebral/<timestamp>` in the target repo and a
  `HANDOFF.md` with the goal, done, next steps, decisions (with reasons),
  ruled-out approaches, how to run tests and notes for the next agent.
- Each agent run does exactly one step from `HANDOFF.md`, updates the file and
  exits. The relay commits after every step.
- After each step the relay reads the agent's usage. At the threshold (95% by
  default), on a limit error, on a timeout or after two failed runs, it logs
  the handoff, commits, and starts the next agent with "read HANDOFF.md and
  continue".
- Claude's 5-hour and weekly limits cover every model on the login. When one
  of them is the reason for a handoff, the relay skips all Claude agents until
  it resets, instead of giving each a step first. A limit that belongs to one
  model only rests the agent running that model. Agents count as one login when
  their `type`, `bin` and `pre` are the same.
- After the last agent it returns to the first one whose limit has reset. If
  all are exhausted it sleeps until the earliest reset.
- The relay stops when `HANDOFF.md` says `STATUS: DONE`.
- A new task starts with fresh notes, even if a merged branch left a finished
  `HANDOFF.md` behind. Only unfinished notes for the same task are continued.
- If an agent is cut off mid-step (limit, timeout or crash), the relay commits
  the partial work as "interrupted (wip)" and tells the next agent to check
  `git status` and that commit's diff before doing anything else.
- The relay records the branch and commit it started from. When it wakes
  from a sleep, or is resumed, it checks whether that base moved (fetching it
  first if it has a remote) and tells the next agent what changed before it
  edits anything. It never merges or rebases by itself.
- Set `"wakeCheck"` in the config to a quick command (for example
  `"npm test"`) and the relay runs it at wake-up, so a failure caused by the
  world changing is not blamed on the handoff notes. Without it, the next
  agent is told to run the tests first.
- If an agent deletes or guts `HANDOFF.md`, the relay restores the previous
  version and notes it in the Relay log. Every step is also a git commit, so
  nothing an agent overwrites is lost.
- Each step's full agent output is kept in `.relay/logs/`, and agents are told
  to look there when the notes are not enough.
- `"extraInstructions"` in the config is appended to every agent's prompt, for
  example to point agents at a transcript search tool such as
  [tx](https://github.com/chad-loder/tx-rs).
- If a CLI rejects the model named in the config (renamed or retired), the
  relay retries that agent without `--model`, so it runs on the CLI's own
  default, and notes it in the Relay log and on the dashboard.

## Usage tracking

| Agent | Source | State |
|---|---|---|
| Claude Code | `rate_limit_event` lines in `--output-format stream-json`: utilization per window and reset time | Verified |
| Codex CLI | `rate_limits` in its session log (`~/.codex/sessions/**/rollout-*.jsonl`): `used_percent` and `resets_at` | Verified |
| Antigravity CLI | `agy usage --json`: remaining fraction and reset time per quota window | Verified |

Fallback for every agent: a failed run whose output contains a limit error
("usage limit", "quota exceeded", "429" and similar). If the message gives no
reset time, the agent rests for `cooldownMinutes`.

## Safety

- Works on a dedicated branch; commits at every step and handoff; never force
  pushes. Pushing is off unless `"push": true` is set in the config.
- One relay per repo, enforced by `.relay/lock`.
- Every agent process has a timeout (`stepTimeoutMinutes`) and is killed with
  its child processes when it runs out.
- `"pty": true` runs an agent under a pseudo-terminal (macOS `script`), for
  CLIs that hang without a terminal. `agy` 1.5.31 did not need it once signed in;
  signed out it waits for a login code, which looks like a hang.
- Files that usually hold secrets are never committed, and the log names each
  one it leaves out: `.env` and its variants (`.env.production`, `prod.env`,
  `.envrc`), private keys and key stores (`.pem`, `.key`, `.p12`, `id_rsa` and
  similar), credential files (`credentials.json`, `.netrc`, `.aws/credentials`
  and similar), Terraform `.tfvars` and state, and an `.npmrc` with a token in
  it. Templates such as `.env.example` are committed. Files are judged by name,
  so a secret pasted into an ordinary source file is not caught. The full list
  is in `src/secrets.js`.
- Every handoff is appended to `.relay/handoffs.jsonl` with reason, timestamp,
  usage and commit, and to the "Relay log" section of `HANDOFF.md`.
- The relay refuses to start on a dirty working tree.

Agents run unattended with the permissions set in `relay.config.json`
(`args`). The Claude default lets it edit files and run shell commands in the
target repo without asking. Codex runs with `--sandbox workspace-write`
and `agy` with `--mode auto --sandbox` (`--mode accept-edits` blocks shell
commands in headless mode).

## Use it inside Claude Code

Cerebral is a Claude Code plugin. Install it from this repo:

```
/plugin install cerebral --marketplace kakarot0105/Cerebral
```

On older Claude Code versions, do it in two steps:

```
/plugin marketplace add kakarot0105/Cerebral
/plugin install cerebral@cerebral
```

Then, in a Claude Code session opened on the repo you want worked on:

| Command | What it does |
|---|---|
| `/cerebral:run <task>` | Start the relay on a task, in the background |
| `/cerebral:status` | Show the active agent, usage, reset times and handoffs |
| `/cerebral:resume` | Continue an unfinished relay |

You still need Node 20 or newer, git, and the agent CLIs installed and signed
in. Do not use that Claude Code session on the same repo while the relay
runs: only one agent may work in it at a time.

## Files

```
bin/cerebral.js        command line
src/relay.js           relay loop, lock, git, HANDOFF.md
src/agent.js           runs any agent CLI: start, stop, status, usage
src/adapters/*.js      per agent: command line and usage parsing
src/dashboard.*        local dashboard
relay.config.json      order, threshold, timeouts, agent commands
```

In the target repo the relay keeps its state in `.relay/` (ignored by git):
`state.json`, `handoffs.jsonl`, `lock` and one log per step in `logs/`.

## Test

```bash
npm test
```

runs the whole relay against stand-in agents: threshold handoff through three
agents, limit-error fallback, sleep until reset, timeout, lock and dashboard.

`--test` runs the real agents with a 5% threshold and a handoff after every
step, to prove the relay end to end on a small task:

```bash
node bin/cerebral.js run "Create hello.txt, then bye.txt, then done.txt, one per step" --repo /path/to/scratch-repo --test
```

## License

MIT
