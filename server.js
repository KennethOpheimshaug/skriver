// Skriver – a small local server for editing the book. Node standard library only.
// Start: node editor/server.js  (or Skriver.cmd). Listens on 127.0.0.1 only.
import http from 'node:http';
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PUBLIC = path.join(HERE, 'public');
const PORT = Number(process.env.SKRIVER_PORT) || 4321;
const URL_ = `http://127.0.0.1:${PORT}/`;
const LOG = path.join(HERE, 'skriver.log');

// The book's source folder comes from book.toml (src = "...")
const bookToml = existsSync(path.join(ROOT, 'book.toml')) ? readFileSync(path.join(ROOT, 'book.toml'), 'utf8') : '';
const SRC_REL = (bookToml.match(/^\s*src\s*=\s*"([^"]+)"/m) || [, 'src'])[1].replace(/\\/g, '/').replace(/\/$/, '');
const SRC = path.join(ROOT, SRC_REL);

const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(' ')}\n`;
  process.stdout.write(line);
  try { appendFileSync(LOG, line); } catch {}
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8',
};

/* ---------- helpers ---------- */

function git(args, timeout = 30000) {
  return new Promise((resolve) => {
    execFile('git', ['-c', 'core.quotepath=off', ...args], {
      cwd: ROOT, maxBuffer: 50e6, timeout, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' },
    }, (err, stdout, stderr) => resolve({ ok: !err, stdout, stderr: stderr || (err && err.message) || '' }));
  });
}

// Resolve a path relative to src/ and refuse anything outside it.
function safeSrc(rel, { md = true } = {}) {
  if (typeof rel !== 'string' || !rel) throw httpErr(400, 'Mangler filsti');
  const abs = path.resolve(SRC, rel);
  if (abs !== SRC && !abs.startsWith(SRC + path.sep)) throw httpErr(400, 'Ugyldig filsti');
  if (md && !/\.md$/i.test(abs)) throw httpErr(400, 'Kun .md-filer');
  return abs;
}
const gitPath = (rel) => (SRC_REL ? SRC_REL + '/' : '') + rel.replace(/\\/g, '/');
const httpErr = (status, message) => Object.assign(new Error(message), { status });

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readSummary() {
  try { return await readFile(path.join(SRC, 'SUMMARY.md'), 'utf8'); } catch { return ''; }
}
// Write SUMMARY.md with the same line endings it already uses
async function writeSummary(text) {
  const old = await readSummary();
  text = text.replace(/\r\n/g, '\n');
  await writeFile(path.join(SRC, 'SUMMARY.md'), old.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
}

// The cover page: its own file, placed as an mdBook "prefix chapter" before the chapter list.
const COVER = 'forside.md';
const bookAuthors = ((bookToml.match(/^\s*authors\s*=\s*\[([^\]]*)\]/m) || [, ''])[1].match(/"([^"]*)"/g) || []).map((s) => s.slice(1, -1));
const defaultCover = () => `# ${(bookToml.match(/^\s*title\s*=\s*"([^"]*)"/m) || [, 'Tittel'])[1]}\n\n` +
  (bookAuthors.length ? `*${bookAuthors.join(', ')}*\n` : '');

async function ensureCoverInSummary() {
  let s = (await readSummary()).replace(/\r\n/g, '\n');
  if (!s || s.includes(`(${COVER})`)) return;
  const link = `[Forside](${COVER})\n\n`;
  // after the heading (# Innhold), before the first chapter
  s = /^#[^\n]*\n/.test(s) ? s.replace(/^(#[^\n]*\n\n?)/, `$1${link}`) : link + s;
  await writeSummary(s);
}

/* ---------- API ---------- */

