import { FORMAT, inlineSpans, EditorState, EditorSelection, markdown, markdownLanguage } from './.tmp/editor.mjs';
const mk = (doc, a, b) => EditorState.create({ doc, selection: EditorSelection.single(a, b), extensions: [markdown({ base: markdownLanguage })] });
const run = (st, k) => { const v = { state: st, dispatch(t) { this.state = this.state.update(t).state; }, focus() {} }; FORMAT[k](v); return v.state; };
let bad = 0, n = 0;
// [ ] in the text mark the selection
const parse = s => { const a = s.indexOf('‹'), t = s.replace('‹', ''), b = t.indexOf('›'); return [t.replace('›', ''), a, b]; };
const T = (k, inp, want) => { n++; const st = run(mk(...parse(inp)), k), d = st.doc.toString(), m = st.selection.main, got = d.slice(0, m.from) + '‹' + d.slice(m.from, m.to) + '›' + d.slice(m.to); if ((want.includes('‹') ? got : d) !== want) { bad++; console.log('FAIL', k, JSON.stringify(inp), '\n   got ', JSON.stringify(got), '\n   want', JSON.stringify(want)); } };
T('bold', '‹one two three›', '**‹one two three›**');
T('bold', '**‹one two three›**', '‹one two three›');
T('bold', '‹**one two three**›', 'one two three');
T('bold', '**one ‹two› three**', '**one** ‹two› **three**');
T('bold', '**‹one› two three**', '‹one› **two three**');
T('bold', '**one two ‹three›**', '**one two** ‹three›');
T('bold', '**one** ‹two› **three**', '**one ‹two› three**');
T('bold', '**one‹ two› three**', '**one**‹ two› **three**');
T('bold', '__one ‹two› three__', '**one** ‹two› **three**');
T('bold', '**one** ‹two **three** four›', '**one ‹two three four›**');
T('bold', '‹para one\n\npara two›', '**para one**\n\n**para two**');
T('bold', '- ‹a b\n- c› d', '- **a b**\n- **c** d');
T('bold', '**‹para one\n\npara two›**', '‹para one\n\npara two›');
T('bold', '**foo *‹bar›* baz**', '**foo** *‹bar›* **baz**');
T('bold', '**foo *bar ‹baz›* qux**', '**foo** ***bar** ‹baz›* **qux**');
T('bold', '**see [‹here›](http://x.y) now**', '**see** [‹here›](http://x.y) **now**');
T('bold', 'a ‹[[Note|al›ias]] b', 'a **[[Note|alias]]** b');
T('italic', '***‹foo› bar***', '**‹foo› *bar***');
T('italic', '**‹foo› bar**', '***‹foo›* bar**');
T('highlight', '==one ‹two› three==', '==one== ‹two› ==three==');
T('strike', '~~one ‹two› three~~', '~~one~~ ‹two› ~~three~~');
T('code', '`one ‹two› three`', '`one` ‹two› `three`');
T('bold', '‹| a | b |\n| - | - |\n| c | d |›', '| **a** | **b** |\n| - | - |\n| **c** | **d** |');
T('bold', '```\n‹code›\n```', '```\n‹code›\n```');
T('bold', '**on‹›e two**', 'one **two**'); T('bold', '**one‹›**', '**one**‹›'); T('bold', 'a ‹›b', 'a **‹›**b');
// random: after any toggle exactly the right letters have the format, the other formats and the text are unchanged, and a second press reverts the look
const kinds = ['bold', 'italic', 'strike', 'highlight'];
const look = st => { const i = inlineSpans(st), d = st.doc.toString(), marks = kinds.flatMap(k => i.spans[k]), o = []; for (let p = 0; p < d.length; p++) { if (marks.some(x => (p >= x.from && p < x.a) || (p >= x.b && p < x.to))) continue; if (/\s/.test(d[p])) continue; o.push([d[p], p, kinds.map(k => +i.spans[k].some(x => p >= x.a && p < x.b)).join('')]); } return o; };
let seed = 7; const rnd = m => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m;
const t0 = Date.now(); let fuzz = 0, fb = 0;
while (Date.now() - t0 < 10000) {
  let st = mk(['alpha beta gamma delta epsilon', 'one two\n\nthree four five', '- red blue\n- green teal pink'][rnd(3)], 0, 0);
  for (let s = 0; s < 6; s++) {
    const L = look(st), i = rnd(L.length), j = Math.min(L.length - 1, i + rnd(9)), ki = rnd(4), k = kinds[ki];
    // whole words, as people mostly select
    const d = st.doc.toString(); let a = L[i][1], b = L[j][1] + 1; while (a > 0 && /\w/.test(d[a - 1])) a--; while (b < d.length && /\w/.test(d[b])) b++;
    const sel = L.filter(x => x[1] >= a && x[1] < b && /\w/.test(x[0])), on = !sel.every(x => x[2][ki] === '1');
    const s2 = run(mk(d, a, b), k), M = look(s2); fuzz++;
    const want = L.map(x => sel.includes(x) ? x[0] + x[2].slice(0, ki) + (+on) + x[2].slice(ki + 1) : x[0] + x[2]).join(' '), got = M.map(x => x[0] + x[2]).join(' ');
    if (want !== got) { if (fb++ < 6) console.log('FUZZ', k, JSON.stringify(d.slice(0, a) + '‹' + d.slice(a, b) + '›' + d.slice(b)), '->', JSON.stringify(s2.doc.toString())); break; }
    st = s2;
  }
}
console.log(`cases ${n - bad}/${n}, random ${fuzz - fb}/${fuzz}`);
if (bad || fb) process.exit(1);
