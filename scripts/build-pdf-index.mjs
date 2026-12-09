#!/usr/bin/env node
// Builds the discovery PDF index: for each document in sources/index/registry.json, downloads
// the official PDF, records its SHA-256 and size, and writes page text (pdftotext -layout,
// pages split by a form feed) to sources/index/text/<id>.txt. Only the text ships; the PDF
// hash lets anyone confirm which official file the text came from.
//
//   node scripts/build-pdf-index.mjs            rebuild every document
//   node scripts/build-pdf-index.mjs --check    download only; exit 1 if an official PDF changed
//   node scripts/build-pdf-index.mjs --from DIR use PDFs already downloaded to DIR (named by URL basename)
import { readFileSync, writeFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'sources/index');
const reg = JSON.parse(readFileSync(join(dir, 'registry.json'), 'utf8'));
const manifestPath = join(dir, 'manifest.json');
const old = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { documents: [] };
const check = process.argv.includes('--check');
const fromIdx = process.argv.indexOf('--from');
const from = fromIdx > 0 ? process.argv[fromIdx + 1] : undefined;
const sha = (b) => createHash('sha256').update(b).digest('hex');

async function download(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.hostname !== 'fsapartners.ed.gov') throw new Error(`not an official FSA URL: ${url}`);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(u, { headers: { 'user-agent': 'higher-ed-compliance-mcp pdf index (+https://github.com/tirath5u/higher-ed-compliance-mcp)' } });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (attempt === 3) throw new Error(`HTTP ${res.status} for ${url}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

/** Layout text, one entry per page: trailing spaces cut, runs of blank lines collapsed. */
function pageText(pdfPath) {
  const raw = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const pages = raw.split('\f');
  if (pages.length > 1 && pages[pages.length - 1].trim() === '') pages.pop();
  return pages.map((p) => p.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim());
}

const extractor = (() => {
  try {
    return execFileSync('pdftotext', ['-v'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\n')[0] + ' -layout';
  } catch (e) {
    return (String(e.stderr || '').split('\n')[0] || 'pdftotext') + ' -layout';
  }
})();

const tmp = mkdtempSync(join(tmpdir(), 'hecm-pdf-index-'));
const out = { $comment: 'Written by scripts/build-pdf-index.mjs. pdf_sha256 is the official file; text_sha256 is the shipped page text.', documents: [] };
let changed = 0;
try {
  for (const d of reg.documents) {
    const local = from ? join(from, basename(new URL(d.url).pathname)) : undefined;
    const pdf = local && existsSync(local) ? readFileSync(local) : await download(d.url);
    const pdfSha = sha(pdf);
    const prev = old.documents.find((x) => x.id === d.id);
    if (check) {
      const same = prev && prev.pdf_sha256 === pdfSha;
      if (!same) changed++;
      console.log(`${same ? 'unchanged' : 'CHANGED  '} ${d.id} ${pdfSha.slice(0, 12)}${prev ? ` (indexed ${prev.pdf_sha256.slice(0, 12)})` : ' (not indexed)'}`);
      continue;
    }
    const p = join(tmp, `${d.id}.pdf`);
    writeFileSync(p, pdf);
    const pages = pageText(p);
    const text = pages.join('\f') + '\n';
    writeFileSync(join(dir, 'text', `${d.id}.txt`), text);
    const keepDate = prev && prev.pdf_sha256 === pdfSha;
    out.documents.push({ id: d.id, url: d.url, pdf_sha256: pdfSha, pdf_bytes: pdf.length, pages: pages.length, text_file: `${d.id}.txt`, text_sha256: sha(text), retrieved: keepDate ? prev.retrieved : new Date().toISOString().slice(0, 10), extractor });
    console.log(`${d.id}: ${pages.length} pages, pdf ${pdfSha.slice(0, 12)}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (check) {
  if (changed) console.log(`${changed} official PDF(s) changed since indexing. Rebuild with: node scripts/build-pdf-index.mjs`);
  process.exit(changed ? 1 : 0);
}
writeFileSync(manifestPath, JSON.stringify(out, null, 2) + '\n');
