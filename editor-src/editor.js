// Live Preview editor for the Notes viewer (Obsidian-style).
// Markdown is rendered in place; the line(s) holding the cursor show their raw syntax so you can edit them.
// Build with `npm run build` -> ../lib/editor.js (exposes window.MdEditor.createEditor).
import { EditorState, EditorSelection, StateField, StateEffect, Compartment, Prec } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, keymap, drawSelection, dropCursor, runScopeHandlers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands';
import { syntaxTree, ensureSyntaxTree, syntaxHighlighting, HighlightStyle, indentUnit, codeFolding, foldService, foldEffect, unfoldEffect, foldedRanges, foldKeymap } from '@codemirror/language';
import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown';
import { search, searchKeymap, SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious, replaceNext, replaceAll, openSearchPanel, closeSearchPanel } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { htmlToMarkdown } from './paste.js';
export { htmlToMarkdown };

let H = {}; // hooks supplied by the page (rendering, link resolution, navigation)

/* ---------------- widgets ---------------- */
class DomWidget extends WidgetType {
  // key decides when an existing DOM node can be reused (avoids images flickering while typing)
  constructor(key, build, reveal = false) { super(); this.key = key; this.build = build; this.reveal = reveal; }
  eq(o) { return o.key === this.key; }
  toDOM(view) {
    const el = this.build();
    if (this.reveal) el.addEventListener('mousedown', e => {
      if (e.target.closest('a, input, button, summary')) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) } }); view.focus();
    });
    return el;
  }
  ignoreEvent() { return true; }
}
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

class CheckboxWidget extends WidgetType {
  constructor(checked) { super(); this.checked = checked; }
  eq(o) { return o.checked === this.checked; }
  toDOM(view) {
    // the widget covers "- [ ] ", so find the character inside the brackets
    const wrap = el('span', 'cm-task-wrap'); const box = el('input', 'cm-task-checkbox'); box.type = 'checkbox'; box.checked = this.checked;
    wrap.appendChild(box);
    wrap.addEventListener('mousedown', e => {
      e.preventDefault();
      const start = view.posAtDOM(wrap); const line = view.state.doc.lineAt(start);
      const i = line.text.indexOf('[', start - line.from); if (i < 0) return;
      const pos = line.from + i + 1; const ch = view.state.doc.sliceString(pos, pos + 1);
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: ch === ' ' ? 'x' : ' ' } });
    });
    return wrap;
  }
  ignoreEvent() { return true; }
}
class TextWidget extends WidgetType {
  constructor(text, cls) { super(); this.text = text; this.cls = cls; }
  eq(o) { return o.text === this.text && o.cls === this.cls; }
  toDOM() { const s = el('span', this.cls); s.textContent = this.text; return s; }
}
class TitleWidget extends WidgetType {
  constructor(title) { super(); this.title = title; }
  eq(o) { return o.title === this.title; }
  // the host makes it editable (renaming the file); the editor leaves its events alone
  // (CodeMirror makes the widget's own element non-editable, so the editable part is a child)
  toDOM() { const d = el('div', 'inline-title cm-inline-title'), t = el('span', 'cm-title-text'); t.textContent = this.title; d.appendChild(t); if (H.titleDOM) H.titleDOM(t); return d; }
  ignoreEvent() { return true; }
}

/* ---------------- callout colours ---------------- */
const CALLOUT = {
  note: '68,138,255', info: '68,138,255', todo: '68,138,255', abstract: '0,191,188', summary: '0,191,188', tldr: '0,191,188',
  tip: '0,191,188', hint: '0,191,188', important: '0,191,188', success: '8,185,78', check: '8,185,78', done: '8,185,78',
  question: '236,117,0', help: '236,117,0', faq: '236,117,0', warning: '236,117,0', caution: '236,117,0', attention: '236,117,0',
  failure: '233,49,71', fail: '233,49,71', missing: '233,49,71', danger: '233,49,71', error: '233,49,71', bug: '233,49,71',
  example: '120,82,238', quote: '158,158,158', cite: '158,158,158',
};

/* ---------------- tables: an editable grid (like a small spreadsheet) ----------------
   The table stays Markdown in the file. Each cell is edited on its own; every keystroke rewrites the table's
   Markdown (neatly padded), so undo, autosave and other apps all see ordinary Markdown. */
const splitRow = line => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = []; let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '\\|'; i++; continue; }
    if (s[i] === '|') { cells.push(cur.trim()); cur = ''; continue; }
    cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
};
export function parseTable(src) {
  const lines = src.split('\n'); const indent = /^[ \t]*/.exec(lines[0])[0];
  const rows = [splitRow(lines[0]), ...lines.slice(2).filter(l => l.trim()).map(splitRow)];
  const n = Math.max(...rows.map(r => r.length));
  for (const r of rows) while (r.length < n) r.push('');
  const align = splitRow(lines[1] || '').map(c => { const l = c.startsWith(':'), r = c.endsWith(':'); return l && r ? 'center' : r ? 'right' : l ? 'left' : ''; });
  while (align.length < n) align.push(''); align.length = n;
  return { rows, align, indent };
}
export function serializeTable({ rows, align, indent = '' }) {
  const n = rows[0].length; const w = [];
  for (let c = 0; c < n; c++) w[c] = Math.max(3, ...rows.map(r => r[c].length));
  const line = cells => indent + '| ' + cells.map((x, c) => x.padEnd(w[c])).join(' | ') + ' |';
  const sep = indent + '| ' + align.map((a, c) => a === 'center' ? ':' + '-'.repeat(w[c] - 2) + ':' : a === 'right' ? '-'.repeat(w[c] - 1) + ':' : a === 'left' ? ':' + '-'.repeat(w[c] - 1) : '-'.repeat(w[c])).join(' | ') + ' |';
  return [line(rows[0]), sep, ...rows.slice(1).map(line)].join('\n');
}
const cellToEdit = s => s.replace(/\\\|/g, '|');                       // what you type
const cellToMd = s => s.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|'); // what's stored

class TableWidget extends WidgetType {
  constructor(src) { super(); this.src = src; }
  eq(o) { return o.src === this.src; }
  toDOM(view) { const w = el('div', 'cm-table-widget cm-grid-widget'); w._src = this.src; drawTable(w, view); return w; }
  updateDOM(dom, view) {
    if (!dom.classList.contains('cm-grid-widget')) return false;
    const ours = dom._src === this.src; dom._src = this.src;
    if (!(ours && dom._editing)) drawTable(dom, view); // keep the cell you're typing in; redraw for any other change (undo, etc.)
    return true;
  }
  ignoreEvent() { return true; }
}