async function listFiles() {
  const summary = await readSummary();
  const ordered = [];
  const seen = new Set();
  for (const m of summary.matchAll(/^([ \t]*)[-*][ \t]*\[([^\]]*)\]\(([^)]+)\)/gm)) {
    const p = decodeURI(m[3]).replace(/^\.\//, '');
    if (!/\.md$/i.test(p) || seen.has(p) || p === COVER) continue;
    seen.add(p);
    ordered.push({ path: p, title: m[2] || p, depth: Math.floor(m[1].replace(/\t/g, '  ').length / 2) });
  }
  const all = (await readdir(SRC, { recursive: true }))
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => /\.md$/i.test(f) && !seen.has(f) && f !== 'SUMMARY.md' && f !== COVER)
    .sort();
  for (const f of all) ordered.push({ path: f, title: f, depth: 0, unlisted: true });
  if (summary) ordered.push({ path: 'SUMMARY.md', title: 'Innholdsfortegnelse (SUMMARY.md)', depth: 0, special: true });
  return ordered;
}

async function newChapter(title) {
  const files = await readdir(SRC);
  let n = 0;
  for (const f of files) { const m = f.match(/^kapittel-(\d+)\.md$/); if (m) n = Math.max(n, +m[1]); }
  title = String(title || '').trim() || `Kapittel ${n + 1}`; // no title (e.g. voice command) → next number
  const width = Math.max(2, String(n + 1).length);
  const file = `kapittel-${String(n + 1).padStart(width, '0')}.md`;
  await writeFile(path.join(SRC, file), `# ${title}\n\n`, { flag: 'wx' });
  let summary = await readSummary();
  if (summary) {
    summary = summary.replace(/\s*$/, '') + `\n- [${title.replace(/[\[\]]/g, '')}](${file})\n`;
    await writeSummary(summary);
  }
  return file;
}

