const fs = require('fs');
const path = require('path');
const { PDFParse } = require('pdf-parse');

const DEFAULT_MAX_CHARS = 24_000;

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
  if (ext === '.pdf') {
    const buffer = fs.readFileSync(resolved);
    const parser = new PDFParse({ data: buffer });
    try {
      const parsed = await parser.getText();
      const text = String(parsed?.text || '').trim();
      if (!text) return `PDF contains no extractable text: ${resolved}`;
      const suffix =
        text.length > maxChars
          ? `\n\n...[truncated ${text.length - maxChars} chars from ${resolved}]`
          : '';
      return `PDF (${resolved}, ${parsed?.total || '?'} pages):\n\n${text.slice(0, maxChars)}${suffix}`;
    } finally {
      if (typeof parser.destroy === 'function') {
        await parser.destroy().catch(() => {});
      }
    }
  }

  const content = fs.readFileSync(resolved, 'utf8');
  const suffix =
    content.length > maxChars ? `\n\n...[truncated ${content.length - maxChars} chars]` : '';
  return `${content.slice(0, maxChars)}${suffix}`;
}

module.exports = {
  readLocalFileWithPdfSupport,
  DEFAULT_MAX_CHARS,
};
