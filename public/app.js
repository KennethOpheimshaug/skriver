import { mdToHtml, htmlToMd, imageStyle, imgUrl } from './md.js';

const $ = (s) => document.querySelector(s);
const page = $('#page');
const source = $('#source');

const state = { path: null, files: [], dirty: false, mode: 'visual', saveTimer: null, saving: null, git: null, srcPrefix: 'src/' };
// Page numbers: H = height of one A4 page in px, counts = pages per document, md = text of the other documents
const pages = { H: 0, counts: {}, md: {}, coverExists: false };

async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'X-Skriver': '1', 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}

/* ---------------- preferences (editor-only look) ---------------- */

const FONTS = ['Georgia', 'Cambria', 'Palatino Linotype', 'Book Antiqua', 'Garamond', 'Constantia', 'Times New Roman',
  'Calibri', 'Segoe UI', 'Arial', 'Verdana', 'Consolas'];
const SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24];
const prefs = Object.assign({ font: 'Georgia', size: 12, lh: '1.5', theme: 'standard', files: true, git: true, voice: true }, load('skriver.prefs', {}));

function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function savePrefs() { try { localStorage.setItem('skriver.prefs', JSON.stringify(prefs)); } catch {} }

function applyPrefs() {
  const root = document.documentElement.style;
  root.setProperty('--font', `"${prefs.font}", Georgia, serif`);
  root.setProperty('--size', prefs.size + 'pt');
  root.setProperty('--lh', prefs.lh);
  if (prefs.theme === 'standard') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = prefs.theme;
  $('#theme').value = prefs.theme;
  document.body.classList.toggle('nofiles', !prefs.files);
  document.body.classList.toggle('nogit', !prefs.git);
  $('#fontFamily').value = prefs.font;
  $('#fontSize').value = prefs.size;
  $('#lineHeight').value = prefs.lh;
  if (state.files.length) measureAll(); // font and size change how many pages there are
}

$('#fontFamily').innerHTML = FONTS.map((f) => `<option style="font-family:'${f}'">${f}</option>`).join('');
$('#fontSize').innerHTML = SIZES.map((s) => `<option value="${s}">${s} pt</option>`).join('');
$('#fontFamily').onchange = (e) => { prefs.font = e.target.value; applyPrefs(); savePrefs(); page.focus(); };
$('#fontSize').onchange = (e) => { prefs.size = +e.target.value; applyPrefs(); savePrefs(); page.focus(); };
$('#theme').onchange = (e) => { prefs.theme = e.target.value; applyPrefs(); savePrefs(); page.focus(); };
$('#lineHeight').onchange = (e) => { prefs.lh = e.target.value; applyPrefs(); savePrefs(); page.focus(); };
$('#toggleFiles').onclick = () => { prefs.files = !prefs.files; applyPrefs(); savePrefs(); };
$('#toggleGit').onclick = () => { prefs.git = !prefs.git; applyPrefs(); savePrefs(); };
applyPrefs();

document.execCommand('defaultParagraphSeparator', false, 'p');
document.execCommand('styleWithCSS', false, false);

/* ---------------- files ---------------- */

async function loadFiles() {
  const r = await api('/api/files');
  state.cover = r.cover;
  state.files = r.files;
  renderFiles();
  pages.md = {};
  measureAll();
}

// All documents, cover page first (used for titles)
const allDocs = () => (state.cover ? [state.cover, ...state.files] : state.files);

function renderFiles() {
  const changed = new Set((state.git?.files || []).map((f) => f.path));
  $('#coverList').innerHTML = '';
  if (state.cover) {
    const li = document.createElement('li');
    li.textContent = '📖 ' + state.cover.title;
    li.title = state.cover.path;
    if (state.cover.path === state.path) li.classList.add('active');
    if (changed.has(state.srcPrefix + state.cover.path)) li.insertAdjacentHTML('beforeend', '<span class="dot" title="Endret siden siste versjon"></span>');
    li.onclick = () => openFile(state.cover.path);
    $('#coverList').append(li);
  }
  $('#fileList').innerHTML = '';
  for (const f of state.files) {
    const li = document.createElement('li');
    li.textContent = f.title;
    li.title = f.path;
    li.style.paddingLeft = 12 + f.depth * 14 + 'px';
    if (f.special) li.classList.add('special');
    if (f.unlisted) li.classList.add('unlisted');
    if (f.path === state.path) li.classList.add('active');
    if (changed.has(state.srcPrefix + f.path)) li.insertAdjacentHTML('beforeend', '<span class="dot" title="Endret siden siste versjon"></span>');
    li.onclick = () => openFile(f.path);
    $('#fileList').append(li);
  }
}

async function openFile(path, { keepScroll = false } = {}) {
  if (state.dirty) await save();
  const scroll = $('#workspace').scrollTop;
  const { content } = await api('/api/file?path=' + encodeURIComponent(path));
  state.path = path;
  state.dirty = false;
  setContent(content);
  $('#empty').hidden = true;
  const f = allDocs().find((x) => x.path === path);
  $('#docName').textContent = f ? f.title : path;
  document.title = `${f ? f.title : path} – Skriver`;
  try { localStorage.setItem('skriver.last', path); } catch {}
  setSaveState('');
  renderFiles();
  loadHistory();
  updateCounts();
  $('#workspace').scrollTop = keepScroll ? scroll : 0;
}

// Keep each file's own line endings, so opening + saving doesn't show up as a change in git
function setContent(md) {
  state.crlf = md.includes('\r\n');
  state.finalNewline = /\n$/.test(md);
  md = md.replace(/\r\n/g, '\n');
  pages.md[state.path] = md;
  if (state.mode === 'source') source.value = md;
  else { page.innerHTML = mdToHtml(md, { dir: state.path }); renumberFootnotes(); }
}

function currentMd() {
  let md = state.mode === 'source' ? source.value.replace(/\r\n/g, '\n') : htmlToMd(page);
  md = md.replace(/\n*$/, state.finalNewline ? '\n' : '');
  return state.crlf ? md.replace(/\n/g, '\r\n') : md;
}

// Empty title → the server names it "Kapittel N" after the next file number
async function createChapter(title = '') {
  const { path } = await api('/api/new', { method: 'POST', body: JSON.stringify({ title }) });
  await loadFiles();
  await openFile(path);
  refreshGit();
  return path;
}

$('#newChapter').onclick = async () => {
  const title = prompt('Tittel på nytt kapittel (tomt = «Kapittel» + neste nummer):', '');
  if (title === null) return;
  try { await createChapter(title); } catch (e) { alert('Kunne ikke lage kapittel: ' + e.message); }
};

/* ---------------- saving ---------------- */

function setSaveState(text, bad = false) {
  const el = $('#saveState');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}

function markDirty() {
  if (!state.path) return;
  state.dirty = true;
  setSaveState('Ikke lagret…');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(save, 1200);
  scheduleCounts();
}

async function save() {
  clearTimeout(state.saveTimer);
  if (!state.path || !state.dirty) return state.saving;
  if (state.saving) await state.saving;
  if (!state.dirty) return;
  state.dirty = false;
  const path = state.path;
  const content = currentMd();
  setSaveState('Lagrer…');
  state.saving = api('/api/file?path=' + encodeURIComponent(path), { method: 'PUT', body: JSON.stringify({ content }) })
    .then(() => {
      pages.md[path] = content;
      if (path === state.cover?.path && !pages.coverExists) { pages.coverExists = true; updatePages(); }
      setSaveState('Lagret ' + new Date().toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' }));
      refreshGitSoon();
    })
    .catch((e) => { state.dirty = true; setSaveState('Kunne ikke lagre! ' + e.message, true); })
    .finally(() => { state.saving = null; });
  return state.saving;
}

// Best effort when the window is hidden or closed
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.dirty && state.path) {
    state.dirty = false;
    fetch('/api/file?path=' + encodeURIComponent(state.path), {
      method: 'PUT', keepalive: true, headers: { 'X-Skriver': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: currentMd() }),
    }).then(() => refreshGitSoon()).catch(() => { state.dirty = true; });
  }
});
window.addEventListener('beforeunload', (e) => { if (state.dirty) { save(); e.preventDefault(); } });

page.addEventListener('input', () => { renumberFootnotes(); markDirty(); });
source.addEventListener('input', markDirty);

/* ---------------- counts ---------------- */

let countFrame = 0;
function scheduleCounts() { cancelAnimationFrame(countFrame); countFrame = requestAnimationFrame(updateCounts); }
function updateCounts() {
  const text = state.mode === 'source' ? source.value : page.innerText;
  const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu) || []).length;
  $('#words').textContent = `${words.toLocaleString('nb-NO')} ord`;
  $('#chars').textContent = `${text.replace(/\s/g, '').length.toLocaleString('nb-NO')} tegn`;
  $('#readTime').textContent = words ? `ca. ${Math.max(1, Math.round(words / 230))} min lesing` : '';
  updatePages();
}

/* ---------------- pages ---------------- */
// Pages are A4 sheets (29.7 cm) in the editor's own font, drawn like Word: separate sheets with a gap
// between them, the sheet's padding as top and bottom margin on every page, and the page number
// centred at the bottom. Each chapter starts on a new page.
// The text stays one contenteditable element. An invisible float (.sheet::before) with a shape-outside
// polygon covers every "bottom margin + gap + top margin" band, so lines that would land there are
// pushed down to the next page - without touching the text itself.
const GAP = 20; // px between two sheets

function a4Height() {
  const d = document.createElement('div');
  d.style.cssText = 'position:absolute;visibility:hidden;height:29.7cm';
  document.body.append(d);
  const h = d.getBoundingClientRect().height;
  d.remove();
  return h;
}
const step = () => pages.H + GAP; // from the top of one sheet to the top of the next

function margins(el) {
  const cs = getComputedStyle(el);
  return { top: parseFloat(cs.paddingTop), bottom: parseFloat(cs.paddingBottom) };
}

// Exclusion bands between the text areas of n pages (in the sheet's content-box coordinates),
// plus the room taken by images the text flows around (data-wrap left/right).
// Those images are absolutely positioned in the editor: a real CSS float would be pushed below the
// full-width page-band float. Instead each image's rectangle is cut out of the band shapes, so the text
// wraps around it exactly like a float. Left images go in the sheet's own float (.sheet::before);
// right images need a float on the right side: #workspace::before for the page, .rband for #measure.
const WRAPPED = 'img[data-wrap="left"], img[data-wrap="right"]';

function boxOf(el) {
  const cs = getComputedStyle(el);
  const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight), padT = parseFloat(cs.paddingTop);
  return { padL, padR, padT, cw: el.clientWidth - padL - padR, em: parseFloat(cs.fontSize) };
}

