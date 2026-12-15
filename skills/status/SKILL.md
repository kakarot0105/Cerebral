---
name: status
description: Show the progress of the Cerebral agent relay in the current repo - which agent is active, each agent's usage and reset time, and the number of handoffs. Use when the user asks how the relay is doing.
---

# Relay status

The relay tool is the file `bin/cerebral.js` in this plugin: two folders above this skill's base directory (`<base directory>/../../bin/cerebral.js`). Call it `CEREBRAL` below and always run it with `node`.

Run `node CEREBRAL status --repo .` and report the output in plain words: whether it is running, the step, the branch, each agent's usage and reset time, and how many handoffs there have been. If it says no relay has run here, tell the user they can start one with `/cerebral:run <task>`.
