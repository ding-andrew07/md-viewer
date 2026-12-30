(async () => {
  const out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const ok = (k, v, info) => { out[k] = v ? 'ok' : 'FAIL ' + JSON.stringify(info ?? null); };
  const disk = async p => (await fetch('/api/raw?path=' + encodeURIComponent(p), { headers: { 'X-Token': document.querySelector('meta[name=mdv-token]').content } })).text();
  const S = mdv.S, ED = mdv.ED, view = ED.view;
  const threads = () => S.cur.threads;
  const type = (t, v) => { t.focus(); t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); };
  const click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const pick = s => { const i = ED.text().indexOf(s); view.focus(); view.dispatch({ selection: { anchor: i, head: i + s.length } }); };
  const at = id => { const c = ED.comments().find(c => c.id === id); return c.lost ? null : ED.text().slice(c.from, c.to); };
  try {
    localStorage.setItem('mdv.viewMode', 'live');
    await mdv.openPath('Plan.md'); if (S.mode !== 'live') $('#btn-mode').click();
    const orig = ED.text();
    // 1. comment
    pick('**budget** for'); await wait(300);
    ok('floating button', !$('#c-add').hidden, document.hasFocus());
    $('#btn-comment').click(); await wait(50);
    ok('tab opens, textarea focused', !$('#comments').hidden && document.activeElement.matches('#comments textarea'));
    type($('#comments textarea'), 'Is this right? --> <b>x</b>'); $('#comments [data-c=submit]').click(); await wait(1200);
    const A = threads()[0].id;
    ok('saved', /notes-comments/.test(await disk('Plan.md')) && (await disk('Plan.md')).startsWith(orig), await disk('Plan.md'));
    ok('editor text clean', ED.text() === orig);
    ok('mark', !!$(`.cm-comment[data-comment="${A}"]`));
    ok('count', $('#c-count').textContent === '1');
    // 2. reply
    const card = id => $(`#comments [data-id="${id}"]`);
    type(card(A).querySelector('textarea'), 'Yes'); card(A).querySelector('[data-c=submit]').click();
    type(card(A).querySelector('textarea'), 'Second'); card(A).querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    ok('replies', threads()[0].replies.map(r => r.text).join() === 'Yes,Second');
    // 3. follows typing; lost + undo
    view.dispatch({ changes: { from: 0, to: 0, insert: '' } });
    const h = ED.text().indexOf('# Launch'); view.dispatch({ changes: { from: h, insert: 'New line\n\n' } });
    ok('follows typing', at(A) === '**budget** for', at(A));
    const p = ED.text().indexOf('**budget** for'); view.dispatch({ changes: { from: p, to: p + 14 }, userEvent: 'delete' });
    ok('lost', at(A) === null); await wait(500); ok('lost label', !!card(A).querySelector('.c-lost'));
    view.focus(); view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true, bubbles: true, cancelable: true }));
    ok('undo reattaches', at(A) === '**budget** for', [at(A), ED.text().slice(0, 120)]);
    // 4. table cell
    await wait(100);
    const cell = $$('.cm-grid .cell').find(c => c.textContent.trim() === 'Ben'); cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    const r = document.createRange(); r.selectNodeContents(cell); getSelection().removeAllRanges(); getSelection().addRange(r);
    $('#btn-comment').click(); await wait(20);
    ok('cell target', at(S.cur.draft?.id) === 'Ben', S.cur.draft);
    type($('#comments .c-card.active textarea'), 'Who?'); $('#comments .c-card.active [data-c=submit]').click();
    const B = threads()[1].id;
    const own = $$('.cm-grid .cell').find(c => c.textContent.trim() === 'Ana'); own.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    own.textContent = 'Anastasia Long'; own.dispatchEvent(new Event('input', { bubbles: true })); own.blur(); await wait(200);
    ok('cell comment survives repadding', at(B) === 'Ben', at(B));
    const marked = () => [...CSS.highlights.get('note-comment'), ...CSS.highlights.get('note-comment-active')].some(r => r.toString() === 'Ben'); for (let i = 0; i < 40 && !marked(); i++) await wait(50);   // (painted in a later frame)
    ok('cell highlighted', marked(), document.hidden);
    // 5. reading view
    $('#btn-mode').click(); await wait(300);
    const hl = () => (paintComments(), 0) || [...CSS.highlights.get('note-comment'), ...CSS.highlights.get('note-comment-active')].map(r => r.toString());
    ok('reading highlights', hl().includes('budget for') && hl().includes('Ben'), [hl(), document.hidden, paintQueued, (paintComments(), hl()), ED.comments(), S.mode]);
    const selRead = (txt, nth = 0) => { const w = document.createTreeWalker($('#view .md'), 4); let n; while (n = w.nextNode()) { const i = n.data.indexOf(txt); if (i >= 0 && nth-- === 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + txt.length); getSelection().removeAllRanges(); getSelection().addRange(r); return; } } throw Error('no ' + txt); };
    const got = {};
    for (const [t, n, want, ctx] of [['ten thousand', 0, 'ten thousand', '['], ['the other note', 0, 'the other note', '|'], ['Remember', 0, 'Remember', '> '], ['budget', 2, 'budget', 'the '], ['everyone', 0, 'everyone', 'to '], ['done', 0, 'done', '| '], ['Later', 0, 'Later', '## ']]) {
      selRead(t, n); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true, bubbles: true }));
      const c = ED.comments().find(c => c.id === S.cur.draft?.id);
      ok('read: ' + t, c && at(c.id) === want && ED.text().slice(0, c.from).endsWith(ctx) && (t !== 'budget' || c.from === ED.text().lastIndexOf('budget')), c && [at(c.id), c]);
    }
    type($('#comments .c-card.active textarea'), 'About later'); $('#comments .c-card.active [data-c=submit]').click(); const C = threads()[2].id;
    // 6. resolve / reopen / delete
    card(C).querySelector('[data-c=resolve]').click(); await wait(100);
    ok('resolved', !!threads()[2].resolved && !!$('.c-resolved') && !hl().includes('Later') && $('#c-count').textContent === '2', hl());
    card(C).querySelector('[data-c=reopen]').click(); ok('reopened', !threads()[2].resolved);
    card(C).querySelector('[data-c=resolve]').click();
    card(A).querySelector('.c-reply [data-c=delete]').click(); await wait(50); $('#modal-buttons .primary').click(); await wait(50);
    ok('reply deleted', threads()[0].replies.map(r => r.text).join() === 'Second');
    card(B).querySelector('[data-c=delete]').click(); await wait(50); $('#modal-buttons .primary').click(); await wait(1200);
    ok('thread deleted', threads().length === 2 && !(await disk('Plan.md')).includes('Who?'));
    // 7. draft kept, reload
    selRead('deadline'); $('#btn-comment').click(); type($('#comments .c-card.active textarea'), 'half');
    await mdv.openPath('Crlf.md'); ok('other note empty', S.cur.threads.length === 0 && $('#c-count').textContent === '');
    $('#btn-mode').click(); pick('two'); $('#btn-comment').click(); type($('#comments textarea'), 'q'); $('#comments [data-c=submit]').click(); await wait(1200);
    const raw = await disk('Crlf.md'); ok('crlf kept', raw.startsWith('line one\r\nline two\r\n\r\n\r\n<!--') && !/[^\r]\n/.test(raw), raw);
    $('#comments [data-c=delete]').click(); await wait(50); $('#modal-buttons .primary').click(); await wait(1200);
    ok('file as before', await disk('Crlf.md') === 'line one\r\nline two\r\n', await disk('Crlf.md'));
    await mdv.openPath('Plan.md');
    ok('reopened note', threads().length === 2 && at(A) === '**budget** for' && threads()[0].text === 'Is this right? --> <b>x</b>' && S.cur.draft?.text === 'half', threads());
    ok('no comments in search text', !S.contents.get('Plan.md').includes('notes-comments'));
    // 8. changed in another app: text added above, and appended after the block
    const now = await disk('Plan.md');
    await fetch('/api/raw?path=Plan.md', { method: 'PUT', headers: { 'X-Token': document.querySelector('meta[name=mdv-token]').content }, body: now.replace('# Launch', 'Outside edit\n\n# Launch') + 'appended\n' });
    window.dispatchEvent(new Event('focus')); await wait(800);
    ok('outside change', ED.text().includes('Outside edit') && ED.text().endsWith('appended\n') && at(A) === '**budget** for' && at(S.cur.draft.id) === 'deadline', ED.text().slice(-80));
    $('#btn-comment').blur?.();
    const mk = $(`.cm-comment[data-comment="${A}"]`), b = mk.getBoundingClientRect();
    for (const t of ['mousedown', 'mouseup']) mk.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: b.x + 3, clientY: b.y + 5 }));
    await wait(100); ok('click selects', S.cur.active === A && card(A).classList.contains('active'));
  } catch (e) { out.error = e.stack; }
  return out;
})()
