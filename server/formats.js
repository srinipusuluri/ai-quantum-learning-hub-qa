'use strict';
/*
 * Question-dump format generator.
 * Turns a plain question bank (JSON or a text file) into PDF / DOCX / PPTX / CSV / XLSX / TXT
 * so one product can be downloaded in whichever format the buyer wants.
 *
 * Source format — content/<slug>.json:
 * {
 *   "title": "AI Testing with Selenium & Playwright",
 *   "category": "QA",
 *   "questions": [
 *     { "q": "What is a flaky test?", "a": "…", "topic": "Selenium", "level": "Mid" }
 *   ]
 * }
 * or content/<slug>.txt with blocks:
 *   Q: question
 *   A: answer
 *   ---
 */
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const FORMATS = ['pdf', 'docx', 'pptx', 'csv', 'xlsx', 'txt'];

function readSource(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.json') {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { title: j.title || path.basename(file, ext), category: j.category || '', questions: (j.questions || []).map(normalize) };
  }
  const txt = fs.readFileSync(file, 'utf8');
  const blocks = txt.split(/\n-{3,}\n/).map(b => b.trim()).filter(Boolean);
  const questions = [];
  for (const b of blocks) {
    const m = b.match(/^Q[:.)]\s*([\s\S]*?)\nA[:.)]\s*([\s\S]*)$/i);
    if (m) questions.push(normalize({ q: m[1].trim(), a: m[2].trim() }));
  }
  if (!questions.length) {
    // plain text fallback: one question per paragraph, no answers
    txt.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).forEach(s => questions.push(normalize({ q: s, a: '' })));
  }
  return { title: path.basename(file, ext).replace(/[-_]/g, ' '), category: '', questions };
}

function normalize(q) {
  return {
    q: String(q.q ?? q.question ?? '').trim(),
    a: String(q.a ?? q.answer ?? '').trim(),
    topic: String(q.topic ?? '').trim(),
    level: String(q.level ?? '').trim(),
  };
}

