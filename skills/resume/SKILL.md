---
name: resume
description: Continue an unfinished Cerebral agent relay in the current repo, for example after it was stopped or the computer restarted.
---

# Resume the relay

The relay tool is the file `bin/cerebral.js` in this plugin: two folders above this skill's base directory (`<base directory>/../../bin/cerebral.js`). Call it `CEREBRAL` below and always run it with `node`.

Start `node CEREBRAL resume --repo .` as a background command. Tell the user it is running in the background, that the dashboard is at http://127.0.0.1:4317, and that `/cerebral:status` shows progress. If the command fails because there is no unfinished relay, say so and suggest `/cerebral:run <task>`.

While the relay runs, do not edit files in this repo: only one agent may work at a time.
