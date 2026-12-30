(async () => { const out = {}, wait = (ms = 100) => new Promise(r => setTimeout(r, ms)), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i ?? null);
 try { const real = window.fetch, bar = $('#st-update'); let answer = { current: '1.2.0', latest: '1.3.0', newer: true, url: 'https://github.com/ding-andrew07/md-viewer/releases/tag/v1.3.0' }, asked = 0;
 const own = await (await api('GET', '/api/update')).json(); ok('no internet in tests', /^\d+\.\d+\.\d+$/.test(own.current) && !own.latest, own);
 window.fetch = (u, o) => String(u).startsWith('/api/update') ? (asked++, Promise.resolve(answer ? new Response(JSON.stringify(answer)) : new Response('offline', { status: 500 }))) : real(u, o);
 await checkForUpdate(); ok('says so', !bar.hidden && bar.textContent.startsWith('Notes 1.3.0 is available'), bar.textContent); let opened = ''; window.open = u => { opened = u; }; bar.querySelector('[data-up=get]').click(); ok('goes to the release', opened === answer.url, opened); await wait(500);
 bar.querySelector('[data-up=skip]').click(); ok('can be closed', bar.hidden); await checkForUpdate(); ok('stays closed', bar.hidden); answer = { ...answer, latest: '1.4.0' }; await checkForUpdate(); ok('until the next version', !bar.hidden);
 answer = { current: '1.4.0', latest: '1.4.0', newer: false }; await checkForUpdate(); ok('gone when up to date', bar.hidden); await checkForUpdate(true); ok('answers when asked', $('#toast').textContent.includes('latest version (1.4.0)'));
 $('#toast').textContent = ''; answer = null; await checkForUpdate(); ok('quiet when offline', bar.hidden && !$('#toast').textContent); localStorage.setItem('mdv.updates', '0'); asked = 0; await checkForUpdate(); ok('can be turned off', asked === 0);
 } catch (e) { out.error = e.stack; } return out; })()
