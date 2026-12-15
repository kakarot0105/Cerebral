---
name: run
description: Start the Cerebral agent relay on a task in the current repo. Coding agents (Antigravity CLI, Claude Code, Codex CLI) take turns and hand off when one nears its usage limit. Use when the user asks to run cerebral, start the relay, or have the agents take turns on a task.
argument-hint: <task>
---

# Start the relay

The relay tool is the file `bin/cerebral.js` in this plugin: two folders above this skill's base directory (`<base directory>/../../bin/cerebral.js`). Call it `CEREBRAL` below and always run it with `node`.

The task is: $ARGUMENTS

1. If no task was given, ask the user what the relay should work on, and stop.
2. Check that the current directory is a git repository. If not, say so and stop.
3. Run `git status --porcelain`. If it prints anything, tell the user the relay needs a clean working tree and stop. Do not commit or stash for them.
4. Start `node CEREBRAL run "<task>" --repo .` as a background command, passing the task as one quoted argument, word for word.
5. Tell the user: it is running in the background on a new `cerebral/...` branch; the dashboard is at http://127.0.0.1:4317; `/cerebral:status` shows progress.

While the relay runs, do not do the task yourself and do not edit files in this repo: only one agent may work at a time. When the background command ends, report its last line and the branch name.

The agents run unattended and can edit files and run commands in this repo. If the user has not used Cerebral in this repo before, say so in one sentence before starting.