const tableKey = T => T.rows[0].map(cellToEdit).join('|');
function cellBox(wrap, r, c) { return wrap.querySelector(`[data-r="${r}"][data-c="${c}"] > .cell`); }
function showCell(box, text) {
  box.replaceChildren();
  if (text && H.renderInline) H.renderInline(box, text); else box.textContent = text;
}
function drawTable(wrap, view) {
  const T = parseTable(wrap._src); wrap._t = T; wrap._editing = false;
  const widths = (H.tableWidths && H.tableWidths(tableKey(T))) || {};
  const table = el('table', 'cm-grid');
  T.rows.forEach((row, r) => {
    const tr = el('tr');
    row.forEach((text, c) => {
      const td = el(r === 0 ? 'th' : 'td'); td.dataset.r = r; td.dataset.c = c;
      if (T.align[c]) td.style.textAlign = T.align[c];
      const box = el('div', 'cell'); if (widths[c]) { box.style.width = widths[c] + 'px'; box.style.maxWidth = 'none'; }
      showCell(box, text); td.appendChild(box);
      if (r === 0) { const h = el('div', 'col-resize'); h.title = 'Drag to resize · double-click to reset'; td.appendChild(h); }
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  const addCol = el('button', 'tbl-add tbl-add-col'); addCol.textContent = '+'; addCol.title = 'Add column';
  const addRow = el('button', 'tbl-add tbl-add-row'); addRow.textContent = '+'; addRow.title = 'Add row';
  const flex = el('div', 'cm-table-flex'); flex.append(table, addCol);
  const scroll = el('div', 'cm-table-scroll'); scroll.append(flex, addRow);
  wrap.replaceChildren(scroll);
  if (!wrap._wired) { wrap._wired = true; wireTable(wrap, view); }
}
// the smallest single change that turns a into b, so positions around it (comments, the cursor) stay put
function smallChange(a, b, at = 0) {
  const max = Math.min(a.length, b.length); let s = 0, e = 0;
  while (s < max && a[s] === b[s]) s++;
  while (e < max - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { from: at + s, to: at + a.length - e, insert: b.slice(s, b.length - e) };
}
// row by row and cell by cell, because typing in one cell can change the padding of all the others
function tableChanges(old, src, at, seps = ['\n', /(?<!\\)\|/]) {
  if (old === src) return [];
  const [sep, ...rest] = seps, a = sep ? old.split(sep) : [], b = sep ? src.split(sep) : [];
  if (!sep || a.length !== b.length) return [smallChange(old, src, at)];
  return a.flatMap((x, i) => { const r = tableChanges(x, b[i], at, rest); at += x.length + 1; return r; });
}
// where the text of cell (r, c) sits in the table's Markdown
function cellSpan(src, r, c) {
  let at = 0, row = -1;
  for (const [i, line] of src.split('\n').entries()) {
    if (i !== 1 && (i === 0 || line.trim()) && ++row === r) {
      let k = /^\s*\|?/.exec(line)[0].length, col = 0, start = k;
      for (; k <= line.length; k++) {
        if (line[k] === '\\' && line[k + 1] === '|') { k++; continue; }
        if (k < line.length && line[k] !== '|') continue;
        if (col++ === c) { const t = line.slice(start, k), lead = t.length - t.trimStart().length; return { from: at + start + lead, to: at + start + lead + t.trim().length }; }
        start = k + 1;
      }
      return null;
    }
    at += line.length + 1;
  }
  return null;
}
function commitTable(wrap, view) {
  const src = serializeTable(wrap._t); if (src === wrap._src) return true;
  let from; try { from = view.posAtDOM(wrap); } catch { return false; }
  const old = wrap._src;
  if (view.state.doc.sliceString(from, from + old.length) !== old) { drawTable(wrap, view); return false; }
  wrap._src = src;
  view.dispatch({ changes: tableChanges(old, src, from), userEvent: 'input.type' });
  return true;
}
function editCell(wrap, r, c, select = false) {
  const box = cellBox(wrap, r, c); if (!box) return;
  wrap._editing = true;
  box.classList.add('editing'); box.contentEditable = 'plaintext-only'; box.spellcheck = true;
  box.textContent = cellToEdit(wrap._t.rows[r][c]);
  box.focus();
  const sel = getSelection(); const rg = document.createRange(); rg.selectNodeContents(box); if (!select) rg.collapse(false);
  sel.removeAllRanges(); sel.addRange(rg);
  if (H.onUpdate) H.onUpdate();
  box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function leaveTable(wrap, view, before) {
  let from; try { from = view.posAtDOM(wrap); } catch { return; }
  const doc = view.state.doc; const end = from + wrap._src.length;
  if (before) view.dispatch({ selection: { anchor: Math.max(0, from - 1) }, scrollIntoView: true });
  else { // to the text below. A line right under a table would be one of its rows, so leave a blank line in between
    const next = end < doc.length ? doc.lineAt(end + 1) : null, blank = next && !next.text.trim();
    if (!next || (blank && next.to === doc.length)) view.dispatch({ changes: { from: end, insert: next ? '\n' : '\n\n' }, selection: { anchor: end + 2 }, scrollIntoView: true });
    else view.dispatch({ selection: { anchor: blank ? next.to + 1 : next.from }, scrollIntoView: true });
  }
  view.focus();
}
function changeTable(wrap, view, fn, focus) {
  fn(wrap._t); wrap._editing = false;
  commitTable(wrap, view); drawTable(wrap, view);
  if (focus) editCell(wrap, focus[0], focus[1]);
}
function deleteTable(wrap, view) {
  let from; try { from = view.posAtDOM(wrap); } catch { return; }
  const doc = view.state.doc; const to = Math.min(doc.length, from + wrap._src.length + 1);
  view.dispatch({ changes: { from, to } }); view.focus();
}
function tableMenu(wrap, view, r, c, x, y) {
  const T = wrap._t, n = T.rows[0].length;
  const blankRow = () => Array(T.rows[0].length).fill('');
  const items = [
    { label: 'Insert row above', action: () => changeTable(wrap, view, t => t.rows.splice(Math.max(1, r), 0, blankRow()), [Math.max(1, r), c]) },
    { label: 'Insert row below', action: () => changeTable(wrap, view, t => t.rows.splice(r + 1, 0, blankRow()), [r + 1, c]) },
    { label: 'Insert column left', action: () => changeTable(wrap, view, t => { t.rows.forEach(row => row.splice(c, 0, '')); t.align.splice(c, 0, ''); }, [r, c]) },
    { label: 'Insert column right', action: () => changeTable(wrap, view, t => { t.rows.forEach(row => row.splice(c + 1, 0, '')); t.align.splice(c + 1, 0, ''); }, [r, c + 1]) },
    '-',
    { label: 'Align column left', checked: T.align[c] === 'left' || !T.align[c], action: () => changeTable(wrap, view, t => { t.align[c] = ''; }) },
    { label: 'Align column centre', checked: T.align[c] === 'center', action: () => changeTable(wrap, view, t => { t.align[c] = 'center'; }) },
    { label: 'Align column right', checked: T.align[c] === 'right', action: () => changeTable(wrap, view, t => { t.align[c] = 'right'; }) },
    '-',
  ];
  if (r > 0) items.push({ label: 'Delete row', danger: true, action: () => changeTable(wrap, view, t => t.rows.splice(r, 1)) });
  if (n > 1) items.push({ label: 'Delete column', danger: true, action: () => changeTable(wrap, view, t => { t.rows.forEach(row => row.splice(c, 1)); t.align.splice(c, 1); }) });
  items.push({ label: 'Delete table', danger: true, action: () => deleteTable(wrap, view) });
  if (H.menu) H.menu(x, y, items);
}
function wireTable(wrap, view) {
  const pos = t => { const td = t.closest('td, th'); return td && wrap.contains(td) ? [+td.dataset.r, +td.dataset.c] : null; };
  wrap.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const add = e.target.closest('.tbl-add');
    if (add) {
      e.preventDefault();
      const T = wrap._t;
      if (add.classList.contains('tbl-add-row')) changeTable(wrap, view, t => t.rows.push(Array(t.rows[0].length).fill('')), [T.rows.length, 0]);
      else changeTable(wrap, view, t => { t.rows.forEach(row => row.push('')); t.align.push(''); }, [0, T.rows[0].length]);
      return;
    }
    const handle = e.target.closest('.col-resize');
    if (handle) { e.preventDefault(); return resizeColumn(wrap, handle, e); }
    if (e.target.closest('a, input')) return; // links in a cell open as usual
    const p = pos(e.target); if (!p) return;
    const box = cellBox(wrap, p[0], p[1]); if (box && box.classList.contains('editing')) return; // let the browser place the caret
    e.preventDefault(); editCell(wrap, p[0], p[1]);
  });
  wrap.addEventListener('dblclick', e => {
    const handle = e.target.closest('.col-resize'); if (!handle) return;
    const c = +handle.parentElement.dataset.c; const key = tableKey(wrap._t);
    const widths = { ...((H.tableWidths && H.tableWidths(key)) || {}) }; delete widths[c];
    if (H.setTableWidths) H.setTableWidths(key, widths);
    drawTable(wrap, view);
  });
  wrap.addEventListener('contextmenu', e => {
    const p = pos(e.target); if (!p) return;
    e.preventDefault(); e.stopPropagation(); tableMenu(wrap, view, p[0], p[1], e.clientX, e.clientY);
  });
  wrap.addEventListener('input', e => {
    const box = e.target.closest('.cell.editing'); if (!box) return;
    const p = pos(box); wrap._t.rows[p[0]][p[1]] = cellToMd(box.textContent);
    commitTable(wrap, view);
  });
  wrap.addEventListener('focusout', e => {
    const box = e.target.closest('.cell.editing'); if (!box) return;
    const p = pos(box); box.classList.remove('editing'); box.removeAttribute('contenteditable');
    showCell(box, wrap._t.rows[p[0]][p[1]]);
    if (H.onUpdate) H.onUpdate();
    setTimeout(() => { if (!wrap.contains(document.activeElement)) wrap._editing = false; }, 0);
  });
  wrap.addEventListener('keydown', e => {
    const box = e.target.closest('.cell.editing'); if (!box) return;
    const [r, c] = pos(box); const T = wrap._t, rows = T.rows.length, cols = T.rows[0].length;
    const go = (rr, cc) => { e.preventDefault(); e.stopPropagation(); editCell(wrap, rr, cc); };
    if (e.key === 'Tab') {
      if (e.shiftKey) { if (c > 0) go(r, c - 1); else if (r > 0) go(r - 1, cols - 1); else { e.preventDefault(); } return; }
      if (c < cols - 1) return go(r, c + 1);
      if (r < rows - 1) return go(r + 1, 0);
      e.preventDefault(); e.stopPropagation(); return changeTable(wrap, view, t => t.rows.push(Array(cols).fill('')), [rows, 0]);
    }
    if (e.key === 'Enter') {
      if (r < rows - 1) return go(r + 1, c);
      e.preventDefault(); e.stopPropagation(); return changeTable(wrap, view, t => t.rows.push(Array(cols).fill('')), [rows, c]);
    }
    if (e.key === 'ArrowUp' && !e.shiftKey) { if (r > 0) return go(r - 1, c); e.preventDefault(); return leaveTable(wrap, view, true); }
    if (e.key === 'ArrowDown' && !e.shiftKey) { if (r < rows - 1) return go(r + 1, c); e.preventDefault(); return leaveTable(wrap, view, false); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return leaveTable(wrap, view, false); }
  });
}
function resizeColumn(wrap, handle, e) {
  const c = +handle.parentElement.dataset.c; const key = tableKey(wrap._t);
  const boxes = [...wrap.querySelectorAll(`[data-c="${c}"] > .cell`)];
  const startX = e.clientX, startW = boxes[0].getBoundingClientRect().width;
  handle.classList.add('drag'); document.body.style.cursor = 'col-resize';
  let w = startW;
  const move = ev => { w = Math.max(40, Math.round(startW + ev.clientX - startX)); for (const b of boxes) { b.style.width = w + 'px'; b.style.maxWidth = 'none'; } };
  const up = () => {
    removeEventListener('mousemove', move); removeEventListener('mouseup', up);
    handle.classList.remove('drag'); document.body.style.cursor = '';
    const widths = { ...((H.tableWidths && H.tableWidths(key)) || {}), [c]: w };
    if (H.setTableWidths) H.setTableWidths(key, widths);
  };
  addEventListener('mousemove', move); addEventListener('mouseup', up);
}

/* ---------------- pictures ----------------
   A picture is one object, as in Word: click to select it, drag a corner to resize it, right-click for the rest. Its size
   and place on the page are saved after a |, as Obsidian does it: ![[cat.png|center|300]] or ![A cat|300](cat.png). */
export function imageParts(label) {
  const p = String(label || '').split('|').map(s => s.trim()).filter(Boolean), out = { alt: '', align: '', w: 0, h: 0 };
  const m = /^(\d+)(?:x(\d+))?$/.exec(p[p.length - 1] || ''); if (m && +m[1] >= 16) { out.w = +m[1]; out.h = +(m[2] || 0); p.pop(); } // (![1](x.png) is a picture called "1")
  const i = p.findIndex(s => /^(left|center|right)$/i.test(s)); if (i >= 0) out.align = p.splice(i, 1)[0].toLowerCase().replace('left', '');
  out.alt = p.join('|'); return out;
}
export const imageLabel = ({ alt, align, w, h }) => [alt, align, w ? w + (h ? 'x' + h : '') : ''].filter(Boolean).join('|');
class ImageWidget extends WidgetType {
  // src: its Markdown, which is pre + label + post; img: { src, path } from the page
  constructor(o) { super(); Object.assign(this, o); }
  eq(o) { return o.src === this.src && o.img.src === this.img.src && o.selected === this.selected; }
  toDOM(view) {
    const box = el('span', 'cm-image'), img = document.createElement('img'); img.draggable = false; box.append(img);
    for (const c of ['nw', 'ne', 'sw', 'se']) { const h = el('span', 'img-handle ' + c); h.title = 'Drag to resize · double-click for the original size'; box.append(h); }
    box.append(el('span', 'img-size')); this.draw(box);
    img.addEventListener('load', () => view.requestMeasure());
    box.addEventListener('mousedown', e => {
      if (e.button !== 0 && e.button !== 2) return;
      e.preventDefault(); selectImage(box, view);
      const h = e.button === 0 && e.target.closest('.img-handle'); if (h) resizeImage(box, view, h, e);
    });
    box.addEventListener('dblclick', e => { if (e.target.closest('.img-handle')) changeImage(box, view, p => { p.w = p.h = 0; }); });
    box.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); imageMenu(box, view, e.clientX, e.clientY); });
    return box;
  }
  updateDOM(box) { if (box._w.img.src !== this.img.src) return false; this.draw(box); return true; }
  draw(box) {
    const p = imageParts(this.label), img = box.firstChild; box._w = this;
    if (img.getAttribute('src') !== this.img.src) img.src = this.img.src;
    img.alt = p.alt; img.removeAttribute('style');
    for (const [k, v] of [['width', p.w], ['height', p.h]]) if (v) img.setAttribute(k, v); else img.removeAttribute(k);
    box.className = 'cm-image' + (p.align ? ' ' + p.align : '') + (this.selected ? ' selected' : '');
  }
  ignoreEvent() { return true; }
}
function imageRange(box, view) { // where it is now, or null
  try { const from = view.posAtDOM(box), to = from + box._w.src.length; return view.state.sliceDoc(from, to) === box._w.src ? { from, to } : null; } catch { return null; }
}
function selectImage(box, view) { const r = imageRange(box, view); if (r) view.dispatch({ selection: { anchor: r.from, head: r.to } }); view.focus(); }
function changeImage(box, view, fn) {
  const r = imageRange(box, view), w = box._w; if (!r) return;
  const p = imageParts(w.label); fn(p); const label = imageLabel(p), insert = w.pre + (w.wiki && label ? '|' : '') + label + w.post;
  if (insert !== w.src) view.dispatch({ changes: { ...r, insert }, selection: { anchor: r.from, head: r.from + insert.length }, annotations: isolateHistory.of('full'), userEvent: 'input' });
  else w.draw(box);
}
// how wide a picture can be here
function imageRoom(box) { const l = box.closest('.cm-line'), s = getComputedStyle(l); return Math.floor(l.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)); }
function resizeImage(box, view, handle, e) {
  const img = box.firstChild, { width, height } = img.getBoundingClientRect(), room = imageRoom(box), note = box.querySelector('.img-size'); if (!width || !height) return;
  const dir = (/w/.test(handle.className.slice(-2)) ? -1 : 1) * (box.classList.contains('center') ? 2 : 1), startX = e.clientX; // (a centred one grows on both sides)
  let w = 0;
  const move = ev => {
    if (!w && Math.abs(ev.clientX - startX) < 3) return;
    w = Math.round(Math.max(Math.min(32, width), Math.min(room, width + dir * (ev.clientX - startX))));
    img.style.width = w + 'px'; img.style.height = w * height / width + 'px'; box.classList.add('resizing');
    note.textContent = `${w} × ${Math.round(w * height / width)}`; view.requestMeasure();
  };
  const end = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); removeEventListener('keydown', esc, true); box.classList.remove('resizing'); };
  const up = () => { end(); if (w) changeImage(box, view, p => { p.h = p.h && Math.round(w * height / width); p.w = w; }); };
  const esc = ev => { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); end(); box._w.draw(box); };
  addEventListener('mousemove', move); addEventListener('mouseup', up); addEventListener('keydown', esc, true);
}
function imageMenu(box, view, x, y) {
  if (!H.menu) return;
  const p = imageParts(box._w.label), { img, src } = box._w, room = imageRoom(box), size = w => () => changeImage(box, view, q => { q.w = w; q.h = 0; }), place = a => () => changeImage(box, view, q => { q.align = a; });
  const part = (label, k) => ({ label, checked: Math.abs(p.w - room * k) < 2, action: size(Math.round(room * k)) });
  H.menu(x, y, [part('Quarter of the page width', .25), part('Half of the page width', .5), part('Full page width', 1), { label: 'Original size', checked: !p.w, action: size(0) }, '-',
    { label: 'Align left', checked: !p.align, action: place('') }, { label: 'Align centre', checked: p.align === 'center', action: place('center') }, { label: 'Align right', checked: p.align === 'right', action: place('right') }, '-',
    ...(H.imageItems ? H.imageItems(img, src) : []),
    ...(H.askText ? [{ label: 'Description (alt text)…', action: async () => { const v = await H.askText('Describe this picture', p.alt); if (v != null) changeImage(box, view, q => { q.alt = v.replace(/[[\]|\n]/g, ' ').trim(); }); } }] : []), '-',
    { label: 'Remove from note', danger: true, action: () => { const r = imageRange(box, view); if (r) view.dispatch({ changes: r, userEvent: 'delete' }); view.focus(); } }]);
}
const imageSets = new WeakMap(); // decorations -> just the pictures: the cursor steps over them
const imagesIn = state => { const d = state.field(livePreviewField, false); return (d && imageSets.get(d)) || Decoration.none; };
function selectedImage(state) { // the picture that is the whole selection, if it's that
  const { from, to } = state.selection.main; let hit = null;
  if (from !== to) imagesIn(state).between(from, to, (a, b, d) => { if (a === from && b === to) hit = d.spec.widget; });
  return hit;
}