// Put every wrapped image at the top of the paragraph it belongs to, never in the gap between two pages.
function placeImages(el, zones, body) {
  const imgs = el.querySelectorAll(WRAPPED);
  if (!imgs.length) return [];
  const b = boxOf(el);
  const top0 = el.getBoundingClientRect().top + el.clientTop + b.padT;
  const gap = b.em * 1.2;
  const out = [];
  for (const img of imgs) {
    const w = b.cw * Math.min(100, Math.max(5, +img.dataset.width || 40)) / 100;
    const h = img.naturalWidth ? w * img.naturalHeight / img.naturalWidth : w * 0.75;
    const anchor = img.parentElement === el ? img : img.parentElement;
    let y = (anchor === img ? 0 : anchor.getBoundingClientRect().top - top0);
    for (const [a, z] of zones) {
      if (y >= a && y < z) y = z;
      else if (y < a && y + h > a && h <= body) y = z;
    }
    const left = img.dataset.wrap === 'left';
    Object.assign(img.style, { width: w + 'px', height: h + 'px', top: y + b.padT + 'px',
      left: left ? b.padL + 'px' : 'auto', right: left ? 'auto' : b.padR + 'px' });
    out.push({ left, y1: y, y2: y + h + gap / 2, w: Math.min(b.cw, w + gap) });
  }
  return out;
}

// Disjoint y-segments with the largest depth d covering each
function staircase(segs) {
  const ys = [...new Set(segs.flatMap((s) => [s.y1, s.y2]))].sort((a, b) => a - b);
  const res = [];
  for (let i = 0; i < ys.length - 1; i++) {
    const a = ys[i], z = ys[i + 1];
    const d = Math.max(0, ...segs.filter((s) => s.y1 <= a && s.y2 >= z).map((s) => s.d));
    const last = res[res.length - 1];
    if (last && last.d === d && last.y2 === a) last.y2 = z;
    else if (d > 0) res.push({ y1: a, y2: z, d });
  }
  return res;
}

function applyShapes(el, rHost, zones, ex, h) {
  const b = boxOf(el);
  const rights = ex.filter((e) => !e.left);
  const LW = rights.length ? Math.max(b.cw * 0.3, b.cw - Math.max(...rights.map((e) => e.w))) : b.cw;
  const H = Math.max(h, ...ex.map((e) => e.y2));
  const segs = [...zones.map(([a, z]) => ({ y1: a, y2: z, d: LW })),
    ...ex.filter((e) => e.left).map((e) => ({ y1: e.y1, y2: e.y2, d: Math.min(LW, e.w) }))];
  const pts = ['0 0'];
  for (const s of staircase(segs)) pts.push(`0 ${s.y1}px`, `${s.d}px ${s.y1}px`, `${s.d}px ${s.y2}px`, `0 ${s.y2}px`);
  pts.push(`0 ${H}px`);
  el.style.setProperty('--bands', `polygon(${pts.join(',')})`);
  el.style.setProperty('--bandsH', H + 'px');
  el.style.setProperty('--bandsW', LW + 'px');
  if (!rHost) return;
  if (!rights.length) { clearRight(rHost); return; }
  // Where the right float starts (its container's content box) relative to el's content box
  const er = el.getBoundingClientRect();
  const left0 = er.left + el.clientLeft + b.padL, top0 = er.top + el.clientTop + b.padT;
  let right, top;
  if (rHost === el.parentElement) {
    const hb = boxOf(rHost), hr = rHost.getBoundingClientRect();
    right = hr.left + rHost.clientLeft + hb.padL + hb.cw;
    top = hr.top + rHost.clientTop + hb.padT - rHost.scrollTop;
  } else { right = left0 + b.cw; top = top0; }
  const RW = right - left0 - LW - 0.02, D = right - left0 - b.cw, y0 = top - top0;
  const rs = staircase([...zones.map(([a, z]) => ({ y1: a, y2: z, d: RW })), ...rights.map((e) => ({ y1: e.y1, y2: e.y2, d: Math.min(RW, D + e.w) }))]);
  const rp = [`${RW}px 0`];
  for (const s of rs) rp.push(`${RW}px ${s.y1 - y0}px`, `${RW - s.d}px ${s.y1 - y0}px`, `${RW - s.d}px ${s.y2 - y0}px`, `${RW}px ${s.y2 - y0}px`);
  rp.push(`${RW}px ${H - y0}px`);
  rHost.style.setProperty('--rShape', `polygon(${rp.join(',')})`);
  rHost.style.setProperty('--rH', H - y0 + 'px');
  rHost.style.setProperty('--rW', RW + 'px');
}
function clearRight(host) { for (const p of ['--rShape', '--rH', '--rW']) host.style.removeProperty(p); }

function setBands(el, n, rHost) {
  const { top, bottom } = margins(el);
  const body = pages.H - top - bottom; // text height of one page
  const zones = [];
  for (let k = 0; k < n - 1; k++) zones.push([k * step() + body, (k + 1) * step()]);
  const h = (n - 1) * step() + body;
  // Images sit at their paragraph, and the paragraphs move when the text wraps around images: repeat until still
  let prev = null;
  for (let round = 0; round < 6; round++) {
    const ex = placeImages(el, zones, body);
    const key = ex.map((e) => `${e.left}${Math.round(e.y1)}:${Math.round(e.w)}`).join();
    if (key === prev) break;
    applyShapes(el, rHost, zones, ex, h);
    prev = key;
  }
}
function clearBands(el) { for (const p of ['--bands', '--bandsH', '--bandsW']) el.style.removeProperty(p); }

// Bottom of the last line of text (or image), measured from the sheet's top edge
function textBottom(el) {
  if (!el.textContent.trim() && !el.querySelector('img,hr')) return 0;
  const r = document.createRange();
  r.selectNodeContents(el);
  if (el.firstElementChild?.classList.contains('rband')) r.setStartAfter(el.firstElementChild);
  let bottom = r.getBoundingClientRect().bottom;
  for (const img of el.querySelectorAll(WRAPPED)) bottom = Math.max(bottom, img.getBoundingClientRect().bottom);
  return bottom - el.getBoundingClientRect().top;
}

// Pages needed so text ending at y fits inside the text area of the last page
const pagesFor = (el, y) => Math.max(1, Math.ceil((y - pages.H + margins(el).bottom) / step()) + 1);

// Lay out el over whole pages and return how many there are
function paginate(el, n = 1, rHost = null) {
  for (let i = 0; i < 200; i++) {
    setBands(el, n, rHost);
    const need = pagesFor(el, textBottom(el));
    if (need === n) break;
    n = need;
  }
  return n;
}

function measureMd(md, path) {
  const m = $('#measure');
  m.style.width = page.offsetWidth ? page.offsetWidth + 'px' : ''; // same line breaks as the open sheet
  m.innerHTML = '<div class="rband"></div>' + mdToHtml(md || '', { dir: path });
  const n = paginate(m, 1, m.firstElementChild);
  m.innerHTML = '';
  clearBands(m);
  return n;
}

const bookDocs = () => [...(state.cover && pages.coverExists ? [state.cover] : []), ...state.files.filter((f) => !f.special && !f.unlisted)];

let measuring = 0;
async function measureAll() {
  const run = ++measuring;
  pages.H = a4Height();
  const docs = [...(state.cover ? [state.cover] : []), ...state.files.filter((f) => !f.special && !f.unlisted)];
  await Promise.all(docs.map(async (d) => {
    if (pages.md[d.path] != null) return;
    try {
      const r = await api('/api/file?path=' + encodeURIComponent(d.path));
      if (d.path === state.cover?.path) pages.coverExists = !r.isNew;
      pages.md[d.path] = r.isNew ? '' : r.content;
    } catch { pages.md[d.path] = ''; }
  }));
  if (run !== measuring) return;
  for (const d of docs) if (d.path !== state.path) pages.counts[d.path] = measureMd(pages.md[d.path], d.path);
  updatePages();
}

function caretPage(total) {
  const sel = getSelection();
  let y;
  if (sel.rangeCount && page.contains(sel.anchorNode)) {
    const r = sel.getRangeAt(0).cloneRange();
    r.collapse(true);
    let rect = r.getClientRects()[0];
    if (!rect) rect = (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).getBoundingClientRect();
    y = rect.top - page.getBoundingClientRect().top;
  } else {
    const ws = $('#workspace');
    y = ws.scrollTop + ws.clientHeight / 3 - page.offsetTop;
  }
  return Math.min(total, Math.max(1, Math.floor(y / step()) + 1));
}

// The paper sheets behind the text, each with its page number (book page when the chapter is in the book)
function drawSheets(total, first) {
  const box = $('#pageMarks');
  box.innerHTML = '';
  if (page.hidden || !state.path) return;
  for (let k = 1; k <= total; k++) {
    const s = document.createElement('div');
    s.className = 'pg';
    s.style.cssText = `top:${page.offsetTop + (k - 1) * step()}px;left:${page.offsetLeft}px;width:${page.offsetWidth}px;height:${pages.H}px`;
    s.innerHTML = `<span>${first + k}</span>`;
    box.append(s);
  }
}

let pageFrame = 0;
function schedulePages() { cancelAnimationFrame(pageFrame); pageFrame = requestAnimationFrame(updatePages); }

function updatePages() {
  if (!pages.H || !state.path) return;
  let total, cur = null;
  if (state.mode === 'visual') {
    total = paginate(page, pages.counts[state.path] || 1, $('#workspace'));
    page.style.minHeight = total * step() - GAP + 'px';
    cur = caretPage(total);
  } else {
    clearRight($('#workspace'));
    total = measureMd(source.value, state.path);
  }
  pages.counts[state.path] = total;
  positionImageTools();
  const docs = bookDocs();
  const idx = docs.findIndex((d) => d.path === state.path);
  let before = 0, all = 0;
  docs.forEach((d, i) => { const c = pages.counts[d.path] ?? 1; if (i < idx) before += c; all += c; });
  drawSheets(state.mode === 'visual' ? total : 0, idx < 0 ? 0 : before);
  $('#pageChapter').textContent = cur ? `Side ${cur} av ${total}` : `${total} ${total === 1 ? 'side' : 'sider'}`;
  $('#pageBook').textContent = idx < 0 ? '' : `Boka: side ${before + (cur || 1)} av ${all}`;
}

$('#workspace').addEventListener('scroll', () => { if (!page.contains(getSelection().anchorNode)) schedulePages(); });
let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(measureAll, 300); });
// Focus mode and hiding the side panels move the sheet without resizing the window: redraw the paper then too
new ResizeObserver(() => schedulePages()).observe($('#workspace'));

