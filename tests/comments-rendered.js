// variants: live, read, dark
(async () => {
  const out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const ok = (k, v, info) => { out[k] = v ? 'ok' : 'FAIL ' + JSON.stringify(info ?? null); };
  const S = mdv.S, ED = mdv.ED;
  const key = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, bubbles: true }));
  const add = t => { const a = $('#comments .c-card.active textarea'); a.value = t; a.dispatchEvent(new Event('input', { bubbles: true })); $('#comments .c-card.active [data-c=submit]').click(); return S.cur.active; };
  const node = t => { const w = document.createTreeWalker($('#view .md'), 4); let n; while (n = w.nextNode()) if (n.data.includes(t)) return [n, n.data.indexOf(t)]; throw Error(t); };
  const sel = (a, b) => { const r = document.createRange(); r.setStart(...node(a)); const [n, i] = node(b); r.setEnd(n, i + b.length); getSelection().removeAllRanges(); getSelection().addRange(r); };
  const at = id => { const c = ED.comments().find(c => c.id === id); return c.lost ? null : ED.text().slice(c.from, c.to); };
  try {
    await mdv.openPath('Plan.md'); setMode('read'); await wait(100);
    sel('budget', 'ten thousand'); key(); const A = add('Can we confirm this figure with finance before Friday?');
    ok('across formatting', at(A) === 'budget** for the launch is [ten thousand', at(A));
    sel('reviewed again', 'budget once'); key(); const M = add('Across maths');
    ok('across maths', at(M) === 'reviewed again in March with $x^2$ maths inside and the budget once', at(M));
    sel('Remember', 'Task'); key(); const T = add('Callout into a table'); ok('callout to table', /^Remember[\s\S]*Task$/.test(at(T)), at(T));
    sel('Ben', 'Ben'); key(); const B = add('Ben is away that week. Who covers?');
    paintComments(); out['right text highlighted'] = painted.length === 4 && painted[0].range.toString() === 'budget for the launch is ten thousand' && painted[3].range.toString() === 'Ben' ? 'ok' : painted.map(p => p.range.toString());
    // collapsed section
    $$('#view h2')[0].querySelector('.fold-toggle').click(); ok('folded', !!$('.fold-hidden'));
    activateComment(M, true); ok('reveal unfolds', !$('.fold-hidden'));
    // embeds, tasks: ticking a box in Reading view keeps comments
    $('#view input[type=checkbox]').click(); ok('tick', ED.text().includes('- [x] Book') && at(A).startsWith('budget**'));
    commentAction('delete', M); await wait(30); $('#modal-buttons .primary').click();
    commentAction('delete', T); await wait(30); $('#modal-buttons .primary').click();
    S.cur.threads[0].replies.push({ id: 'r1', text: 'Yes, they said it is fine.', at: new Date().toISOString() });
    if (VARIANT !== 'read') { setMode('live'); }
    await wait(300); activateComment(A);
    const i = ED.text().indexOf('Send the invites'); ED.view.focus(); ED.view.dispatch({ selection: { anchor: i, head: i + 16 } });
    paintComments(); await wait(500);
    await saveNow(); out.saved = isDirty() ? 'FAIL' : 'ok'; if (VARIANT === 'dark') setTheme('dark'); for (let k = 0; k < 8; k++) { await wait(200); paintComments(); }
  } catch (e) { out.error = e.stack; }
  return out;
})()