/* ---------------- building the decorations ---------------- */
const refreshEffect = StateEffect.define();
// raw markdown only shows on the cursor's line while the editor has focus (so a freshly opened note looks fully rendered)
const focusEffect = StateEffect.define();
const focusField = StateField.define({ create: () => false, update(v, tr) { for (const e of tr.effects) if (e.is(focusEffect)) v = e.value; return v; } });

function buildDecorations(state) {
  const doc = state.doc, text = doc.toString();
  const tree = ensureSyntaxTree(state, doc.length, 200) || syntaxTree(state);
  const decos = [], blocks = [], code = [], images = [];

  // lines touched by the selection show raw markdown
  const active = new Set();
  if (state.field(focusField, false)) for (const r of state.selection.ranges) { for (let n = doc.lineAt(r.from).number, b = doc.lineAt(r.to).number; n <= b; n++) active.add(n); }
  const isActive = (from, to = from) => { for (let n = doc.lineAt(from).number, b = doc.lineAt(to).number; n <= b; n++) if (active.has(n)) return true; return false; };
  const cursorIn = (from, to) => active.size > 0 && state.selection.ranges.some(r => r.from <= to && r.to >= from);
  const inRanges = (list, from, to) => list.some(([a, b]) => from < b && to > a);
  const lineDeco = (pos, cls, attrs) => decos.push(Decoration.line({ class: cls, attributes: attrs }).range(doc.lineAt(pos).from));
  const eachLine = (from, to, fn) => { for (let n = doc.lineAt(from).number, b = doc.lineAt(to).number; n <= b; n++) fn(doc.line(n), n); };
  const hide = (from, to) => { if (to > from) decos.push(Decoration.replace({}).range(from, to)); };
  const mark = (from, to, cls, attrs) => { if (to > from) decos.push(Decoration.mark({ class: cls, attributes: attrs }).range(from, to)); };
  const replaceWith = (from, to, widget) => decos.push(Decoration.replace({ widget }).range(from, to));
  const after = (pos, widget) => decos.push(Decoration.widget({ widget, side: 1 }).range(pos));
  const blockReplace = (from, to, widget) => { blocks.push([from, to]); decos.push(Decoration.replace({ widget, block: true }).range(from, to)); };
  const picture = (from, to, o) => {
    const s = state.selection.main, d = Decoration.replace({ widget: new ImageWidget({ ...o, src: text.slice(from, to), selected: !s.empty && s.from <= from && s.to >= to }) }).range(from, to);
    decos.push(d); images.push(d);
    const align = imageParts(o.label).align, line = doc.lineAt(from); if (align && line.text.trim() === text.slice(from, to)) lineDeco(from, 'cm-pic-' + align); // on its own: the line is centred, not the picture in it
  };
  const fullLines = (from, to) => [doc.lineAt(from).from, doc.lineAt(to).to];

  // note title at the top, like Obsidian's inline title
  decos.push(Decoration.widget({ widget: new TitleWidget(H.title ? H.title() : ''), block: true, side: -1 }).range(0));

  // frontmatter (Properties)
  if (/^---[ \t]*\n/.test(text)) {
    let fmEnd = -1;
    for (let n = 2; n <= doc.lines; n++) { const l = doc.line(n); if (/^---[ \t]*$/.test(l.text)) { fmEnd = l.to; break; } }
    if (fmEnd > 0) {
      const src = doc.sliceString(0, fmEnd);
      if (isActive(0, fmEnd)) { blocks.push([0, fmEnd]); eachLine(0, fmEnd, l => lineDeco(l.from, 'cm-fm')); }
      else blockReplace(0, fmEnd, new DomWidget('fm:' + src, () => { const d = el('div', 'cm-props-widget'); d.innerHTML = H.renderProps ? H.renderProps(src) : ''; return d; }, true));
    }
  }

  // pass 1: code ranges and tables
  tree.iterate({ enter: n => {
    if (n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'InlineCode' || n.name === 'HTMLBlock' || n.name === 'CommentBlock') { code.push([n.from, n.to]); return false; }
    if (n.name === 'Table') {
      if (inRanges(blocks, n.from, n.to)) return false;
      const [a, b] = fullLines(n.from, n.to);
      if (doc.sliceString(a, n.from).trim() === '') { blockReplace(a, b, new TableWidget(doc.sliceString(a, b))); return false; } // editable grid
      // a table inside a quote/callout: show it rendered, click to edit its Markdown
      if (isActive(a, b)) eachLine(a, b, l => lineDeco(l.from, 'cm-table-src'));
      else { const src = doc.sliceString(a, b); blockReplace(a, b, new DomWidget('tbl:' + src, () => { const d = el('div', 'cm-table-widget md'); H.renderMarkdown ? H.renderMarkdown(d, src) : (d.textContent = src); return d; }, true)); }
      return false;
    }
  } });

  // $$ math blocks
  for (const m of text.matchAll(/\$\$([\s\S]+?)\$\$/g)) {
    const from = m.index, to = from + m[0].length;
    if (inRanges(code, from, to) || inRanges(blocks, from, to)) continue;
    const [a, b] = fullLines(from, to);
    const own = doc.sliceString(a, from).trim() === '' && doc.sliceString(to, b).trim() === '';
    if (!own) continue; // inline $$..$$ handled below
    if (isActive(a, b)) eachLine(a, b, l => lineDeco(l.from, 'cm-math-src'));
    else blockReplace(a, b, new DomWidget('mb:' + m[1], () => { const d = el('div', 'cm-math-block'); d.innerHTML = H.renderMath ? H.renderMath(m[1].trim(), true) : m[0]; return d; }, true));
  }
  const skip = (from, to) => blocks.some(([a, b]) => from >= a && to <= b); // node lies inside an already-handled block

  // pass 2: markdown structure
  tree.iterate({ enter: n => {
    const { name, from, to } = n;
    if (skip(from, to)) return false;
    const node = n.node;
    if (/^ATXHeading[1-6]$/.test(name)) {
      lineDeco(from, 'cm-heading cm-h' + name.slice(-1));
      if (!isActive(from)) for (const hm of node.getChildren('HeaderMark')) {
        if (hm.from === from) hide(hm.from, doc.sliceString(hm.to, hm.to + 1) === ' ' ? hm.to + 1 : hm.to); // leading "## "
        else hide(doc.sliceString(hm.from - 1, hm.from) === ' ' ? hm.from - 1 : hm.from, hm.to);        // optional closing " ##"
      }
      return;
    }
    if (/^SetextHeading[12]$/.test(name)) { lineDeco(from, 'cm-heading cm-h' + name.slice(-1)); return; }
    switch (name) {
      case 'FencedCode': {
        const first = doc.lineAt(from).number, last = doc.lineAt(to).number;
        eachLine(from, to, (l, num) => lineDeco(l.from, 'cm-codeblock' + (num === first ? ' cm-codeblock-begin' : '') + (num === last ? ' cm-codeblock-end' : '')));
        if (!isActive(from, to)) { const f = doc.lineAt(from), l = doc.lineAt(to); mark(f.from, f.to, 'cm-code-fence'); if (l.number !== f.number) mark(l.from, l.to, 'cm-code-fence'); }
        return false;
      }
      case 'CodeBlock': eachLine(from, to, l => lineDeco(l.from, 'cm-codeblock')); return false;
      case 'InlineCode':
        mark(from, to, 'cm-inline-code');
        if (!isActive(from)) for (const cm of node.getChildren('CodeMark')) hide(cm.from, cm.to);
        return false;
      case 'Escape': // \* shows as *
        if (!isActive(from)) hide(from, from + 1); return;
      case 'EmphasisMark': case 'StrikethroughMark':
        if (!isActive(from)) hide(from, to); return;
      case 'Link': {
        const marks = node.getChildren('LinkMark'); const url = node.getChild('URL');
        if (marks.length < 2 || doc.sliceString(marks[0].from, marks[0].to) !== '[') return;
        const tf = marks[0].to, tt = marks[1].from; const href = url ? doc.sliceString(url.from, url.to) : '';
        if (!href) return;
        if (isActive(from)) { mark(from, to, 'cm-link-src', { 'data-url': href }); return false; }
        hide(from, tf); hide(tt, to); mark(tf, tt, 'cm-md-link cm-link-click', { 'data-url': href, title: href });
        return false;
      }
      case 'Image': {
        const url = node.getChild('URL'); if (!url) return false;
        const href = doc.sliceString(url.from, url.to), marks = node.getChildren('LinkMark'), img = H.image && H.image(href, true);
        if (img && marks.length > 1) { picture(from, to, { img, pre: '![', label: text.slice(marks[0].to, marks[1].from), post: text.slice(marks[1].from, to) }); return false; }
        const w = new DomWidget('img:' + href, () => { const s = el('span', 'cm-embed'); const e = H.embed ? H.embed(href, '', true) : null; if (e) s.appendChild(e); return s; });
        if (isActive(from)) after(to, w); else replaceWith(from, to, w);
        return false;
      }
      case 'URL': {
        const p = node.parent && node.parent.name;
        if (p === 'Link' || p === 'Image' || p === 'LinkReference') return;
        const href = doc.sliceString(from, to);
        mark(from, to, isActive(from) ? 'cm-link-src' : 'cm-md-link cm-link-click', { 'data-url': href });
        return;
      }
      case 'Autolink':
        if (!isActive(from)) for (const lm of node.getChildren('LinkMark')) hide(lm.from, lm.to);
        return;
      case 'ListItem': {
        // Obsidian-style list line: indentation drawn at a fixed width per level, the marker in a fixed-width
        // slot, and wrapped text lining up under the item's text (hanging indent)
        const lm = node.getChild('ListMark'); if (!lm) return;
        const line = doc.lineAt(lm.from);
        if (doc.sliceString(line.from, lm.from).trim() !== '') { // list inside a quote/callout: just draw the bullet
          if (node.parent.name === 'BulletList' && !node.getChild('Task') && !isActive(line.from)) replaceWith(lm.from, lm.to, new TextWidget('•', 'cm-bullet cm-bullet-inline'));
          return;
        }
        let depth = -1; for (let p = node.parent; p; p = p.parent) if (p.name === 'BulletList' || p.name === 'OrderedList') depth++;
        decos.push(Decoration.line({ class: 'cm-list-line', attributes: { style: `--d:${Math.max(0, depth)}` } }).range(line.from));
        hide(line.from, lm.from); // raw tabs/spaces; the level sets the indent instead
        const markEnd = doc.sliceString(lm.to, lm.to + 1) === ' ' ? lm.to + 1 : lm.to;
        // The bullet (or checkbox) shows even on the line being edited, as soon as "- " is typed. The raw marker only
        // comes back when the cursor is inside it (between "-" and the space) or a selection covers part of it.
        const rawMarker = to => cursorIn(lm.from + 1, to - 1);
        const task = node.getChild('Task'); const tm = task && task.getChild('TaskMarker');
        if (tm) {
          const checked = /x/i.test(doc.sliceString(tm.from, tm.to));
          const end = doc.sliceString(tm.to, tm.to + 1) === ' ' ? tm.to + 1 : tm.to;
          if (end === tm.to || rawMarker(end)) mark(lm.from, end, 'cm-list-mark'); else replaceWith(lm.from, end, new CheckboxWidget(checked));
          if (checked) mark(end, line.to, 'cm-task-done');
        } else if (node.parent.name === 'BulletList' && markEnd > lm.to && !rawMarker(markEnd)) replaceWith(lm.from, markEnd, new TextWidget('•', 'cm-bullet'));
        else mark(lm.from, markEnd, 'cm-list-mark');
        return;
      }
      case 'Blockquote': {
        const firstLine = doc.lineAt(from);
        const cm = /^(\s*>\s*)\[!([\w-]+)\]([+-]?)[ \t]*(.*)$/.exec(firstLine.text);
        if (cm) {
          const type = cm[2].toLowerCase(), rgb = CALLOUT[type] || CALLOUT.note;
          eachLine(from, to, (l, num) => lineDeco(l.from, 'cm-callout' + (num === firstLine.number ? ' cm-callout-first' : ''), { style: `--cc:${rgb}` }));
          if (!isActive(firstLine.from)) {
            const s = firstLine.from + cm[1].length, e = s + 3 + cm[2].length + cm[3].length;
            const title = cm[4].trim();
            replaceWith(s, e, new TextWidget(title ? '' : type[0].toUpperCase() + type.slice(1), 'cm-callout-label'));
            mark(e, firstLine.to, 'cm-callout-title');
          }
        } else eachLine(from, to, l => lineDeco(l.from, 'cm-quote'));
        return;
      }
      case 'QuoteMark':
        if (!isActive(from)) hide(from, doc.sliceString(to, to + 1) === ' ' ? to + 1 : to);
        return;
      case 'HorizontalRule':
        if (!isActive(from)) replaceWith(from, to, new TextWidget('', 'cm-hr'));
        return;
    }
  } });

  // Obsidian syntax the markdown parser doesn't know: [[links]], ![[embeds]], ==highlights==, $math$, #tags
  const ok = (from, to) => !inRanges(code, from, to) && !inRanges(blocks, from, to);
  for (const m of text.matchAll(/(!?)\[\[([^\]\n]+?)\]\]/g)) {
    const from = m.index, to = from + m[0].length; if (!ok(from, to)) continue;
    const inner = m[2].replace(/\\\|/g, '|'); const pipe = inner.indexOf('|');
    const target = pipe >= 0 ? inner.slice(0, pipe) : inner; const alias = pipe >= 0 ? inner.slice(pipe + 1) : '';
    if (m[1]) { // embed
      const img = H.image && H.image(target.trim(), false); if (img) { picture(from, to, { img, wiki: true, pre: '![[' + target, label: alias, post: ']]' }); continue; }
      const w = new DomWidget('emb:' + inner, () => { const s = el('span', 'cm-embed'); const e = H.embed ? H.embed(target.trim(), alias.trim(), false) : null; if (e) s.appendChild(e); return s; });
      if (isActive(from)) { mark(from, to, 'cm-embed-src'); after(to, w); } else replaceWith(from, to, w);
      continue;
    }
    const resolved = H.isResolved ? H.isResolved(target) : true;
    if (isActive(from)) { mark(from, to, 'cm-link-src cm-wikilink-src', { 'data-wiki': target }); continue; }
    const shownFrom = pipe >= 0 ? from + 2 + pipe + 1 : from + 2;
    hide(from, shownFrom); hide(to - 2, to);
    mark(shownFrom, to - 2, 'cm-wikilink cm-link-click' + (resolved ? '' : ' cm-unresolved'), { 'data-wiki': target, title: target });
  }
  for (const m of text.matchAll(/==(?=\S)([^\n=]*?\S)==/g)) {
    const from = m.index, to = from + m[0].length; if (!ok(from, to)) continue;
    mark(from, to, 'cm-highlight');
    if (!isActive(from)) { hide(from, from + 2); hide(to - 2, to); }
  }
  for (const m of text.matchAll(/(?<![$\\])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\d$])/g)) {
    const from = m.index, to = from + m[0].length; if (!ok(from, to)) continue;
    if (isActive(from)) mark(from, to, 'cm-math-src');
    else replaceWith(from, to, new DomWidget('mi:' + m[1], () => { const s = el('span', 'cm-math-inline'); s.innerHTML = H.renderMath ? H.renderMath(m[1], false) : m[0]; return s; }));
  }
  for (const m of text.matchAll(/(^|[ \t(])(#[\p{L}_][\p{L}\p{N}_\/-]*)/gmu)) {
    const from = m.index + m[1].length, to = from + m[2].length; if (!ok(from, to)) continue;
    const line = doc.lineAt(from); if (/^#{1,6}\s/.test(line.text) && from === line.from) continue;
    mark(from, to, 'cm-tag');
  }
  // the blank line between two paragraphs is drawn as a small gap
  const cur = state.field(focusField, false) && state.selection.main.empty ? doc.lineAt(state.selection.main.head).number : 0;
  for (const run of lineInfo(state).runs) for (let n = run.a; n <= run.b; n++) if (isGapIn(run, n, cur)) lineDeco(doc.line(n).from, 'cm-gap');
  const set = Decoration.set(decos, true); imageSets.set(set, Decoration.set(images, true)); return set;
}

const livePreviewField = StateField.define({
  create: state => safeBuild(state),
  update(value, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some(e => e.is(refreshEffect) || e.is(focusEffect)) || syntaxTree(tr.state) !== syntaxTree(tr.startState)) return safeBuild(tr.state);
    return value;
  },
  provide: f => [EditorView.decorations.from(f), EditorView.atomicRanges.of(view => imagesIn(view.state))],
});
function safeBuild(state) { try { return buildDecorations(state); } catch (e) { console.error('live preview', e); return Decoration.none; } }

/* ---------------- collapsing sections under a heading (like Word) ----------------
   Each heading gets an arrow in the left margin (shown on hover, always shown when collapsed). Collapsing a heading hides
   everything after it up to the next heading of the same or a higher level, so collapsing an H1 hides its H2s too.
   Which headings are collapsed is remembered per note (hooks getFolds / setFolds). */
const headingCache = new WeakMap();
function headingList(state) {
  let list = headingCache.get(state); if (list) return list;
  const doc = state.doc, tree = ensureSyntaxTree(state, doc.length, 200) || syntaxTree(state);
  list = [];
  tree.iterate({ enter: n => {
    const m = /^(ATX|Setext)Heading([1-6])$/.exec(n.name);
    if (m) {
      const first = doc.lineAt(n.from), last = doc.lineAt(n.to); // a Setext heading's underline is part of it
      list.push({ from: first.from, end: last.to, level: +m[2], text: first.text.replace(/^\s*#{1,6}\s*/, '').replace(/\s+#+\s*$/, '').trim() });
      return false;
    }
    if (n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'HTMLBlock' || n.name === 'CommentBlock') return false;
  } });
  headingCache.set(state, list);
  return list;
}
// the part of the note a heading collapses: from the end of the heading line to the last non-blank line of its section
function sectionRange(state, h) {
  const list = headingList(state), i = list.indexOf(h);
  let next = null; for (let j = i + 1; j < list.length; j++) if (list[j].level <= h.level) { next = list[j]; break; }
  const stop = next ? Math.max(h.end, next.from - 1) : state.doc.length;
  const to = h.end + state.sliceDoc(h.end, stop).trimEnd().length;
  return to > h.end ? { from: h.end, to } : null;
}
const headingAt = (state, pos) => { const from = state.doc.lineAt(pos).from; return headingList(state).find(h => h.from === from); };
function foldedAt(state, from) { let found = null; foldedRanges(state).between(from, from, (a, b) => { if (a === from) found = { from: a, to: b }; }); return found; }
function toggleSection(view, pos) {
  const { state } = view; const h = headingAt(state, pos); if (!h) return false;
  const open = foldedAt(state, h.end);
  if (open) { view.dispatch({ effects: unfoldEffect.of(open) }); return true; }
  const r = sectionRange(state, h); if (!r) return false;
  const sel = state.selection.main; // don't leave the cursor inside the hidden part
  view.dispatch({ effects: foldEffect.of(r), selection: sel.head > r.from && sel.head <= r.to ? { anchor: h.end } : undefined });
  return true;
}
class FoldToggle extends WidgetType {
  constructor(folded) { super(); this.folded = folded; }
  eq(o) { return o.folded === this.folded; }
  toDOM(view) {
    const s = el('span', 'cm-fold-toggle' + (this.folded ? ' is-folded' : ''), '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    s.title = this.folded ? 'Expand section' : 'Collapse section';
    s.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggleSection(view, view.posAtDOM(s)); });
    return s;
  }
  ignoreEvent() { return true; }
}
function buildToggles(state) {
  const decos = [];
  for (const h of headingList(state)) {
    const r = sectionRange(state, h); const folded = !!foldedAt(state, h.end);
    if (!r && !folded) continue; // nothing under it to collapse
    decos.push(Decoration.line({ class: 'cm-fold-line' + (folded ? ' cm-folded' : '') }).range(h.from));
    decos.push(Decoration.widget({ widget: new FoldToggle(folded), side: -1 }).range(h.from));
  }
  return Decoration.set(decos, true);
}
// not only by the fold effects: CodeMirror also expands a section when the cursor moves into it, and an edit can rename its heading
const foldsChanged = u => foldedRanges(u.startState) !== foldedRanges(u.state);
const foldToggleField = StateField.define({
  create: buildToggles,
  update(v, tr) { return tr.docChanged || foldsChanged(tr) || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? buildToggles(tr.state) : v; },
  provide: f => EditorView.decorations.from(f),
});
// headings are saved by level and text (and which occurrence, for repeated headings). The text drops Markdown
// punctuation so a heading gets the same key here as in Reading view, where it's rendered.
export const foldKeyText = s => s.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_~=`#\\]/g, '').replace(/\s+/g, ' ').trim();
function headingKeys(state) {
  const seen = {}; return headingList(state).map(h => { const k = h.level + '|' + foldKeyText(h.text); seen[k] = (seen[k] || 0) + 1; return { h, key: seen[k] > 1 ? k + '|' + seen[k] : k }; });
}
const foldedKeys = state => headingKeys(state).filter(({ h }) => foldedAt(state, h.end)).map(x => x.key);
function restoreFolds(view, keys) {
  if (!keys || !keys.length) return;
  const want = new Set(keys), effects = [];
  for (const { h, key } of headingKeys(view.state)) if (want.has(key)) { const r = sectionRange(view.state, h); if (r) effects.push(foldEffect.of(r)); }
  if (effects.length) view.dispatch({ effects });
}
const folding = [
  codeFolding({ placeholderDOM: (view, onclick) => { const s = el('span', 'cm-fold-more', '…'); s.title = 'Expand section'; s.onclick = onclick; return s; } }),
  Prec.high(foldService.of((state, from) => { const h = headingList(state).find(x => x.from === from); return h ? sectionRange(state, h) : null; })),
  foldToggleField,
  // moving the cursor into a collapsed section (Find, the outline, a link to a heading) opens it
  EditorState.transactionExtender.of(tr => {
    if (!tr.selection) return null;
    const effects = [];
    foldedRanges(tr.state).between(0, tr.state.doc.length, (a, b) => { if (tr.selection.ranges.some(r => r.head > a && r.head < b)) effects.push(unfoldEffect.of({ from: a, to: b })); });
    return effects.length ? { effects } : null;
  }),
  EditorView.updateListener.of(u => { if (H.setFolds && foldsChanged(u)) H.setFolds(foldedKeys(u.state)); }),
];

/* ---------------- comments ----------------
   The page keeps the threads (text, replies, resolved); the editor keeps track of the text each one is about. A comment
   moves along as you type around it. If its text is deleted it becomes "lost": it remembers the text and what was around
   it (an anchor), and attaches itself again when that text comes back (undo, cut and paste). The same anchors are saved
   with the note, to find the text again after the note was changed in another app. */
const CONTEXT = 40, QUOTE_MAX = 400, QUOTE_END = 100;
export function makeAnchor(text, from, to) {
  const long = to - from > QUOTE_MAX; // a very long selection is saved as its start and its end
  return { quote: text.slice(from, long ? from + QUOTE_MAX : to), ...(long ? { quoteEnd: text.slice(to - QUOTE_END, to) } : {}),
    before: text.slice(Math.max(0, from - CONTEXT), from), after: text.slice(to, to + CONTEXT), pos: from };
}
export function findAnchor(text, a) {
  if (!a || !a.quote) return null;
  const squash = s => s.replace(/\s+/g, ''), before = squash(a.before || ''), after = squash(a.after || ''), hits = []; // spacing doesn't count
  for (let i = text.indexOf(a.quote); i >= 0 && hits.length < 2000; i = text.indexOf(a.quote, i + 1)) {
    let to = i + a.quote.length;
    if (a.quoteEnd) { const e = text.indexOf(a.quoteEnd, to - QUOTE_END); if (e < 0) continue; to = e + a.quoteEnd.length; }
    const b = squash(text.slice(Math.max(0, i - 4 * CONTEXT), i)), f = squash(text.slice(to, to + 4 * CONTEXT)); let score = 0;
    for (let k = 1; k <= before.length && b[b.length - k] === before[before.length - k]; k++) score++;
    for (let k = 0; k < after.length && f[k] === after[k]; k++) score++;
    hits.push({ from: i, to, score, dist: Math.abs(i - (a.pos || 0)) });
  }
  hits.sort((x, y) => y.score - x.score || x.dist - y.dist);
  const h = hits[0]; if (!h) return null;
  // the same words somewhere else don't count, unless what's around them matches or they're distinctive enough
  if (h.score < Math.min(8, before.length + after.length) && !(hits.length === 1 && a.quote.length >= 12)) return null;
  return { from: h.from, to: h.to };
}
const setCommentsEffect = StateEffect.define(); // { list: [{ id, hidden, from, to } or { id, hidden, lost: anchor }], active: id }
const commentField = StateField.define({
  create: () => ({ list: [], active: null, decos: Decoration.none }),
  update(v, tr) {
    let { list, active } = v; const set = tr.effects.find(e => e.is(setCommentsEffect));
    if (set) ({ list, active } = set.value);
    else if (!tr.docChanged || !list.length) return v;
    else {
      let text = null, old = null;
      const now = () => text ??= tr.newDoc.toString(), was = () => old ??= tr.startState.doc.toString();
      list = list.map(c => {
        let lost = c.lost;
        if (!lost) {
          const from = tr.changes.mapPos(c.from, 1), to = tr.changes.mapPos(c.to, -1);
          if (from < to) return { ...c, from, to };
          lost = makeAnchor(was(), c.from, c.to);
        }
        const r = findAnchor(now(), lost);
        return r ? { id: c.id, hidden: c.hidden, ...r } : { id: c.id, hidden: c.hidden, lost };
      });
    }
    const decos = Decoration.set(list.filter(c => !c.lost && c.from < c.to && (!c.hidden || c.id === active)).map(c =>
      Decoration.mark({ class: 'cm-comment' + (c.id === active ? ' is-active' : ''), attributes: { 'data-comment': c.id } }).range(c.from, c.to)), true);
    return { list, active, decos };
  },
  provide: f => EditorView.decorations.from(f, v => v.decos),
});
// the text a new comment would be about: the selection in the note or in the table cell being edited
function commentTarget(view) {
  const { state } = view; let { from, to } = state.selection.main, coords = null; if (selectedImage(state)) return null;
  const box = document.activeElement && document.activeElement.closest('.cm-grid .cell.editing');
  if (box && view.dom.contains(box)) {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return null;
    const rg = sel.getRangeAt(0); if (!box.contains(rg.startContainer) || !box.contains(rg.endContainer)) return null;
    const wrap = box.closest('.cm-grid-widget'), td = box.parentElement, span = cellSpan(wrap._src, +td.dataset.r, +td.dataset.c); if (!span) return null;
    const upTo = (node, off) => { const r = document.createRange(); r.selectNodeContents(box); r.setEnd(node, off); return cellToMd(r.toString()).length; };
    const base = view.posAtDOM(wrap) + span.from - (box.textContent.length - box.textContent.trimStart().length);
    from = base + upTo(rg.startContainer, rg.startOffset); to = base + upTo(rg.endContainer, rg.endOffset);
    coords = rg.getBoundingClientRect();
  }
  const text = state.sliceDoc(from, to); if (!text.trim()) return null;
  from += text.length - text.trimStart().length; to -= text.length - text.trimEnd().length;
  coords ||= view.coordsAtPos(state.selection.main.head);
  return { from, to, top: coords ? coords.top : null };
}

/* ---------------- clicks on rendered links ---------------- */
const linkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    const target = e.target.closest('[data-wiki], [data-url]'); if (!target) return false;
    const rendered = target.closest('.cm-link-click');
    if (!rendered && !(e.ctrlKey || e.metaKey)) return false; // raw text on the line being edited: Ctrl+click to follow
    e.preventDefault();
    const t = rendered || target;
    if (t.dataset.wiki != null) H.openWiki && H.openWiki(t.dataset.wiki); else H.openUrl && H.openUrl(t.dataset.url);
    return true;
  },
});

/* ---------------- pasting / dropping images ---------------- */
const imageFiles = dt => dt ? [...dt.files].filter(f => f.type.startsWith('image/')) : [];
async function insertImages(view, files, at) {
  const links = [];
  for (const f of files) { const name = H.saveImage ? await H.saveImage(f) : null; if (name) links.push(`![[${name}]]`); }
  if (!links.length) return;
  const pos = at == null ? view.state.selection.main : { from: Math.min(at, view.state.doc.length), to: Math.min(at, view.state.doc.length) };
  const text = links.join('\n');
  view.dispatch({ changes: { from: pos.from, to: pos.to, insert: text }, selection: { anchor: pos.from + text.length }, scrollIntoView: true });
}
const imageInput = EditorView.domEventHandlers({
  paste(e, view) {
    const own = H.ownImage && e.clipboardData && H.ownImage(e.clipboardData.getData('text/html')); // a picture copied from a note: the same file and size again
    if (own) { e.preventDefault(); view.dispatch(view.state.replaceSelection(own), { scrollIntoView: true, userEvent: 'input.paste' }); return true; }
    const rich = richText(e.clipboardData, view.state);
    if (rich) { e.preventDefault(); insertBlocks(view, rich); if (rich.lostImages && H.lostImages) H.lostImages(rich.lostImages); return true; }
    const files = imageFiles(e.clipboardData); if (!files.length || e.clipboardData.getData('text/plain').trim()) return false; // (Excel and Word add a picture of the text)
    e.preventDefault(); insertImages(view, files, null); return true;
  },
  copy: (e, view) => copyRich(e, view), cut: (e, view) => copyRich(e, view, true),
  drop(e, view) {
    const files = imageFiles(e.dataTransfer); if (!files.length) return false;
    e.preventDefault();
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    insertImages(view, files, pos == null ? view.state.selection.main.head : pos); return true;
  },
});

/* ---------------- pasting and copying formatted text ----------------
   Text from Word, Google Docs or a web page comes with its formatting as HTML, which becomes Markdown (see paste.js).
   Ctrl+Shift+V pastes only the text: the browser then leaves the HTML out. Copied text goes out both ways: as Markdown, for
   plain text boxes and for this editor, and as formatted text for apps such as Word. */
const OWN = 'text/x-notes-markdown';
function richText(data, state) {
  const html = data && data.getData('text/html'), plain = data ? data.getData('text/plain') : '';
  if (!html || [...data.types].some(x => x === OWN || x === 'vscode-editor-data')) return null;
  const { main } = state.selection, { kind } = lineInfo(state);
  if (kind[state.doc.lineAt(main.from).number] === CODE || kind[state.doc.lineAt(main.to).number] === CODE) return null; // in code, maths or properties
  let r; try { r = htmlToMarkdown(html, serializeTable); } catch (e) { console.error('paste', e); return null; }
  if (imageFiles(data).length && r.blocks.every(b => /^!\[[^\]]*\]\([^)]*\)$/.test(b.md))) return null; // a picture copied from a web page: save the picture itself
  // nothing but text, and that text is Markdown: someone copied Markdown from a web page
  if (!r.blocks.length || (!r.formatted && (r.blocks.length < 2 || /^(#{1,6} |[-*+] |\d+\. |> |```|\|.*\|)|\*\*|\[\[/m.test(plain)))) return null;
  return r;
}
// put pasted blocks at the cursor: the first and last join the text around it if they're ordinary paragraphs
function insertBlocks(view, { blocks }) {
  const { state } = view, doc = state.doc, { from, to } = state.selection.main, line = doc.lineAt(from), last = doc.lineAt(to);
  const prefix = LINE_PREFIX.exec(line.text)[0], before = doc.sliceString(line.from, from), after = doc.sliceString(to, last.to);
  const quote = /^\s*(?:>\s?)+/.exec(line.text)?.[0] || '', inList = !quote && /^\s*(?:[-*+]|\d+[.)])\s/.test(prefix), indent = /^\s*/.exec(line.text)[0];
  let start = from, list = [...blocks], text = '';
  const join = (a, b) => a.kind === 'li' && b.kind === 'li' ? '\n' : '\n\n';
  if (inList) { // the pasted items carry on this list; other blocks belong to the item
    list = list.map(b => ({ ...b, md: b.md.replace(/^(?=.)/gm, b.kind === 'li' ? indent : indent + '\t') }));
    if (list[0].kind === 'li' && before.trim() === prefix.trim()) start = line.from; // on an empty item: replaces it
    else if (list[0].kind === 'p') list[0] = { ...list[0], md: list[0].md.slice(indent.length + 1) };
  }
  list.forEach((b, i) => { text += (i ? join(list[i - 1], b) : '') + b.md; });
  const head = doc.sliceString(line.from, start), one = list.length === 1 && list[0].kind === 'p';
  let pre = '', post = '';
  if (head.trim() && list[0].kind !== 'p') pre = inList && list[0].kind === 'li' ? '\n' : head.trim() === prefix.trim() && !inList ? '' : '\n\n';
  else if (!head.trim() && !one && line.number > 1 && !BLANK.test(doc.line(line.number - 1).text) && !(inList && list[0].kind === 'li')) pre = '\n';
  if (after.trim()) { if (list[list.length - 1].kind !== 'p') post = '\n\n'; }
  else if (!one && last.number < doc.lines && !BLANK.test(doc.line(last.number + 1).text) && !(inList && list[list.length - 1].kind === 'li')) post = '\n';
  if (quote) text = text.replace(/\n/g, '\n' + quote);
  const insert = pre + text;
  view.dispatch({ changes: { from: start, to, insert: insert + post }, selection: { anchor: start + insert.length }, scrollIntoView: true, userEvent: 'input.paste' });
}
function copyRich(e, view, cut = false) {
  const { state } = view, sel = state.selection; if (sel.ranges.length !== 1 || sel.main.empty || !H.toHTML || !state.field(livePreviewField, false)) return false;
  if (e.target.closest && e.target.closest('.cell.editing, .title-edit, input, textarea')) return false;
  const pic = H.copyImage && selectedImage(state);
  if (pic && pic.img.path) { // (one on the internet is copied as Markdown and HTML, like text)
    e.preventDefault();
    H.copyImage(pic.img, pic.src).then(ok => { const now = selectedImage(view.state); if (ok && cut && now && now.src === pic.src) view.dispatch({ changes: view.state.selection.main, scrollIntoView: true, userEvent: 'delete.cut' }); });
    return true;
  }
  const text = state.sliceDoc(sel.main.from, sel.main.to); let html; try { html = H.toHTML(text); } catch (err) { console.error('copy', err); return false; }
  e.clipboardData.setData('text/plain', text.replace(/\n/g, '\r\n')); e.clipboardData.setData('text/html', html); e.clipboardData.setData(OWN, '1');
  e.preventDefault();
  if (cut) view.dispatch({ changes: sel.main, scrollIntoView: true, userEvent: 'delete.cut' });
  return true;
}