/* ---------------- footnotes ---------------- */
// [^label] in the text, [^label]: text at the bottom. Shown numbered in order of first use.

function renumberFootnotes(root = page) {
  const order = new Map();
  for (const r of root.querySelectorAll('sup.fnref')) {
    const l = r.dataset.fn;
    if (!order.has(l)) order.set(l, order.size + 1);
    const t = String(order.get(l));
    if (r.textContent !== t) r.textContent = t;
  }
  for (const d of root.querySelectorAll('.footnote')) {
    const lab = d.querySelector(':scope > .fnlabel');
    // Enter at the end of a footnote copies the footnote block – the copy is just a normal paragraph
    if (!lab) { d.classList.remove('footnote'); d.removeAttribute('data-fn'); continue; }
    const t = String(order.get(d.dataset.fn) ?? d.dataset.fn);
    if (lab.textContent !== t) lab.textContent = t;
  }
}

function insertFootnote() {
  if (state.mode !== 'visual' || !state.path) return;
  const sel = getSelection();
  if (!sel.rangeCount || !page.contains(sel.anchorNode)) { alert('Sett markøren der fotnoten skal stå i teksten.'); return; }
  if (sel.anchorNode.parentElement?.closest('.footnote')) { alert('Fotnoter kan ikke settes inn i en annen fotnote.'); return; }
  const used = new Set([...page.querySelectorAll('[data-fn]')].map((e) => e.dataset.fn));
  let n = 1;
  while (used.has(String(n))) n++;
  page.focus();
  // Insert right at the caret (execCommand('insertHTML') can push it out of the paragraph)
  const at = sel.getRangeAt(0);
  at.collapse(false);
  const sup = document.createElement('sup');
  sup.className = 'fnref';
  sup.contentEditable = 'false';
  sup.dataset.fn = n;
  sup.textContent = n;
  at.insertNode(sup);
  const def = document.createElement('div');
  def.className = 'footnote';
  def.dataset.fn = n;
  def.innerHTML = `<span class="fnlabel" contenteditable="false">${n}</span> `;
  def.append(' ');
  page.append(def);
  renumberFootnotes();
  const r = document.createRange();
  r.setStart(def.lastChild, 1);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
  flash(def);
  markDirty();
}

function flash(el) {
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1300);
}

// Click a footnote number in the text → jump to the note, and back again
page.addEventListener('click', (e) => {
  const ref = e.target.closest('sup.fnref');
  if (ref) {
    const def = [...page.querySelectorAll('.footnote')].find((d) => d.dataset.fn === ref.dataset.fn);
    if (def) {
      flash(def);
      const r = document.createRange();
      r.selectNodeContents(def);
      r.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
    return;
  }
  const lab = e.target.closest('.fnlabel');
  if (lab) {
    const fn = lab.parentElement.dataset.fn;
    const back = [...page.querySelectorAll('sup.fnref')].find((s) => s.dataset.fn === fn);
    if (back) flash(back.parentElement);
  }
});

/* ---------------- toolbar ---------------- */

function exec(cmd, val = null) { page.focus(); document.execCommand(cmd, false, val); markDirty(); updateToolbar(); }

function setBlock(tag) {
  if (state.mode !== 'visual') return;
  page.focus();
  const cur = currentBlock();
  // leaving a quote: lift the paragraph out first
  if (cur && cur.closest('blockquote') && tag !== 'blockquote') leaveQuote(cur);
  if (cur && cur.closest('li') && tag !== 'p') {
    const ordered = !!cur.closest('ol');
    document.execCommand(ordered ? 'insertOrderedList' : 'insertUnorderedList');
  }
  document.execCommand('formatBlock', false, tag);
  markDirty();
  updateToolbar();
}

// Move the line the caret is in out of its quote, as a normal paragraph. Lines after it stay quoted.
// (Chrome's own formatBlock/outdent can't lift a <p> out of a <blockquote>.)
function leaveQuote(block) {
  const quote = block.closest('blockquote');
  if (!quote) return;
  const sel = getSelection();
  const at = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  let p;
  if (block === quote) { // text straight inside the quote
    p = document.createElement('p');
    p.append(...quote.childNodes);
    quote.replaceWith(p);
  } else {
    const line = block.parentElement === quote ? block : [...quote.children].find((c) => c.contains(block));
    const rest = [];
    for (let n = line.nextSibling; n; n = n.nextSibling) rest.push(n);
    if (rest.some((n) => n.nodeType === 1 || n.data.trim())) { const q2 = quote.cloneNode(false); q2.append(...rest); quote.after(q2); }
    p = line;
    quote.after(p);
    if (!quote.textContent.trim() && !quote.querySelector('img,hr')) quote.remove();
  }
  if (!p.firstChild) p.innerHTML = '<br>';
  if (at && p.contains(at.startContainer)) { sel.removeAllRanges(); sel.addRange(at); }
  else { const r = document.createRange(); r.setStart(p, 0); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); }
  markDirty();
}

function currentBlock() {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  let n = sel.anchorNode;
  if (!n || !page.contains(n)) return null;
  if (n.nodeType === 3) n = n.parentElement;
  return n.closest('h1,h2,h3,h4,h5,h6,blockquote,li,p,pre,div:not(#page)');
}

const commands = {
  dictate: async () => {
    (state.mode === 'source' ? source : page).focus(); // Windows types into the field that has focus
    try { await api('/api/dictate', { method: 'POST' }); } catch (e) { alert('Kunne ikke starte diktering: ' + e.message); }
  },
  save: () => { state.dirty = state.dirty || !!state.path; save(); },
  undo: () => exec('undo'),
  redo: () => exec('redo'),
  bold: () => exec('bold'),
  italic: () => exec('italic'),
  strikeThrough: () => exec('strikeThrough'),
  insertUnorderedList: () => exec('insertUnorderedList'),
  insertOrderedList: () => exec('insertOrderedList'),
  scenebreak: () => exec('insertHTML', '<hr data-md="* * *"><p><br></p>'),
  center: () => { let on = false; try { on = document.queryCommandState('justifyCenter'); } catch {} exec(on ? 'justifyLeft' : 'justifyCenter'); },
  footnote: insertFootnote,
  formatMd: () => formatMarkdown(),
  link: () => {
    const sel = getSelection();
    const existing = sel.anchorNode && (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode).closest('a');
    const url = prompt('Lenkeadresse (tom = fjern lenke):', existing ? existing.getAttribute('href') : 'https://');
    if (url === null) return;
    if (!url.trim()) exec('unlink');
    else if (sel.isCollapsed && !existing) exec('insertHTML', `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/</g, '&lt;')}</a>`);
    else exec('createLink', url.trim());
  },
  image: () => { if (state.mode === 'visual' && state.path) { saveCaret(); $('#imageFile').click(); } },
  source: toggleSource,
  focus: () => document.body.classList.toggle('focus'),
};

/* ---------------- images ---------------- */
// Uploaded to src/bilder/ and written as ![bildetekst](bilder/navn.jpg) on its own line (its own paragraph).

let imageCaret = null;
function saveCaret() {
  const sel = getSelection();
  imageCaret = sel.rangeCount && page.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
}

// Path from the chapter's folder to src/bilder/… (chapters in sub-folders need ../)
const relFromChapter = (p) => '../'.repeat((state.path.match(/\//g) || []).length) + p;

async function insertImages(files) {
  files = [...files].filter((f) => f.type.startsWith('image/'));
  if (!files.length || state.mode !== 'visual' || !state.path) return;
  const html = [];
  for (const f of files) {
    const name = f.name && f.name !== 'image.png' ? f.name : `bilde-${new Date().toISOString().slice(0, 10)}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')}`;
    let res;
    try {
      res = await fetch('/api/image?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'X-Skriver': '1', 'Content-Type': 'application/octet-stream' }, body: f });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.statusText);
      res = data;
    } catch (e) { alert('Kunne ikke lagre bildet: ' + e.message); continue; }
    const alt = prompt('Bildetekst / beskrivelse (kan stå tom):', '') || '';
    const md = `![${alt.replace(/[\[\]]/g, '')}](${relFromChapter(res.path)})`;
    html.push(mdToHtml(md, { dir: state.path }));
  }
  if (!html.length) return;
  page.focus();
  if (imageCaret) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(imageCaret); imageCaret = null; }
  const before = new Set(page.querySelectorAll('img'));
  exec('insertHTML', html.join('') + '<p><br></p>');
  const added = [...page.querySelectorAll('img')].filter((i) => !before.has(i)).pop();
  if (added) {
    const show = () => { selectImage(added); toast('Klikk på et bilde for å endre størrelse, beskjære, flytte eller la teksten gå rundt det.'); };
    added.complete ? show() : added.addEventListener('load', show, { once: true });
  }
}

/* ---------------- image formatting ----------------
   Click an image: a small toolbar (text wrap, alignment, width, crop, text, remove) and corner handles
   to resize it. Drag the image to move it: with text wrap it goes to the start of the paragraph you drop
   it on, otherwise it gets its own line above or below that paragraph. See md.js for how it's saved. */

const imgFrame = $('#imgFrame'), imgBar = $('#imgBar'), dropMark = $('#dropMark');
let selImg = null;

function imgOpts(img) {
  const d = img.dataset;
  return { wrap: d.wrap || '', width: d.width || '', align: d.align || 'center' };
}
// Write the formatting back to the image (style = how mdBook and the reader show it)
function setImg(img, o) {
  if (!o.wrap) o.wrap = 'block';
  img.dataset.wrap = o.wrap;
  if (o.width) img.dataset.width = o.width; else delete img.dataset.width;
  if (o.wrap === 'block' && o.align && o.align !== 'center') img.dataset.align = o.align; else delete img.dataset.align;
  img.setAttribute('style', imageStyle({ wrap: o.wrap, width: o.width, align: img.dataset.align }));
}
// Width in % of the text column, as it is shown now
function currentPct(img) {
  const b = boxOf(page);
  return Math.max(5, Math.min(100, Math.round(img.getBoundingClientRect().width / b.cw * 100)));
}

function selectImage(img) {
  selImg = img;
  imgFrame.hidden = imgBar.hidden = false;
  refreshImgBar();
  positionImageTools();
}
function deselectImage() {
  selImg = null;
  imgFrame.hidden = imgBar.hidden = true;
}
function refreshImgBar() {
  if (!selImg) return;
  const o = imgOpts(selImg);
  const wrap = o.wrap || 'block';
  for (const b of imgBar.querySelectorAll('[data-wrap]')) b.setAttribute('aria-pressed', b.dataset.wrap === wrap);
  for (const b of imgBar.querySelectorAll('[data-align]')) b.setAttribute('aria-pressed', wrap === 'block' && b.dataset.align === o.align);
  imgBar.querySelector('.aligns').hidden = wrap !== 'block';
  $('#imgWidth').value = o.width || currentPct(selImg);
}
function positionImageTools() {
  if (!selImg) return;
  if (!page.contains(selImg) || page.hidden) { deselectImage(); return; }
  const ws = $('#workspace');
  const wr = ws.getBoundingClientRect(), r = selImg.getBoundingClientRect();
  const x = r.left - wr.left + ws.scrollLeft, y = r.top - wr.top + ws.scrollTop;
  Object.assign(imgFrame.style, { left: x + 'px', top: y + 'px', width: r.width + 'px', height: r.height + 'px' });
  const bw = imgBar.offsetWidth, bh = imgBar.offsetHeight;
  const bx = Math.max(ws.scrollLeft + 4, Math.min(x + r.width / 2 - bw / 2, ws.scrollLeft + ws.clientWidth - bw - 4));
  const by = y - bh - 10 < ws.scrollTop ? y + r.height + 10 : y - bh - 10;
  Object.assign(imgBar.style, { left: bx + 'px', top: by + 'px' });
}

function imageChanged() {
  refreshImgBar();
  markDirty();
  updatePages();
}

// Text wrap. Going from its own line to wrapped: the image joins the next paragraph (the text
// then flows around it). Going back: it gets its own paragraph again, above the text it was in.
function setWrap(img, wrap) {
  const o = imgOpts(img);
  if (!o.width) o.width = String(Math.min(wrap === 'block' ? 100 : 50, currentPct(img)));
  const p = img.parentElement;
  const alone = p !== page && !p.textContent.trim() && p.querySelectorAll('img').length === 1;
  if (wrap !== 'block' && alone && p.nextElementSibling?.matches('p, h1, h2, h3, h4, h5, h6, blockquote')) {
    const next = p.nextElementSibling;
    const target = next.matches('blockquote') ? next.querySelector('p') || next : next;
    target.prepend(img);
    p.remove();
  } else if (wrap === 'block' && !alone) {
    const own = document.createElement('p');
    own.append(img);
    topBlock(p).before(own);
  }
  o.wrap = wrap;
  setImg(img, o);
}

const topBlock = (n) => { while (n.parentElement && n.parentElement !== page) n = n.parentElement; return n; };

imgBar.addEventListener('mousedown', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
imgBar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !selImg) return;
  const img = selImg;
  if (b.dataset.wrap) setWrap(img, b.dataset.wrap);
  else if (b.dataset.align) { const o = imgOpts(img); if (!o.wrap) o.width = String(currentPct(img)); o.wrap = 'block'; o.align = b.dataset.align; setImg(img, o); }
  else if (b.dataset.step) setWidth(img, (+$('#imgWidth').value || currentPct(img)) + +b.dataset.step);
  else if (b.dataset.act === 'crop') { openCropper(img); return; }
  else if (b.dataset.act === 'alt') {
    const alt = prompt('Bildetekst / beskrivelse:', img.getAttribute('alt') || '');
    if (alt === null) return;
    img.setAttribute('alt', alt.replace(/[\[\]]/g, ''));
  } else if (b.dataset.act === 'remove') { removeImage(img); return; }
  imageChanged();
});
$('#imgWidth').addEventListener('change', (e) => { if (selImg) { setWidth(selImg, +e.target.value); imageChanged(); } });
$('#imgWidth').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } e.stopPropagation(); });

