// variants: live, read
(async () => { const out = {}, $ = s => document.querySelector(s), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i);
 const wait = ms => new Promise(r => setTimeout(r, ms)), read = VARIANT === 'read';
 const TEXT = '---\ntags: [demo]\n---\n# One\n\nintro\n\n## **Two** a\n\ntwo text\n\n### Three\n\nthree text\n\n## Empty\n\n## Same\n\nfirst\n\n## Same\n\nsecond\n\n# Last\n\n```\n# not a heading\n```\n';
 await mdv.openPath('Other.md'); mdv.ED.setText(TEXT); await wait(600);
 if (read) { $('#btn-mode').click(); await wait(200); }
 const items = () => [...document.querySelectorAll('#outline .outline-item')], shown = () => items().filter(e => !e.hidden && e.getBoundingClientRect().height > 0).map(e => e.textContent).join();
 const item = (t, n = 0) => items().filter(e => e.textContent === t)[n], arrow = (t, n) => item(t, n).querySelector('.ol-toggle');
 const click = async (t, n) => { arrow(t, n).click(); await wait(150); };
 const note = () => read ? [...document.querySelectorAll('#view .md > *')].filter(e => !e.classList.contains('fold-hidden')).map(e => e.textContent).join('\n') : $('#editor .cm-content').innerText;
 const ALL = 'One,Two a,Three,Empty,Same,Same,Last';
 ok('all headings shown', shown() === ALL, shown());
 ok('arrow only where there is something to collapse', arrow('One') && arrow('Three') && arrow('Last') && !arrow('Empty'), items().map(e => e.outerHTML));
 ok('arrow always visible with smaller headings', getComputedStyle(arrow('Two a')).opacity === '1' && getComputedStyle(arrow('Three')).opacity === '0');
 await click('Two a');
 ok('hides the smaller headings', shown() === 'One,Two a,Empty,Same,Same,Last', shown());
 ok('collapsed in the note', !note().includes('two text') && !note().includes('three text') && note().includes('intro'), note());
 ok('marked', item('Two a').classList.contains('folded') && arrow('Two a').title === 'Expand section');
 await click('One'); ok('collapses the larger one', shown() === 'One,Last' && !note().includes('first'), [shown(), note()]);
 await click('One'); ok('the smaller one is still collapsed', shown() === 'One,Two a,Empty,Same,Same,Last' && !note().includes('two text') && note().includes('intro'), [shown(), note()]);
 await click('Two a'); ok('expands', shown() === ALL && note().includes('three text'), [shown(), note()]);
 await click('Same', 1); ok('the second of two equal headings', note().includes('first') && !note().includes('second') && !item('Same').classList.contains('folded') && item('Same', 1).classList.contains('folded'), note());
 await click('Same', 1);
 // from the note
 if (read) [...document.querySelectorAll('#view .fold-toggle')][1].click(); else document.querySelectorAll('#editor .cm-fold-toggle')[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
 await wait(150); ok('follows the note', shown() === 'One,Two a,Empty,Same,Same,Last', shown());
 // other view, other note and back
 $('#btn-mode').click(); await wait(300); ok('same in the other view', shown() === 'One,Two a,Empty,Same,Same,Last' && item('Two a').classList.contains('folded'), shown());
 $('#btn-mode').click(); await wait(300);
 await mdv.openPath('Plan.md'); ok('other note', shown() === 'Launch plan,Later', shown());
 await mdv.openPath('Other.md'); await wait(200); ok('remembered', shown() === 'One,Two a,Empty,Same,Same,Last' && !note().includes('two text'), [shown(), note()]);
 if (!read) {
  const v = mdv.ED.view, at = s => v.state.doc.toString().indexOf(s);
  v.dispatch({ changes: { from: at('a\n\ntwo text'), insert: 'new ' } }); await wait(600);
  ok('renaming a collapsed heading', shown() === 'One,Two new a,Empty,Same,Same,Last' && item('Two new a').classList.contains('folded'), shown());
  await click('Two new a'); v.dispatch({ selection: { anchor: at('three text') + 2 } }); await click('Two new a');
  ok('cursor leaves the collapsed part', v.state.selection.main.head < at('two text') && shown().startsWith('One,Two new a,Empty'), [v.state.selection.main.head, shown()]);
  item('Same', 1).click(); await wait(100); ok('click still jumps to the heading', v.state.selection.main.head === v.state.doc.toString().lastIndexOf('## Same'), v.state.selection.main.head);
  v.dispatch({ selection: { anchor: at('three text') + 2 } }); await wait(150); ok('moving into it expands it', shown().startsWith('One,Two new a,Three') && !document.querySelector('#editor .is-folded'), shown());
 } else {
  const menu = async t => { $('#btn-gear, #btn-settings')?.click(); await wait(100); const m = [...document.querySelectorAll('.menu *, #menu *')].find(e => e.textContent.trim() === t && !e.children.length); if (!m) return ok('menu: ' + t, false, 'not found'); m.click(); await wait(200); };
  await menu('Collapse all headings in this note'); ok('collapse all', shown() === 'One,Last' && !note().includes('intro'), [shown(), note()]);
  await menu('Collapse all headings in this note'); ok('collapse all twice', shown() === 'One,Last' && !note().includes('intro'), [shown(), note()]);
  await menu('Expand all headings in this note'); ok('expand all', shown() === ALL && note().includes('three text'), shown());
 }
 await wait(1200); return out; })()
