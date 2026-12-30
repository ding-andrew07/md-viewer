// variants: light, dark
(async () => { const out = {}, $ = s => document.querySelector(s), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i), wait = ms => new Promise(r => setTimeout(r, ms));
 try {
 const ED = mdv.ED, v = ED.view, key = (t, k, o = {}) => t.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, keyCode: { Enter: 13, Escape: 27 }[k] || k.toUpperCase().charCodeAt(0), bubbles: true, cancelable: true, ...o }));
 await mdv.openPath('Plan.md'); setMode('live'); if (VARIANT === 'dark') setTheme('dark'); v.focus(); key(v.contentDOM, 'f', { ctrlKey: true });
 const f = $('.fb-find'), type = (e, t) => { e.focus(); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, count = () => $('.fb-count').textContent, sel = () => { const m = v.state.selection.main; return [m.from, ED.text().slice(m.from, m.to)]; };
 ok('opens focused', document.activeElement === f && $('.find-box button.fb-next').disabled);
 type(f, 'budget'); ok('typing finds', count() === '1 of 3' && sel()[1] === 'budget', [count(), sel()]); const first = sel()[0];
 key(f, 'Enter'); ok('enter next', count() === '2 of 3' && document.activeElement === f, count()); key(f, 'Enter', { shiftKey: true }); ok('shift enter previous', count() === '1 of 3' && sel()[0] === first, count());
 $('.fb-prev').click(); ok('wraps', count() === '3 of 3', count()); $('.fb-next').click();
 type(f, 'BUDGET'); ok('ignores case', count().endsWith('of 3'), count()); $('.fb-case').click(); ok('match case', count() === 'No matches' && $('.fb-case').classList.contains('on') && $('.fb-all').disabled, count()); $('.fb-case').click();
 type(f, '\\n'); ok('literal', count() === 'No matches', count()); type(f, 'budget');
 await wait(250); ok('no comment button', $('#c-add').hidden);
 $('.fb-more').click(); ok('replace opens', $('.find-box').classList.contains('replacing') && document.activeElement === $('.fb-with'));
 type($('.fb-with'), 'cost'); $('.fb-one').click(); ok('replace one', ED.text().includes('The **cost** for') && count().endsWith('of 2'), count());
 $('.fb-all').click(); ok('replace all', !/budget/.test(ED.text()) && ED.text().split('cost').length === 4 && count() === 'No matches', count());
 key(f, 'Escape'); ok('esc closes', !$('.find-box') && document.activeElement === v.contentDOM);
 key(v.contentDOM, 'z', { ctrlKey: true }); key(v.contentDOM, 'z', { ctrlKey: true }); ok('undo', ED.text().split('budget').length === 4, ED.text().slice(0, 200));
 v.dispatch({ selection: { anchor: 0 } }); v.focus(); key(v.contentDOM, 'f', { ctrlKey: true }); if (VARIANT !== 'dark') $('.fb-more').click(); type($('.fb-find'), 'the'); key($('.fb-find'), 'Enter');
 const b = $('.find-box').getBoundingClientRect(), c = $('#content').getBoundingClientRect(); ok('fits', b.right < c.right && b.left > c.left && b.top > c.top && b.height < 90, [b.left, b.right, b.height, c.right]);
 clearTimeout(saveTimer);
 for (let i = 0; i < 6; i++) await wait(200);
 } catch (e) { out.error = e.stack; } return out; })()