function setWidth(img, pct) {
  const o = imgOpts(img);
  o.width = String(Math.max(5, Math.min(100, Math.round(pct) || 100)));
  setImg(img, o);
}

function removeImage(img) {
  const p = img.parentElement;
  img.remove();
  if (p !== page && !p.textContent.trim() && !p.querySelector('img,hr,br')) p.remove();
  deselectImage();
  markDirty();
  updatePages();
}

// Resize with the corner handles (keeps the proportions)
imgFrame.addEventListener('mousedown', (e) => {
  const h = e.target.closest('.h');
  if (!h || !selImg) return;
  e.preventDefault();
  e.stopPropagation();
  const img = selImg, cw = boxOf(page).cw;
  const startX = e.clientX, startW = img.getBoundingClientRect().width;
  const dir = h.classList.contains('nw') || h.classList.contains('sw') ? -1 : 1;
  const o = imgOpts(img);
  if (!o.wrap) o.wrap = 'block';
  const move = (ev) => {
    const w = startW + dir * (ev.clientX - startX) * (o.wrap === 'block' && (o.align || 'center') === 'center' ? 2 : 1);
    o.width = String(Math.max(5, Math.min(100, Math.round(w / cw * 100))));
    setImg(img, o);
    $('#imgWidth').value = o.width;
    updatePages();
  };
  const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); imageChanged(); };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
});

// Click selects; drag moves
page.addEventListener('dragstart', (e) => { if (e.target.tagName === 'IMG') e.preventDefault(); });
page.addEventListener('mousedown', (e) => {
  const img = e.target.closest('img');
  if (!img || e.button !== 0 || state.mode !== 'visual') { if (selImg && !e.target.closest('#imgBar, #imgFrame')) deselectImage(); return; }
  e.preventDefault();
  selectImage(img);
  const sx = e.clientX, sy = e.clientY;
  let dragging = false, target = null;
  const move = (ev) => {
    if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
    if (!dragging) { dragging = true; img.classList.add('moving'); imgBar.hidden = true; document.body.classList.add('dragimg'); }
    target = dropTarget(img, ev.clientX, ev.clientY);
    showDropMark(target);
  };
  const up = () => {
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    img.classList.remove('moving');
    document.body.classList.remove('dragimg');
    dropMark.hidden = true;
    if (dragging && target) moveImage(img, target);
    if (page.contains(img)) selectImage(img);
  };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
});

// Where a dragged image would land: the text block under the pointer (or the nearest one)
function dropTarget(img, x, y) {
  img.style.pointerEvents = 'none';
  let el = document.elementFromPoint(x, y);
  img.style.pointerEvents = '';
  let block = el && page.contains(el) && el !== page ? el.closest('p, h1, h2, h3, h4, h5, h6, li, pre, hr, div.footnote, blockquote') : null;
  if (!block) {
    let best = null, dist = Infinity;
    for (const c of page.children) {
      const r = c.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < dist && !(c.tagName === 'P' && c.querySelector('img') && !c.textContent.trim() && c.contains(img))) { dist = d; best = c; }
    }
    block = best;
  }
  if (!block) return null;
  const wrap = img.dataset.wrap || 'block';
  if (wrap === 'block' || !block.matches('p, h1, h2, h3, h4, h5, h6, li')) {
    const top = topBlock(block);
    const r = top.getBoundingClientRect();
    return { mode: 'line', block: top, after: y > r.top + r.height / 2 };
  }
  return { mode: 'wrap', block };
}

function showDropMark(t) {
  if (!t) { dropMark.hidden = true; return; }
  const ws = $('#workspace'), wr = ws.getBoundingClientRect();
  const r = t.block.getBoundingClientRect(), pr = page.getBoundingClientRect(), b = boxOf(page);
  const left = pr.left + b.padL - wr.left + ws.scrollLeft;
  const y = (t.mode === 'line' && t.after ? r.bottom : r.top) - wr.top + ws.scrollTop;
  dropMark.className = t.mode;
  Object.assign(dropMark.style, { left: left + 'px', top: y - 2 + 'px', width: (t.mode === 'wrap' ? 40 : b.cw) + 'px' });
  dropMark.hidden = false;
}

function moveImage(img, t) {
  const oldP = img.parentElement;
  if (t.mode === 'wrap') {
    if (t.block === oldP && oldP.firstChild === img) return;
    t.block.prepend(img);
  } else {
    if (oldP !== page && !oldP.textContent.trim() && oldP.querySelectorAll('img').length === 1 && oldP === t.block) return;
    const own = document.createElement('p');
    own.append(img);
    if (t.after) t.block.after(own); else t.block.before(own);
  }
  if (oldP !== page && !oldP.textContent.trim() && !oldP.querySelector('img,hr')) oldP.remove();
  markDirty();
  updatePages();
}

document.addEventListener('keydown', (e) => {
  if (!selImg || e.target.closest?.('#imgBar, dialog')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeImage(selImg); }
  else if (e.key === 'Escape') deselectImage();
  else if (!e.ctrlKey && !e.metaKey && !['Shift', 'Control', 'Alt'].includes(e.key)) deselectImage();
}, true);
page.addEventListener('load', (e) => { if (e.target.tagName === 'IMG') schedulePages(); }, true);

/* ---------------- crop ----------------
   Always crops from the original file (data-orig), so you can crop again later and get more back.
   The cropped picture is saved as a new file in src/bilder/; the original is kept. */

const cropper = $('#cropper'), cropImg = $('#cropImg'), cropBox = $('#cropBox');
const crop = { img: null, nat: { w: 0, h: 0 }, r: null, ratio: 0 };

function openCropper(img) {
  crop.img = img;
  const orig = img.dataset.orig || img.dataset.src;
  cropImg.onload = () => {
    crop.nat = { w: cropImg.naturalWidth, h: cropImg.naturalHeight };
    const c = (img.dataset.crop || '').split(',').map(Number);
    crop.r = c.length === 4 && c.every((v) => v >= 0) ? { x: c[0], y: c[1], w: c[2], h: c[3] } : { x: 0, y: 0, w: crop.nat.w, h: crop.nat.h };
    crop.ratio = 0;
    $('#cropRatio').value = '';
    drawCrop();
  };
  cropImg.src = imgUrl(orig, state.path);
  cropper.showModal();
}
const cropScale = () => cropImg.clientWidth / crop.nat.w || 1;
function drawCrop() {
  const s = cropScale(), r = crop.r;
  Object.assign(cropBox.style, { left: r.x * s + 'px', top: r.y * s + 'px', width: r.w * s + 'px', height: r.h * s + 'px' });
  $('#cropSize').textContent = `${Math.round(r.w)} × ${Math.round(r.h)} px`;
  cropBox.classList.toggle('locked', !!crop.ratio);
}
function fitRatio(ratio) {
  const { w: W, h: H } = crop.nat;
  let w = W, h = W / ratio;
  if (h > H) { h = H; w = H * ratio; }
  crop.r = { x: (W - w) / 2, y: (H - h) / 2, w, h };
}
$('#cropRatio').onchange = (e) => { crop.ratio = +e.target.value || 0; if (crop.ratio) fitRatio(crop.ratio); drawCrop(); };
$('#cropReset').onclick = () => { crop.ratio = 0; $('#cropRatio').value = ''; crop.r = { x: 0, y: 0, w: crop.nat.w, h: crop.nat.h }; drawCrop(); };
$('#cropCancel').onclick = () => cropper.close();
cropper.addEventListener('close', () => { crop.img = null; });
new ResizeObserver(() => { if (cropper.open && crop.r) drawCrop(); }).observe(cropImg);

