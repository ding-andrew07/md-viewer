// Formatted text (HTML from the clipboard) to Markdown. Knows how Word, Google Docs, Excel and web pages write their HTML:
// what counts is how the text looks (bold can be a tag or a style), and Word's lists are ordinary paragraphs with a bullet typed in.
const BLOCKS = 'address,article,aside,blockquote,center,dd,details,dialog,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,legend,li,main,nav,ol,p,pre,section,summary,table,tbody,td,tfoot,th,thead,tr,ul'.split(',');
const BLOCK = new Set(BLOCKS), BLOCK_SEL = BLOCKS.join(',');
const SKIP = new Set(['style', 'script', 'meta', 'link', 'title', 'head', 'template', 'noscript', 'button', 'svg', 'select', 'textarea', 'object', 'iframe', 'canvas', 'colgroup', 'col', 'xml']);
const MARKS = [['bold', '**'], ['italic', '*'], ['strike', '~~'], ['mark', '==']];
const word = c => !!c && /[\p{L}\p{N}]/u.test(c), punct = c => !!c && /[\p{P}\p{S}]/u.test(c);
const css = (el, prop) => { const m = [...(el.getAttribute('style') || '').matchAll(new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)', 'gi'))].pop(); return m ? m[1].trim().toLowerCase() : ''; };

// characters that would turn into formatting get a backslash. [[links]], #tags and ==marks== are left: they're likely meant
const escapeText = s => s.replace(/\\(?=[!-/:-@[-`{-~])/g, '\\\\').replace(/`/g, '\\`').replace(/\*(?=\S)|(?<=\S)\*/g, '\\*')
  .replace(/(?<![\p{L}\p{N}_])_(?=\S)|(?<=[^\s_])_(?![\p{L}\p{N}_])/gu, '\\_').replace(/~~/g, '\\~\\~').replace(/<(?=[a-z/!?])/gi, '\\<')
  .replace(/\](?=\()/g, '\\]').replace(/\$(?=[^\s$][^$\n]*?(?<!\s)\$(?!\d))/g, '\\$');
const escapeLine = s => s.replace(/^(#{1,6}\s|>|\+\s|={3,}\s*$|-{2,}\s*$|\|)/, '\\$1').replace(/^[•·▪◦‣]\s+/, '- ');
const cleanUrl = href => {
  let u; try { u = new URL(href); } catch { return ''; }
  if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url' && u.searchParams.get('q')) return cleanUrl(u.searchParams.get('q')); // Google Docs wraps links
  return /^(https?|mailto):$/.test(u.protocol) ? href.trim().replace(/\s/g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29') : '';
};

export function htmlToMarkdown(html, serializeTable) {
  const doc = new DOMParser().parseFromString(html, 'text/html'); let formatted = false, lostImages = 0;

  // pieces of text with their formatting -> Markdown
  function inline(runs, oneLine = false) {
    const list = [];
    for (const r of runs) { // join neighbours that look the same
      const p = list[list.length - 1];
      if (p && !p.raw && !r.raw && p.href === r.href && p.code === r.code && MARKS.every(([k]) => p[k] === r[k])) p.text += r.text; else list.push({ ...r });
    }
    let last = '';
    for (const r of list) if (!r.raw && !r.code) { // spaces run together, also from one piece to the next
      r.text = r.text.replace(/[ \t\r\n\u00a0]+/g, ' '); if (r.text[0] === ' ' && (last === '' || last === ' ' || last === '\n')) r.text = r.text.slice(1);
      if (r.text) last = r.text[r.text.length - 1];
    } else last = r.text[r.text.length - 1] || last;
    const render = (items, marks, prev, next) => {
      const [m, ...rest] = marks;
      if (!m) return items.map(r => {
        if (r.raw) return r.br && oneLine ? ' ' : r.text;
        if (r.code) { formatted = true; const t = r.text.replace(/\s+/g, ' '); return !t.trim() ? t : t.includes('`') ? '`` ' + t + ' ``' : '`' + t + '`'; }
        return escapeText(r.text);
      }).join('');
      const [key, mark] = m, out = [];
      for (let i = 0; i < items.length;) {
        let j = i; while (j < items.length && items[j][key] === items[i][key]) j++;
        out.push({ on: items[i][key], items: items.slice(i, j) }); i = j;
      }
      const text = g => g.items.map(r => r.text).join('');
      return out.map((g, k) => {
        const p = k ? text(out[k - 1]).slice(-1) : prev, n = k < out.length - 1 ? text(out[k + 1])[0] : next;
        let s = render(g.items, rest, p, n); if (!g.on) return s;
        if (key === 'href') { formatted = true; const t = s.trim().replace(/\n/g, ' '), plain = text(g).trim(); if (!t) return s; return s.replace(s.trim(), () => plain === g.on || plain === g.on.replace(/^mailto:/, '') ? plain : `[${t}](${g.on})`); }
        let a = /^\s*/.exec(s)[0], b = s.trim() ? /\s*$/.exec(s)[0] : ''; s = s.trim(); if (!s) return a;
        // "**Note:**text" isn't bold in Markdown: leave the punctuation outside
        if (!b && word(n)) { const e = /(?:\\?[\p{P}\p{S}])+$/u.exec(s); if (e && e.index && !/[*~=`\])]$/.test(s)) { b = e[0]; s = s.slice(0, e.index); } }
        if (!a && word(p) && punct(s[0]) && !/^[*~=`[\\]/.test(s)) { a = s[0]; s = s.slice(1); }
        formatted = true; return a + s.split('\n').map(l => l.trim() ? mark + l.trim() + mark : l).join('\n') + b;
      }).join('');
    };
    return render(list, [['href'], ...MARKS], '', '').replace(/ *\n */g, '\n').trim();
  }

  // an element's content -> blocks: { kind: 'p' | 'h' | 'li' | 'pre' | 'quote' | 'table' | 'hr', md }
  function convert(root, style0 = {}) {
    const blocks = []; let runs = [];
    const flush = () => {
      const parts = [[]]; // two line breaks in a row start a new paragraph
      runs.forEach((r, i) => { if (r.br && runs[i + 1] && runs[i + 1].br) parts.push([]); else if (!(r.br && !parts[parts.length - 1].length)) parts[parts.length - 1].push(r); });
      for (const p of parts) { while (p.length && p[p.length - 1].br) p.pop(); const md = inline(p); if (md) blocks.push({ kind: 'p', md: md.split('\n').map(escapeLine).join('\n') }); }
      runs = [];
    };
    const add = b => { flush(); if (b) { blocks.push(b); if (b.kind !== 'p') formatted = true; } };
    const text = el => { const r = []; const f = (n, st) => { for (const c of n.childNodes) child(c, st, r); }; f(el, {}); return r; };
    const wordCounts = [];

    function child(n, st, out) { // text and inline elements go to out, or to the paragraph being collected
      const push = r => (out || runs).push(r);
      if (n.nodeType === 3) { if (n.data) push({ ...st, text: n.data }); return; }
      if (n.nodeType !== 1) return;
      const tag = n.localName, style = { ...st };
      if (SKIP.has(tag) || n.hidden || css(n, 'display') === 'none' || /ignore/.test(css(n, 'mso-list')) || (n.getAttribute('aria-hidden') === 'true' && !n.matches('.katex-html'))) return;
      if (n.classList.contains('katex') || n.classList.contains('katex-display')) { // maths on a web page
        const tex = n.querySelector('annotation[encoding="application/x-tex"]');
        if (tex) { formatted = true; return push({ raw: true, text: n.classList.contains('katex-display') || n.closest('.katex-display') ? `$$${tex.textContent.trim()}$$` : `$${tex.textContent.trim()}$` }); }
      }
      if (tag === 'br') return push({ raw: true, br: true, text: '\n' });
      if (tag === 'img') {
        const src = n.getAttribute('src') || '';
        if (/^https?:/i.test(src)) { formatted = true; push({ raw: true, text: `![${(n.getAttribute('alt') || '').replace(/[[\]\n]/g, ' ').trim()}](${cleanUrl(src)})` }); }
        else if (src && +(n.getAttribute('width') || 99) > 2) lostImages++;
        return;
      }
      if (tag === 'input') return;
      const weight = css(n, 'font-weight'), deco = css(n, 'text-decoration') + ' ' + css(n, 'text-decoration-line');
      if (weight) style.bold = weight === 'bold' || weight === 'bolder' || +weight >= 600; else if (tag === 'b' || tag === 'strong') style.bold = true;
      if (css(n, 'font-style')) style.italic = /italic|oblique/.test(css(n, 'font-style')); else if (tag === 'i' || tag === 'em') style.italic = true;
      if (/^(s|del|strike)$/.test(tag) || deco.includes('line-through')) style.strike = true;
      if (tag === 'mark') style.mark = true;
      if (/^(code|kbd|samp|tt)$/.test(tag)) style.code = true;
      if (tag === 'a') { const u = cleanUrl(n.getAttribute('href') || ''); if (u) style.href = u; }
      if (!out && (BLOCK.has(tag) || n.querySelector(BLOCK_SEL))) return block(n, tag, style);
      for (const c of n.childNodes) child(c, style, out);
      if (out && BLOCK.has(tag)) out.push({ text: ' ' });
    }

    function block(n, tag, st) {
      const heading = /^h([1-6])$/.exec(tag)?.[1] || (/^mso(title)$/i.test(n.className) ? 1 : 0) || (n.getAttribute('role') === 'heading' && !n.querySelector(BLOCK_SEL) ? Math.min(6, +n.getAttribute('aria-level') || 2) : 0);
      if (heading) { const md = inline(text(n).map(r => ({ ...r, bold: false })), true); return add(md && { kind: 'h', md: '#'.repeat(heading) + ' ' + md }); }
      const mso = /level(\d)/.exec(css(n, 'mso-list')); // a list item from Word
      if (mso) {
        const bullet = [...n.querySelectorAll('span')].find(s => /ignore/.test(css(s, 'mso-list')))?.textContent.trim() || '', level = +mso[1] - 1, md = inline(text(n), false); if (!md) return flush();
        if (blocks.length && blocks[blocks.length - 1].kind !== 'li') wordCounts.length = 0;
        wordCounts.length = Math.min(wordCounts.length, level + 1); wordCounts[level] = (wordCounts[level] || 0) + 1;
        return add({ kind: 'li', md: '\t'.repeat(level) + (/^\(?[\da-z]{1,4}[.)]/i.test(bullet) ? wordCounts[level] + '. ' : '- ') + md.replace(/\n/g, '\n' + '\t'.repeat(level + 1)) });
      }
      if (tag === 'ul' || tag === 'ol') { flush(); return list(n, 0, st); }
      if (tag === 'li') { flush(); return item(n, '- ', 0, st); }
      if (tag === 'hr') return add({ kind: 'hr', md: '---' });
      if (tag === 'pre') {
        const code = n.textContent.replace(/\r\n?/g, '\n').replace(/^\n|\n+$/g, ''), lang = /(?:language|lang|highlight-source)-([\w+#-]+)/.exec(n.className + ' ' + (n.querySelector('code')?.className || '') + ' ' + (n.parentElement?.className || ''))?.[1] || '';
        const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/^`{3,}/gm)].map(m => m[0].length + 1)));
        return add(code.trim() && { kind: 'pre', md: `${fence}${lang}\n${code}\n${fence}` });
      }
      if (tag === 'blockquote') { const inner = convert(n, st); return add(inner.length && { kind: 'quote', md: joinBlocks(inner).replace(/^/gm, '> ').replace(/^> $/gm, '>') }); }
      if (tag === 'table') return table(n, st);
      flush(); for (const c of n.childNodes) child(c, st); flush();
    }
    function list(n, depth, st) {
      let i = parseInt(n.getAttribute('start')) || 1;
      for (const c of n.children) {
        if (c.localName === 'li') item(c, n.localName === 'ol' ? i++ + '. ' : '- ', depth, st);
        else if (/^[uo]l$/.test(c.localName)) list(c, depth + 1, st); // Google Docs puts a nested list next to its item
        else if (!SKIP.has(c.localName)) list(c, depth, st);
      }
    }
    function item(n, marker, depth, st) {
      const level = +n.getAttribute('data-aria-level'); if (level) depth = level - 1; // Word on the web: every item is a list of its own
      const box = n.querySelector('input[type=checkbox]'), own = box && box.closest('li') === n, aria = n.getAttribute('role') === 'checkbox' || n.hasAttribute('aria-checked');
      const check = own || aria ? ((own ? box.checked || box.hasAttribute('checked') : n.getAttribute('aria-checked') === 'true') ? '[x] ' : '[ ] ') : '';
      const inner = convert(n, st), pad = '\t'.repeat(depth); let md = pad + (check ? '- ' + check : marker), prev = null;
      if (!inner.length) return;
      for (const b of inner) {
        const body = b.md.replace(/\n(?=.)/g, '\n' + pad + '\t');
        md += !prev && b.kind !== 'li' ? body : (prev && prev.kind !== 'li' && b.kind !== 'li' ? '\n\n' : '\n') + pad + '\t' + body; prev = b;
      }
      add({ kind: 'li', md });
    }
    function table(n, st) {
      const rows = [...n.querySelectorAll('tr')].filter(r => r.closest('table') === n), cellsOf = r => [...r.children].filter(c => /^t[dh]$/.test(c.localName));
      if (rows.length < 2 && rows.every(r => cellsOf(r).length < 2) || n.querySelector('table') || n.getAttribute('role') === 'presentation') { // only there for the layout
        flush(); for (const r of rows) for (const c of cellsOf(r)) { for (const x of c.childNodes) child(x, st); flush(); } return;
      }
      const grid = [];
      rows.forEach((tr, r) => { grid[r] ||= []; let c = 0;
        for (const td of cellsOf(tr)) {
          while (grid[r][c] !== undefined) c++;
          const th = td.localName === 'th', md = inline(text(td).map(x => th || r === 0 ? { ...x, bold: false } : x), true).replace(/(?<!\\)\|/g, '\\|');
          for (let y = 0; y < Math.min(+td.getAttribute('rowspan') || 1, rows.length - r); y++) for (let x = 0; x < Math.min(+td.getAttribute('colspan') || 1, 100); x++) (grid[r + y] ||= [])[c + x] = x || y ? '' : md;
          c++;
        } });
      const used = grid.filter(r => r.some(Boolean)), n2 = Math.max(0, ...used.map(r => r.reduce((a, x, i) => x ? i + 1 : a, 0))); if (!n2) return flush();
      const full = used.map(r => Array.from({ length: n2 }, (_, i) => r[i] || '')); if (full.length === 1) full.push(Array(n2).fill(''));
      add({ kind: 'table', md: serializeTable({ rows: full, align: Array(n2).fill('') }) });
    }
    for (const c of root.childNodes) child(c, style0);
    flush(); return blocks;
  }

  const body = doc.body, only = body.children.length === 1 && !body.textContent.replace(body.children[0].textContent, '').trim() ? body.children[0] : null;
  if (only && (only.localName === 'pre' || (/^pre/.test(css(only, 'white-space')) && /mono|consol|courier|menlo/.test(css(only, 'font-family'))))) return { blocks: [], formatted: false, lostImages: 0 }; // code or a text file: as it is
  const blocks = convert(body);
  return { blocks, formatted, lostImages };
}
export const joinBlocks = list => list.map((b, i) => (i ? (b.kind === 'li' && list[i - 1].kind === 'li' ? '\n' : '\n\n') : '') + b.md).join('');
