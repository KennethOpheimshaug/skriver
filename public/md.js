// Markdown <-> editor HTML. A deliberately small subset: what a novel needs.
// Anything unsupported (tables, HTML, footnote definitions, code) is kept as a locked
// "raw" block so it survives untouched – it can be edited in source view.

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const blank = (l) => /^\s*$/.test(l);
const indentOf = (l) => l.match(/^ */)[0].length;

const RE = {
  fence: /^ {0,3}(`{3,}|~{3,})/,
  heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  quote: /^ {0,3}>/,
  list: /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)/,
  raw: /^(?: {0,3}<(?!img\b[^>]*\bdata-wrap=)[A-Za-z!\/?]| {0,3}\||\[[^\]]+\]:\s| {4}|\t|\{\{#)/,
  footdef: /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?(.*)$/,
  centerOpen: /^ {0,3}<div\s+(?:align="center"|style="\s*text-align:\s*center;?\s*")\s*>\s*$/i,
  divOpen: /^ {0,3}<div[\s>]/i,
  divClose: /^ {0,3}<\/div>\s*$/i,
};
// Centered text is stored as  <div style="text-align: center">  + blank line + Markdown + blank line + </div>,
// which mdBook renders with the Markdown inside intact.
export const CENTER_OPEN = '<div style="text-align: center">';

const fnRef = (label) => `<sup class="fnref" contenteditable="false" data-fn="${esc(label)}">${esc(label)}</sup>`;
const centerize = (html) => html.replace(/^<(\w+)/, '<$1 style="text-align: center"');
const startsBlock = (l) => RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) || RE.quote.test(l) || RE.list.test(l);

const rawBlock = (text) => `<pre class="raw" contenteditable="false" title="Kode / Markdown som vises urørt. Klikk og trykk Delete for å fjerne – innholdet redigeres under «Kilde»." data-md="${esc(text)}">${esc(text)}</pre>`;
const rawInline = (text) => `<span class="raw" contenteditable="false" data-md="${esc(text)}">${esc(text)}</span>`;

export function mdToHtml(md, opts = {}) {
  return parseBlocks(md, opts).join('');
}

function parseBlocks(md, opts) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const n = lines.length;
  const out = [];
  let i = 0;

  while (i < n) {
    const line = lines[i];
    let m;
    if (blank(line)) { i++; continue; }

    if (RE.centerOpen.test(line)) {
      let depth = 1, j = i + 1;
      for (; j < n; j++) {
        if (RE.divClose.test(lines[j]) && --depth === 0) break;
        if (RE.divOpen.test(lines[j])) depth++;
      }
      if (j < n) {
        out.push(...parseBlocks(lines.slice(i + 1, j).join('\n'), opts).map(centerize));
        i = j + 1;
        continue;
      }
    }
    if ((m = line.match(RE.footdef))) {
      const start = i;
      const buf = [m[2]];
      i++;
      while (i < n && !blank(lines[i]) && !RE.footdef.test(lines[i]) && !startsBlock(lines[i].trim())) buf.push(lines[i++].trim());
      let k = i; while (k < n && blank(lines[k])) k++;
      if (k < n && k > i && indentOf(lines[k]) >= 4) {
        // multi-paragraph footnote: keep it untouched
        while (k < n && (blank(lines[k]) || indentOf(lines[k]) >= 4)) k++;
        out.push(rawBlock(lines.slice(start, k).join('\n').replace(/\s+$/, '')));
        i = k;
        continue;
      }
      out.push(`<div class="footnote" data-fn="${esc(m[1])}"><span class="fnlabel" contenteditable="false">${esc(m[1])}</span> ${inline(buf.join(' '), opts)}</div>`);
      continue;
    }

    if ((m = line.match(RE.fence))) {
      const fence = m[1];
      const buf = [line];
      i++;
      while (i < n) {
        buf.push(lines[i]);
        if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(lines[i++])) break;
      }
      out.push(rawBlock(buf.join('\n')));
      continue;
    }
    if ((m = line.match(RE.heading))) {
      const lvl = m[1].length;
      out.push(`<h${lvl}>${inline(m[2] || '', opts)}</h${lvl}>`);
      i++; continue;
    }
    if (RE.hr.test(line)) {
      out.push(`<hr data-md="${esc(line.trim())}">`);
      i++; continue;
    }
    if (RE.quote.test(line)) {
      const buf = [];
      while (i < n && RE.quote.test(lines[i])) buf.push(lines[i++].replace(/^ {0,3}> ?/, ''));
      out.push(`<blockquote>${mdToHtml(buf.join('\n'), opts)}</blockquote>`);
      continue;
    }
    if (RE.list.test(line)) {
      const r = parseList(lines, i, opts);
      out.push(r.html);
      i = r.next;
      continue;
    }
    if (RE.raw.test(line)) {
      const buf = [];
      while (i < n && !blank(lines[i])) buf.push(lines[i++]);
      out.push(rawBlock(buf.join('\n')));
      continue;
    }

    // Paragraph (with setext headings)
    const buf = [line];
    i++;
    let setext = 0;
    while (i < n && !blank(lines[i])) {
      if (/^ {0,3}=+\s*$/.test(lines[i])) { setext = 1; i++; break; }
      if (/^ {0,3}-+\s*$/.test(lines[i])) { setext = 2; i++; break; }
      if (startsBlock(lines[i])) break;
      buf.push(lines[i++]);
    }
    const text = buf.map((l, k) => {
      if (k === buf.length - 1) return l.trim();
      if (/\\$/.test(l)) return l.trim().slice(0, -1) + '\n';
      if (/ {2,}$/.test(l)) return l.trim() + '\n';
      return l.trim() + ' ';
    }).join('');
    const html = inline(text, opts).replace(/\n/g, '<br>');
    out.push(setext ? `<h${setext}>${html}</h${setext}>` : `<p>${html}</p>`);
  }
  return out;
}

function parseList(lines, i, opts) {
  const n = lines.length;
  const first = lines[i].match(RE.list);
  const ordered = /\d/.test(first[2]);
  const start = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let loose = false;

  while (i < n) {
    const m = lines[i].match(RE.list);
    if (!m || /\d/.test(m[2]) !== ordered) break;
    const contentCol = m[1].length + m[2].length + Math.min(m[3].length || 1, 4);
    const body = [lines[i].slice(m[0].length)];
    i++;
    while (i < n) {
      const l = lines[i];
      if (blank(l)) {
        let k = i; while (k < n && blank(lines[k])) k++;
        if (k < n && indentOf(lines[k]) >= contentCol) { for (; i < k; i++) body.push(''); continue; }
        break;
      }
      if (indentOf(l) >= contentCol) { body.push(l.slice(contentCol)); i++; continue; }
      if (startsBlock(l)) break;
      body.push(l.trim()); i++; // lazy continuation
    }
    if (body.some(blank)) loose = true;
    items.push(body.join('\n'));
    let k = i; while (k < n && blank(lines[k])) k++;
    const next = k < n && lines[k].match(RE.list);
    if (next && /\d/.test(next[2]) === ordered) { if (k > i) loose = true; i = k; } else break;
  }

  const lis = items.map((b) => {
    let h = mdToHtml(b, opts);
    if (!loose) h = h.replace(/^<p>([\s\S]*?)<\/p>/, '$1');
    return `<li>${h}</li>`;
  }).join('');
  const tag = ordered ? 'ol' : 'ul';
  return { html: `<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${lis}</${tag}>`, next: i };
}

export function inline(s, opts = {}) {
  const slots = [];
  const keep = (html) => `\u0000${slots.push(html) - 1}\u0000`;

  s = s.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, t, c) => keep(`<code>${esc(/^ .* $/.test(c) ? c.slice(1, -1) : c)}</code>`));
  s = s.replace(/\\([!-\/:-@\[-`{-~])/g, (_, c) => keep(esc(c)));
  s = s.replace(/\[\^([^\]\s]+)\]/g, (_, label) => keep(fnRef(label)));
  s = s.replace(/<img\b[^<>]*>/gi, (m) => keep(imgFromTag(m, opts) || rawInline(m)));
  s = s.replace(/<\/?[A-Za-z][^<>]*>|<!--[\s\S]*?-->/g, (m) => keep(rawInline(m)));
  s = s.replace(/!\[([^\]]*)\]\(<?([^)\s>]+)>?(?:\s+"([^"]*)")?\)/g, (_, alt, src, title) =>
    keep(`<img src="${esc(resolveSrc(src, opts))}" data-src="${esc(src)}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ''}>`));
  s = s.replace(/\[([^\]]+)\]\(<?([^)\s>]*)>?(?:\s+"([^"]*)")?\)/g, (_, text, href, title) =>
    keep(`<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}>`) + text + keep('</a>'));

  s = esc(s);
  const W = '[\\p{L}\\p{N}]';
  s = s.replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
  s = s.replace(new RegExp(`(?<!${W})__(?=\\S)([\\s\\S]*?\\S)__(?!${W})`, 'gu'), '<strong>$1</strong>');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>');
  s = s.replace(/\*(?=[^\s*])([\s\S]*?[^\s*])\*/g, '<em>$1</em>');
  s = s.replace(new RegExp(`(?<!${W})_(?=[^\\s_])([\\s\\S]*?[^\\s_])_(?!${W})`, 'gu'), '<em>$1</em>');

  return s.replace(/\u0000(\d+)\u0000/g, (_, k) => slots[k]);
}