cropBox.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const h = e.target.closest('.h');
  const dir = h ? h.dataset.dir : 'move';
  const s = cropScale(), start = { ...crop.r }, sx = e.clientX, sy = e.clientY;
  const { w: W, h: H } = crop.nat, MIN = 16;
  const move = (ev) => {
    const dx = (ev.clientX - sx) / s, dy = (ev.clientY - sy) / s;
    let { x, y, w, h: hh } = start;
    if (dir === 'move') {
      x = Math.max(0, Math.min(W - w, x + dx));
      y = Math.max(0, Math.min(H - hh, y + dy));
    } else {
      if (dir.includes('w')) { const nx = Math.max(0, Math.min(x + w - MIN, x + dx)); w += x - nx; x = nx; }
      if (dir.includes('e')) w = Math.max(MIN, Math.min(W - x, w + dx));
      if (dir.includes('n')) { const ny = Math.max(0, Math.min(y + hh - MIN, y + dy)); hh += y - ny; y = ny; }
      if (dir.includes('s')) hh = Math.max(MIN, Math.min(H - y, hh + dy));
      if (crop.ratio) { // keep the proportions: height follows width, within the picture
        let nh = w / crop.ratio;
        if (dir.includes('n')) { if (y + hh - nh < 0) { nh = y + hh; w = nh * crop.ratio; } y = y + hh - nh; }
        else if (y + nh > H) { nh = H - y; w = nh * crop.ratio; }
        if (dir.includes('w')) x = start.x + start.w - w;
        hh = nh;
      }
    }
    crop.r = { x, y, w, h: hh };
    drawCrop();
  };
  const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
});