/* ---------------- find and replace (Ctrl+F) ---------------- */
const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const MAX_MATCHES = 5000;
let showReplace = false;
function findBox(view) {
  const dom = el('div', 'find-box', `
    <button class="fb-btn fb-more" title="Replace">${icon('m9 18 6-6-6-6')}</button>
    <div class="fb-field"><input class="fb-find" main-field="true" placeholder="Find in this note" aria-label="Find" spellcheck="false" autocomplete="off"><span class="fb-count"></span></div>
    <button class="fb-btn fb-case" title="Match case">Aa</button>
    <button class="fb-btn fb-prev" title="Previous match (Shift+Enter)">${icon('m6 15 6-6 6 6')}</button>
    <button class="fb-btn fb-next" title="Next match (Enter)">${icon('m6 9 6 6 6-6')}</button>
    <button class="fb-btn fb-close" title="Close (Esc)">${icon('M6 6l12 12M18 6 6 18')}</button>
    <div class="fb-replace"><div class="fb-field"><input class="fb-with" placeholder="Replace with" aria-label="Replace with" spellcheck="false" autocomplete="off"></div>
      <button class="fb-text fb-one">Replace</button><button class="fb-text fb-all">Replace all</button></div>`);
  const $ = c => dom.querySelector('.' + c), find = $('fb-find'), replace = $('fb-with');
  let query = getSearchQuery(view.state), found = null; // found: the matches in this version of the note
  const matches = state => {
    if (found && found.doc === state.doc && found.query.eq(query)) return found.list;
    const list = [];
    if (query.valid) for (const c = query.getCursor(state); list.length < MAX_MATCHES;) { const m = c.next(); if (m.done) break; list.push(m.value); }
    found = { doc: state.doc, query, list }; return list;
  };
  const draw = state => {
    const list = matches(state), { from, to } = state.selection.main, i = list.findIndex(m => m.from === from && m.to === to);
    const total = list.length === MAX_MATCHES ? MAX_MATCHES + '+' : list.length;
    $('fb-count').textContent = !query.search ? '' : !list.length ? 'No matches' : i < 0 ? `${total} found` : `${i + 1} of ${total}`;
    dom.classList.toggle('none', !!query.search && !list.length);
    for (const c of ['fb-prev', 'fb-next', 'fb-one', 'fb-all']) $(c).disabled = !list.length;
    $('fb-case').classList.toggle('on', query.caseSensitive);
    dom.classList.toggle('replacing', showReplace); $('fb-more').title = showReplace ? 'Hide replace' : 'Replace';
  };
  const change = (caseSensitive = query.caseSensitive) => {
    const q = new SearchQuery({ search: find.value, replace: replace.value, caseSensitive, literal: true }); if (q.eq(query)) return;
    const moved = q.search !== query.search || q.caseSensitive !== query.caseSensitive; query = q;
    // go to the first match from here while you type
    const list = matches(view.state), at = view.state.selection.main.from, m = moved && (list.find(m => m.from >= at) || list[0]);
    view.dispatch({ effects: [setSearchQuery.of(q), ...(m ? [EditorView.scrollIntoView(m.from, { y: 'nearest', yMargin: 100 })] : [])], selection: m ? { anchor: m.from, head: m.to } : undefined, userEvent: 'select.search' });
  };
  dom.addEventListener('input', () => change());
  dom.addEventListener('keydown', e => {
    if (runScopeHandlers(view, e, 'search-panel')) return e.preventDefault(); // Esc, F3, Ctrl+G
    if (e.key !== 'Enter' || !e.target.matches('input')) return;
    e.preventDefault(); if (e.target === replace) replaceNext(view); else (e.shiftKey ? findPrevious : findNext)(view);
  });
  dom.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // keep typing in the field
  const click = { 'fb-more': () => { showReplace = !showReplace; draw(view.state); (showReplace ? replace : find).focus(); }, 'fb-case': () => change(!query.caseSensitive),
    'fb-prev': () => findPrevious(view), 'fb-next': () => findNext(view), 'fb-one': () => replaceNext(view), 'fb-all': () => replaceAll(view), 'fb-close': () => closeSearchPanel(view) };
  for (const [c, run] of Object.entries(click)) $(c).addEventListener('click', run);
  find.value = query.search; replace.value = query.replace; draw(view.state);
  return { dom, top: true, mount() { find.select(); }, update(u) {
    for (const tr of u.transactions) for (const e of tr.effects) if (e.is(setSearchQuery) && !e.value.eq(query)) { query = e.value; find.value = query.search; replace.value = query.replace; }
    if (u.docChanged || u.selectionSet || u.transactions.some(tr => tr.effects.some(e => e.is(setSearchQuery)))) draw(u.state);
  } };
}