/* ---------- CSV ---------- */
function csvCell(v) { return '"' + String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"'; }
function toCsv(bank) {
  const rows = [['#', 'Question', 'Answer', 'Topic', 'Level']];
  bank.questions.forEach((x, i) => rows.push([i + 1, x.q, x.a, x.topic, x.level]));
  return '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/* ---------- XLSX (hand-built, no dependency) ---------- */
function xmlEsc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}
async function toXlsx(bank) {
  const rows = [['#', 'Question', 'Answer', 'Topic', 'Level']];
  bank.questions.forEach((x, i) => rows.push([i + 1, x.q, x.a, x.topic, x.level]));
  const sheetRows = rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
    const col = String.fromCharCode(65 + ci);
    const isNum = typeof v === 'number';
    return `<c r="${col}${ri + 1}" t="${isNum ? 'n' : 'inlineStr'}"${ri === 0 ? ' s="1"' : ''}>` +
      (isNum ? `<v>${v}</v>` : `<is><t xml:space="preserve">${xmlEsc(v)}</t></is>`) + `</c>`;
  }).join('') + `</row>`).join('');

  const zip = new JSZip();
  zip.file('[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
    `<sheet name="Questions" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`);
  zip.file('xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<cols><col min="1" max="1" width="6"/><col min="2" max="2" width="60"/><col min="3" max="3" width="80"/>` +
    `<col min="4" max="4" width="18"/><col min="5" max="5" width="10"/></cols>` +
    `<sheetData>${sheetRows}</sheetData></worksheet>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/* ---------- DOCX ---------- */
function docxPara(text, opts = {}) {
  const rpr = `${opts.bold ? '<w:b/>' : ''}${opts.size ? `<w:sz w:val="${opts.size}"/><w:szCs w:val="${opts.size}"/>` : ''}` +
    `${opts.color ? `<w:color w:val="${opts.color}"/>` : ''}`;
  const runs = String(text).split('\n').map(line =>
    `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`).join('<w:r><w:br/></w:r>');
  return `<w:p><w:pPr>${opts.spaceAfter !== undefined ? `<w:spacing w:after="${opts.spaceAfter}"/>` : ''}</w:pPr>${runs}</w:p>`;
}
async function toDocx(bank) {
  const body = [];
  body.push(docxPara(bank.title, { bold: true, size: 40, spaceAfter: 80 }));
  body.push(docxPara(`${bank.questions.length} questions with answers`, { size: 20, color: '5D6B8A', spaceAfter: 240 }));
  bank.questions.forEach((x, i) => {
    body.push(docxPara(`Q${i + 1}. ${x.q}`, { bold: true, size: 26, spaceAfter: 40 }));
    body.push(docxPara(x.a || '—', { size: 22, spaceAfter: 60 }));
    if (x.topic || x.level) body.push(docxPara([x.topic, x.level].filter(Boolean).join(' · '), { size: 18, color: '8A94AC', spaceAfter: 200 }));
    else body.push(docxPara('', { spaceAfter: 120 }));
  });
  const zip = new JSZip();
  zip.file('[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  zip.file('_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`);
  zip.file('word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` +
    body.join('') + `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>` +
    `</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/* ---------- PPTX (one slide per question, answer below) ---------- */
function pptSlide(bank, i, x) {
  const title = `Q${i + 1}. ${x.q}`;
  const ans = x.a || '';
  const esc2 = xmlEsc;
  return `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    // header bar
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Header"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="640080"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="0F1729"/></a:solidFill></p:spPr>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1600" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr>` +
    `<a:t>${esc2(bank.title)}</a:t></a:r><a:r><a:rPr lang="en-US" sz="1400"><a:solidFill><a:srgbClr val="9FB0D4"/></a:solidFill></a:rPr>` +
    `<a:t>  ·  ${i + 1} / ${bank.questions.length}</a:t></a:r></a:p></p:txBody></p:sp>` +
    // question
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Question"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="960120"/><a:ext cx="11277600" cy="1600200"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2800" b="1"><a:solidFill><a:srgbClr val="1C2740"/></a:solidFill></a:rPr>` +
    `<a:t>${esc2(title)}</a:t></a:r></a:p></p:txBody></p:sp>` +
    // answer
    `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Answer"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="2743200"/><a:ext cx="11277600" cy="3352800"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="F6F8FD"/></a:solidFill></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1600"><a:solidFill><a:srgbClr val="333F5C"/></a:solidFill></a:rPr>` +
    `<a:t>${esc2(ans)}</a:t></a:r></a:p></p:txBody></p:sp>` +
    `</p:spTree></p:cSld></p:sld>`;
}
async function toPptx(bank) {
  const zip = new JSZip();
  const n = bank.questions.length;
  const slideOverrides = [];
  for (let i = 0; i < n; i++) {
    slideOverrides.push(`<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
  }
  zip.file('[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>` +
    `<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>` +
    `<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
    slideOverrides.join('') + `</Types>`);
  zip.file('_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);

  const sldIds = bank.questions.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('');
  zip.file('ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
    `<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
    `<p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);

  const presRels = bank.questions.map((_, i) =>
    `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('');
  zip.file('ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>` +
    presRels + `</Relationships>`);

  zip.file('ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>` +
    `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>` +
    `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`);
  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`);
  zip.file('ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">` +
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld></p:sldLayout>`);
  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`);
  zip.file('ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="QA">` +
    `<a:themeElements><a:clrScheme name="QA"><a:dk1><a:srgbClr val="0F1729"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>` +
    `<a:dk2><a:srgbClr val="1C2740"/></a:dk2><a:lt2><a:srgbClr val="F6F8FD"/></a:lt2><a:accent1><a:srgbClr val="3D5AFE"/></a:accent1>` +
    `<a:accent2><a:srgbClr val="FF7A59"/></a:accent2><a:accent3><a:srgbClr val="0FBF9A"/></a:accent3><a:accent4><a:srgbClr val="F5B400"/></a:accent4>` +
    `<a:accent5><a:srgbClr val="7B6BFF"/></a:accent5><a:accent6><a:srgbClr val="5D6B8A"/></a:accent6><a:hlink><a:srgbClr val="3D5AFE"/></a:hlink>` +
    `<a:folHlink><a:srgbClr val="7B6BFF"/></a:folHlink></a:clrScheme>` +
    `<a:fontScheme name="QA"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="QA"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>` +
    `<a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>` +
    `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
    `<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>` +
    `</a:fmtScheme></a:themeElements></a:theme>`);

  bank.questions.forEach((x, i) => {
    zip.file(`ppt/slides/slide${i + 1}.xml`, pptSlide(bank, i, x));
    zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`);
  });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/* ---------- PDF (minimal, built by hand) ---------- */
