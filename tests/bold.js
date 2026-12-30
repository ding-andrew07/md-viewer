(async () => {
  const out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), ED = mdv.ED, v = ED.view;
  const ok = (k, c, i) => { out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i); };
  const key = k => v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: 'Key' + k.toUpperCase(), keyCode: k.toUpperCase().charCodeAt(0), ctrlKey: true, bubbles: true, cancelable: true }));
  const line = () => ED.text().split('\n').find(l => l.includes('invites'));
  const pick = s => { const i = ED.text().indexOf(s); v.focus(); v.dispatch({ selection: { anchor: i, head: i + s.length } }); };
  try {
    await mdv.openPath('Plan.md'); setMode('live');
    const orig = line();
    pick('Send the invites -- to everyone'); key('b'); ok('bold all', line() === '- **Send the invites -- to everyone**', line());
    pick('the invites'); document.querySelector('#btn-comment').click(); const a = document.querySelector('#comments .c-card.active textarea'); a.value = 'x'; a.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#comments .c-card.active [data-c=submit]').click();
    pick('the invites'); key('b'); ok('unbold part', line() === '- **Send** the invites **-- to everyone**', line());
    const c = ED.comments()[0]; ok('comment kept', !c.lost && ED.text().slice(c.from, c.to) === 'the invites', c);
    ok('bold drawn', !v.contentDOM.textContent.includes('**Launch'));
    key('b'); ok('bold again', line() === '- **Send the invites -- to everyone**', line());
    key('z'); ok('undo', line() === '- **Send** the invites **-- to everyone**', line());
    document.querySelector('[data-fmt=bold]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); ok('toolbar', line() === '- **Send the invites -- to everyone**', line());
    pick('invites'); key('i'); ok('italic inside', line() === '- **Send the *invites* -- to everyone**', line());
    key('b'); ok('unbold italic', line() === '- **Send the** *invites* **-- to everyone**', line());
    v.dispatch({ selection: { anchor: 0 } }); await wait(1200);
  } catch (e) { out.error = e.stack; }
  return out;
})()