/* ---------------- looks ---------------- */
const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: '650', color: 'var(--heading)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--link)' },
  { tag: t.url, color: 'var(--faint)' },
  { tag: t.monospace, fontFamily: 'var(--mono)' },
  { tag: t.processingInstruction, color: 'var(--faint)' },
  { tag: t.quote, color: 'var(--muted)' },
  { tag: t.contentSeparator, color: 'var(--faint)' },
  { tag: t.meta, color: 'var(--faint)' },
]);
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--canvas, var(--bg))', color: 'var(--text)', fontSize: '16px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font)', lineHeight: '1.7', overflow: 'auto' },
  // --page* are set by the light "page" colour mode: the note sits on a white sheet, like a Word document
  '.cm-content': { maxWidth: '840px', margin: 'var(--page-margin, 0 auto)', padding: '24px 40px 40vh', caretColor: 'var(--text)', backgroundColor: 'var(--page, transparent)', boxShadow: 'var(--page-shadow, none)' },
  '.cm-line': { padding: '0 2px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)', borderLeftWidth: '1.5px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgba(138,92,245,.35)' },
  '.cm-panels': { backgroundColor: 'var(--bg2)', color: 'var(--text)', borderColor: 'var(--border)' },
  '.cm-panels-top': { position: 'absolute', top: '10px', right: '22px', left: 'auto', maxWidth: 'calc(100% - 32px)', backgroundColor: 'transparent', border: 'none' }, // the find box floats over the note
  '.cm-panels-bottom input, .cm-panels-bottom button': { color: 'var(--text)', backgroundColor: 'var(--bg3)', border: '1px solid #444', borderRadius: '4px' },
  '.cm-searchMatch': { backgroundColor: 'rgba(255,208,0,.3)' },
  '.cm-searchMatch-selected': { backgroundColor: 'rgba(255,208,0,.6)' },
}, { dark: true });

