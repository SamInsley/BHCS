// Local stand-in for the real setup, used by browser-tests.py:
//   http://localhost:8081  serves the website files (like GitHub Pages)
//   http://localhost:8082/exec  runs the real Code.gs (like the Google Apps Script web app),
//   on a different origin, with the same open CORS header Google sends.
// Test controls: GET http://localhost:8082/__mode?m=<mode>&n=<count>, GET /__state, GET /__reset
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createEnv } = require('./fake-google');

const ROOT = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.JPG': 'image/jpeg', '.pdf': 'application/pdf' };

let env, mode, failCount, posts;
function reset() {
  env = createEnv({ config: { CLOSES_AT: '2099-01-01T00:00:00Z' } });
  mode = 'normal'; failCount = 0; posts = 0;
}
reset();

http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(8081);

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__reset') { reset(); return json(res, 200, { ok: true }); }
  if (url.pathname === '/__mode') {
    mode = url.searchParams.get('m'); failCount = Number(url.searchParams.get('n') || 0);
    env.state.mailFails = mode === 'mail-fail';
    if (mode === 'closed') env.ctx.CONFIG.ENTRIES_OPEN = false;
    return json(res, 200, { mode });
  }
  if (url.pathname === '/__state') {
    const rows = n => (env.sheets[n] || { rows: [] }).rows;
    return json(res, 200, { posts, entries: rows('Entrants'), matrix: rows('Category Matrix'),
      log: rows('Submissions'), mail: env.mail.length });
  }
  if (url.pathname !== '/exec') return json(res, 404, {});

  if (req.method === 'GET') return json(res, 200, JSON.parse(env.ctx.doGet().text));
  if (req.method !== 'POST') return json(res, 405, {});

  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    posts++;
    const run = () => JSON.parse(env.ctx.doPost({ postData: { contents: body } }).text);
    if (mode === 'down') return req.socket.destroy();
    if (mode === 'flaky' && failCount > 0) { failCount--; return req.socket.destroy(); }
    if (mode === 'save-then-drop' && failCount > 0) { failCount--; run(); return req.socket.destroy(); }
    if (mode === 'http500') {
      res.writeHead(500, { 'Content-Type': 'text/html', 'Access-Control-Allow-Origin': '*' });
      return res.end('<html><body>Google Docs encountered an error</body></html>');
    }
    if (mode === 'slow') return setTimeout(() => json(res, 200, run()), failCount || 2000);
    return json(res, 200, run());
  });
}).listen(8082, () => console.log('mock servers on 8081 (site) and 8082 (entry system)'));
