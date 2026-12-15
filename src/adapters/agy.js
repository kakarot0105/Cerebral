// Antigravity CLI. Headless: `agy -p <prompt> --output-format stream-json`
// (flags from `agy --help`, v1.5.31), run under a pseudo-terminal
// (pty: true in the config) because it has hung without one.
// `agy usage --json` reports account quota once signed in; until that output
// has been seen, this agent relies on the shared fallback: a failed run whose
// output contains a limit error.
export default {
  verified: false, // not run signed-in yet
  argv: (prompt, cfg) => ['-p', prompt, '--output-format', 'stream-json', ...(cfg.args || [])],
};
