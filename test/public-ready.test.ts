// Docs match what ships, and local-only files stay local.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IrsTraceInput, FsaTraceInput } from '../dist/catalog.js';
import { ROOT } from './helpers.js';

const doc = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const DEPRECATED = ['wrong_form_type', 'form_8809_only'];
const keys = (schema: any) => Object.keys(schema.shape).filter((k) => k !== 'topic' && !DEPRECATED.includes(k));

describe('the README describes what ships', () => {
  it('the roadmap no longer lists the released v0.2.1 work as next', () => {
    expect(doc('README.md')).not.toMatch(/\| Next \(v0\.2\.1\) \|/);
  });
  it('each tool row in the input table names every typed input', () => {
    const readme = doc('README.md');
    for (const [tool, schema] of [['irs_trace', IrsTraceInput], ['fsa_trace', FsaTraceInput]] as const) {
      const row = readme.split('\n').find((l) => l.startsWith(`| \`${tool}\` |`))!;
      for (const k of keys(schema)) expect(row, `${tool} ${k}`).toContain(`\`${k}\``);
    }
  });
});

describe('every finding field is documented in the connection contract', () => {
  it('withheld_reason', () => {
    const row = doc('docs/CONNECTION-CONTRACT.md').split('\n').find((l) => l.startsWith('| `findings[]` |'))!;
    expect(row).toMatch(/withheld_reason\?/);
    expect(row).toMatch(/`withheld_reason` is present only when the finding's evidence failed verification/);
  });
});

describe('going public: local-only files stay local', () => {
  it('the local privacy markers file is git-ignored and never packed', () => {
    expect(doc('.gitignore').split(/\r?\n/)).toContain('.privacy-markers.local');
    const files: string[] = JSON.parse(doc('package.json')).files;
    expect(files.some((f) => f.includes('privacy'))).toBe(false);
  });
});
