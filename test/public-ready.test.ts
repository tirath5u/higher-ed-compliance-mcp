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
      const row = readme.split('\n').filter((l) => l.startsWith(`| \`${tool}\` |`)).join('\n');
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

describe('external review: claims match what the code does', () => {
  const readme = () => doc('README.md');
  it('the network claim names the in-code guard and does not credit the Node sandbox with it', () => {
    expect(readme()).not.toMatch(/enforced, not just promised/);
    expect(readme()).toMatch(/Network calls are blocked separately, in code, because the Node permission model has no network control/);
    expect(doc('SECURITY.md')).toMatch(/The Node permission model has no network control/);
  });
  it('scope and assurance are stated, not oversold', () => {
    expect(readme()).not.toMatch(/colleague who has read every page/);
    expect(readme()).not.toMatch(/Independently reviewed/);
    expect(readme()).toMatch(/Checked, not certified/);
    expect(readme()).toMatch(/\*\*Scope:\*\* IRIS A2A \(XML\) only/);
    expect(readme()).toMatch(/Tax Year 2026 returns filed in Processing Year 2027/);
  });
  it('SECURITY.md states supported versions, a response time and data handling', () => {
    const s = doc('SECURITY.md');
    for (const h of ['## Supported versions', '## Reporting a vulnerability', '## Data handling', 'FERPA', '5 business days']) expect(s).toContain(h);
  });
  it('the install guide covers macOS, Linux, Cursor and an unfound node', () => {
    const i = doc('docs/INSTALL.md');
    for (const h of ['~/Library/Application Support/Claude/claude_desktop_config.json', '~/.cursor/mcp.json', '~/.codex/config.toml', 'which node', 'npx -y higher-ed-compliance-mcp']) expect(i).toContain(h);
  });
  it('the hosted server is documented honestly in every public doc', () => {
    const url = 'https://hecm.myproduct.life/mcp';
    for (const f of ['README.md', 'docs/INSTALL.md', 'docs/CONNECTION-CONTRACT.md', 'SECURITY.md']) expect(doc(f), f).toContain(url);
    expect(doc('docs/CONNECTION-CONTRACT.md')).not.toMatch(/Streamable HTTP is planned/);
    expect(doc('README.md')).not.toMatch(/until the hosted version/);
    const s = doc('SECURITY.md');
    expect(s).toContain('## Hosted server');
    expect(s).toMatch(/hosting platform keeps its own request logs/);
    expect(s).toMatch(/cannot run under the Node permission model/);
  });
  it('package metadata is ready for npm and the MCP Registry', () => {
    const p = JSON.parse(doc('package.json'));
    expect(p.private).toBeUndefined();
    expect(p.mcpName).toBe('io.github.tirath5u/higher-ed-compliance-mcp');
    expect(p.repository.url).toContain('github.com/tirath5u/higher-ed-compliance-mcp');
  });
});