/* ---------------- paragraphs (like Word) ----------------
   Markdown separates paragraphs with a blank line. Enter adds that line, it's drawn as a small gap (see buildDecorations),
   and the cursor skips it, so it acts as space between paragraphs and not as a line. Shift+Enter is a line break within the
   paragraph. With several blank lines in a row, every other one is a gap: the rest are empty paragraphs.
   Source mode shows the lines as they are and has none of this. */
const BLANK = /^[ \t]*$/, CODE = 1, TABLE = 2;
const infoCache = new WeakMap();
function lineInfo(state) { // kind[n]: what a line is part of, if it isn't normal text; runs: the blank lines a..b in a row
  let info = infoCache.get(state); if (info) return info;
  const doc = state.doc, text = doc.toString(), kind = new Uint8Array(doc.lines + 2), runs = [];
  const set = (from, to, k) => { for (let n = doc.lineAt(from).number, b = doc.lineAt(to).number; n <= b; n++) kind[n] = k; };
  (ensureSyntaxTree(state, doc.length, 200) || syntaxTree(state)).iterate({ enter: n => {
    if (/^(FencedCode|CodeBlock|HTMLBlock|CommentBlock|HorizontalRule)$/.test(n.name)) { set(n.from, n.to, CODE); return false; }
    if (n.name === 'Table') { set(n.from, n.to, TABLE); return false; }
  } });
  for (const m of text.matchAll(/^[ \t]*\$\$[\s\S]+?\$\$[ \t]*$/gm)) if (!kind[doc.lineAt(m.index).number]) set(m.index, m.index + m[0].length, CODE);
  const fm = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?=\n|$)/.exec(text); if (fm) set(0, fm[0].length, CODE);
  let n = 0;
  for (const l of doc.iterLines()) if (n++, !kind[n] && BLANK.test(l)) { const last = runs[runs.length - 1]; if (last && last.b === n - 1) last.b = n; else runs.push({ a: n, b: n }); }
  info = { kind, runs }; infoCache.set(state, info); return info;
}
// counted from the text above, or from the cursor if it's on one of these lines, because the line you're on is never a gap
const isGapIn = (run, n, cur = 0) => cur >= run.a && cur <= run.b ? (n - cur) % 2 !== 0 : (n - run.a) % 2 === (run.a === 1 ? 1 : 0);
const isGap = (state, n) => { const run = lineInfo(state).runs.find(r => n >= r.a && n <= r.b); return !!run && isGapIn(run, n); };
const paragraphMode = state => state.selection.ranges.length === 1 && !!state.field(livePreviewField, false);
const hasPrefix = text => !!LINE_PREFIX.exec(text)[0].trim();
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });

