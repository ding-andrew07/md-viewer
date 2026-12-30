(async () => { const out = {}, $ = s => document.querySelector(s), wait = (ms = 150) => new Promise(r => setTimeout(r, ms)), W = () => $('#st-words').textContent, ok = (k, c) => out[k] = c ? 'ok' : 'FAIL ' + W();
 try { const ED = mdv.ED, v = ED.view; await mdv.openPath('Plan.md'); setMode('live'); await wait();
 const pick = (a, b = a) => { const i = ED.text().indexOf(a), j = ED.text().indexOf(b, i) + b.length; v.focus(); v.dispatch({ selection: { anchor: i, head: j } }); };
 const total = W(); ok('total', /^\d+ words · 433 characters$/.test(total)); const n = parseInt(total);
 pick('Send the invites'); await wait(); ok('selection', W() === `3 of ${n} words · 16 of 433 characters`);
 pick('- [ ] Book the venue', 'everyone'); await wait(); ok('marks not counted', W().startsWith(`8 of ${n} words`));
 v.dispatch({ selection: { anchor: 0, head: ED.text().length } }); await wait(); ok('all = total', W().startsWith(`${n} of ${n} words`));
 v.dispatch({ selection: { anchor: 3 } }); await wait(); ok('back to total', W() === total);
 const cell = [...document.querySelectorAll('.cm-grid .cell')].find(c => c.textContent.trim() === 'Design'); cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
 const r = document.createRange(); r.selectNodeContents(cell); getSelection().removeAllRanges(); getSelection().addRange(r); await wait(); ok('table cell', W().startsWith(`1 of ${n} words · 6 of`)); cell.blur();
 setMode('read'); await wait(); const li = [...document.querySelectorAll('#view li')].find(l => l.textContent.includes('invites')); r.selectNodeContents(li); getSelection().removeAllRanges(); getSelection().addRange(r); await wait(); ok('reading view', W().startsWith(`5 of ${n} words`));
 getSelection().removeAllRanges(); await wait(); ok('reading cleared', W() === total);
 setMode('live'); pick('The **budget**', 'dollars'); await wait(); ok('several words', W().startsWith('9 of 53 words'));
 } catch (e) { out.error = e.stack; } return out; })()
