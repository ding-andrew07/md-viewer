// variants: shown, hidden
(async () => { const out = {}, $ = s => document.querySelector(s), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i);
 const vis = e => e.getBoundingClientRect().width > 0, b = $('#btn-left');
 await mdv.openPath('Plan.md');
 ok('button shown with sidebar', vis(b) && vis($('#left')));
 b.click(); ok('hides', !vis($('#left')) && vis(b) && localStorage.getItem('mdv.noLeft') === '1');
 b.click(); ok('shows', vis($('#left')) && localStorage.getItem('mdv.noLeft') === '0');
 document.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true })); ok('shortcut', !vis($('#left')));
 if (VARIANT !== 'hidden') b.click(); await new Promise(r => setTimeout(r, 1200)); return out; })()
