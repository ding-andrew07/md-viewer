(async () => {
  const out = {}, wait = ms => new Promise(r => setTimeout(r, ms)), ED = mdv.ED, v = ED.view;
  const codes = { Enter: 13, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, End: 35, Home: 36 };
  const key = (k, o = {}) => v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, keyCode: codes[k] || k.toUpperCase().charCodeAt(0), bubbles: true, cancelable: true, ...o }));
  const type = t => { const { from, to } = v.state.selection.main; if (!v.state.facet(v.constructor.inputHandler).some(h => h(v, from, to, t, () => {}))) v.dispatch(v.state.replaceSelection(t)); };
  const load = s => { const a = s.indexOf('‹'), b = s.replace('‹', '').indexOf('›'); if (a < 0) { const i = s.indexOf('|~'); ED.setDoc(s.replace('|~', '')); v.focus(); v.dispatch({ selection: { anchor: i } }); } else { ED.setDoc(s.replace(/[‹›]/g, '')); v.focus(); v.dispatch({ selection: { anchor: a, head: b } }); } };
  const shot = () => { const t = ED.text(), h = v.state.selection.main.head; return t.slice(0, h) + '|~' + t.slice(h); };
  const T = (name, inp, act, want) => { try { load(inp); act(); const g = shot(); const got = want.includes('|~') ? g : ED.text(); out[name] = got === want ? 'ok' : 'FAIL got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want); } catch (e) { out[name] = 'ERR ' + e.stack; } };
  const E = () => key('Enter'), B = () => key('Backspace'), D = () => key('Delete');
  await mdv.openPath('Other.md'); setMode('live'); S.cur.path = 'Other.md'; const realSave = window.saveNow; 
  T('enter', 'one|~', () => { E(); type('two'); }, 'one\n\ntwo|~');
  T('enter twice', 'one|~', () => { E(); E(); type('two'); }, 'one\n\n\n\ntwo|~');
  T('split', 'one |~two', E, 'one \n\n|~two'); T('split mid', 'on|~e two\n', E, 'on\n\n|~e two\n');
  T('trailing newline', 'one|~\n', E, 'one\n\n|~\n');
  T('old tight lines: end', 'a|~\nb', E, 'a\n\n|~\n\nb'); T('old tight lines: start', 'a\n|~b', E, 'a\n\n|~b');
  T('between paragraphs', 'a|~\n\nb', () => { E(); type('x'); }, 'a\n\nx|~\n\nb');
  T('before paragraph', 'a\n\n|~b', E, 'a\n\n\n\n|~b');
  T('replace selection', 'one ‹two› three', E, 'one \n\n|~three');
  T('shift enter', 'one|~ two', () => key('Enter', { shiftKey: true }), 'one\n|~two');
  T('heading', '# H|~', () => { E(); type('x'); E(); type('y'); }, '# H\nx\n\ny|~'); T('heading above text', '# H|~\ntext', E, '# H\n|~\n\ntext');
  T('heading gap then more', '# H|~', () => { E(); E(); type('x'); }, '# H\n\nx|~');
  T('para before heading', 'a\n\n|~# H', E, 'a\n\n\n\n|~# H');
  T('list next', '- a|~', E, '- a\n- |~'); T('list 2nd exit', '- a|~', () => { E(); E(); type('x'); }, '- a\n\nx|~');
  T('list exit', '- a\n- b|~', () => { E(); E(); type('x'); }, '- a\n- b\n\nx|~'); T('ordered', '1. a|~', () => { E(); type('b'); E(); E(); type('x'); }, '1. a\n2. b\n\nx|~');
  T('nested list out', '- a\n\t- b|~', () => { E(); E(); }, '- a\n\t- b\n- |~'); T('task', '- [x] a|~', E, '- [x] a\n- [ ] |~');
  T('after list', '- a\n\nx|~', E, '- a\n\nx\n\n|~'); T('quote', '> a|~', () => { E(); E(); E(); type('x'); }, '> a\n\nx|~');
  T('code', '```\na|~\n```', E, '```\na\n|~\n```'); T('fence typed', 'x\n\n```|~', E, 'x\n\n```\n|~'); T('frontmatter', '---\na: b|~\n---\nx', E, '---\na: b\n|~\n---\nx');
  T('backspace joins', 'one\n\n|~two', B, 'one|~two'); T('backspace empty', 'one\n\n|~\n\ntwo', B, 'one|~\n\ntwo'); T('enter then backspace', 'one|~', () => { E(); B(); }, 'one|~');
  T('ctrl backspace', 'one\n\n|~two', () => key('Backspace', { ctrlKey: true }), 'one|~two'); T('backspace after exit', '- a\n\n|~', B, '- a|~');
  T('backspace under table', '| a |\n| - |\n| b |\n\n|~x', B, '| a |\n| - |\n| b |\n\n|~x'); T('backspace heading', 'a\n\n|~# H', B, 'a\n|~# H'); T('backspace tight', 'a\n|~b', B, 'a|~b');
  T('delete joins', 'one|~\n\ntwo', D, 'one|~two'); T('delete before table', 'x|~\n\n| a |\n| - |\n| b |', D, 'x|~\n\n| a |\n| - |\n| b |'); T('delete empty before list', 'a\n\n|~\n\n- b', D, 'a\n\n|~- b');
  T('undo enter', 'one|~two', () => { E(); key('z', { ctrlKey: true }); }, 'one|~two');
  T('right', 'one|~\n\ntwo', () => key('ArrowRight'), 'one\n\n|~two'); T('left', 'one\n\n|~two', () => key('ArrowLeft'), 'one|~\n\ntwo');
  T('right at end', 'one|~\n', () => key('ArrowRight'), 'one|~\n'); T('ctrl end', 'on|~e\n', () => key('End', { ctrlKey: true }), 'one|~\n');
  T('down', 'on|~e\n\ntwo', () => key('ArrowDown'), 'one\n\ntw|~o'); T('up', 'one\n\ntw|~o', () => key('ArrowUp'), 'on|~e\n\ntwo'); T('down through empty', 'on|~e\n\n\n\ntwo', () => { key('ArrowDown'); key('ArrowDown'); }, 'one\n\n\n\ntw|~o');
  T('up through empty', 'one\n\n\n\ntw|~o', () => { key('ArrowUp'); key('ArrowUp'); }, 'on|~e\n\n\n\ntwo');
  T('down at end', 'on|~e\n', () => key('ArrowDown'), 'one|~\n');
  T('shift down', 'on|~e\n\ntwo', () => { key('ArrowDown', { shiftKey: true }); type('X'); }, 'onX|~o');
  T('select all', 'on|~e\n\ntwo\n', () => { key('a', { ctrlKey: true }); type('X'); }, 'X|~');
  T('type under table', '| a |\n| - |\n| b |\n|~', () => type('x'), '| a |\n| - |\n| b |\n\nx|~');
  T('bullets', '‹one\n\ntwo\n\nthree›', () => ED.format('ul'), '- one\n- two\n- three'); T('numbers', 'x\n\n‹one\n\ntwo›\n\ny', () => ED.format('ol'), 'x\n\n1. one\n2. two\n\ny');
  T('bullets off', '- x\n‹- one\n- two›\n- y', () => ED.format('ul'), '- x\n\none\n\ntwo\n\n- y'); T('bullets on and off', '‹one\n\ntwo›', () => { ED.format('ul'); ED.format('ul'); }, 'one\n\ntwo');
  T('headings', '‹one\n\ntwo›', () => ED.format('h2'), '## one\n\n## two'); T('quote btn', '‹one\n\ntwo›', () => ED.format('quote'), '> one\n> \n> two');
  // look and clicks
  load('First paragraph.\n\nSecond paragraph.|~\n\n```\na\n\nb\n```\n\n\n\nLast'); await wait(100);

  const gaps = v.contentDOM.querySelectorAll('.cm-gap'); out.gapCount = gaps.length === 4 ? 'ok' : gaps.length;
  const g = gaps[0].getBoundingClientRect(); v.dispatch({ selection: { anchor: 40 } });
  gaps[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: g.x + 30, clientY: g.y + 6 })); document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  out.click = v.state.selection.main.head === 16 ? 'ok' : v.state.selection.main.head;
  // drift: block positions still match after gaps
  // source mode
  ED.setLive(false); T('source mode', 'one|~', E, 'one\n|~'); out.sourceNoGap = v.contentDOM.querySelector('.cm-gap') ? 'FAIL' : 'ok'; ED.setLive(true);
  ED.setDoc('# Trip plan\nWe leave on Friday morning and should arrive before lunch. The hotel lets us check in from two o\'clock, so there is time to walk around the old town first and find somewhere to eat.\n\nTickets are booked. Bring your **passport** and a printed copy of the reservation.\n\nThings to pack:\n\n- Charger\n- Rain jacket\n\nAna Lopez\n12 Harbour Street\nLisbon\n\nCall me if anything changes.');
  await wait(900);
  return out;
})()