$('#cropApply').onclick = async () => {
  const img = crop.img;
  if (!img) return cropper.close();
  const orig = img.dataset.orig || img.dataset.src;
  const r = { x: Math.round(crop.r.x), y: Math.round(crop.r.y), w: Math.round(crop.r.w), h: Math.round(crop.r.h) };
  const o = imgOpts(img);
  if (!o.wrap) { o.wrap = 'block'; o.width = String(currentPct(img)); }
  if (r.x <= 0 && r.y <= 0 && r.w >= crop.nat.w && r.h >= crop.nat.h) { // whole picture: back to the original
    img.dataset.src = orig;
    img.src = imgUrl(orig, state.path);
    delete img.dataset.orig;
    delete img.dataset.crop;
  } else {
    const ext = (orig.match(/\.(\w+)$/) || [])[1]?.toLowerCase();
    const type = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
    const canvas = document.createElement('canvas');
    canvas.width = r.w;
    canvas.height = r.h;
    canvas.getContext('2d').drawImage(cropImg, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    const blob = await new Promise((ok) => canvas.toBlob(ok, type, 0.92));
    const base = orig.split('/').pop().replace(/\.\w+$/, '');
    const name = `${base}-beskaret.${type === 'image/jpeg' ? 'jpg' : type.split('/')[1]}`;
    let res;
    try {
      res = await fetch('/api/image?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'X-Skriver': '1', 'Content-Type': 'application/octet-stream' }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.statusText);
      res = data;
    } catch (e) { alert('Kunne ikke lagre det beskårne bildet: ' + e.message); return; }
    const src = relFromChapter(res.path);
    img.dataset.src = src;
    img.dataset.orig = orig;
    img.dataset.crop = `${r.x},${r.y},${r.w},${r.h}`;
    img.src = imgUrl(src, state.path);
  }
  setImg(img, o);
  cropper.close();
  img.addEventListener('load', () => { if (selImg === img) positionImageTools(); updatePages(); }, { once: true });
  imageChanged();
};

$('#imageFile').addEventListener('change', (e) => { insertImages(e.target.files); e.target.value = ''; });
page.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
page.addEventListener('drop', (e) => {
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  const r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY);
  if (r && page.contains(r.startContainer)) { imageCaret = r; } else saveCaret();
  insertImages(e.dataTransfer.files);
});

/* ---------------- Markdown while you type ---------------- */
// Typing Markdown on the sheet formats it, like in Word/Notion: "## " → heading 2, "> " → quote,
// "- " / "1. " → list, **fet**, *kursiv*, ~~gjennomstreket~~ when the closing mark is typed,
// "##Tittel" or "* * *" + Enter. Ctrl+Z gives the Markdown characters back.

const nbsp = (s) => s.replace(/ /g, ' ');

// The text from the start of block to the caret, and a helper to delete it
function leadOf(block) {
  const sel = getSelection();
  const r = document.createRange();
  r.selectNodeContents(block);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  return { text: nbsp(r.toString()), range: r };
}
function deleteRange(r) {
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  document.execCommand('delete');
}
function caretAtEnd(block) {
  const sel = getSelection();
  const r = document.createRange();
  r.selectNodeContents(block);
  r.setStart(sel.anchorNode, sel.anchorOffset);
  return !nbsp(r.toString()).trim();
}

function autoformat(ch) {
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return;
  const block = currentBlock();
  if (!block || block.closest('.footnote, pre, .raw')) return;
  if (ch === ' ') {
    if (block.nodeName !== 'P') return;
    const { text, range } = leadOf(block);
    let m;
    if ((m = text.match(/^(#{1,6}) $/))) { deleteRange(range); setBlock('h' + m[1].length); }
    else if (text === '> ') { deleteRange(range); setBlock('blockquote'); }
    else if (/^[-*+] $/.test(text)) { deleteRange(range); exec('insertUnorderedList'); unwrapList(); }
    else if (/^1[.)] $/.test(text)) { deleteRange(range); exec('insertOrderedList'); unwrapList(); }
    return;
  }
  // inline: the closing mark was just typed – look at the text node the caret is in
  const node = sel.anchorNode;
  if (node.nodeType !== 3 || node.parentElement.closest('code, a')) return;
  const before = nbsp(node.data.slice(0, sel.anchorOffset));
  const m = before.match(/(\*\*|__|~~)(?=\S)([^]*?\S)\1$/u)
    || before.match(/(?<![*_\p{L}\p{N}])([*_])(?=[^\s*_])([^*_]*?[^\s*_])\1$/u);
  if (!m) return;
  const tag = m[1] === '~~' ? 's' : m[1].length === 2 ? 'strong' : 'em';
  const r = document.createRange();
  r.setStart(node, m.index);
  r.setEnd(node, sel.anchorOffset);
  sel.removeAllRanges();
  sel.addRange(r);
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  document.execCommand('insertHTML', false, `<${tag}>${esc(m[2])}</${tag}>​`); // zero-width space: keep typing outside the formatting
  markDirty();
}

// After the keystroke has finished. ~ is a dead key on Norwegian keyboards: it can arrive as "~~" in one
// go, or through a composition, so look at the last character and at compositionend too.
page.addEventListener('input', (e) => {
  const last = (e.data || '').slice(-1);
  if (state.mode === 'visual' && e.inputType === 'insertText' && !e.isComposing && /[ *_~]/.test(last)) setTimeout(autoformat, 0, last);
});
page.addEventListener('compositionend', (e) => {
  const last = (e.data || '').slice(-1);
  if (state.mode === 'visual' && /[*_~]/.test(last)) setTimeout(autoformat, 0, last);
});

// Chrome sometimes puts a new list inside the (empty) paragraph it came from: <p><ul>…</ul></p>
function unwrapList() {
  const list = currentBlock()?.closest('ul,ol');
  const p = list?.parentElement;
  if (p && p.nodeName === 'P' && p !== page && ![...p.childNodes].some((c) => c !== list && (c.nodeType === 1 ? c.nodeName !== 'BR' : c.data.trim()))) {
    const sel = getSelection();
    const r = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    p.replaceWith(list);
    if (r) { sel.removeAllRanges(); sel.addRange(r); }
  }
}

// Enter after "##Tittel" (no space) or a scene break line "* * *" / "***" / "---"
page.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.isComposing || state.mode !== 'visual') return;
  const block = currentBlock();
  if (!block || block.nodeName !== 'P' || block.closest('.footnote, blockquote, li') || !getSelection().isCollapsed || !caretAtEnd(block)) return;
  const { text, range } = leadOf(block);
  let m;
  if ((m = text.match(/^(#{1,6})\s*(?=\S)/))) {
    const tn = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
    if (!tn) return;
    e.preventDefault();
    // remove the #'s, make it a heading, then do the Enter
    const r = document.createRange();
    r.setStart(tn, 0);
    r.setEnd(tn, nbsp(tn.data).match(/^\s*#{1,6}\s*/)[0].length);
    deleteRange(r);
    setBlock('h' + m[1].length);
    const back = document.createRange();
    back.selectNodeContents(currentBlock());
    back.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(back);
    document.execCommand('insertParagraph');
  } else if ((m = text.match(/^\s*>\s*(?=\S)/))) {
    // ">Sitat" without a space, then Enter
    const tn = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
    if (!tn || !nbsp(tn.data).startsWith(m[0])) return;
    e.preventDefault();
    const r = document.createRange();
    r.setStart(tn, 0);
    r.setEnd(tn, m[0].length);
    deleteRange(r);
    setBlock('blockquote');
    const back = document.createRange();
    back.selectNodeContents(currentBlock());
    back.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(back);
    document.execCommand('insertParagraph');
    setBlock('p'); // the next line is normal text again
  } else if (/^\s*(?:([-*_])\s*){3,}$/.test(text) && new Set(text.replace(/\s/g, '')).size === 1) {
    e.preventDefault();
    deleteRange(range);
    commands.scenebreak();
  }
});

/* Leaving a quote, and removing locked boxes (code and other raw Markdown, shown as grey boxes) */

const atBlockStart = (block) => getSelection().isCollapsed && !nbsp(leadOf(block).text).length;

// A raw box picked by click or Backspace: shown with a frame, deleted by Backspace/Delete
let picked = null;
function pick(el) {
  picked?.classList.remove('picked');
  picked = el;
  if (el) { el.classList.add('picked'); toast('Trykk Delete eller Backspace for å fjerne boksen (Ctrl+Z angrer)'); }
}
// Removed straight from the page (the browser's own delete would also join the paragraphs around it),
// so Ctrl+Z right after is handled here.
let removedBox = null;
function removePicked() {
  const el = picked;
  pick(null);
  removedBox = { el, parent: el.parentNode, next: el.nextSibling };
  const next = el.nextElementSibling, prev = el.previousElementSibling;
  el.remove();
  // caret to the start of what came after the box, or the end of what came before
  const sel = getSelection();
  if (next || prev) { const c = document.createRange(); c.selectNodeContents(next || prev); c.collapse(!!next); sel.removeAllRanges(); sel.addRange(c); }
  markDirty();
  toast('Boksen er fjernet (Ctrl+Z angrer)');
}
page.addEventListener('input', () => { removedBox = null; });
page.addEventListener('keydown', (e) => {
  if (removedBox && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault();
    const { el, parent, next } = removedBox;
    removedBox = null;
    parent.insertBefore(el, next && next.parentNode === parent ? next : null);
    markDirty();
  }
});

page.addEventListener('click', (e) => {
  const raw = e.target.closest('pre.raw');
  pick(raw && page.contains(raw) ? raw : null);
});

page.addEventListener('keydown', (e) => {
  if (state.mode !== 'visual' || e.ctrlKey || e.altKey || e.isComposing) return;
  if (picked) {
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); removePicked(); return; }
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) pick(null);
  }
  const block = currentBlock();
  if (!block) return;
  const quote = block.closest('blockquote');
  // Enter on an empty quote line: leave the quote
  if (e.key === 'Enter' && !e.shiftKey && quote && !nbsp(block.textContent).trim()) { e.preventDefault(); setBlock('p'); return; }
  if (e.key !== 'Backspace' || !atBlockStart(block)) return;
  // Backspace at the start of a quote line: make it normal text
  if (quote) { e.preventDefault(); setBlock('p'); return; }
  // Backspace at the start of the paragraph after a box: pick the box first
  const prev = block.previousElementSibling;
  if (prev?.matches('pre.raw')) { e.preventDefault(); pick(prev); }
});

// Tidy text that was written before this: turn Markdown characters that were saved as plain text
// (\##Tittel, \*\*fet\*\*, \~\~…\~\~) into formatting, and "##Tittel" into "## Tittel"
function formatMarkdown() {
  if (state.mode !== 'visual' || !state.path) return;
  const md = htmlToMd(page);
  const fixed = md
    .replace(/\\+([#>*_~`+\-.)!\[\]])/g, '$1') // also \\~ from text that was escaped twice
    .replace(/^( {0,3}#{1,6})(?=[^#\s])/gm, '$1 ');
  if (fixed === md) { toast('Fant ingen Markdown-tegn å formatere'); return; }
  if (!confirm('Gjøre Markdown-tegn i kapitlet (##, **, *, ~~, > …) om til formatering?\n\nDette kan ikke angres med Ctrl+Z, men kapitlet kan hentes tilbake fra versjonene.')) return;
  page.innerHTML = mdToHtml(fixed, { dir: state.path });
  renumberFootnotes();
  markDirty();
  updateCounts();
  toast('Markdown formatert');
}

/* ---------------- voice commands ---------------- */
// Windows voice typing just types words into the editor, so commands are recognised in the text itself:
// a command phrase that stands as its own sentence right before the caret (start of the paragraph, or
// after . ! ? : …) is removed and carried out. "Han begynte på et nytt kapittel." is left alone.
// Windows may add a full stop or comma after the phrase, so that is allowed too.

const NUMBERS = { en: 1, ett: 1, én: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, sju: 7, syv: 7, åtte: 8, ni: 9, ti: 10,
  elleve: 11, tolv: 12, tretten: 13, fjorten: 14, femten: 15, seksten: 16, sytten: 17, atten: 18, nitten: 19, tjue: 20, tyve: 20 };
// "Kapittel tre." → "kapittel 3", so spoken titles can be compared with the chapter list
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').map((w) => NUMBERS[w] ?? w).join(' ');

const VOICE = [
  { say: 'Nytt kapittel', re: 'nytt kapitt?el', help: 'lager «Kapittel» + neste nummer og åpner det', run: voiceNewChapter },
  { say: 'Nytt avsnitt', re: 'nytt avsnitt', help: 'nytt avsnitt i samme kapittel', run: voiceNewParagraph },
  { say: 'Ny scene', re: 'ny scene|sceneskift', help: 'setter inn sceneskift (* * *)', run: voiceScene },
  { say: 'Ny overskrift', re: 'ny overskrift', help: 'det du sier etterpå blir en overskrift', run: voiceHeading, visual: true },
  { say: 'Fotnote', re: '(?:ny |sett inn )?fotnote', help: 'fotnote der du står – dikter så teksten til den', run: voiceFootnote, visual: true },
  { say: 'Tilbake til teksten', re: 'tilbake til teksten', help: 'fra fotnoten tilbake dit du var', run: voiceBack, visual: true, accept: () => currentBlock()?.closest('.footnote') },
  { say: 'Slett siste ord', re: 'slett siste ord(?:et)?', help: 'sletter ordet før', run: (c) => voiceDelete(c, 'word') },
  { say: 'Slett siste setning', re: 'slett siste setning(?:en)?', help: 'sletter setningen før', run: (c) => voiceDelete(c, 'sentence') },
  { say: 'Angre', re: 'angre', help: 'angrer det siste (som Ctrl+Z)', run: voiceUndo, keep: true },
  { say: 'Neste kapittel', re: 'neste kapitt?el', help: 'åpner neste kapittel', run: () => voiceGo(+1) },
  { say: 'Forrige kapittel', re: 'forrige kapitt?el', help: 'åpner forrige kapittel', run: () => voiceGo(-1) },
  { say: 'Gå til kapittel 3', re: 'gå til ([^.!?:…]+?)', help: 'åpner kapitlet (eller forord, forside …) med det navnet', run: voiceGoTo, accept: (m) => findDoc(m[2]) },
  { say: 'Lagre versjon', re: 'lagre (?:en )?versjon', help: 'lagrer en versjon av alle endrede kapitler', run: voiceCommit },
  { say: 'Fokusmodus', re: 'fokusmodus(?: på)?|start fokusmodus', help: 'skjuler alt annet enn teksten', run: () => document.body.classList.add('focus') },
  { say: 'Avslutt fokusmodus', re: 'avslutt fokusmodus|fokusmodus av', help: 'viser verktøyene igjen', run: () => document.body.classList.remove('focus') },
  { say: 'Stopp diktering', re: 'stopp? diktering(?:en)?|avslutt diktering(?:en)?', help: 'lukker Windows taleskriving', run: voiceStopDictation },
];
// In a heading (no full stop at the end) a command may also follow a plain space: "Del to nytt avsnitt"
for (const c of VOICE) {
  c.rx = new RegExp(`(^|[.!?:…»"”]\\s*)\\s*(?:${c.re})[\\s.,!?]*$`, 'iu');
  c.loose = new RegExp(`(^|[.!?:…»"”]\\s*|\\s)\\s*(?:${c.re})[\\s.,!?]*$`, 'iu');
}

let voiceTimer = 0;
let composing = false;
function scheduleVoice() { clearTimeout(voiceTimer); voiceTimer = setTimeout(checkVoice, 250); } // let the phrase finish arriving
for (const el of [page, source]) {
  el.addEventListener('compositionstart', () => { composing = true; clearTimeout(voiceTimer); });
  el.addEventListener('compositionend', () => { composing = false; scheduleVoice(); });
  el.addEventListener('input', (e) => { if (prefs.voice && !e.isComposing && /^insert/.test(e.inputType || 'insert')) scheduleVoice(); });
}

// The text from the start of the caret's paragraph up to the caret (footnote numbers left out),
// plus remove(from): delete from character `from` to the caret, as an editing step Ctrl+Z can undo
function textBeforeCaret() {
  if (state.mode === 'source') {
    if (document.activeElement !== source || source.selectionStart !== source.selectionEnd) return null;
    const end = source.selectionStart;
    const start = source.value.lastIndexOf('\n', end - 1) + 1;
    return {
      text: source.value.slice(start, end),
      remove: (from) => { source.setSelectionRange(start + from, end); if (from < end - start) document.execCommand('delete'); },
    };
  }
  const sel = getSelection();
  if (!sel.rangeCount || !sel.isCollapsed || !page.contains(sel.anchorNode)) return null;
  const block = currentBlock();
  if (!block) return null;
  const caret = sel.getRangeAt(0).cloneRange();
  const segs = [];
  let text = '';
  const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    if (n.parentElement.closest('.fnref,.fnlabel')) continue;
    const here = n === caret.startContainer;
    if (!here && caret.comparePoint(n, n.length) > 0) break; // past the caret
    segs.push({ n, at: text.length });
    text += here ? n.data.slice(0, caret.startOffset) : n.data;
    if (here) break;
  }
  return {
    text,
    remove: (from) => {
      if (from >= text.length) return;
      const seg = segs.findLast((s) => s.at <= from);
      const r = document.createRange();
      r.setStart(seg.n, from - seg.at);
      r.setEnd(caret.startContainer, caret.startOffset);
      sel.removeAllRanges();
      sel.addRange(r);
      document.execCommand('delete');
    },
  };
}

// Which command (if any) the text before the caret ends with
function matchVoice(text) {
  const loose = state.mode === 'visual' ? /^H\d$/.test(currentBlock()?.nodeName || '') : text.startsWith('#');
  text = text.replace(/ /g, ' ');
  for (const cmd of VOICE) {
    if (cmd.visual && state.mode !== 'visual') continue;
    const m = text.match(loose ? cmd.loose : cmd.rx);
    if (!m) continue;
    const arg = cmd.accept ? cmd.accept(m) : true;
    if (!arg) continue; // e.g. "Gå til butikken." – no chapter with that name, so it's just text
    return { cmd, m, arg, from: m.index + m[1].replace(/\s+$/, '').length }; // keep the full stop before
  }
  return null;
}

async function checkVoice() {
  if (!prefs.voice || composing || !state.path) return;
  const at = textBeforeCaret();
  if (!at) return;
  const hit = matchVoice(at.text);
  if (!hit) return;
  if (!hit.cmd.keep) at.remove(hit.from);
  const rest = at.text.slice(0, hit.from);
  markDirty();
  toast('🎤 ' + hit.cmd.say.replace(/ 3$/, ''));
  try { await hit.cmd.run({ ...hit, rest, empty: !rest.trim() }); } catch (e) { toast('Kunne ikke: ' + e.message, true); }
}

function voiceNewParagraph({ empty }) {
  if (empty) return; // already standing in a fresh paragraph
  if (state.mode === 'source') document.execCommand('insertText', false, '\n\n');
  else document.execCommand('insertParagraph');
  markDirty();
}

function voiceScene({ empty }) {
  if (state.mode === 'source') document.execCommand('insertText', false, (empty ? '' : '\n\n') + '* * *\n\n');
  else {
    if (!empty) document.execCommand('insertParagraph');
    document.execCommand('insertHTML', false, '<hr data-md="* * *"><p><br></p>');
  }
  markDirty();
}

function voiceHeading({ empty }) {
  if (!empty) document.execCommand('insertParagraph');
  setBlock('h2');
  toast('🎤 Ny overskrift – si «Nytt avsnitt» når den er ferdig');
}

function voiceFootnote() {
  insertFootnote();
  toast('🎤 Fotnote – dikter teksten, si «Tilbake til teksten» etterpå');
}

function voiceBack() {
  const def = currentBlock()?.closest('.footnote');
  const ref = def && [...page.querySelectorAll('sup.fnref')].find((s) => s.dataset.fn === def.dataset.fn);
  if (!ref) return;
  const r = document.createRange();
  r.setStartAfter(ref);
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  flash(ref.parentElement);
}

// Delete the last word or sentence before the caret. Said at the start of an empty paragraph,
// the empty paragraph goes first and it works on the end of the one before.
function voiceDelete(_, what) {
  let at = textBeforeCaret();
  for (let i = 0; at && !at.text.trim() && i < 3; i++) {
    if (state.mode === 'source' ? source.selectionStart === 0 : !currentBlock()?.previousElementSibling) return;
    document.execCommand('delete');
    at = textBeforeCaret();
  }
  if (!at || !at.text.trim()) return;
  const t = at.text.replace(/\s+$/, '');
  let from;
  if (what === 'word') from = t.search(/\s*\S+$/);
  else {
    // the last sentence starts after the previous . ! ? … (with closing quotes), or at the start of the paragraph
    const ends = [...t.slice(0, -1).matchAll(/[.!?…]["»”']?\s+/g)];
    from = ends.length ? ends.at(-1).index : 0;
    if (from) from += ends.at(-1)[0].replace(/\s+$/, '').length; // keep that full stop, drop the space after it
  }
  at.remove(from);
  markDirty();
}

// "Angre" is typed as text first. Undo once takes the word away again; if it did, undo once more for
// what the writer meant. If the word is still there, it was merged with earlier text – just remove it.
function voiceUndo() {
  document.execCommand('undo');
  const at = textBeforeCaret();
  const still = at && matchVoice(at.text);
  if (still?.cmd.run === voiceUndo) { at.remove(still.from); toast('Kunne ikke angre – prøv Ctrl+Z', true); return; }
  document.execCommand('undo');
  markDirty();
}

// Open a document and put the caret at the end of it, ready for more dictation
async function openForDictation(path) {
  await openFile(path);
  if (state.mode === 'source') {
    source.focus();
    source.selectionStart = source.selectionEnd = source.value.length;
  } else {
    page.focus();
    let last = page.lastElementChild;
    if (!last || /^H\d$/.test(last.nodeName)) { last = document.createElement('p'); last.innerHTML = '<br>'; page.append(last); }
    const r = document.createRange();
    r.selectNodeContents(last);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    last.scrollIntoView({ block: 'center' });
  }
  const f = allDocs().find((x) => x.path === path);
  return f ? f.title : path;
}

async function voiceNewChapter() {
  await save();
  const path = await createChapter();
  toast('🎤 Nytt kapittel: ' + await openForDictation(path));
}

const readingOrder = () => allDocs().filter((f) => !f.special);

function findDoc(spoken) {
  const said = norm(spoken);
  if (!said) return null;
  // "forordet", "forsiden" → also try without the definite ending
  for (const want of new Set([said, said.replace(/(?:et|en|a)$/, ''), said.replace(/n$/, '')])) {
    const d = readingOrder().find((x) => norm(x.title) === want)
      || readingOrder().find((x) => norm(x.title).startsWith(want + ' ')); // "kapittel 1" → "Kapittel 1: Mørket"
    if (d) return d;
  }
  return null;
}

async function voiceGoTo({ arg }) {
  if (state.dirty) await save();
  toast('🎤 ' + await openForDictation(arg.path));
}

async function voiceGo(dir) {
  const docs = readingOrder();
  const d = docs[docs.findIndex((x) => x.path === state.path) + dir];
  if (!d) { toast(dir > 0 ? 'Dette er siste kapittel' : 'Dette er første side'); return; }
  await voiceGoTo({ arg: d });
}

async function voiceCommit() {
  // committing moves focus to the version panel – put the caret back afterwards so dictation can go on
  const el = document.activeElement, sel = getSelection();
  const caret = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  try { await commitAll(); } finally {
    el?.focus();
    if (caret && el === page) { sel.removeAllRanges(); sel.addRange(caret); }
  }
}

async function commitAll() {
  await save();
  await refreshGit();
  let any = false;
  for (const i of document.querySelectorAll('#changes input')) { i.checked = i.value.startsWith(state.srcPrefix); any ||= i.checked; }
  if (!any) { toast('🎤 Ingen endringer å lagre som versjon'); return; }
  await $('#commitBtn').onclick();
  toast('🎤 Versjon lagret');
}

async function voiceStopDictation() {
  await api('/api/dictate', { method: 'POST' }); // Windows + H again closes voice typing
}

let toastTimer = 0;
function toast(text, bad = false) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.toggle('bad', bad);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}

function applyVoicePref() {
  const b = $('#voiceBtn');
  b.setAttribute('aria-pressed', !!prefs.voice);
  b.textContent = prefs.voice ? 'Kommandoer på' : 'Kommandoer av';
}
$('#voiceBtn').title = 'Talekommandoer – si dem som en egen setning mens du dikterer:\n'
  + VOICE.map((c) => `«${c.say}» – ${c.help}`).join('\n') + '\nCtrl+Z angrer. Klikk for å slå av/på.';
$('#voiceBtn').onclick = () => { prefs.voice = !prefs.voice; savePrefs(); applyVoicePref(); };
applyVoicePref();

$('#ribbon').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // keep the caret
$('#ribbon').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-cmd]');
  if (b) commands[b.dataset.cmd]();
});
$('#blockStyle').onchange = (e) => setBlock(e.target.value);

function updateToolbar() {
  if (state.mode !== 'visual') return;
  for (const [btn, c] of [['bold', 'bold'], ['italic', 'italic'], ['strikeThrough', 'strikeThrough'],
    ['insertUnorderedList', 'insertUnorderedList'], ['insertOrderedList', 'insertOrderedList'], ['center', 'justifyCenter']]) {
    let on = false;
    try { on = document.queryCommandState(c); } catch {}
    $(`button[data-cmd="${btn}"]`).setAttribute('aria-pressed', on);
  }
  const blk = currentBlock();
  if (!blk) return;
  const quote = blk.closest('blockquote');
  const tag = quote ? 'blockquote' : blk.nodeName.toLowerCase();
  $('#blockStyle').value = /^h[1-4]$|^blockquote$/.test(tag) ? tag : 'p';
}
document.addEventListener('selectionchange', () => { if (page.contains(getSelection().anchorNode)) { updateToolbar(); schedulePages(); } });

function toggleSource() {
  if (!state.path) return;
  if (state.mode === 'visual') {
    source.value = htmlToMd(page);
    state.mode = 'source';
    page.hidden = true; source.hidden = false;
    source.focus();
  } else {
    page.innerHTML = mdToHtml(source.value, { dir: state.path });
    renumberFootnotes();
    state.mode = 'visual';
    source.hidden = true; page.hidden = false;
    page.focus();
  }
  $('#sourceBtn').setAttribute('aria-pressed', state.mode === 'source');
  $('#modeInfo').textContent = state.mode === 'source' ? 'Markdown-kilde' : 'Utskriftsoppsett';
  for (const el of document.querySelectorAll('#ribbon button[data-cmd]:not([data-cmd=save]):not([data-cmd=source]):not([data-cmd=focus]):not([data-cmd=dictate]), #blockStyle')) el.disabled = state.mode === 'source';
  updateCounts();
}

// Keyboard shortcuts (Word-style)
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); commands.save(); return; }
  if (e.key === 'F11') { e.preventDefault(); commands.focus(); return; }
  if (e.key === 'Escape' && document.body.classList.contains('focus')) { document.body.classList.remove('focus'); return; }
  if (state.mode !== 'visual' || !page.contains(document.activeElement)) return;
  if (mod && e.altKey && /^[0-4]$/.test(e.key)) { e.preventDefault(); setBlock(e.key === '0' ? 'p' : 'h' + e.key); return; }
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); commands.link(); return; }
  if (mod && !e.altKey && e.key.toLowerCase() === 'e') { e.preventDefault(); commands.center(); return; }
  if (mod && e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); insertFootnote(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); exec('redo'); return; }
  if (mod && e.key.toLowerCase() === 'u') { e.preventDefault(); return; } // no underline in Markdown
});