function enter(view) {
  const { state } = view, doc = state.doc, sel = state.selection.main; if (!paragraphMode(state)) return false;
  const line = doc.lineAt(sel.from), last = doc.lineAt(sel.to), info = lineInfo(state);
  if (info.kind[line.number] || info.kind[last.number]) return false;
  const isHeading = l => headingList(state).some(h => l.from >= h.from && l.from <= h.end), heading = isHeading(line), blank = BLANK.test(line.text);
  const under = n => n < view.state.doc.lines && !BLANK.test(view.state.doc.line(n + 1).text); // text right below: keep it apart from the new paragraph
  if (!heading && !blank) { // in a list or quote: the next item
    if (!sel.empty && hasPrefix(line.text)) return false;
    if (sel.empty && continueMarkup(view)) {
      const l = view.state.doc.lineAt(view.state.selection.main.head); // that ended the list: start a paragraph
      if (l.text === '' && l.number > 1 && !BLANK.test(view.state.doc.line(l.number - 1).text))
        view.dispatch({ changes: { from: l.from, insert: under(l.number) ? '\n\n' : '\n' }, selection: { anchor: l.from + 1 }, scrollIntoView: true, userEvent: 'input' });
      return true;
    }
  }
  const before = doc.sliceString(line.from, sel.from).trim(), rest = doc.sliceString(sel.to, last.to), prev = line.number > 1 ? doc.line(line.number - 1) : null;
  const from = before ? sel.from : line.from, to = sel.to + rest.length - rest.trimStart().length;
  let count = 2;
  if (heading && before) count = 1; // headings have their own spacing
  else if (blank) count = isGap(state, line.number) ? 1 : 2;
  else if (!before && rest.trim() && prev && !BLANK.test(prev.text) && !info.kind[prev.number] && !isHeading(prev)) count = 1; // a line break becomes a new paragraph
  view.dispatch({ changes: { from, to, insert: '\n'.repeat(count + (!rest.trim() && under(last.number) ? 1 : 0)) }, selection: { anchor: from + count }, scrollIntoView: true, userEvent: 'input' });
  return true;
}
// Backspace at the start of a paragraph, or Delete at the end of one, joins it to its neighbour
function joinParagraphs(forward) {
  return ({ state, dispatch }) => {
    const { doc, selection: { main } } = state; if (!paragraphMode(state) || !main.empty) return false;
    const line = doc.lineAt(main.head), step = forward ? 1 : -1, n = line.number;
    if (main.head !== (forward ? line.to : line.from) || n + 2 * step < 1 || n + 2 * step > doc.lines || !isGap(state, n + step)) return false;
    const other = doc.line(n + 2 * step), lower = forward ? other : line, { kind } = lineInfo(state);
    if (!BLANK.test(line.text) && !BLANK.test(other.text)) {
      if (kind[other.number] === TABLE) return true; // nothing can be joined to a table
      if (kind[other.number] || kind[n] || hasPrefix(lower.text)) return false;
    }
    const from = Math.min(line.to, other.to), to = Math.max(line.from, other.from);
    dispatch(state.update({ changes: { from, to }, selection: { anchor: from }, scrollIntoView: true, userEvent: forward ? 'delete.forward' : 'delete.backward' }));
    return true;
  };
}
// up and down step over a gap, keeping the column
function overGap(forward, extend) {
  return view => {
    const { state } = view, { main } = state.selection; if (!paragraphMode(state) || (!main.empty && !extend)) return false;
    const gapAt = r => isGap(state, state.doc.lineAt(r.head).number);
    const over = view.moveVertically(EditorSelection.cursor(main.head, main.assoc, main.bidiLevel ?? undefined, main.goalColumn), forward); if (!gapAt(over)) return false;
    const r = view.moveVertically(over, forward); if (r.head === over.head || gapAt(r)) return false;
    view.dispatch({ selection: EditorSelection.create([extend ? EditorSelection.range(main.anchor, r.head, r.goalColumn) : r]), scrollIntoView: true, userEvent: 'select' });
    return true;
  };
}
const paragraphs = [
  Prec.highest(keymap.of([
    { key: 'Enter', run: enter },
    { key: 'Backspace', run: joinParagraphs(false) }, { key: 'Mod-Backspace', run: joinParagraphs(false) },
    { key: 'Delete', run: joinParagraphs(true) }, { key: 'Mod-Delete', run: joinParagraphs(true) },
    { key: 'ArrowUp', run: overGap(false), shift: overGap(false, true) }, { key: 'ArrowDown', run: overGap(true), shift: overGap(true, true) },
  ])),
  // clicks and the other cursor keys: a cursor that lands on a gap goes to the text next to it
  EditorState.transactionFilter.of(tr => {
    const state = tr.startState, doc = state.doc; if (!tr.selection || tr.docChanged || !tr.isUserEvent('select') || !state.field(livePreviewField, false)) return tr;
    const click = tr.isUserEvent('select.pointer'); let moved = false;
    const ranges = tr.selection.ranges.map(r => {
      const l = doc.lineAt(r.head); if ((click && !r.empty) || (r.from === 0 && r.to === doc.length) || !isGap(state, l.number)) return r;
      const next = l.number < doc.lines ? doc.line(l.number + 1).from : null, prev = doc.line(l.number - 1).to, block = lineInfo(state).kind[l.number - 1];
      if (next == null && block) return r; // the last line, below a table or code: the only place to go on typing
      const head = next != null && (click ? block : r.head > state.selection.main.head) ? next : prev;
      moved = true; return r.empty ? EditorSelection.cursor(head) : EditorSelection.range(r.anchor, head);
    });
    return moved ? [tr, { selection: EditorSelection.create(ranges, tr.selection.mainIndex) }] : tr;
  }),
  // typing on the line right under a table would add a row to it
  EditorView.inputHandler.of((view, from, to, text) => {
    const { state } = view, l = state.doc.lineAt(from);
    if (from !== to || !paragraphMode(state) || !BLANK.test(l.text) || l.number < 2 || lineInfo(state).kind[l.number - 1] !== TABLE) return false;
    view.dispatch({ changes: { from: l.from, to: l.to, insert: '\n' + text }, selection: { anchor: l.from + 1 + text.length }, scrollIntoView: true, userEvent: 'input.type' });
    return true;
  }),
];

/* ---------------- formatting commands (the toolbar and Ctrl+B / Ctrl+I) ---------------- */
function toggleWrap(view, open, close = open) {
  const { state } = view;
  view.dispatch(state.changeByRange(range => {
    const before = state.sliceDoc(range.from - open.length, range.from), after = state.sliceDoc(range.to, range.to + close.length);
    if (before === open && after === close) // already wrapped: unwrap
      return { changes: [{ from: range.from - open.length, to: range.from }, { from: range.to, to: range.to + close.length }], range: EditorSelection.range(range.from - open.length, range.to - open.length) };
    const text = state.sliceDoc(range.from, range.to);
    if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close))
      return { changes: { from: range.from, to: range.to, insert: text.slice(open.length, text.length - close.length) }, range: EditorSelection.range(range.from, range.to - open.length - close.length) };
    return { changes: [{ from: range.from, insert: open }, { from: range.to, insert: close }], range: EditorSelection.range(range.from + open.length, range.to + open.length) };
  }), { scrollIntoView: true, userEvent: 'input' });
  view.focus();
}
/* Bold, italic, strikethrough, highlight and code on selected text. As in Word: if all of it already has the format, it's
   taken off just that text (the rest of a bold passage stays bold), otherwise all of it gets the format. Works out which
   text should have the format afterwards, then puts the marks around that, never across a line, a link or another format. */
const INLINE = { bold: '**', italic: '*', strike: '~~', highlight: '==', code: '`' };
const NODE_KIND = { StrongEmphasis: 'bold', Emphasis: 'italic', Strikethrough: 'strike', InlineCode: 'code' };
const LINE_PREFIX = /^\s*(?:(?:#{1,6}|[-*+](?:\s+\[[ xX]\])?|\d+[.)])\s+|>\s?|\[![\w-]+\][+-]?\s*)*/;
const overlap = (x, y) => x.from < y.to && x.to > y.from;
function inlineSpans(state) { // each { from, to } with its marks and { a, b } without
  const text = state.doc.toString(), out = { spans: { bold: [], italic: [], strike: [], highlight: [], code: [] }, links: [], whole: [], tables: [], blocks: [] };
  const fm = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?=\n|$)/.exec(text); if (fm) out.blocks.push({ from: 0, to: fm[0].length });
  (ensureSyntaxTree(state, state.doc.length, 200) || syntaxTree(state)).iterate({ enter: n => {
    const { name, from, to } = n, kind = NODE_KIND[name];
    if (kind) { const f = n.node.firstChild, l = n.node.lastChild; if (f && l && f.to <= l.from) out.spans[kind].push({ from, to, a: f.to, b: l.from }); }
    else if (name === 'Link') { const m = n.node.getChildren('LinkMark'); if (n.node.getChild('URL') && m.length > 1) out.links.push({ from, to, a: m[0].to, b: m[1].from }); }
    else if (name === 'Image' || name === 'Autolink' || name === 'URL' || name === 'HTMLTag') out.whole.push({ from, to });
    else if (name === 'Table') out.tables.push({ from, to });
    else if (/^(FencedCode|CodeBlock|HTMLBlock|CommentBlock|HorizontalRule)$/.test(name)) out.blocks.push({ from, to });
  } });
  const find = (re, list, inner = 0) => { for (const m of text.matchAll(re)) { const x = { from: m.index, to: m.index + m[0].length }; if (![...out.blocks, ...out.spans.code].some(c => overlap(c, x))) list.push(inner ? { ...x, a: x.from + inner, b: x.to - inner } : x); } };
  find(/\$\$[\s\S]+?\$\$/g, out.blocks);
  find(/!?\[\[[^\]\n]+?\]\]/g, out.whole); find(/(?<![$\\])\$(?![\s$])[^$\n]+?(?<![\s\\])\$(?![\d$])/g, out.whole);
  find(/==(?=\S)[^\n=]*?\S==/g, out.spans.highlight, 2);
  return out;
}
function toggleInline(view, kind) {
  const { state } = view, mark = INLINE[kind], doc = state.doc, info = inlineSpans(state), own = info.spans[kind];
  let ranges = state.selection.ranges.filter(r => !r.empty);
  if (!ranges.length) { // just the cursor: at the end of a formatted part, step out of it; inside one, change the word it's in
    const at = state.selection.main.head, end = own.find(x => x.b === at), word = own.some(x => x.a <= at && x.b > at) && state.wordAt(at);
    if (end && end.b > end.a) { view.dispatch({ selection: { anchor: end.to }, scrollIntoView: true }); view.focus(); return; }
    if (!word) return toggleWrap(view, mark);
    ranges = [word];
  }
  // several paragraphs inside one pair of marks (what earlier versions did, which isn't valid Markdown): take them off
  for (const { from, to } of ranges) if (ranges.length === 1 && /\n\s*\n/.test(state.sliceDoc(from, to))) {
    const free = p => !own.some(x => p >= x.from && p < x.to), n = mark.length;
    for (const [a, b] of [[from - n, to], [from, to - n]]) if (n > 1 && a >= 0 && state.sliceDoc(a, a + n) === mark && state.sliceDoc(b, b + n) === mark && free(a) && free(b)) {
      view.dispatch({ changes: [{ from: a, to: a + n }, { from: b, to: b + n }], scrollIntoView: true, userEvent: 'input' }); view.focus(); return;
    }
  }
  // the selected text, line by line (cell by cell in a table), without list markers and such
  const segs = [];
  for (const r of ranges) for (let n = doc.lineAt(r.from).number; n <= doc.lineAt(r.to).number; n++) {
    const l = doc.line(n); if (info.blocks.some(b => b.from <= l.to && b.to > l.from) || (!l.length)) continue;
    const table = info.tables.find(t => t.from <= l.to && t.to >= l.from);
    if (table && n === doc.lineAt(table.from).number + 1) continue;
    let at = l.from + (table ? 0 : LINE_PREFIX.exec(l.text)[0].length);
    for (const part of table ? l.text.split(/(?<!\\)\|/) : [l.text.slice(at - l.from)]) {
      const from = Math.max(at, r.from), to = Math.min(at + part.length, r.to); at += part.length + 1;
      if (from < to) segs.push({ from, to });
    }
  }
  const whole = kind === 'code' ? [] : [...info.whole, ...info.spans.code];
  for (const s of segs) for (const w of whole) if (overlap(s, w)) { s.from = Math.min(s.from, w.from); s.to = Math.max(s.to, w.to); }
  const others = [...info.links, ...Object.entries(info.spans).filter(([k]) => k !== kind && k !== 'code').flatMap(([, v]) => v)];
  const isMark = (list, p) => list.some(x => (p >= x.from && p < x.a) || (p >= x.b && p < x.to));
  const blank = p => /\s/.test(doc.sliceString(p, p + 1)) || isMark(own, p);
  const each = (s, fn) => { for (let p = s.from; p < s.to; p++) if (!blank(p) && !isMark(others, p)) fn(p); };
  let some = false, all = true;
  for (const s of segs) each(s, p => { some = true; if (!own.some(x => p >= x.a && p < x.b)) all = false; });
  if (!some) { view.focus(); return; }

  // the parts that should have the format afterwards
  const gapOnly = (a, b) => { for (let p = a; p < b; p++) if (!blank(p) || doc.sliceString(p, p + 1) === '\n') return false; return true; };
  const near = (x, s) => overlap(x, s) || (!all && (x.to <= s.from ? gapOnly(x.to, s.from) : gapOnly(s.to, x.from)));
  const touched = own.filter(x => segs.some(s => near(x, s)));
  let parts = touched.map(x => ({ from: x.a, to: x.b }));
  if (all) for (const s of segs) parts = parts.flatMap(x => !overlap(x, s) ? [x] : [{ from: x.from, to: s.from }, { from: s.to, to: x.to }].filter(y => y.from < y.to));
  else parts.push(...segs);
  parts = parts.sort((x, y) => x.from - y.from).reduce((out, x) => {
    const last = out[out.length - 1];
    if (last && (x.from <= last.to || (!all && gapOnly(last.to, x.from)))) last.to = Math.max(last.to, x.to); else out.push({ ...x });
    return out;
  }, []);
  // split a part where it would cross the edge of a link or another format, and leave out spaces at its ends
  const split = ({ from, to }) => {
    while (from < to && blank(from)) from++; while (to > from && blank(to - 1)) to--;
    if (from >= to) return [];
    const x = others.find(o => overlap(o, { from, to }) && !(from <= o.from && to >= o.to) && !(from >= o.a && to <= o.b));
    return x ? [{ from, to: Math.min(to, x.from) }, { from: Math.max(from, x.a), to: Math.min(to, x.b) }, { from: Math.max(from, x.to), to }].flatMap(split) : [{ from, to }];
  };
  const changes = touched.flatMap(x => [{ from: x.from, to: x.a, at: x.a }, { from: x.b, to: x.to, at: x.b }]);
  for (const x of parts.flatMap(split)) for (const [pos, open] of [[x.from, true], [x.to, false]]) {
    const same = changes.findIndex(c => c.to > c.from && c.at === pos && (open ? c.to === pos : c.from === pos) && doc.sliceString(c.from, c.to) === mark);
    if (same >= 0) changes.splice(same, 1); else changes.push({ from: pos, to: pos, insert: mark }); // (already there: leave it)
  }
  const set = state.changes(changes.map(({ from, to, insert }) => ({ from, to, insert })));
  const selection = state.selection.ranges.some(r => !r.empty) ? EditorSelection.create(state.selection.ranges.map(r => {
    const a = set.mapPos(r.from, 1), b = Math.max(a, set.mapPos(r.to, -1)); return r.anchor <= r.head ? EditorSelection.range(a, b) : EditorSelection.range(b, a);
  }), state.selection.mainIndex) : undefined;
  view.dispatch({ changes: set, selection, scrollIntoView: true, userEvent: 'input' });
  view.focus();
}
const LINE_KINDS = {
  h1: [/^#\s/, '# '], h2: [/^##\s/, '## '], h3: [/^###\s/, '### '],
  ul: [/^[-*+]\s+(?!\[[ xX]\])/, '- '], ol: [/^\d+[.)]\s/, null], task: [/^[-*+]\s+\[[ xX]\]\s/, '- [ ] '], quote: [/^>\s?/, '> '],
};
const ANY_PREFIX = /^(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/;
function setLineKind(view, kind) {
  const { state } = view; const [re, mark] = LINE_KINDS[kind];
  const lines = []; let last = -1;
  for (const r of state.selection.ranges) for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) if (n > last) { lines.push(state.doc.line(n)); last = n; }
  // blank lines between paragraphs aren't list items or headings
  const used = kind === 'quote' || !lines.some(l => l.text.trim()) ? lines : lines.filter(l => l.text.trim());
  const parts = used.map(l => { const ind = /^[ \t]*/.exec(l.text)[0]; const rest = l.text.slice(ind.length); const p = (ANY_PREFIX.exec(rest) || [''])[0]; return { l, ind, rest, p }; });
  const allHave = parts.every(x => re.test(x.rest));
  const changes = parts.map((x, i) => ({ from: x.l.from + x.ind.length, to: x.l.from + x.ind.length + x.p.length, insert: allHave ? '' : (mark ?? `${i + 1}. `) }));
  if (kind === 'ul' || kind === 'ol' || kind === 'task') { // list items sit together, paragraphs have a blank line between them
    const first = used[0], last = used[used.length - 1], text = n => n >= 1 && n <= state.doc.lines && !BLANK.test(state.doc.line(n).text);
    used.slice(1).forEach((l, i) => { const gap = l.number > used[i].number + 1; if (gap !== allHave) changes.push({ from: used[i].to, to: l.from, insert: allHave ? '\n\n' : '\n' }); });
    if (allHave && text(first.number - 1)) changes.push({ from: first.from, insert: '\n' });
    if (allHave && text(last.number + 1)) changes.push({ from: last.to, insert: '\n' });
  }
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input' });
  view.focus();
}
function insertTable(view) {
  const { state } = view; const doc = state.doc; const line = doc.lineAt(state.selection.main.head);
  const tpl = serializeTable({ rows: [['Column 1', 'Column 2', 'Column 3'], ['', '', ''], ['', '', '']], align: ['', '', ''] });
  let from, to, pre = '';
  if (line.text.trim() === '') { from = line.from; to = line.to; if (line.number > 1 && doc.line(line.number - 1).text.trim() !== '') pre = '\n'; }
  else { from = to = line.to; pre = '\n\n'; }
  const insert = pre + tpl + '\n';
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' });
  // start typing in the first header cell
  const start = from + pre.length;
  requestAnimationFrame(() => {
    for (const w of view.contentDOM.querySelectorAll('.cm-grid-widget')) { try { if (view.posAtDOM(w) === start) { editCell(w, 0, 0, true); return; } } catch {} }
    view.focus();
  });
}
const FORMAT = {
  ...Object.fromEntries(Object.keys(INLINE).map(k => [k, v => toggleInline(v, k)])), link: v => toggleWrap(v, '[[', ']]'),
  h1: v => setLineKind(v, 'h1'), h2: v => setLineKind(v, 'h2'), h3: v => setLineKind(v, 'h3'),
  ul: v => setLineKind(v, 'ul'), ol: v => setLineKind(v, 'ol'), task: v => setLineKind(v, 'task'), quote: v => setLineKind(v, 'quote'),
  table: v => insertTable(v), image: async v => { const files = H.pickImages ? await H.pickImages() : []; if (files.length) { await insertImages(v, files, null); v.focus(); } },
};

