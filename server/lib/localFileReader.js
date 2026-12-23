const fs = require('fs');
const path = require('path');
const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const JSZip = require('jszip');

const DEFAULT_MAX_CHARS = 24_000;
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico']);

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function truncateText(text, maxChars, label) {
  const clean = String(text || '').trim();
  if (!clean) return `${label}: (no extractable text)`;
  const suffix =
    clean.length > maxChars ? `\n\n...[truncated ${clean.length - maxChars} chars]` : '';
  return `${label}:\n\n${clean.slice(0, maxChars)}${suffix}`;
}

async function extractXlsxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const sharedStrings = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssXml = await ssFile.async('string');
    const siMatches = ssXml.match(/<si[\s\S]*?<\/si>/g) || [];
    for (const si of siMatches) {
      const texts = [...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(texts.join(''));
    }
  }

  const sheetPaths = Object.keys(zip.files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort();
  if (sheetPaths.length === 0) return '';

  const sections = [];
  for (const sp of sheetPaths) {
    const xml = await zip.file(sp).async('string');
    const rows = [];
    const rowMatches = xml.match(/<row[\s\S]*?<\/row>/g) || [];
    for (const rowXml of rowMatches.slice(0, 500)) {
      const cells = [];
      const cellMatches = rowXml.match(/<c\b[\s\S]*?(?:\/>|<\/c>)/g) || [];
      for (const cXml of cellMatches) {
        const typeMatch = cXml.match(/\bt="([^"]+)"/);
        const cellType = typeMatch ? typeMatch[1] : '';
        if (cellType === 'inlineStr') {
          const isText = [...cXml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
            .map((m) => decodeXmlEntities(m[1]))
            .join('');
          cells.push(isText);
        } else {
          const vMatch = cXml.match(/<v>([\s\S]*?)<\/v>/);
          if (!vMatch) {
            cells.push('');
          } else if (cellType === 's') {
            cells.push(sharedStrings[Number(vMatch[1])] ?? '');
          } else {
            cells.push(decodeXmlEntities(vMatch[1]));
          }
        }
      }
      if (cells.some((c) => c !== '')) rows.push(cells.join('\t'));
    }
    const name = path.basename(sp, '.xml');
    sections.push(`--- ${name} ---\n${rows.join('\n')}`);
  }
  return sections.join('\n\n');
}

async function extractPptxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slides = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const out = [];
  for (const s of slides) {
    const xml = await zip.file(s).async('string');
    const lines = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXmlEntities(m[1]));
    if (lines.length) {
      out.push(`--- ${path.basename(s, '.xml')} ---\n${lines.join(' ')}`);
    }
  }
  return out.join('\n\n');
}

async function extractOpenDocText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) return '';
  const xml = await contentFile.async('string');
  return decodeXmlEntities(
    xml
      .replace(/<text:p[^>]*>/g, '\n')
      .replace(/<table:table-row[^>]*>/g, '\n')
      .replace(/<table:table-cell[^>]*>/g, '\t')
      .replace(/<[^>]+>/g, '')
  );
}

function classifyFileKind(ext) {
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.xlsx' || ext === '.xlsm') return 'xlsx';
  if (ext === '.pptx') return 'pptx';
  if (ext === '.odt' || ext === '.ods') return 'opendoc';
  if (ext === '.zip') return 'zip';
  if (IMAGE_EXTS.has(ext)) return 'image';
  return 'text';
}

function looksBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) return true;
  }
  return false;
}

async function readLocalFileWithPdfSupport(filePath, maxChars = DEFAULT_MAX_CHARS) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('filePath is required.');
  }
  const resolved = path.resolve(filePath.replace(/^["']|["']$/g, '').trim());
  if (!fs.existsSync(resolved)) {
    return `File not found: ${resolved}`;
  }
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    return `Path is a directory, not a file: ${resolved}`;
  }

  const ext = path.extname(resolved).toLowerCase();
  const kind = classifyFileKind(ext);
  const buffer = fs.readFileSync(resolved);

  try {
    if (kind === 'pdf') {
      const parser = new PDFParse({ data: buffer });
      try {
        const parsed = await parser.getText();
        return truncateText(
          parsed?.text || '',
          maxChars,
          `PDF (${resolved}, ${parsed?.total || '?'} pages)`
        );
      } finally {
        if (typeof parser.destroy === 'function') {
          await parser.destroy().catch(() => {});
        }
      }
    }

    if (kind === 'docx') {
      const res = await mammoth.extractRawText({ buffer });
      return truncateText(res?.value || '', maxChars, `DOCX (${resolved})`);
    }

    if (kind === 'xlsx') {
      const text = await extractXlsxText(buffer);
      return truncateText(text, maxChars, `Spreadsheet (${resolved})`);
    }

    if (kind === 'pptx') {
      const text = await extractPptxText(buffer);
      return truncateText(text, maxChars, `Presentation (${resolved})`);
    }

    if (kind === 'opendoc') {
      const text = await extractOpenDocText(buffer);
      return truncateText(text, maxChars, `OpenDocument (${resolved})`);
    }

    if (kind === 'zip') {
      const zip = await JSZip.loadAsync(buffer);
      const entries = Object.keys(zip.files).slice(0, 200);
      return truncateText(entries.join('\n'), maxChars, `ZIP archive (${resolved}, ${Object.keys(zip.files).length} entries)`);
    }

    if (kind === 'image') {
      return `Image file saved at ${resolved} (${ext}, ${(stat.size / 1024).toFixed(1)} KB). Binary image data is attached by path; text-only models cannot inspect pixels directly without OCR or a vision model.`;
    }

    if (looksBinary(buffer)) {
      return `Binary file saved at ${resolved} (${ext || 'unknown type'}, ${(stat.size / 1024).toFixed(1)} KB). Saved locally for inspection with tools.`;
    }

    return truncateText(buffer.toString('utf8'), maxChars, `File (${resolved})`);
  } catch (err) {
    return `Could not extract content from ${resolved} (${ext || 'unknown'}): ${err.message}`;
  }
}

module.exports = {
  readLocalFileWithPdfSupport,
  classifyFileKind,
  extractXlsxText,
  extractPptxText,
  DEFAULT_MAX_CHARS,
};
