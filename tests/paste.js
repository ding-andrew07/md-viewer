// Pasting formatted text: HTML as Word, Google Docs, web pages, Excel and others really put it on the clipboard.
(async () => { const out = {}, wait = (ms = 60) => new Promise(r => setTimeout(r, ms)), ok = (k, c, i) => out[k] = c ? 'ok' : 'FAIL ' + JSON.stringify(i ?? null);
 try { const ED = mdv.ED, v = ED.view;
 const paste = (html, plain = '', { types = {}, files = [] } = {}) => { const d = new DataTransfer(); if (html) d.setData('text/html', html); d.setData('text/plain', plain); for (const k in types) d.setData(k, types[k]); for (const f of files) d.items.add(f); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); };
 // ‹ › in the text mark the selection; the result shows the cursor as ¦
 const into = (doc, html, plain, o) => { const a = doc.indexOf('‹'), t = doc.replace('‹', ''), b = t.indexOf('›'); ED.setDoc(t.replace('›', '')); v.focus(); v.dispatch({ selection: { anchor: a, head: b < 0 ? a : b } }); paste(html, plain, o); const h = v.state.selection.main.head, s = ED.text(); return s.slice(0, h) + '¦' + s.slice(h); };
 const T = (k, html, want, doc = '‹', plain = 'plain', o) => { const got = into(doc, html, plain, o); ok(k, got === want, got); };
 await createNote('', 'P', ''); setMode('live'); await wait(200);
 // Word
 const li = (l, m, t) => `<p class=MsoListParagraphCxSpMiddle style='margin-left:${l * .5}in;text-indent:-.25in;mso-list:l0 level${l} lfo1'><![if !supportLists]><span style='font-family:Symbol;mso-list:Ignore'>${m}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span><![endif]>${t}<o:p></o:p></p>`;
 T('word', `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta name=Generator content="Microsoft Word 15"><style><!-- p.MsoNormal {margin:0in} --></style></head><body lang=EN-US><!--StartFragment--><h1>My&nbsp;title<o:p></o:p></h1><p class=MsoNormal>Some <b>bold</b>, <i>italic\r\nand</i> <s>struck</s> <span style='background:yellow'>text</span> with a <a href="https://x.com/a">link</a>.<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p>${li(1, '·', 'one')}${li(2, 'o', 'deeper')}${li(1, '·', 'two')}${li(1, '1.', 'first')}${li(1, '2.', 'second')}<p class=MsoNormal>End<o:p></o:p></p><!--EndFragment--></body></html>`,
  '# My title\n\nSome **bold**, *italic and* ~~struck~~ text with a [link](https://x.com/a).\n\n- one\n\t- deeper\n- two\n3. first\n4. second\n\nEnd¦');
 T('word table', `<table class=MsoTableGrid border=1><tr><td><p class=MsoNormal><b>Name</b></p></td><td><p class=MsoNormal>Total | all</p></td></tr><tr><td><p class=MsoNormal>Ana</p></td><td><p class=MsoNormal>5</p></td></tr></table>`, '| Name | Total \\| all |\n| ---- | ------------ |\n| Ana  | 5            |¦');
 // Google Docs: everything in a <b> that isn't bold, nested lists next to their item
 const g = (t, s = '') => `<span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;text-decoration:none;white-space:pre-wrap;${s}">${t}</span>`;
 T('google docs', `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr">${g('Plan')}</h2><p dir="ltr">${g('We ')}${g('really', 'font-weight:700;')}${g(' mean ')}${g('it', 'font-style:italic;font-weight:700;')}${g('.')}</p><br><ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation">${g('a')}</p></li><ul><li dir="ltr" aria-level="2"><p dir="ltr" role="presentation">${g('b')}</p></li></ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation">${g('c')}</p></li></ul><p dir="ltr"><a href="https://www.google.com/url?q=https://y.org/p&amp;sa=D">${g('site')}</a></p></b>`,
  '## Plan\n\nWe **really** mean ***it***.\n\n- a\n\t- b\n- c\n\n[site](https://y.org/p)¦');
 T('google docs checklist', `<b style="font-weight:normal;" id="docs-internal-guid-2"><ul><li dir="ltr" role="checkbox" aria-checked="false"><img src="data:image/png;base64,AAAA" width="2px"><p role="presentation">${g('todo')}</p></li><li dir="ltr" role="checkbox" aria-checked="true"><p role="presentation">${g('done')}</p></li></ul></b>`, '- [ ] todo\n- [x] done¦');
 // web pages: computed styles on everything
 T('web page', `<meta charset='utf-8'><h3 style="font-weight:600;background-color:rgb(255,255,255)">Head <code>x_y</code></h3><p style="color:rgb(0,0,0);background-color:rgb(255,255,255)">Text<sup>1</sup> <strong>Note:</strong>next line<br>second</p><ol start="3"><li>three<ul><li>in</li></ul></li><li><p>four</p><p>more</p></li></ol><blockquote><p>quoted</p><p>twice</p></blockquote><hr><pre class="language-js"><code>if (a) {\n  b();\n}\n</code></pre>`,
  '### Head `x_y`\n\nText1 **Note**:next line\nsecond\n\n3. three\n\t- in\n4. four\n\n\tmore\n\n> quoted\n>\n> twice\n\n---\n\n```js\nif (a) {\n  b();\n}\n```¦');
 T('maths', `<p>so <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">x2</span></span> holds</p>`, 'so $x^2$ holds¦');
 T('email', `<div dir="ltr"><div>Hi all,</div><div><br></div><div>See <b>this</b>.</div></div>`, 'Hi all,\n\nSee **this**.¦');
 T('excel', `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table border=0><col width=64><tr height=20><td height=20>Q</td><td align=right>1,5</td></tr><tr><td colspan=2>wide</td></tr></table></body></html>`, '| Q    | 1,5 |\n| ---- | --- |\n| wide |     |¦', '‹', 'Q\t1,5\nwide', { files: [new File(['x'], 'image.png', { type: 'image/png' })] });
 // characters that mean something in Markdown
 T('escapes', '<p>2 * 3 = 6, *star* a_b _u_ `t` &lt;div&gt; costs $5 or 6$ <b>x</b></p><p># not a heading</p><p>&gt; no</p>', '2 * 3 = 6, \\*star\\* a_b \\_u\\_ \\`t\\` \\<div> costs \\$5 or 6$ **x**\n\n\\# not a heading\n\n\\> no¦');
 // where it goes
 T('inside a sentence', '<b>bold</b>', 'one **bold**¦ two', 'one ‹x› two'); T('several paragraphs into a sentence', '<p>A <i>a</i></p><p>B</p>', 'one A *a*\n\nB¦ two', 'one ‹› two');
 T('a heading into a sentence', '<h2>T</h2><p>x</p>', 'one\n\n## T\n\nx¦', 'one‹'); T('list into a list', '<ul><li>a</li><li><b>b</b></li></ul>', '- one\n- a\n- **b**¦\n- two', '- one\n- ‹\n- two');
 T('nested', '<ul><li>a</li><li>b</li></ul>', '- one\n\t- a\n\t- b¦', '- one\n\t- ‹'); T('list after an item', '<ul><li>a</li></ul>', '- one\n- a¦', '- one‹'); T('into a quote', '<p>a</p><p><b>b</b></p>', '> one a\n> \n> **b**¦', '> one ‹');
 T('before text below', '<h2>T</h2>', '## T¦\n\nnext', '‹\nnext');
 // plain text is used when that's better
 T('markdown from a web page', '<div>**already** markdown</div>', '**already** markdown¦', '‹', '**already** markdown'); T('one plain line', '<span style="color:red">just text</span>', 'just text¦', '‹', 'just text');
 T('code from vs code', '<div style="font-family:Consolas;white-space:pre"><div>a = <b>1</b></div></div>', 'a = 1¦', '‹', 'a = 1', { types: { 'vscode-editor-data': '{}' } }); T('raw file', '<pre>* a\n* b</pre>', '* a\n* b¦', '‹', '* a\n* b');
 T('inside code', '<b>x</b>', '```\nx¦\n```', '```\n‹\n```', 'x'); T('only text (ctrl+shift+v)', '', 'x¦', '‹', 'x');
 // pictures
 let saved = 0; const real = saveImage; saveImage = async () => { saved++; return 'pic.png'; };
 into('‹', '<img src="https://a.b/c.png">', '', { files: [new File(['x'], 'image.png', { type: 'image/png' })] }); await wait(); ok('a copied picture is saved', saved === 1 && ED.text() === '![[pic.png]]', ED.text()); saveImage = real;
 T('picture on a page', '<p>a <img src="https://a.b/c.png" alt="Cat"></p>', 'a ![Cat](https://a.b/c.png)¦'); into('‹', '<p>a <b>b</b> <img src="file:///C:/x.png" width=300></p>', ''); ok('says a picture is missing', ED.text() === 'a **b**' && $('#toast').textContent.includes('not the picture'), [ED.text(), $('#toast').textContent]);
 // copying: formatted for other apps, the same Markdown back here
 const copy = (from, to) => { const d = new DataTransfer(); v.dispatch({ selection: { anchor: from, head: to } }); v.contentDOM.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); return d; };
 const src = '## Head\n\nSome **bold** ==mark== and `code`, [[Other|note]].\n\n- a\n\t- [x] b\n'; ED.setDoc(src); v.focus(); const d = copy(0, src.length), html = d.getData('text/html');
 ok('copies formatted', html.includes('<h2>Head</h2>') && html.includes('<b>bold</b>') && html.includes('background-color:#ffeb3b') && html.includes('and <code') && html.includes(', note.') && html.includes('☑ b'), html); ok('and as Markdown', d.getData('text/plain') === src.replace(/\n/g, '\r\n'), d.getData('text/plain'));
 ED.setDoc(''); v.focus(); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); ok('pastes back unchanged', ED.text() === src, ED.text());
 ED.setDoc('one **two** three'); v.focus(); ok('part of a sentence', copy(4, 11).getData('text/html') === '<b>two</b>', copy(4, 11).getData('text/html'));
 { const c = new DataTransfer(); v.dispatch({ selection: { anchor: 4, head: 11 } }); v.contentDOM.dispatchEvent(new ClipboardEvent('cut', { clipboardData: c, bubbles: true, cancelable: true })); ok('cut', ED.text() === 'one  three' && c.getData('text/plain') === '**two**', ED.text()); }
 // escapes are hidden except on the line you're on
 ED.setDoc('a \\*b\\*\n\nlast'); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); await wait(); ok('backslashes hidden', v.contentDOM.querySelectorAll('.cm-line')[0].textContent === 'a *b*', v.contentDOM.querySelectorAll('.cm-line')[0].textContent);
 // Reading view
 await openPath('Plan.md'); setMode('read'); await wait(200); const r = document.createRange(), items = $('#view .md ul'); r.selectNodeContents(items); getSelection().removeAllRanges(); getSelection().addRange(r); const rd = new DataTransfer(); items.dispatchEvent(new ClipboardEvent('copy', { clipboardData: rd, bubbles: true, cancelable: true }));
 ok('copy from Reading view', /^<ul>\s*<li>☐ Book the venue<\/li>\s*<li>Send the invites -- to everyone<\/li>\s*<\/ul>$/.test(rd.getData('text/html')), rd.getData('text/html'));
 await saveNow(); } catch (e) { out.error = e.stack; } return out; })()