/* ---------------- public API ---------------- */
export function createEditor(parent, hooks) {
  H = hooks;
  const preview = new Compartment();
  let live = true;
  const extensions = () => [
    history(), drawSelection(), dropCursor(), EditorView.lineWrapping,
    indentUnit.of('\t'), EditorState.tabSize.of(4),
    markdown({ base: markdownLanguage, addKeymap: true }),
    syntaxHighlighting(highlight), search({ top: true, literal: true, createPanel: findBox, scrollToMatch: r => EditorView.scrollIntoView(r, { y: 'nearest', yMargin: 100 }) }),
    Prec.highest(keymap.of([
      { key: 'Alt-ArrowLeft', run: () => { H.back && H.back(); return true; } },
      { key: 'Alt-ArrowRight', run: () => { H.forward && H.forward(); return true; } },
      { key: 'Mod-b', run: v => { FORMAT.bold(v); return true; } },
      { key: 'Mod-i', run: v => { FORMAT.italic(v); return true; } },
    ])),
    keymap.of([...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab, ...defaultKeymap]),
    folding, commentField, paragraphs,
    focusField, EditorView.focusChangeEffect.of((_s, focusing) => focusEffect.of(focusing)),
    preview.of(live ? livePreviewField : []),
    linkClicks, imageInput, theme,
    EditorView.updateListener.of(u => { if (u.docChanged && H.onChange) H.onChange(u.state.doc.toString()); if (H.onUpdate) H.onUpdate(); }),
    EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on' }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc: '', extensions: extensions() }) });
  return {
    view,
    /** load a new note (fresh undo history, cursor at top) */
    setDoc(text) {
      view.contentDOM.blur(); view.setState(EditorState.create({ doc: text, extensions: extensions() })); view.scrollDOM.scrollTop = 0;
      restoreFolds(view, H.getFolds && H.getFolds());
    },
    /** what's needed to come back to this note later: its text, undo history, cursor and scroll position */
    leave() { return { state: view.state, scroll: view.dom.offsetParent ? view.scrollSnapshot() : null, focused: view.hasFocus }; },
    /** come back to it. The text may have changed since. */
    restore(snap, text) {
      view.contentDOM.blur(); view.setState(snap.state);
      view.dispatch({ effects: [focusEffect.of(false), refreshEffect.of(null), preview.reconfigure(live ? livePreviewField : [])] });
      if (text !== view.state.doc.toString()) { view.dispatch({ changes: smallChange(view.state.doc.toString(), text) }); snap.scroll = null; }
    },
    scrollBack(snap) { if (snap.scroll) { view.dispatch({ effects: snap.scroll }); view.coordsAtPos(0); } if (snap.focused) view.focus(); },
    /** collapse exactly these headings (keys from getFolds), expanding the rest */
    setFolds(keys) {
      const want = new Set(keys || []), effects = [];
      for (const { h, key } of headingKeys(view.state)) {
        const cur = foldedAt(view.state, h.end), r = sectionRange(view.state, h);
        if (cur && !want.has(key)) effects.push(unfoldEffect.of(cur));
        else if (!cur && r && want.has(key)) effects.push(foldEffect.of(r));
      }
      if (effects.length) view.dispatch({ effects });
    },
    /** collapse or expand one heading (a key from getFolds) */
    toggleFold(key) { const f = headingKeys(view.state).find(x => x.key === key); return !!f && toggleSection(view, f.h.from); },
    /** collapse or expand every section (true / false) */
    foldAll(on) {
      const { state } = view;
      const effects = on ? headingList(state).map(h => sectionRange(state, h)).filter(Boolean).filter(r => !foldedAt(state, r.from)).map(r => foldEffect.of(r))
        : (() => { const e = []; foldedRanges(state).between(0, state.doc.length, (a, b) => { e.push(unfoldEffect.of({ from: a, to: b })); }); return e; })();
      const sel = state.selection.main.head;
      const inside = on && headingList(state).some(h => { const r = sectionRange(state, h); return r && sel > r.from && sel <= r.to; });
      if (effects.length) view.dispatch({ effects, selection: inside ? { anchor: 0 } : undefined });
    },
    /** replace the text but keep undo history and scroll position */
    setText(text) { const old = view.state.doc.toString(); if (text !== old) view.dispatch({ changes: smallChange(old, text) }); },
    setLive(on) { live = on; view.dispatch({ effects: preview.reconfigure(on ? livePreviewField : []) }); },
    refresh() { view.dispatch({ effects: refreshEffect.of(null) }); },
    focus() { view.focus(); },
    /** put the cursor at a position and scroll it to the top */
    goTo(pos, select = true) {
      pos = Math.max(0, Math.min(pos, view.state.doc.length));
      view.dispatch({ selection: select ? { anchor: pos } : undefined, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 40 }) });
    },
    text() { return view.state.doc.toString(); },
    /** show these comments: [{ id, hidden, anchor }]. One that is already shown stays where it is now, unless reset is set.
        An anchor is { from, to } or what makeAnchor returned. */
    setComments(threads, active = null, reset = false) {
      const have = new Map(reset ? [] : view.state.field(commentField).list.map(c => [c.id, c])); let text = null;
      const list = threads.map(({ id, hidden, anchor }) => {
        const cur = have.get(id); if (cur) return { ...cur, hidden };
        const r = anchor && anchor.to != null ? { from: anchor.from, to: anchor.to } : findAnchor(text ??= view.state.doc.toString(), anchor);
        return r ? { id, hidden, ...r } : { id, hidden, lost: anchor || {} };
      });
      view.dispatch({ effects: setCommentsEffect.of({ list, active }) });
    },
    /** where the comments are now: [{ id, hidden, from, to }], or lost instead of from/to if the text is gone */
    comments() { return view.state.field(commentField).list; },
    commentTarget() { return commentTarget(view); },
    /** the editable tables currently drawn: their element, Markdown and position */
    tables() { return [...view.contentDOM.querySelectorAll('.cm-grid-widget')].map(dom => ({ dom, src: dom._src, from: view.posAtDOM(dom) })); },
    /** open the find box */
    find() { openSearchPanel(view); },
    /** select this text and bring it into view */
    select(from, to) { view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) }); view.focus(); },
    /** scroll a position into view (opening a collapsed section) without taking the focus */
    reveal(pos) { view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) }, effects: EditorView.scrollIntoView(Math.min(pos, view.state.doc.length), { y: 'nearest', yMargin: 120 }) }); },
    /** run a toolbar command: bold, italic, strike, highlight, code, link, h1-h3, ul, ol, task, quote, table */
    format(cmd) { if (FORMAT[cmd]) FORMAT[cmd](view); },
  };
}
