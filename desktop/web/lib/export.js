// Notes: turns a rendered note into a Word document (.docx) or clean HTML for the clipboard. Loaded when first needed.
// Not a third-party library: this is part of the app, written by hand.
(() => {
'use strict';
const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isWeb = u => /^(https?|mailto):/i.test(u || '');
const isBlock = n => n.nodeType === 1 && /^(P|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|TABLE|DIV|DETAILS|SUMMARY|SECTION)$/.test(n.tagName);
const tick = n => n.type !== 'checkbox' ? '' : (n.checked ? '☑' : '☐') + (/^\s/.test(n.nextSibling?.data || '') ? '' : ' ');
const texOf = n => (n.querySelector('annotation')?.textContent || n.textContent).trim();

const placeOf = p => { const k = [...p.childNodes].filter(n => n.nodeType === 1 || n.data?.trim()); return k.length === 1 && k[0].localName === 'img' && k[0].dataset.align || ''; };   // a picture on its own, centred or on the right
// leave out what only makes sense in the app, in place: properties, arrows, PDF frames, links to other notes (their text stays)
function tidy(root) {
  root.querySelectorAll('.properties, .fold-toggle, .fold-more, .embed-title, iframe, script, style').forEach(e => e.remove());
  for (const a of root.querySelectorAll('a')) if (!isWeb(a.getAttribute('href'))) a.replaceWith(...a.childNodes);
  root.querySelectorAll('details').forEach(d => { d.open = true; });
  root.querySelectorAll('.fold-hidden').forEach(e => e.classList.remove('fold-hidden'));
  root.normalize(); return root;
}

/* ---------- HTML for the clipboard ---------- */
function toHTML(root, images = new Map()) {
  const kids = n => [...n.childNodes].map(one).join('');
  const one = n => {
    if (n.nodeType === 3) return esc(n.data);
    if (n.nodeType !== 1) return '';
    const t = n.localName, c = n.classList;
    if (c.contains('katex-display') || c.contains('katex') || c.contains('math-raw')) return esc(texOf(n));
    if (c.contains('callout')) return `<blockquote style="margin-left:24pt"><p><b>${esc(n.querySelector('.callout-title > span:last-child')?.textContent || '')}</b></p>${kids(n.querySelector('.callout-content') || n)}</blockquote>`;
    if (t === 'input') return tick(n);
    if (t === 'br' || t === 'hr') return `<${t}>`;
    if (t === 'img') { const i = images.get(n); return i ? `<img src="${i.url}" alt="${esc(n.alt)}" width="${Math.min(i.w, 620)}">` : isWeb(n.getAttribute('src')) ? `<img src="${esc(n.src)}" alt="${esc(n.alt)}"${n.getAttribute('width') ? ` width="${esc(n.getAttribute('width'))}"` : ''}>` : ''; }
    if (t === 'p' && placeOf(n)) return `<p style="text-align:${placeOf(n)}">${kids(n)}</p>`;
    if (t === 'a') return `<a href="${esc(n.getAttribute('href'))}">${kids(n)}</a>`;
    if (t === 'code' && n.parentElement?.localName !== 'pre') return `<code style="font-family:Consolas,monospace">${kids(n)}</code>`;
    if (t === 'pre') return `<pre style="font-family:Consolas,monospace;font-size:10pt">${kids(n)}</pre>`;
    if (t === 'mark') return `<span style="background-color:#ffeb3b">${kids(n)}</span>`;
    if (t === 'table') return `<table style="border-collapse:collapse" border="1" cellpadding="6">${kids(n)}</table>`;
    if (t === 'th' || t === 'td') { const al = n.getAttribute('align') || n.style.textAlign; return `<${t} style="border:1px solid #bfbfbf;padding:4pt 8pt${al ? ';text-align:' + al : t === 'th' ? ';text-align:left' : ''}">${kids(n)}</${t}>`; }
    if (t === 'ol') return `<ol${n.start > 1 ? ` start="${n.start}"` : ''}>${kids(n)}</ol>`;
    if (t === 'blockquote') return `<blockquote style="margin-left:24pt">${kids(n)}</blockquote>`;
    const tag = { strong: 'b', b: 'b', em: 'i', i: 'i', del: 's', s: 's' }[t] || (/^(p|h[1-6]|ul|li|thead|tbody|tr|sub|sup|u)$/.test(t) ? t : '');
    return tag ? `<${tag}>${kids(n)}</${tag}>` : kids(n);
  };
  const only = root.childNodes.length && [...root.childNodes].filter(n => n.nodeType === 1 || n.data?.trim());
  return only && only.length === 1 && only[0].localName === 'p' ? kids(only[0]) : kids(root); // part of a paragraph stays part of one
}

/* ---------- maths: MathML (which KaTeX makes) -> Word's own equations ---------- */
const ACCENTS = { '^': '\u0302', 'ˆ': '\u0302', '~': '\u0303', '˜': '\u0303', '¯': '\u0305', '‾': '\u0305', 'ˉ': '\u0305', '→': '\u20d7', '⃗': '\u20d7', '˙': '\u0307', '¨': '\u0308' };
function omml(n) {
  const all = x => [...x.children].map(omml).join(''), k = [...n.children], e = (tag, x) => `<m:${tag}>${x ? omml(x) : ''}</m:${tag}>`;
  switch (n.localName) {
    case 'semantics': return k[0] ? omml(k[0]) : '';
    case 'annotation': return '';
    case 'mi': case 'mn': case 'mo': case 'mtext': case 'ms': {
      const s = n.textContent.replace(/[\u2061-\u2064\u200b]/g, ''); if (!s) return '';
      const v = n.getAttribute('mathvariant') || '', scr = /double-struck|script|fraktur|monospace|sans-serif/.exec(v)?.[0], sty = /bold/.test(v) ? (/italic/.test(v) ? 'bi' : 'b') : v === 'normal' || n.localName === 'mtext' || (n.localName === 'mi' && s.length > 1) ? 'p' : '';
      return `<m:r>${scr || sty ? `<m:rPr>${scr ? `<m:scr m:val="${scr}"/>` : ''}${sty ? `<m:sty m:val="${sty}"/>` : ''}</m:rPr>` : ''}<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t xml:space="preserve">${esc(s)}</m:t></m:r>`;
    }
    case 'mspace': return parseFloat(n.getAttribute('width')) > .2 ? '<m:r><m:t xml:space="preserve"> </m:t></m:r>' : '';
    case 'msup': return `<m:sSup>${e('e', k[0])}${e('sup', k[1])}</m:sSup>`;
    case 'msub': return `<m:sSub>${e('e', k[0])}${e('sub', k[1])}</m:sSub>`;
    case 'msubsup': return `<m:sSubSup>${e('e', k[0])}${e('sub', k[1])}${e('sup', k[2])}</m:sSubSup>`;
    case 'mfrac': return `<m:f>${/^0/.test(n.getAttribute('linethickness') || '') ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ''}${e('num', k[0])}${e('den', k[1])}</m:f>`;
    case 'msqrt': return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${all(n)}</m:e></m:rad>`;
    case 'mroot': return `<m:rad>${e('deg', k[1])}${e('e', k[0])}</m:rad>`;
    case 'mover': { const a = ACCENTS[k[1]?.textContent.trim()]; return a ? `<m:acc><m:accPr><m:chr m:val="${a}"/></m:accPr>${e('e', k[0])}</m:acc>` : `<m:limUpp>${e('e', k[0])}${e('lim', k[1])}</m:limUpp>`; }
    case 'munder': return `<m:limLow>${e('e', k[0])}${e('lim', k[1])}</m:limLow>`;
    case 'munderover': return `<m:limUpp><m:e><m:limLow>${e('e', k[0])}${e('lim', k[1])}</m:limLow></m:e>${e('lim', k[2])}</m:limUpp>`;
    case 'mtable': return `<m:m>${k.map(r => `<m:mr>${[...r.children].map(c => `<m:e>${all(c)}</m:e>`).join('')}</m:mr>`).join('')}</m:m>`;
    case 'mrow': {
      const fence = x => x && x.localName === 'mo' && x.getAttribute('fence') === 'true';
      if (k.length > 1 && fence(k[0])) { const shut = fence(k[k.length - 1]); return `<m:d><m:dPr><m:begChr m:val="${esc(k[0].textContent)}"/><m:endChr m:val="${shut ? esc(k[k.length - 1].textContent) : ''}"/></m:dPr><m:e>${k.slice(1, shut ? -1 : undefined).map(omml).join('')}</m:e></m:d>`; }
      return all(n);
    }
    default: return all(n);
  }
}

/* ---------- pictures: PNG, JPEG and GIF go in as they are, the others as PNG ---------- */
async function loadImages(root) {
  const out = new Map();
  await Promise.all([...root.querySelectorAll('img')].map(async img => {
    if (isWeb(img.getAttribute('src'))) return; // on the internet: the app isn't allowed to read it
    try {
      await img.decode();
      let blob = await (await fetch(img.src)).blob(), w = img.naturalWidth || 300, h = img.naturalHeight || 150;
      if (!/^image\/(png|jpeg|gif)$/.test(blob.type)) {
        const c = document.createElement('canvas'), k = blob.type === 'image/svg+xml' ? 2 : 1; c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        blob = await new Promise(r => c.toBlob(r, 'image/png'));
      }
      const aw = +img.getAttribute('width'), ah = +img.getAttribute('height'); if (aw) { h = ah || h * aw / w; w = aw; }
      const url = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(blob); });
      out.set(img, { data: await blob.arrayBuffer(), ext: { 'image/jpeg': 'jpg', 'image/gif': 'gif' }[blob.type] || 'png', w, h, url });
    } catch (e) { console.warn('picture left out', img.alt, String(e)); }
  }));
  return out;
}

/* ---------- Word document ---------- */
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const STEP = 360; // twentieths of a point (twips): how far each list level is indented

function documentXML(root, images, page) {
  const rels = [], media = [], nums = []; let drawings = 0;
  const rel = (type, target, external) => { const id = 'rId' + (rels.length + 10); rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`); return id; };
  const run = (text, f) => {
    if (!text) return '';
    const p = (f.link ? '<w:rStyle w:val="Hyperlink"/>' : '') + (f.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '') + (f.b ? '<w:b/>' : '') + (f.i ? '<w:i/>' : '') + (f.s ? '<w:strike/>' : '') + (f.color ? `<w:color w:val="${f.color}"/>` : '')
      + (f.code ? '<w:sz w:val="20"/>' : '') + (f.mark ? '<w:highlight w:val="yellow"/>' : '') + (f.code && !f.block ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '') + (f.v ? `<w:vertAlign w:val="${f.v}"/>` : '');
    return `<w:r>${p ? `<w:rPr>${p}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  };
  const picture = (img, i, left) => {
    let { w, h } = i; const max = (page.text - left) / 15; if (w > max) { h *= max / w; w = max; } if (h > 800) { w *= 800 / h; h = 800; } // (15 twips to a pixel)
    const cx = Math.round(w * 9525), cy = Math.round(h * 9525), n = ++drawings, name = `image${n}.${i.ext}`; media.push([name, i.data]);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}" descr="${esc(img.alt || '')}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel('image', 'media/' + name)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  // text and what's in it -> runs
  const inline = (n, f, at) => {
    if (n.nodeType === 3) return run(f.block ? n.data : n.data.replace(/\s+/g, ' '), f);
    if (n.nodeType !== 1) return '';
    const t = n.localName, c = n.classList, kids = g => [...n.childNodes].map(x => inline(x, g, at)).join('');
    if (c.contains('katex-display') || c.contains('katex')) { const m = n.querySelector('math'); return m ? `<m:oMath>${omml(m)}</m:oMath>` : run(texOf(n), f); }
    if (t === 'br') return '<w:r><w:br/></w:r>';
    if (t === 'img') { const i = images.get(n); return i ? picture(n, i, at.left) : isWeb(n.src) ? link(n.src, run(n.alt || n.src, { ...f, link: true })) : ''; }
    if (t === 'input') return run(tick(n), f);
    if (t === 'a') return isWeb(n.getAttribute('href')) ? link(n.getAttribute('href'), kids({ ...f, link: true })) : kids(f);
    const g = { strong: { b: 1 }, b: { b: 1 }, em: { i: 1 }, i: { i: 1 }, del: { s: 1 }, s: { s: 1 }, mark: { mark: 1 }, code: { code: 1 }, sub: { v: 'subscript' }, sup: { v: 'superscript' } }[t];
    return kids(g ? { ...f, ...g } : f);
  };
  const link = (url, runs) => `<w:hyperlink r:id="${rel('hyperlink', url, true)}">${runs}</w:hyperlink>`;

  // at: { left: indent, num: the list item's number (first paragraph only), hang, side: colour of the line on the left, quote }
  const para = (runs, at, o = {}) => {
    const p = (o.style || at.list || at.quote ? `<w:pStyle w:val="${o.style || (at.list ? 'ListParagraph' : 'Quote')}"/>` : '') + (o.keep ? '<w:keepNext/>' : '')
      + (at.num ? `<w:numPr><w:ilvl w:val="${at.num.level}"/><w:numId w:val="${at.num.id}"/></w:numPr>` : '')
      + (at.side ? `<w:pBdr><w:left w:val="single" w:sz="18" w:space="${Math.max(0, Math.min(31, 8 + (at.left - at.sideAt - (at.num || at.hang ? STEP : 0)) / 20))}" w:color="${at.side}"/></w:pBdr>` : o.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>' : '')
      + (o.after != null ? `<w:spacing w:after="${o.after}"/>` : '') + (at.left ? `<w:ind w:left="${at.left}"${at.num || at.hang ? ` w:hanging="${STEP}"` : ''}/>` : '') + (o.align ? `<w:jc w:val="${o.align}"/>` : '');
    at.num = null; at.hang = false; // only its first paragraph has the number
    return `<w:p>${p ? `<w:pPr>${p}</w:pPr>` : ''}${runs}</w:p>`;
  };
  const gap = '<w:p><w:pPr><w:spacing w:after="0" w:line="160" w:lineRule="exact"/></w:pPr></w:p>';
  const blocks = (n, at, f = {}) => { // text between blocks (a short list item, say) is a paragraph too
    let out = '', runs = [], after = null;
    const flush = () => { const r = runs; runs = []; if (r.some(x => x.nodeType === 1 || x.data.trim())) { while (r[0].nodeType === 3 && !r[0].data.trim()) r.shift(); if (r[0].nodeType === 3) r[0].data = r[0].data.trimStart(); const z = r[r.length - 1]; if (z.nodeType === 3) z.data = z.data.trimEnd(); out += para(r.map(x => inline(x, f, at)).join(''), at, { after }); } };
    for (const c of [...n.childNodes]) if (isBlock(c) || (c.nodeType === 1 && [...c.children].some(isBlock) && !c.classList.contains('katex'))) { flush(); out += block(c, at, f); } else runs.push(c);
    flush(); return out;
  };
  const block = (n, at, f) => {
    const t = n.localName, c = n.classList, h = /^h([1-6])$/.exec(t);
    if (h) return para([...n.childNodes].map(x => inline(x, f, at)).join(''), at, { style: c.contains('inline-title') ? 'Title' : 'Heading' + h[1], keep: true });
    if (t === 'hr') return para('', at, { rule: true });
    if (t === 'pre') return para(n.textContent.replace(/\n$/, '').split('\n').map(l => run(l, { code: 1, block: 1 })).join('<w:r><w:br/></w:r>'), at, { style: 'Code' });
    if (t === 'ul' || t === 'ol') return list(n, at, f);
    if (t === 'blockquote') return blocks(n, { ...at, left: at.left + STEP, quote: true, side: 'BFBFBF', sideAt: at.left + STEP }, f);
    if (t === 'table') return table(n, at, f);
    if (c.contains('callout')) {
      const color = getComputedStyle(n).getPropertyValue('--cc').split(',').map(x => (+x).toString(16).padStart(2, '0')).join('').toUpperCase() || '448AFF', inside = { ...at, left: at.left + 240, side: color, sideAt: at.left + 240 };
      return para(run(n.querySelector('.callout-title > span:last-child')?.textContent || '', { b: 1, color }), inside, { keep: true }) + blocks(n.querySelector('.callout-content') || n, inside, f);
    }
    const eq = n.querySelector(':scope > .katex-display'); // an equation on a line of its own
    if (t === 'p' && eq && n.children.length === 1 && n.textContent.trim() === eq.textContent.trim() && eq.querySelector('math')) return para(`<m:oMathPara><m:oMath>${omml(eq.querySelector('math'))}</m:oMath></m:oMathPara>`, at);
    if (t === 'p' && placeOf(n)) return para([...n.childNodes].map(x => inline(x, f, at)).join(''), at, { align: placeOf(n) });
    return blocks(n, at, f);
  };
  const list = (n, at, f) => {
    const level = Math.min(8, at.list ? at.level + 1 : 0); let id = 1, out = '';
    if (n.localName === 'ol') { id = nums.length + 3; nums.push(`<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${n.start || 1}"/></w:lvlOverride></w:num>`); }
    for (const li of n.children) {
      const box = li.querySelector('input[type=checkbox]'), task = box && box.closest('li') === li; // ☐ instead of a bullet
      out += blocks(li, { ...at, left: at.left + STEP * 2, list: true, level, num: task ? null : { id, level }, hang: task }, f) || para('', { ...at, left: at.left + STEP * 2, list: true, level, num: { id, level } });
    }
    return out;
  };
  const table = (n, at, f) => {
    const rows = [...n.querySelectorAll('tr')], cols = Math.max(1, ...rows.map(r => r.children.length));
    // columns get room in proportion to their longest text, within limits
    const need = Array.from({ length: cols }, (_, i) => Math.max(8, Math.min(50, ...[Math.max(...rows.map(r => r.children[i]?.textContent.trim().length || 0))]))), sum = need.reduce((a, b) => a + b, 0), widths = need.map(x => Math.floor((page.text - at.left) * x / sum));
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>${at.left ? `<w:tblInd w:w="${at.left}" w:type="dxa"/>` : ''}<w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`
      + rows.map(r => { const head = r.children[0]?.localName === 'th'; return `<w:tr>${head ? '<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}` + Array.from({ length: cols }, (_, i) => { const w = widths[i], c = r.children[i], al = c && (c.getAttribute('align') || c.style.textAlign);
        return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr>${para(c ? [...c.childNodes].map(x => inline(x, head ? { ...f, b: 1 } : f, { left: page.text - w + 220 })).join('') : '', { left: 0 }, { after: 0, align: al && al !== 'left' ? al : '' })}</w:tc>`; }).join('') + '</w:tr>'; }).join('')
      + '</w:tbl>' + gap;
  };
  const body = blocks(root, { left: 0 });
  return { rels, media, nums, xml: `${HEAD}<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="${page.w}" w:h="${page.h}"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>` };
}
const style = (id, name, ppr, rpr, extra = '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${extra}${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}</w:style>`;
const STYLES = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
  + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
  + style('Title', 'Title', '<w:spacing w:after="240" w:line="240" w:lineRule="auto"/>', '<w:b/><w:sz w:val="44"/>')
  + [32, 27, 24, 22, 22, 22].map((sz, i) => style('Heading' + (i + 1), 'heading ' + (i + 1), `<w:keepNext/><w:keepLines/><w:spacing w:before="${[360, 280, 240, 200, 200, 200][i]}" w:after="${[120, 100, 80, 80, 80, 80][i]}"/><w:outlineLvl w:val="${i}"/>`, `<w:b/>${i > 3 ? '<w:i/>' : ''}<w:sz w:val="${sz}"/>`)).join('')
  + style('ListParagraph', 'List Paragraph', '<w:spacing w:after="80"/><w:ind w:left="720"/>', '', '<w:basedOn w:val="Normal"/><w:qFormat/>') + style('Quote', 'Quote', '', '<w:color w:val="595959"/>')
  + style('Code', 'Code', '<w:shd w:val="clear" w:color="auto" w:fill="F6F6F6"/><w:spacing w:line="240" w:lineRule="auto"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/>')
  + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>'
  + `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('')}</w:tblBorders></w:tblPr></w:style></w:styles>`;
const levels = (fmt, text) => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt(i)}"/><w:lvlText w:val="${text(i)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${STEP * 2 * (i + 1)}" w:hanging="${STEP}"/></w:pPr></w:lvl>`).join('');
const NUMBERING = nums => `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(() => 'bullet', i => '•◦▪'[i % 3])}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(i => ['decimal', 'lowerLetter', 'lowerRoman'][i % 3], i => `%${i + 1}.`)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums.join('')}</w:numbering>`;

async function toDocx(root, { title = '', letter = false } = {}) {
  const page = letter ? { w: 12240, h: 15840 } : { w: 11906, h: 16838 }; page.text = page.w - 2880;
  const { xml, rels, media, nums } = documentXML(root, await loadImages(root), page), zip = new JSZip(), type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.', office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const REL = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="${type}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${type}numbering+xml"/><Override PartName="/word/settings.xml" ContentType="${type}settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  zip.file('_rels/.rels', `${HEAD}<Relationships ${REL}><Relationship Id="rId1" Type="${office}officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`);
  zip.file('word/document.xml', xml); zip.file('word/styles.xml', STYLES); zip.file('word/numbering.xml', NUMBERING(nums));
  zip.file('word/settings.xml', `${HEAD}<w:settings ${NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`);
  zip.file('word/_rels/document.xml.rels', `${HEAD}<Relationships ${REL}>${['styles', 'numbering', 'settings'].map((x, i) => `<Relationship Id="rId${i + 1}" Type="${office}${x}" Target="${x}.xml"/>`).join('')}${rels.join('')}</Relationships>`);
  for (const [name, data] of media) zip.file('word/media/' + name, data);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
window.NoteExport = { tidy, toHTML, toDocx, loadImages };
})();