function parseStatus(out) {
  const lines = out.split('\n').filter(Boolean);
  const head = lines.shift() || '';
  const branch = (head.match(/^## (?:No commits yet on )?([^.\s]+)/) || [, '?'])[1];
  const ahead = +(head.match(/ahead (\d+)/) || [, 0])[1];
  const behind = +(head.match(/behind (\d+)/) || [, 0])[1];
  const upstream = /\.\.\./.test(head);
  const files = lines.map((l) => {
    const code = l.slice(0, 2);
    let p = l.slice(3);
    if (p.includes(' -> ')) p = p.split(' -> ')[1];
    p = p.replace(/^"(.*)"$/, '$1');
    return { path: p, code: code.trim() || code };
  });
  return { branch, ahead, behind, upstream, files };
}

const REV = /^[0-9a-f]{4,40}$/i;

// Put your own versions on top of what's on GitHub. On a conflict, roll back so nothing is left half-done.
async function pullRebase() {
  const r = await git(['pull', '--rebase', '--autostash'], 120000);
  if (r.ok) return (r.stdout + r.stderr).trim();
  if (existsSync(path.join(ROOT, '.git', 'rebase-merge')) || existsSync(path.join(ROOT, '.git', 'rebase-apply'))) {
    await git(['rebase', '--abort']);
    throw httpErr(409, 'Endringene dine og endringene på GitHub kolliderer i samme tekst. Ingenting er endret – be om hjelp til å slå dem sammen.\n\n' + (r.stdout + r.stderr).trim());
  }
  throw httpErr(500, (r.stdout + r.stderr).trim() || 'Henting feilet');
}

// Windows voice typing (Win+H). A web page can't press the Windows key, so the server does it.
// The keypress goes to the foreground window: the editor, where the user just clicked the button.
const DICTATE_PS = `Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);'
[W.K]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
[W.K]::keybd_event(0x48, 0, 0, [UIntPtr]::Zero)
[W.K]::keybd_event(0x48, 0, 2, [UIntPtr]::Zero)
[W.K]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)`;
function dictate() {
  if (process.platform !== 'win32') throw httpErr(501, 'Diktering (Win+H) finnes bare på Windows');
  const encoded = Buffer.from(DICTATE_PS, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => (err ? reject(httpErr(500, (stderr || err.message).trim())) : resolve({ ok: true }))));
}

const routes = {
  'GET /api/info': async () => ({ root: path.basename(ROOT), src: SRC_REL, title: (bookToml.match(/^\s*title\s*=\s*"([^"]*)"/m) || [, 'Bok'])[1] }),
  'GET /api/files': async () => ({ files: await listFiles(), cover: { path: COVER, title: 'Forside' } }),
  'GET /api/file': async (q) => {
    const abs = safeSrc(q.get('path'));
    if (q.get('path') === COVER && !existsSync(abs)) return { path: COVER, content: defaultCover(), mtime: 0, isNew: true };
    const [content, st] = await Promise.all([readFile(abs, 'utf8'), stat(abs)]);
    return { path: q.get('path'), content, mtime: st.mtimeMs };
  },
  'PUT /api/file': async (q, req) => {
    const abs = safeSrc(q.get('path'));
    const { content } = await body(req);
    if (typeof content !== 'string') throw httpErr(400, 'Mangler innhold');
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content);
    if (q.get('path') === COVER) await ensureCoverInSummary();
    return { ok: true, mtime: (await stat(abs)).mtimeMs };
  },
  'POST /api/new': async (q, req) => ({ path: await newChapter((await body(req)).title) }),
  // Image upload: raw bytes in the body, ?name=original.jpg. Saved in src/bilder/ with a unique name.
  'POST /api/image': async (q, req) => {
    const ext = (path.extname(q.get('name') || '').toLowerCase() || '.png');
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) throw httpErr(400, 'Bare PNG, JPG, GIF, WebP eller SVG');
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 30e6) throw httpErr(413, 'Bildet er større enn 30 MB'); chunks.push(c); }
    if (!size) throw httpErr(400, 'Tomt bilde');
    const base = path.basename(q.get('name') || 'bilde', path.extname(q.get('name') || '')).normalize('NFKD')
      .replace(/[̀-ͯ]/g, '').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[åÅ]/g, 'a')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'bilde';
    const dir = path.join(SRC, 'bilder');
    await mkdir(dir, { recursive: true });
    let file = base + ext;
    for (let k = 2; existsSync(path.join(dir, file)); k++) file = `${base}-${k}${ext}`;
    await writeFile(path.join(dir, file), Buffer.concat(chunks));
    log('Bilde lagret:', 'bilder/' + file);
    return { path: 'bilder/' + file };
  },

  'GET /api/git/status': async () => {
    const r = await git(['status', '--porcelain=v1', '-b', '-uall']);
    if (!r.ok) return { error: r.stderr.trim(), files: [] };
    return { ...parseStatus(r.stdout), srcPrefix: SRC_REL ? SRC_REL + '/' : '' };
  },
  'POST /api/git/commit': async (q, req) => {
    const { message, paths } = await body(req);
    if (!message || !String(message).trim()) throw httpErr(400, 'Skriv en beskrivelse');
    if (!Array.isArray(paths) || !paths.length) throw httpErr(400, 'Ingen filer valgt');
    const clean = paths.map(String).filter((p) => !p.startsWith('-'));
    let r = await git(['add', '-A', '--', ...clean]);
    if (!r.ok) throw httpErr(500, r.stderr.trim());
    r = await git(['commit', '-m', String(message).trim(), '--', ...clean]);
    if (!r.ok) throw httpErr(500, (r.stdout + r.stderr).trim());
    return { ok: true, output: r.stdout.trim() };
  },
  'GET /api/git/log': async (q) => {
    safeSrc(q.get('path'));
    const r = await git(['log', '--follow', '-n', '300', '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s', '--', gitPath(q.get('path'))]);
    if (!r.ok) return { entries: [] };
    return {
      entries: r.stdout.split('\n').filter(Boolean).map((l) => {
        const [hash, short, author, date, subject] = l.split('\x1f');
        return { hash, short, author, date, subject };
      }),
    };
  },
  'GET /api/git/show': async (q) => {
    safeSrc(q.get('path'));
    const rev = q.get('rev');
    if (!REV.test(rev || '')) throw httpErr(400, 'Ugyldig versjon');
    const r = await git(['show', `${rev}:${gitPath(q.get('path'))}`]);
    if (!r.ok) throw httpErr(404, 'Fant ikke filen i denne versjonen');
    return { content: r.stdout };
  },
  'GET /api/git/diff': async (q) => {
    safeSrc(q.get('path'));
    const rev = q.get('rev') || 'HEAD';
    if (rev !== 'HEAD' && !REV.test(rev)) throw httpErr(400, 'Ugyldig versjon');
    const r = await git(['diff', '--no-color', '--word-diff=porcelain', '-U2', rev, '--', gitPath(q.get('path'))]);
    if (!r.ok) throw httpErr(500, r.stderr.trim());
    return { diff: r.stdout };
  },
  'POST /api/dictate': async () => dictate(),
  'POST /api/git/pull': async () => ({ output: await pullRebase() }),
  'POST /api/git/push': async () => {
    const st = parseStatus((await git(['status', '--porcelain=v1', '-b'])).stdout);
    // The GitHub workflow commits bok.md after every push, so GitHub is usually one commit ahead.
    // Fetch that first, so the push isn't rejected.
    let pulled = '';
    if (st.upstream) pulled = await pullRebase();
    const r = await git(st.upstream ? ['push'] : ['push', '-u', 'origin', st.branch], 120000);
    if (!r.ok) throw httpErr(500, (r.stdout + r.stderr).trim() || 'Sending feilet');
    return { output: [pulled, (r.stdout + r.stderr).trim()].filter(Boolean).join('\n') };
  },
};