// Paste: keep bold/italic/headings (e.g. from Word), drop everything else
page.addEventListener('paste', (e) => {
  e.preventDefault();
  const imgs = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
  if (imgs.length && !e.clipboardData.getData('text/plain')) { saveCaret(); insertImages(imgs); return; }
  const html = e.clipboardData.getData('text/html');
  let md;
  if (html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('style,script,meta,title,link').forEach((x) => x.remove());
    md = htmlToMd(doc.body);
  } else {
    md = e.clipboardData.getData('text/plain');
  }
  let out = mdToHtml(md, { dir: state.path });
  const single = out.match(/^<p>((?:(?!<p>)[\s\S])*)<\/p>$/);
  if (single) out = single[1];
  if (out) document.execCommand('insertHTML', false, out);
});

/* ---------------- git ---------------- */

const STATUS = { M: 'Endret', A: 'Ny', D: 'Slettet', R: 'Omdøpt', '??': 'Ny', AM: 'Ny', MM: 'Endret', U: 'Konflikt' };
let gitTimer = 0;
function refreshGitSoon() { clearTimeout(gitTimer); gitTimer = setTimeout(refreshGit, 400); }

async function refreshGit() {
  let s;
  try { s = await api('/api/git/status'); } catch (e) { return gitFailed(e.message); }
  if (s.error) { $('#branch').textContent = 'ingen git'; return gitFailed(s.error); }
  state.git = s;
  state.srcPrefix = s.srcPrefix;
  $('#branch').textContent = s.branch;
  showGitStatus();
  const prevChecked = new Map([...document.querySelectorAll('#changes input')].map((i) => [i.value, i.checked]));
  const ul = $('#changes');
  ul.innerHTML = '';
  if (!s.files.length) ul.innerHTML = '<li class="none">Alt er lagret som versjon ✓</li>';
  for (const f of s.files) {
    const li = document.createElement('li');
    const checked = prevChecked.has(f.path) ? prevChecked.get(f.path) : f.path.startsWith(s.srcPrefix);
    const name = f.path.startsWith(s.srcPrefix) ? (allDocs().find((x) => s.srcPrefix + x.path === f.path)?.title || f.path) : f.path;
    li.innerHTML = `<label title="${f.path}"><input type="checkbox" value="${f.path.replace(/"/g, '&quot;')}" ${checked ? 'checked' : ''}><span class="code">${STATUS[f.code] || STATUS[f.code[0]] || f.code}</span><span></span></label>`;
    li.querySelector('span:last-child').textContent = name;
    ul.append(li);
  }
  $('#changeCount').textContent = s.files.length;
  updateCommitBtn();
  renderFiles();
}