/* ---------------- formatted images ----------------
   A plain image is ![tekst](bilder/x.jpg). Once it has been resized, cropped or wrapped it is written as
   <img src="bilder/x.jpg" alt="tekst" data-wrap="left" data-width="40" style="float: left; width: 40%; …">
   The data-* attributes are what the editor reads back; style is what makes mdBook show it the same way.
   data-wrap: block (text above and below) | left | right (text flows around).  data-width: % of the text width.
   data-align (block only): left | center | right.  data-orig + data-crop: the uncropped file and the crop (x,y,w,h in px). */
const IMG_ATTRS = new Set(['src', 'alt', 'title', 'style', 'data-wrap', 'data-width', 'data-align', 'data-orig', 'data-crop']);
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function imageStyle({ wrap, width, align }) {
  const w = width ? `width: ${width}%; ` : '';
  if (wrap === 'left') return `float: left; ${w}margin: 0.3em 1.2em 0.6em 0;`;
  if (wrap === 'right') return `float: right; ${w}margin: 0.3em 0 0.6em 1.2em;`;
  const m = align === 'left' ? '0.6em auto 0.6em 0' : align === 'right' ? '0.6em 0 0.6em auto' : '0.6em auto';
  return `display: block; ${w}margin: ${m};`;
}

// <img …> written by the editor -> editor image. Anything else (hand-written HTML) stays a locked raw tag.
function imgFromTag(tag, opts) {
  const a = {};
  tag.replace(/([\w-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { a[k.toLowerCase()] = unesc(v); });
  if (!a['data-wrap'] || !a.src || Object.keys(a).some((k) => !IMG_ATTRS.has(k))) return null;
  return imgHtml({ src: a.src, alt: a.alt, title: a.title, wrap: a['data-wrap'], width: a['data-width'], align: a['data-align'], orig: a['data-orig'], crop: a['data-crop'] }, opts);
}

export function imgHtml(o, opts = {}) {
  const at = (k, v) => (v ? ` ${k}="${esc(String(v))}"` : '');
  return `<img src="${esc(resolveSrc(o.src, opts))}" data-src="${esc(o.src)}" alt="${esc(o.alt || '')}"${at('title', o.title)}`
    + `${at('data-wrap', o.wrap)}${at('data-width', o.width)}${at('data-align', o.wrap === 'block' ? o.align : '')}`
    + `${at('data-orig', o.orig)}${at('data-crop', o.crop)}${o.wrap ? at('style', imageStyle(o)) : ''}>`;
}

// Editor image -> Markdown
function imgMd(n) {
  const src = n.getAttribute('data-src') || n.getAttribute('src') || '';
  const alt = n.getAttribute('alt') || '';
  const d = n.dataset;
  if (!d.wrap) return `![${escText(alt)}](${src})`;
  const at = (k, v) => (v ? ` ${k}="${esc(String(v))}"` : '');
  const o = { wrap: d.wrap, width: d.width, align: d.wrap === 'block' ? d.align : '' };
  return `<img src="${esc(src)}" alt="${esc(alt)}"${at('title', n.getAttribute('title'))} data-wrap="${esc(o.wrap)}"`
    + `${at('data-width', o.width)}${at('data-align', o.align)}${at('data-orig', d.orig)}${at('data-crop', d.crop)}`
    + ` style="${imageStyle(o)}">`;
}

export const imgUrl = (src, dir) => resolveSrc(src, { dir });

function resolveSrc(src, opts) {
  if (/^(?:[a-z]+:|\/|#)/i.test(src)) return src;
  const dir = (opts.dir || '').replace(/[^/]+$/, '');
  return '/book/' + dir + src;
}

/* ---------------- HTML -> Markdown ---------------- */

const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'HR', 'PRE',
  'TABLE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGURE', 'MAIN', 'ASIDE', 'NAV']);
const isBlock = (n) => n.nodeType === 1 && BLOCK.has(n.nodeName);
const isRaw = (n) => n.nodeType === 1 && n.classList && n.classList.contains('raw') && n.hasAttribute('data-md');

export function htmlToMd(root) {
  const clone = root.cloneNode(true);
  mergeAdjacent(clone);
  return (blocks(clone.childNodes).join('\n\n').replace(/\n{3,}/g, '\n\n').trim()) + '\n';
}

// <b>a</b><b>b</b> -> <b>ab</b>, so we never write "**a****b**"
function mergeAdjacent(el) {
  const key = (n) => n.nodeType === 1 && ({ B: 'b', STRONG: 'b', I: 'i', EM: 'i', S: 's', DEL: 's', STRIKE: 's' })[n.nodeName];
  for (let c = el.firstChild; c; c = c.nextSibling) {
    while (key(c) && c.nextSibling && key(c.nextSibling) === key(c)) {
      const nx = c.nextSibling;
      while (nx.firstChild) c.appendChild(nx.firstChild);
      nx.remove();
    }
    if (c.nodeType === 1) mergeAdjacent(c);
  }
}

const isCentered = (n) => n.nodeType === 1 && ((n.style && n.style.textAlign === 'center') || n.getAttribute('align') === 'center');

function blocks(nodes) {
  const out = [];
  let buf = [];
  let center = []; // consecutive centered blocks share one <div>
  const flushCenter = () => {
    if (center.length) out.push(`${CENTER_OPEN}\n\n${center.join('\n\n')}\n\n</div>`);
    center = [];
  };
  const push = (s, centered) => {
    if (!s || !s.trim()) return;
    if (centered) center.push(s);
    else { flushCenter(); out.push(s); }
  };
  const flush = () => {
    if (!buf.length) return;
    push(paragraph(buf), false);
    buf = [];
  };
  for (const n of nodes) {
    if (isBlock(n) && !isRaw(n)) { flush(); push(block(n), isCentered(n)); }
    else if (isRaw(n) && n.nodeName === 'PRE') { flush(); push(n.getAttribute('data-md'), isCentered(n)); }
    else buf.push(n);
  }
  flush();
  flushCenter();
  return out;
}

function paragraph(nodes) {
  let t = inlines(nodes).replace(/^(?:\s|\\\n)+|(?:\s|\\\n)+$/g, '');
  return t.split('\n').map(escapeLineStart).join('\n');
}

function escapeLineStart(l) {
  if (/^\s*[-=_ ]+$/.test(l)) return l.replace(/^(\s*)(\S)/, '$1\\$2'); // would read as rule / setext
  return l
    .replace(/^(\s*)(\d+)([.)])(\s|$)/, '$1$2\\$3$4')
    .replace(/^(\s*)(#|>|[+\-](?=\s|$))/, '$1\\$2');
}

function block(n) {
  const tag = n.nodeName;
  if (/^H[1-6]$/.test(tag)) {
    const t = inlines(n.childNodes).replace(/\\\n/g, ' ').trim();
    return t ? '#'.repeat(+tag[1]) + ' ' + t : '';
  }
  if (tag === 'HR') return n.getAttribute('data-md') || '---';
  if (tag === 'PRE') return '```\n' + n.textContent.replace(/\n$/, '') + '\n```';
  if (tag === 'BLOCKQUOTE' && !blocks(n.childNodes).length) return ''; // an empty quote line is dropped
  if (tag === 'BLOCKQUOTE') return blocks(n.childNodes).join('\n\n').split('\n').map((l) => (l ? '> ' + l : '>')).join('\n');
  if (tag === 'UL' || tag === 'OL') return list(n);
  if (n.classList.contains('footnote') && n.querySelector('.fnlabel')) {
    const label = n.getAttribute('data-fn');
    const text = inlines([...n.childNodes].filter((c) => !(c.classList && c.classList.contains('fnlabel'))))
      .replace(/\\\n/g, ' ').trim();
    return `[^${label}]: ${text}`;
  }
  if ([...n.childNodes].some((c) => isBlock(c))) return blocks(n.childNodes).join('\n\n');
  return paragraph(n.childNodes);
}

function list(n) {
  const ordered = n.nodeName === 'OL';
  let num = parseInt(n.getAttribute('start'), 10) || 1;
  const items = [];
  for (const li of n.childNodes) {
    if (li.nodeType !== 1) continue;
    if (li.nodeName === 'UL' || li.nodeName === 'OL') { // Chrome nests lists directly inside lists
      const nested = list(li);
      if (items.length) items[items.length - 1] += '\n' + indent(nested, ordered ? 3 : 2);
      else items.push(nested);
      continue;
    }
    const marker = ordered ? `${num++}. ` : '- ';
    const body = blocks(li.childNodes).join('\n');
    if (!body.trim()) continue;
    items.push(marker + indent(body, marker.length).trimStart());
  }
  return items.join('\n');
}
const indent = (s, k) => s.split('\n').map((l) => (l ? ' '.repeat(k) + l : '')).join('\n');

function inlines(nodes) {
  let s = '';
  for (const n of nodes) s += inl(n);
  return s;
}

function inl(n) {
  // ​: the marker the editor puts after typed **fet**, so the next words aren't bold too
  if (n.nodeType === 3) return escText(n.nodeValue.replace(/​/g, '').replace(/ /g, ' ').replace(/\s+/g, ' '));
  if (n.nodeType !== 1) return '';
  if (isRaw(n)) return n.getAttribute('data-md');
  if (n.classList.contains('fnref')) return `[^${n.getAttribute('data-fn')}]`;
  if (n.classList.contains('fnlabel')) return '';
  const kids = () => inlines(n.childNodes);
  switch (n.nodeName) {
    case 'BR': return '\\\n';
    case 'STRONG': case 'B': return wrap('**', kids());
    case 'EM': case 'I': return wrap('*', kids());
    case 'S': case 'DEL': case 'STRIKE': return wrap('~~', kids());
    case 'CODE': { const t = n.textContent; const tick = t.includes('`') ? '``' : '`'; return tick + (t.startsWith('`') ? ' ' + t + ' ' : t) + tick; }
    case 'A': { const href = n.getAttribute('href') || ''; const title = n.getAttribute('title'); return `[${kids()}](${href}${title ? ` "${title}"` : ''})`; }
    case 'IMG': return imgMd(n);
    case 'STYLE': case 'SCRIPT': case 'TITLE': case 'META': return '';
    default: {
      let s = kids();
      const st = n.style || {};
      if (st.fontWeight === 'bold' || +st.fontWeight >= 600) s = wrap('**', s);
      if (st.fontStyle === 'italic') s = wrap('*', s);
      if (/line-through/.test(st.textDecorationLine || st.textDecoration || '')) s = wrap('~~', s);
      return s;
    }
  }
}

function wrap(mark, s) {
  const t = s.trim();
  if (!t || t === '\\') return s;
  const lead = s.match(/^\s*/)[0];
  const trail = s.match(/\s*$/)[0];
  return lead + mark + t + mark + trail;
}

function escText(s) {
  s = s.replace(/[\\`*\[\]]/g, '\\$&')
    .replace(/~~/g, '\\~\\~')
    .replace(/<(?=[A-Za-z\/!?])/g, '\\<')
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&');
  // underscores: escape unless inside a word (pulldown-cmark ignores intra-word _)
  return s.replace(/_/g, (m, i, str) => (/[\p{L}\p{N}]/u.test(str[i - 1] || '') && /[\p{L}\p{N}]/u.test(str[i + 1] || '') ? '_' : '\\_'));
}
