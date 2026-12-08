#!/usr/bin/env node
// Builds sources/manifest.json and sources/text/<id>.txt from the committed snapshots.
// Text is whitespace-normalized so evidence quotes can be matched exactly.
// PDF pages are separated by a form feed (\f) so pinpoints can name the PDF page.
// Run: node scripts/extract.mjs [--retrieved YYYY-MM-DD]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from '../dist/normalize.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const reg = JSON.parse(readFileSync(join(root, 'sources/registry.json'), 'utf8'));
const argIdx = process.argv.indexOf('--retrieved');
const retrieved = argIdx > 0 ? process.argv[argIdx + 1] : new Date().toISOString().slice(0, 10);

function htmlText(html) {
  const main = html.match(/<main[\s\S]*<\/main>/);
  return (main ? main[0] : html)
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&');
}

mkdirSync(join(root, 'sources/text'), { recursive: true });
const pdftotextVersion = (() => {
  try {
    const r = execFileSync('pdftotext', ['-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return r.split('\n')[0];
  } catch (e) {
    return String(e.stderr || '').split('\n')[0] || 'unknown';
  }
})();

const out = { sources: [] };
for (const s of reg.sources) {
  const path = join(root, 'sources/snapshots', s.file);
  const buf = readFileSync(path);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  let text;
  let extractor;
  if (s.format === 'pdf') {
    const raw = execFileSync('pdftotext', ['-enc', 'UTF-8', path, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    text = raw.split('\f').map(normalize).join('\f');
    extractor = pdftotextVersion;
  } else if (s.format === 'html') {
    text = normalize(htmlText(buf.toString('utf8')));
    extractor = 'html-strip-v1';
  } else if (s.id.startsWith('ecfr.')) {
    text = normalize(buf.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
    extractor = 'xml-strip-v1';
  } else {
    text = buf.toString('utf8').replace(/\r\n/g, '\n');
    extractor = 'verbatim-lf';
  }
  writeFileSync(join(root, 'sources/text', `${s.id}.txt`), text, 'utf8');
  const textSha = createHash('sha256').update(text, 'utf8').digest('hex');
  out.sources.push({ ...s, sha256, bytes: buf.length, retrieved, extractor, text_file: `${s.id}.txt`, text_sha256: textSha });
}
writeFileSync(join(root, 'sources/manifest.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`manifest: ${out.sources.length} sources`);