function updateCommitBtn() { $('#commitBtn').disabled = !document.querySelector('#changes input:checked'); }
$('#changes').addEventListener('change', updateCommitBtn);

/* Sync status: a green check or a red cross; the "i" button shows the git text behind it. */
// Last result of pull/push: { ok, text }. ok === null means it is running.
const lastOp = { sync: null };

function setStatus(which, ok, text) {
  const st = $('#' + which + 'St');
  st.className = 'st ' + (ok === null ? 'busy' : ok ? 'ok' : 'bad');
  st.textContent = ok === null ? '…' : ok ? '✓' : '✗';
  st.title = text.split('\n')[0];
  const info = $('#' + which + 'Info');
  info.textContent = text;
  info.className = 'gitmsg ' + (ok === false ? 'bad' : '');
  info.hidden = !$(`button.info[data-info="${which}Info"]`).matches('[aria-expanded="true"]');
}

function showGitStatus() {
  const s = state.git;
  if (!s) return;
  const y = lastOp.sync;
  const remote = !s.upstream ? 'Ikke koblet til GitHub ennå. «Send» kobler grenen til origin.'
    : s.ahead || s.behind ? [s.ahead && `${s.ahead} versjon${s.ahead === 1 ? '' : 'er'} å sende.`, s.behind && `${s.behind} versjon${s.behind === 1 ? '' : 'er'} å hente.`].filter(Boolean).join(' ')
    : 'Oppdatert med GitHub.';
  if (y?.ok === null) return setStatus('sync', null, y.text);
  setStatus('sync', y?.ok === false ? false : !!s.upstream && !s.ahead && !s.behind, [y?.text, remote].filter(Boolean).join('\n\n'));
}

function gitFailed(text) { setStatus('sync', false, text); }

for (const b of document.querySelectorAll('button.info')) {
  b.setAttribute('aria-expanded', 'false');
  b.onclick = () => {
    const open = b.getAttribute('aria-expanded') !== 'true';
    b.setAttribute('aria-expanded', String(open));
    $('#' + b.dataset.info).hidden = !open;
  };
}

$('#commitBtn').onclick = async () => {
  await save();
  const paths = [...document.querySelectorAll('#changes input:checked')].map((i) => i.value);
  if (!paths.length) return;
  const titles = paths.map((p) => allDocs().find((x) => state.srcPrefix + x.path === p)?.title || p.split('/').pop());
  const message = $('#commitMsg').value.trim() || `Skrev i ${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` og ${titles.length - 3} til` : ''}`;
  $('#commitBtn').disabled = true;
  try {
    await api('/api/git/commit', { method: 'POST', body: JSON.stringify({ message, paths }) });
    $('#commitMsg').value = '';
  } catch (e) { alert('Kunne ikke lagre versjon: ' + e.message); }
  await refreshGit();
  loadHistory();
};

async function sync(kind) {
  await save();
  const btn = kind === 'pull' ? $('#pullBtn') : $('#pushBtn');
  btn.disabled = true;
  lastOp.sync = { ok: null, text: kind === 'pull' ? 'Henter…' : 'Sender…' };
  showGitStatus();
  try {
    const r = await api('/api/git/' + kind, { method: 'POST' });
    lastOp.sync = { ok: true, text: (kind === 'pull' ? 'Hentet. ' : 'Sendt. ') + (r.output || '') };
    if (kind === 'pull') { await loadFiles(); if (state.path && !state.dirty) await openFile(state.path, { keepScroll: true }); }
  } catch (e) {
    lastOp.sync = { ok: false, text: e.message };
  }
  btn.disabled = false;
  refreshGit();
}
$('#pullBtn').onclick = () => sync('pull');
$('#pushBtn').onclick = () => sync('push');

async function loadHistory() {
  const ul = $('#history');
  if (!state.path) { ul.innerHTML = ''; return; }
  let entries = [];
  try { entries = (await api('/api/git/log?path=' + encodeURIComponent(state.path))).entries; } catch {}
  ul.innerHTML = entries.length ? '' : '<li class="none">Ingen versjoner ennå.</li>';
  for (const e of entries) {
    const li = document.createElement('li');
    const when = new Date(e.date).toLocaleString('nb-NO', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    li.innerHTML = '<div class="msg"></div><div class="when"></div>';
    li.firstChild.textContent = e.subject;
    li.lastChild.textContent = `${when} · ${e.author}`;
    li.onclick = () => openVersion(e, when);
    ul.append(li);
  }
}

/* ---------------- version viewer ---------------- */

const viewer = $('#viewer');
let viewing = null;

async function openVersion(entry, when) {
  await save();
  viewing = { entry, content: null };
  $('#viewerTitle').textContent = `${entry.subject} – ${when}`;
  try { viewing.content = (await api(`/api/git/show?rev=${entry.hash}&path=${encodeURIComponent(state.path)}`)).content; }
  catch (e) { viewing.content = null; }
  showTab('version');
  viewer.showModal();
}

async function showTab(tab) {
  for (const b of viewer.querySelectorAll('.tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  const body = $('#viewerBody');
  if (tab === 'version') {
    body.innerHTML = viewing.content == null ? '<p><em>Kapittelet fantes ikke under dette navnet i denne versjonen.</em></p>' : mdToHtml(viewing.content, { dir: state.path });
    return;
  }
  body.innerHTML = '<p><em>Laster…</em></p>';
  try {
    const { diff } = await api(`/api/git/diff?rev=${viewing.entry.hash}&path=${encodeURIComponent(state.path)}`);
    body.innerHTML = '';
    body.append(renderWordDiff(diff));
  } catch (e) { body.textContent = e.message; }
}

function renderWordDiff(text) {
  const box = document.createElement('div');
  box.className = 'diff';
  const lines = text.split('\n');
  let started = false;
  for (const l of lines) {
    if (l.startsWith('@@')) {
      started = true;
      const h = document.createElement('span'); h.className = 'hunk'; h.textContent = '· · ·'; box.append(h);
      continue;
    }
    if (!started) continue;
    const t = l.slice(1);
    if (l[0] === '~') box.append('\n');
    else if (l[0] === '+') { const e = document.createElement('ins'); e.textContent = t; box.append(e); }
    else if (l[0] === '-') { const e = document.createElement('del'); e.textContent = t; box.append(e); }
    else if (l[0] === ' ') box.append(t);
  }
  if (!started) box.textContent = 'Ingen forskjeller – kapittelet er likt denne versjonen.';
  return box;
}

viewer.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
$('#closeViewer').onclick = () => viewer.close();
$('#restoreBtn').onclick = () => {
  if (viewing?.content == null) return;
  if (!confirm('Erstatte teksten i kapittelet med denne versjonen? (Nåværende tekst finnes fortsatt i historikken hvis den er lagret som versjon.)')) return;
  setContent(viewing.content);
  viewer.close();
  markDirty();
};

/* ---------------- book reader ---------------- */
// The whole book as a reader sees it: cover + the chapters in SUMMARY.md, Markdown fully formatted.

const reader = $('#reader');

async function showBook() {
  if (state.dirty) await save();
  const docs = bookDocs();
  const texts = await Promise.all(docs.map(async (d) => {
    if (d.path === state.path) return currentMd().replace(/\r\n/g, '\n');
    try { return (await api('/api/file?path=' + encodeURIComponent(d.path))).content.replace(/\r\n/g, '\n'); } catch { return ''; }
  }));
  const body = $('#readerBody');
  body.innerHTML = '';
  $('#readerToc').innerHTML = '';
  docs.forEach((d, i) => {
    const sheet = document.createElement('article');
    sheet.className = 'sheet' + (d.path === state.cover?.path ? ' cover' : '');
    sheet.lang = 'nb';
    sheet.id = 'read-' + i;
    sheet.innerHTML = mdToHtml(texts[i], { dir: d.path });
    for (const el of sheet.querySelectorAll('[contenteditable]')) el.removeAttribute('contenteditable');
    renumberFootnotes(sheet);
    const edit = document.createElement('button');
    edit.className = 'edit';
    edit.textContent = '✎ Rediger';
    edit.title = 'Åpne «' + d.title + '» i redigereren';
    edit.onclick = () => { reader.close(); openFile(d.path); };
    sheet.prepend(edit);
    body.append(sheet);
    $('#readerToc').add(new Option(d.title, sheet.id));
  });
  const words = texts.join(' ').replace(/\[\^[^\]]*\]:?|[#*_>`]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu)?.length || 0;
  $('#readerInfo').textContent = `${docs.length} deler · ${words.toLocaleString('nb-NO')} ord`;
  $('#readerTitle').textContent = $('#bookTitle').textContent;
  reader.showModal();
  // start where you are writing
  const at = docs.findIndex((d) => d.path === state.path);
  const target = at >= 0 ? $('#read-' + at) : body.firstElementChild;
  if (target) { body.scrollTop = target.offsetTop - 28; $('#readerToc').value = target.id; }
}

$('#showBook').onclick = showBook;
$('#closeReader').onclick = () => reader.close();
$('#readerToc').onchange = (e) => { const el = $('#' + e.target.value); $('#readerBody').scrollTop = el.offsetTop - 28; };
$('#readerBody').addEventListener('scroll', () => {
  const body = $('#readerBody');
  const y = body.scrollTop + body.clientHeight / 3;
  const cur = [...body.children].filter((s) => s.offsetTop <= y).pop();
  if (cur) $('#readerToc').value = cur.id;
});

/* ---------------- start ---------------- */

new EventSource('/api/events'); // keeps the server alive while this window is open

(async () => {
  const info = await api('/api/info');
  $('#bookTitle').textContent = info.title;
  await loadFiles();
  await refreshGit();
  const last = (() => { try { return localStorage.getItem('skriver.last'); } catch { return null; } })();
  const first = allDocs().find((f) => f.path === last) || state.files.find((f) => !f.special);
  if (first) openFile(first.path);
})().catch((e) => { $('#empty').textContent = 'Kunne ikke starte: ' + e.message; });

window.addEventListener('focus', () => refreshGitSoon());
