// Local dashboard: one page and one JSON endpoint, read straight from the
// files the relay writes. Listens on 127.0.0.1 only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from './relay.js';

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dashboard.html');
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

export function snapshot(repo) {
  const p = paths(repo);
  let state = null;
  try { state = JSON.parse(read(p.state)); } catch { /* no relay yet */ }
  const handoffs = read(p.handoffs).split('\n').filter(Boolean).map((l) => JSON.parse(l)).reverse();
  let running = false;
  const pid = Number(read(p.lock));
  if (pid > 0) { try { process.kill(pid, 0); running = true; } catch { /* holder is gone */ } }
  return { now: Date.now(), running, state, handoffs, handoffMd: read(p.handoff) };
}

export function startDashboard(repo, port = 4317) {
  const server = http.createServer((req, res) => {
    if (req.url === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(snapshot(repo)));
    } else if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(read(PAGE));
    } else {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
