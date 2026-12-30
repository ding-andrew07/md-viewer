// Edits are never lost: a save that fails, a note changed by another app at the same time, closing the app in between.
(async () => { const out = {}, wait = (ms = 200) => new Promise(r => setTimeout(r, ms)), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i ?? null);
 const until = async (f, ms = 9000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(100)) if (await f()) return true; return false; };
 try { const ED = mdv.ED, S = mdv.S, realFetch = window.fetch;
 const disk = async p => { try { return await (await api('GET', rawURL(p, Math.random()))).text(); } catch { return null; } };
 const outside = (p, t) => realFetch('/api/raw?path=' + q(p), { method: 'PUT', headers: { 'X-Token': TOKEN }, body: t });   // another app saves the file
 const type = t => ED.view.dispatch({ changes: { from: 0, insert: t } });
 const block = on => { window.fetch = on ? (u, o) => o && o.method === 'PUT' ? Promise.resolve(new Response('EBUSY: file is locked', { status: 500 })) : realFetch(u, o) : realFetch; };
 const copies = n => [...S.entries.keys()].filter(k => k.startsWith(n + ' (other version'));
 setMode('live'); await createNote('', 'Two', 'two\n');
 // a save that fails
 await createNote('', 'A', 'one\n'); await wait(); block(true); type('EDIT '); await saveNow();
 ok('says it is not saved', $('#st-save').textContent.includes('Not saved yet: A'), $('#st-save').textContent);
 await openPath('Two.md'); await wait(); ok('the next note opens', ED.text() === 'two\n'); ok('still says so', $('#st-save').textContent.includes('A'), $('#st-save').textContent);
 await openPath('A.md'); ok('edits are there when you come back', ED.text() === 'EDIT one\n', ED.text());
 type('MORE '); await openPath('Two.md'); await wait(); block(false);
 ok('saved as soon as it can be', await until(async () => await disk('A.md') === 'MORE EDIT one\n'), await disk('A.md')); await wait(); ok('nothing left over', !S.unsaved.size && $('#st-save').textContent === 'Saved' && !localStorage.getItem(key('unsaved')), $('#st-save').textContent);
 // closing the app while a file is locked: the edits come back next time
 await openPath('A.md'); block(true); type('LATE '); await saveNow(); const ev = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev); ok('closing is allowed once the edits are kept', !ev.defaultPrevented);
 type('X'); const ev2 = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(ev2); ok('closing waits for newer edits', ev2.defaultPrevented); await saveNow();
 S.cur = null; S.unsaved.clear(); block(false); await start(); ok('kept for next time', await until(async () => await disk('A.md') === 'XLATE MORE EDIT one\n'), await disk('A.md')); await until(() => S.active); ok('and shown', S.active !== 'A.md' || ED.text().startsWith('XLATE'), [S.active, ED.text()]);
 // changed elsewhere, not here: shown without leaving the window
 await createNote('', 'C', 'one\n\ntwo\n\nthree\n'); await wait(); ED.view.dispatch({ selection: { anchor: 6 } }); await outside('C.md', 'zero\n\none\n\ntwo\n\nthree\n');
 ok('outside changes appear by themselves', await until(() => ED.text().startsWith('zero')), ED.text()); ok('cursor stays in its place', ED.text().slice(0, ED.view.state.selection.main.head) === 'zero\n\none\n\nt', ED.view.state.selection.main.head); ok('not marked as edited', !isDirty());
 // changed here and elsewhere: both are kept
 await createNote('', 'D', 'one\n'); await wait(); await outside('D.md', 'THEIRS\n'); type('MINE '); await saveNow(); await wait(400);
 ok('mine is in the note', await disk('D.md') === 'MINE one\n' && ED.text() === 'MINE one\n', await disk('D.md')); ok('theirs is next to it', copies('D').length === 1 && await disk(copies('D')[0]) === 'THEIRS\n', copies('D'));
 type('AGAIN '); await saveNow(); await wait(300); ok('only one copy', copies('D').length === 1 && await disk('D.md') === 'AGAIN MINE one\n', copies('D'));
 // the same, leaving straight away
 await createNote('', 'E', 'one\n'); await wait(); await outside('E.md', 'THEIRS\n'); type('MINE '); openPath('Two.md'); await wait(900);
 ok('also when leaving at once', await disk('E.md') === 'MINE one\n' && copies('E').length === 1, [await disk('E.md'), copies('E')]);
 // the file was only touched (OneDrive does that): no copy
 await createNote('', 'F', 'one\n'); await wait(); await outside('F.md', 'one\n'); type('MINE '); await saveNow(); await wait(300); ok('no copy if nothing changed', !copies('F').length && await disk('F.md') === 'MINE one\n', copies('F'));
 // typing while the next note is loading
 await createNote('', 'G', 'one\n'); await wait(); window.fetch = async (u, o) => { if (String(u).includes('Two.md')) await wait(400); return realFetch(u, o); }; const p = openPath('Two.md'); await wait(100); type('QUICK '); await p; window.fetch = realFetch; await wait(400);
 ok('typing while another note loads', await disk('G.md') === 'QUICK one\n', await disk('G.md'));
 // two quick clicks: the last one wins
 window.fetch = async (u, o) => { if (String(u).includes('Two.md')) await wait(400); return realFetch(u, o); }; const a = openPath('Two.md'), b = openPath('G.md'); await a; await b; await wait(500); window.fetch = realFetch; ok('the last click wins', S.active === 'G.md' && ED.text() === 'QUICK one\n', S.active);
 // deleted elsewhere while you have edits: saving puts it back; without edits it closes
 await createNote('', 'H', 'one\n'); await wait(); await api('POST', '/api/rename', { from: 'H.md', to: 'moved.md' }); type('KEEP '); await refresh(true); ok('edits survive a deleted file', S.active === 'H.md' && ED.text() === 'KEEP one\n', S.active); await saveNow(); ok('saving puts it back', await disk('H.md') === 'KEEP one\n');
 await wait(500); await api('POST', '/api/rename', { from: 'H.md', to: 'moved2.md' }); ok('a deleted note closes', await until(() => S.active !== 'H.md', 9000), S.active);
 // deleting a note with edits
 await createNote('', 'I', 'one\n'); await wait(); type('LAST '); const del = deletePath('I.md'); await wait(100); $('#modal-buttons [data-ans="1"]').click(); await del; await wait(1200); ok('a deleted note stays deleted', await disk('I.md') === null && S.active !== 'I.md', S.active);
 // comments travel with a note saved after you left it
 await openPath('Plan.md'); const i = ED.text().indexOf('budget'); ED.view.focus(); ED.view.dispatch({ selection: { anchor: i, head: i + 6 } }); startComment(); S.cur.draft.text = 'hm'; submitCard(S.cur.draft.id); type('Top\n\n'); openPath('Two.md'); await wait(700); const plan = await disk('Plan.md');
 ok('comments saved with it', plan.startsWith('Top\n\n---') && plan.includes('"quote":"budget"') && plan.includes('"text":"hm"') && plan.includes(`"pos":${i + 5}`), plan.slice(-300));
 } catch (e) { out.error = e.stack; } return out; })()