function pdfEsc(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
    .replace(/[^\x00-\x7f]/g, c => ({'—':'-','–':'-','’':"'",'‘':"'",'“':'"','”':'"','·':'|','₹':'Rs.'}[c] || '?'));
}
function wrap(text, max) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines = []; let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max) { if (cur) lines.push(cur); cur = w; }
    else cur = (cur ? cur + ' ' : '') + w;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}
function toPdf(bank) {
  const W = 595, H = 842, M = 56;
  const pages = []; let ops = []; let y = H - M;
  const push = (t, size, bold, color) => {
    if (y < M + 30) { pages.push(ops); ops = []; y = H - M; }
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg ${M} ${y} Td (${pdfEsc(t)}) Tj ET`);
    y -= size * 1.35;
  };
  wrap(bank.title, 40).forEach(l => push(l, 20, true, '0.06 0.09 0.16'));
  y -= 6;
  push(`${bank.questions.length} questions with answers`, 10, false, '0.36 0.42 0.54');
  y -= 14;
  bank.questions.forEach((x, i) => {
    // keep a question together with its answer: start a new page if the whole block will not fit
    const ql = wrap(`Q${i + 1}. ${x.q}`, 68), al = wrap(x.a || '-', 88);
    const need = ql.length * 12 * 1.35 + 2 + al.length * 10.5 * 1.35;
    if (y - need < M + 30 && need < H - 2 * M) { pages.push(ops); ops = []; y = H - M; }
    ql.forEach((l, k) => push(l, 12, true, '0.11 0.15 0.25'));
    y -= 2;
    al.forEach(l => push(l, 10.5, false, '0.25 0.29 0.38'));
    y -= 12;
  });
  pages.push(ops);

  const objs = [];
  const nPages = pages.length;
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objs[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${nPages} >>`;
  objs[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`;
  const boldId = 4 + nPages * 2; // after the last page's content stream (ids 4 .. 3 + 2*nPages)
  objs[boldId] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`;
  pages.forEach((p, i) => {
    const content = p.join('\n');
    const cId = 4 + i * 2 + 1;
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 ${boldId} 0 R >> >> /Contents ${cId} 0 R >>`;
    objs[cId] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  });

  let out = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/* ---------- TXT ---------- */
function toTxt(bank) {
  const lines = [bank.title, '='.repeat(bank.title.length), ''];
  bank.questions.forEach((x, i) => {
    lines.push(`Q${i + 1}. ${x.q}`, `A. ${x.a || '-'}`, '');
  });
  return lines.join('\n');
}

/* ---------- dispatcher ---------- */
async function build(file, format) {
  return buildBank(readSource(file), format);
}

// Same as build(), for a bank that is already in memory (e.g. a combined job-role track).
async function buildBank(bank, format) {
  const fmt = String(format || 'pdf').toLowerCase();
  switch (fmt) {
    case 'pdf': return { buf: toPdf(bank), mime: 'application/pdf', ext: 'pdf' };
    case 'docx': return { buf: await toDocx(bank), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' };
    case 'pptx': return { buf: await toPptx(bank), mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' };
    case 'csv': return { buf: Buffer.from(toCsv(bank), 'utf8'), mime: 'text/csv; charset=utf-8', ext: 'csv' };
    case 'xlsx': return { buf: await toXlsx(bank), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
    case 'txt': return { buf: Buffer.from(toTxt(bank), 'utf8'), mime: 'text/plain; charset=utf-8', ext: 'txt' };
    default: return null;
  }
}

module.exports = { build, buildBank, readSource, normalize, FORMATS };
