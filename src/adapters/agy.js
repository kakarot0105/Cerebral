// Antigravity CLI. Headless: `agy -p <prompt>`, run under a pseudo-terminal
// (pty: true in the config) because it has hung without one.
// No usage source is known yet, so this agent relies on the shared fallback:
// a failed run whose output contains a limit error.
export default {
  verified: false, // agy is not installed on this Mac yet; flags unchecked
  argv: (prompt, cfg) => ['-p', prompt, ...(cfg.args || [])],
};