/* ---------- lifetime: quit when the last window closes ---------- */

const clients = new Set();
let quitTimer = null;
function events(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write('retry: 1000\n\n');
  clients.add(res);
  clearTimeout(quitTimer);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
    if (!clients.size && !process.env.SKRIVER_STAY) {
      quitTimer = setTimeout(() => { log('Siste vindu lukket – avslutter.'); process.exit(0); }, 10000);
    }
  });
}

/* ---------- server ---------- */

async function serveStatic(res, base, rel) {
  const abs = path.resolve(base, '.' + rel);
  if (abs !== base && !abs.startsWith(base + path.sep)) return send(res, 403, { error: 'Nei' });
  try {
    const data = await readFile(abs);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    send(res, 404, { error: 'Ikke funnet' });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, URL_);
  const pathname = decodeURIComponent(url.pathname);
  try {
    if (pathname === '/api/events') return events(req, res);
    if (pathname.startsWith('/api/')) {
      // Custom header: blocks other websites from calling the API (they can't send it without CORS approval).
      if (req.headers['x-skriver'] !== '1') return send(res, 403, { error: 'Mangler X-Skriver' });
      const route = routes[`${req.method} ${pathname}`];
      if (!route) return send(res, 404, { error: 'Ukjent' });
      return send(res, 200, await route(url.searchParams, req));
    }
    if (pathname.startsWith('/book/')) return serveStatic(res, SRC, pathname.slice(5)); // images in the book
    return serveStatic(res, PUBLIC, pathname === '/' ? '/index.html' : pathname);
  } catch (e) {
    if (!e.status) log('Feil:', e.stack || e.message);
    send(res, e.status || 500, { error: e.message });
  }
});

function openWindow() {
  if (process.env.SKRIVER_NO_OPEN) return;
  const env = process.env;
  const candidates = process.platform === 'win32' ? [
    [env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'],
    [env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'],
    [env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'],
    [env['ProgramFiles(x86)'], 'Google/Chrome/Application/chrome.exe'],
    [env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'],
    [env.LOCALAPPDATA, 'Microsoft/Edge/Application/msedge.exe'],
  ].filter(([b]) => b).map(([b, p]) => path.join(b, p)) : [];
  const exe = candidates.find((p) => existsSync(p));
  if (exe) {
    spawn(exe, [`--app=${URL_}`, '--window-size=1400,950'], { detached: true, stdio: 'ignore' }).unref();
  } else {
    const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', URL_]]
      : process.platform === 'darwin' ? ['open', [URL_]] : ['xdg-open', [URL_]];
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { log('Skriver kjører allerede – åpner nytt vindu.'); openWindow(); setTimeout(() => process.exit(0), 500); }
  else { log('Serverfeil:', e.message); process.exit(1); }
});
server.listen(PORT, '127.0.0.1', () => { log(`Skriver kjører på ${URL_} (bok: ${ROOT})`); openWindow(); });
