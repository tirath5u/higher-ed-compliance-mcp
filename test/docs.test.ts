// Regression: install and contract docs match the shipped package.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f: string) => readFileSync(root + f, 'utf8');
const version = JSON.parse(read('package.json')).version as string;

describe('regression: docs match the release', () => {
  it('INSTALL.md smoke tests are numbered 1-4 in order', () => {
    const s = read('docs/INSTALL.md').split('## 3. Client smoke test')[1].split('## 4.')[0];
    const nums = [...s.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    expect(nums).toEqual([1, 2, 3, 4]);
  });

  it('INSTALL.md says checks b-d need a source checkout, because the tarball omits test/ and scripts/', () => {
    const files: string[] = JSON.parse(read('package.json')).files;
    expect(files.some((f) => f.startsWith('test'))).toBe(false);
    expect(read('docs/INSTALL.md')).toMatch(/Checks b, c and d .* source checkout/);
  });

  it('docs name the current version and no stale transport version', () => {
    for (const f of ['README.md', 'docs/INSTALL.md', 'docs/CONNECTION-CONTRACT.md']) expect(read(f)).toContain(version);
    expect(read('docs/CONNECTION-CONTRACT.md')).not.toMatch(/stdio only\*\* in v0\.1\.0/);
  });

  it('the contract documents the v0.2.1 packet fields and input', () => {
    const c = read('docs/CONNECTION-CONTRACT.md');
    for (const k of ['prior_correction_accepted', 'detail_evidence', 'basis', 'short_answer_parts', 'applicability_status', 'conditional_on', 'typography_normalized', 'locator', 'receipt_ref', 'platforms', 'clients']) expect(c, k).toContain(k);
    expect(read('docs/REVIEW-GUIDE.md')).not.toMatch(/Confirm the quote is verbatim/);
  });
});
