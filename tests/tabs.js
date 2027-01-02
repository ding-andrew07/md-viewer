(async () => { const out = {}, wait = (ms = 150) => new Promise(r => setTimeout(r, ms)), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i ?? null);
 try { const ED = mdv.ED, S = mdv.S, v = ED.view, names = () => [...document.querySelectorAll('#tab-list .tab')].map(t => (t.classList.contains('on') ? '*' : '') + t.querySelector('.tab-name').textContent).join(' ');
 const key2 = (k, o = {}, t = document.body) => t.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, bubbles: true, cancelable: true, ...o }));
 const long = Array.from({ length: 150 }, (_, i) => `Paragraph ${i} of a long note.`).join('\n\n') + '\n';
 for (const [n, t] of [['A', long], ['B', 'bee\n'], ['C', 'sea\n']]) await api('POST', '/api/create', { path: n + '.md', content: t }); await refresh(true); setMode('live');
 await openPath('A.md'); ok('one tab', names() === '*A', names());
 await openPath('B.md'); ok('a click opens in the same tab', names() === '*B', names()); goBack(); await wait(); ok('back', names() === '*A', names());
 // edit, then go to another tab and come back: undo, cursor and scroll position are still there
 v.dispatch({ changes: { from: 0, insert: 'Edited. ' }, userEvent: 'input' }); const at = ED.text().indexOf('Paragraph 90'); v.dispatch({ selection: { anchor: at }, effects: [] }); ED.reveal(at); for (let i = 0; i < 40 && !v.scrollDOM.scrollTop; i++) await wait(50); await wait(300); const top = v.scrollDOM.scrollTop, first = () => v.lineBlockAtHeight(v.scrollDOM.scrollTop - v.documentPadding.top).from, seen = first();
 document.querySelector('#tree .tree-item.file[data-path="C.md"]').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true })); await wait(300); ok('middle-click opens a new tab', names() === 'A *C' && ED.text() === 'sea\n', names());
 ok('left note was saved', (await (await api('GET', rawURL('A.md', 1))).text()).startsWith('Edited. '));
 await openPath('A.md'); await wait(300); ok('an open note goes to its tab', names() === '*A C', names()); ok('scroll position', top > 500 && first() === seen, [top, v.scrollDOM.scrollTop, seen, first()]); ok('cursor', v.state.selection.main.head === at);
 key2('z', { code: 'KeyZ', keyCode: 90 }, v.contentDOM); await wait(); ok('undo still works', !ED.text().startsWith('Edited'), ED.text().slice(0, 20)); await saveNow();
 // changed while its tab was in the background
 key2('Tab'); await wait(300); ok('ctrl+tab', names() === 'A *C', names()); await fetch('/api/raw?path=A.md', { method: 'PUT', headers: { 'X-Token': TOKEN }, body: 'New top\n\n' + long }); key2('Tab', { shiftKey: true }); await wait(300); ok('shows changes made meanwhile', names() === '*A C' && ED.text().startsWith('New top'), ED.text().slice(0, 20)); ok('not marked as edited', !isDirty());
 // reading view keeps its place too
 setMode('read'); $('#view').scrollTop = 900; await openPath('C.md'); await wait(); await openPath('A.md'); await wait(); ok('scroll position in Reading view', $('#view').scrollTop === 900, $('#view').scrollTop); setMode('live');
 // new tab, close, reopen
 key2('t'); await wait(); $('#modal-input').value = 'Plan'; updateSwitcher(); await switcherSubmit(); await wait(300); ok('ctrl+t', names() === 'A *Plan C', names());
 key2('w'); await wait(300); ok('ctrl+w shows the next one', names() === 'A *C' && S.active === 'C.md' && ED.text() === 'sea\n', names()); key2('T', { shiftKey: true }); await wait(300); ok('ctrl+shift+t', names() === 'A C *Plan', names());
 document.querySelector('#tab-list .tab .tab-x').click(); await wait(); ok('closing another tab', names() === 'C *Plan', names());
 // rename, delete
 await renameTo('C.md', 'Sea'); await wait(200); ok('rename', names() === 'Sea *Plan', names()); await openPath('Sea.md'); await wait(); const d = deletePath('Sea.md'); await wait(100); $('#modal-buttons [data-ans="1"]').click(); await d; await wait(300); ok('delete closes its tab', names() === '*Plan' && S.active === 'Plan.md', names());
 // remembered
 await openPath('B.md', { newTab: true }); await openPath('A.md', { newTab: true }); await openPath('B.md'); await wait(); await start(); await wait(300); ok('remembered', names() === 'Plan *B A' && S.active === 'B.md' && ED.text() === 'bee\n', names());
 // the last tab
 for (let i = 0; i < 3; i++) { key2('w'); await wait(200); } ok('closing the last tab', names() === '*New tab' && !S.active && !$('#placeholder').hidden, names()); await openPath('B.md', { newTab: true }); ok('the empty tab is used', names() === '*B', names());
 // links and other files
 await openPath('Plan.md'); setMode('read'); await wait(); [...document.querySelectorAll('#view a.internal-link')].find(a => a.textContent === 'the other note').dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true })); await wait(300); ok('ctrl+click on a link', names() === 'Plan *Other', names());
 setMode('live'); for (const n of ['A', 'B', 'Crlf']) await openPath(n + '.md', { newTab: true }); await wait(900);
 } catch (e) { out.error = e.stack; } return out; })()
