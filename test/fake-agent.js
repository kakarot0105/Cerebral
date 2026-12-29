// A stand-in agent for the tests. Called as:
//   node fake-agent.js <name> <mode> <utilization> <totalSteps> -p <prompt> ...
// It speaks the same stream format as Claude Code so the real parser is used.
import fs from 'node:fs';

let [name, mode, util, total] = process.argv.slice(2);
const resetsAt = Math.ceil(Date.now() / 1000) + 2;
// "0.96" fills the account-wide 5-hour window; "opus:0.96" only that model's own.
const [own, ownUtil] = util.includes(':') ? util.split(':') : [];
if (own && process.argv[process.argv.indexOf('--model') + 1] !== own) mode = 'ok'; // that limit is another model's
const event = (status) => console.log(JSON.stringify({
  type: 'rate_limit_event',
  rate_limit_info: { status, ...(status === 'rejected' && { rateLimitType: own ? `seven_day_${own}` : 'five_hour' }), resetsAt, unifiedWindows: {
    five_hour: { utilization: own ? 0.1 : Number(util), resetsAt, status },
    ...(own && { [`seven_day_${own}`]: { utilization: Number(ownUtil), resetsAt, status } }) } },
}));

function once(tag) {
  const marker = `.relay/fake-${name}-${tag}`;
  if (fs.existsSync(marker)) return false;
  fs.writeFileSync(marker, '1');
  return true;
}

function limitedThisTime() {
  if (mode === 'limit') return true;
  if (mode !== 'limit-once') return false;
  const marker = `.relay/fake-${name}`;
  if (fs.existsSync(marker)) return false;
  fs.writeFileSync(marker, '1');
  return true;
}

if (process.argv.join(' ').includes('has just picked this work back up')) {
  fs.writeFileSync('.relay/fake-saw-wake', process.argv.join(' '));
}
if (process.argv.join(' ').includes('was cut off before it finished')) {
  fs.writeFileSync('.relay/fake-saw-cutoff', process.argv.join(' '));
}

if (mode === 'cutoff-once' && once('cutoff')) {
  fs.mkdirSync('work', { recursive: true });
  fs.writeFileSync('work/partial.txt', 'half an edit\n');
  console.error('Error: usage limit reached. Try again in 2 seconds.');
  process.exit(1);
} else if (mode === 'badmodel' && process.argv.includes('--model')) {
  console.log(JSON.stringify({ type: 'result', is_error: true, result: "There's an issue with the selected model (old-1). It may not exist or you may not have access to it." }));
  process.exit(1);
} else if (mode === 'clobber-once' && once('clobber')) {
  fs.writeFileSync('HANDOFF.md', 'oops\n');
} else if (mode === 'hang') {
  setInterval(() => {}, 1000);
} else if (mode === 'stream-limit') {
  event('rejected');
  process.exit(1);
} else if (limitedThisTime()) {
  console.error('Error: usage limit reached. Try again in 2 seconds.');
  process.exit(1);
} else {
  let md = fs.readFileSync('HANDOFF.md', 'utf8');
  const n = (md.match(/^- step \d+ by /gm) || []).length + 1;
  fs.mkdirSync('work', { recursive: true });
  fs.writeFileSync(`work/${n}.txt`, `${name}\n`);
  md = md.replace('## Done\n', `## Done\n- step ${n} by ${name}\n`);
  if (n >= Number(total)) md = md.replace('STATUS: IN PROGRESS', 'STATUS: DONE');
  fs.writeFileSync('HANDOFF.md', md);
  event('allowed');
}
