// Live discovery, tested offline: the request boundary, the host allowlist, each adapter's
// parsing and pinpoints on recorded shapes, outage reporting, and that the two existing traces
// answer exactly as before when discovery is on.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, canary } from './helpers.js';
import { checkTerms, BoundaryError, registerVocabulary } from '../dist/discovery/vocab.js';
import { officialFetch, UpstreamError } from '../dist/discovery/fetch.js';
import { frBlocks } from '../dist/discovery/adapters/federal-register.js';
import { ecfrBlocks } from '../dist/discovery/adapters/ecfr.js';
import { parseSitemap, rank, impliedAwardYear } from '../dist/discovery/adapters/fsa.js';
import * as bundled from '../dist/discovery/adapters/bundled.js';
import { htmlBlocks, pickPassages } from '../dist/discovery/text.js';
import { searchPublicSources, getPublicSource, whatsNew, __setFetcher, COVERAGE } from '../dist/discovery/tools.js';
import { SOURCE_FAMILIES } from '../dist/discovery/types.js';

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected a refusal');
};

describe('request boundary', () => {
  it('accepts public research terms, numbers and citations', () => {
    expect(checkTerms(['COD reject edit 150', '2026-27 ISIR reject codes', '1098-T Box 1', '34 CFR 685.203', 'gen-26-01', 'schema 5.0e'])).toEqual([
      'cod reject edit 150',
      '2026-27 isir reject codes',
      '1098-t box 1',
      '34 cfr 685.203',
      'gen-26-01',
      'schema 5.0e',
    ]);
  });
  it('refuses identifiers, contact details, paths, names and sentences without echoing them', () => {
    const secret = canary().toLowerCase();
    const cases = ['123-45-6789', '123456789', ['someone', 'example.edu'].join('@'), 'https://example.com/a', 'C:/Users/x', 'jane doe pell', 'my student failed her appeal', secret];
    for (const c of cases) {
      const e = refusal(() => checkTerms([c]));
      expect(e).toBeInstanceOf(BoundaryError);
      expect(e.message).not.toContain(c);
      for (const w of c.split(/\W+/).filter((x) => x.length > 3 && !['term', 'word', 'public', 'research', 'vocabulary'].includes(x))) expect(e.message.toLowerCase()).not.toContain(w);
    }
  });
  it('caps the number and size of terms', () => {
    expect(refusal(() => checkTerms(['pell', 'pell', 'pell', 'pell', 'pell', 'pell', 'pell']))).toBeInstanceOf(BoundaryError);
    expect(refusal(() => checkTerms(['pell grant loan limit award year cost of attendance']))).toBeInstanceOf(BoundaryError);
  });
  it('accepts only element names that appear in the bundled official XSDs', () => {
    expect(refusal(() => checkTerms(['enrollmentintensity']))).toBeInstanceOf(BoundaryError);
    bundled.registerSchemaNames();
    expect(checkTerms(['EnrollmentIntensity'])).toEqual(['enrollmentintensity']);
    registerVocabulary(['Not-A-Word!']);
    expect(refusal(() => checkTerms(['not-a-word!']))).toBeInstanceOf(BoundaryError);
  });
});

describe('official fetch', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('refuses any host that is not an official source host, before connecting', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    for (const u of ['https://example.com/', 'http://www.irs.gov/', 'https://www.irs.gov.example.com/', 'https://user:pw@www.irs.gov/', 'https://www.irs.gov:8443/']) {
      await expect(officialFetch(u)).rejects.toMatchObject({ reason: 'host_not_allowed' });
    }
    expect(f).not.toHaveBeenCalled();
  });
  it('re-checks redirects against the allowlist', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://example.com/x' } })));
    await expect(officialFetch('https://www.irs.gov/a')).rejects.toMatchObject({ reason: 'redirect_not_allowed' });
  });
  it('adds an API key from the server environment and never returns it', async () => {
    const key = canary();
    process.env.HECM_TEST_KEY = key;
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => (seen.push(String(u)), new Response('ok', { status: 200 }))));
    const d = await officialFetch('https://api.govinfo.gov/collections', { apiKeyEnv: 'HECM_TEST_KEY' });
    expect(seen[0]).toContain(key);
    expect(JSON.stringify(d)).not.toContain(key);
    delete process.env.HECM_TEST_KEY;
    await expect(officialFetch('https://api.govinfo.gov/collections', { apiKeyEnv: 'HECM_TEST_KEY' })).rejects.toMatchObject({ reason: 'key_missing' });
  });
  it('reports upstream errors without the URL query', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 503 })));
    const e = await officialFetch('https://www.ecfr.gov/api/x?query=pell').catch((x) => x);
    expect(e).toBeInstanceOf(UpstreamError);
    expect(e.message).not.toContain('pell');
  });
});

describe('adapter parsing and pinpoints', () => {
  it('Federal Register text: printed page and heading per paragraph', () => {
    const raw = '<pre>[[Page 100]]\n\nSUMMARY: The Secretary amends the loan limit rules for graduate students in this part.\n\n[[Page 101]]\n\nSec. 685.203 Loan limits.\n\n(a) A graduate student may borrow up to the annual loan limit stated in this section.\n</pre>';
    const b = frBlocks(raw);
    expect(b.map((x) => [x.page, x.heading])).toEqual([[100, ''], [101, 'Sec. 685.203 Loan limits.']]);
  });
  it('eCFR XML: paragraph designations follow the nesting', () => {
    const xml = '<DIV8><HEAD>&#167; 685.203 Loan limits.</HEAD><P>(a) <I>Subsidized.</I> (1) First year text.</P><P>(i) Roman one.</P><P>(ii) Roman two.</P><P>(2) Second year.</P><P>(h) Letter h.</P><P>(i) Letter i after h.</P></DIV8>';
    expect(ecfrBlocks(xml, '34 CFR 685.203').map((b) => b.para)).toEqual([
      '34 CFR 685.203(a)(1)',
      '34 CFR 685.203(a)(1)(i)',
      '34 CFR 685.203(a)(1)(ii)',
      '34 CFR 685.203(a)(2)',
      '34 CFR 685.203(h)',
      '34 CFR 685.203(i)',
    ]);
  });
  it('FSA sitemap: families, URL dates and award years; ranking by title words', () => {
    const xml = [
      'knowledge-center/library/technical-specifications-schemas/2026-02-27/2026-2027-cod-technical-reference-november-2026-update',
      'knowledge-center/library/technical-specifications-schemas/2025-01-10/2025-2026-cod-technical-reference',
      'knowledge-center/fsa-handbook/2026-2027/application-and-verification-guide/ch1-application-process-fafsa-isir',
      'knowledge-center/library/electronic-announcements/2026-12-08/saig-message-class-file-update',
      'help-center/not-indexed',
    ].map((p) => `<url><loc>https://fsapartners.ed.gov/${p}</loc><lastmod>2026-12-08T00:00Z</lastmod></url>`).join('');
    const e = parseSitemap(xml);
    expect(e.map((x) => [x.family, x.date, x.award_year])).toEqual([
      ['fsa_technical_references', '2026-02-27', '2026-27'],
      ['fsa_technical_references', '2025-01-10', '2025-26'],
      ['fsa_handbook', undefined, '2026-27'],
      ['fsa_announcements', '2026-12-08', undefined],
    ]);
    const hits = rank(e, 'fsa_technical_references', { terms: ['cod technical reference'], award_year: '2026-27', limit: 5 });
    expect(hits.map((h) => h.award_year)).toEqual(['2026-27']);
  });
  it('an award year written in the terms filters like award_year', () => {
    expect(impliedAwardYear({ terms: ['2026-27 isir reject codes'], limit: 5 })).toBe('2026-27');
    expect(impliedAwardYear({ terms: ['2026-2027 cod technical reference'], limit: 5 })).toBe('2026-27');
    expect(impliedAwardYear({ terms: ['box 1'], limit: 5 })).toBeUndefined();
  });
  it('IRS-style HTML: heading levels from role classes, anchors on headings', () => {
    const html = '<main><h4 class="title role-hd1"><a name="t"></a>Specific Instructions for Form 1098-T</h4><p>Intro text for the form.</p><h4 class="title role-hd2"><a name="b1"></a>Box 1. Payments Received</h4><p>Enter the total amount of payments received.</p></main>';
    const b = htmlBlocks(html, /<main[\s\S]*?<\/main>/i);
    expect(b[1]).toMatchObject({ heading: 'Specific Instructions for Form 1098-T > Box 1. Payments Received', anchor: 'b1' });
    const p = pickPassages(b, ['box 1'], 1, (x) => x.heading);
    expect(p[0]!.excerpt).toContain('payments received');
  });
  it('"box 1" does not match "box 10"', () => {
    const b = [{ heading: 'Box 10', text: 'See box 10 for refunds by insurers.' }, { heading: 'Box 1', text: 'Enter payments.' }];
    expect(pickPassages(b, ['box 1'], 1, (x) => x.heading)[0]!.pinpoint).toBe('Box 1');
  });
  it('bundled XSDs: line and element path pinpoints, offline', () => {
    bundled.registerSchemaNames();
    const d = bundled.get('fsa.cod-xsd-50e', { terms: ['enrollmentintensity'], max_passages: 1 });
    expect(d.evidence_status).toBe('retrieved');
    expect(d.passages[0]!.pinpoint).toMatch(/CommonRecord5\.0e\.xsd, line \d+, .*xsd:element\[@name='EnrollmentIntensity'\]/);
  });
});

describe('tools', () => {
  afterEach(() => __setFetcher((async () => { throw new UpstreamError('network_error', 'test'); }) as never));
  it('an outage is reported as could_not_check, never as no results', async () => {
    __setFetcher((async () => { throw new UpstreamError('timeout', 'www.federalregister.gov'); }) as never);
    const s = (await searchPublicSources({ source: 'federal_register', terms: ['pell'] })) as any;
    expect(s).toMatchObject({ check_status: 'could_not_check', reason: 'timeout', results: [] });
    const w = (await whatsNew({ sources: ['federal_register', 'fsa_announcements'], since: '2026-12-01' })) as any;
    expect(w.sources.map((x: any) => x.check_status)).toEqual(['could_not_check', 'could_not_check']);
    const g = (await getPublicSource({ source: 'federal_register', ref: '2026-08556' })) as any;
    expect(g.evidence_status).toBe('source_unavailable');
  });
  it('refs must have the shape of the source family', async () => {
    await expect(getPublicSource({ source: 'fsa_handbook', ref: 'https://example.com/x' })).rejects.toBeInstanceOf(BoundaryError);
    await expect(getPublicSource({ source: 'ecfr', ref: '../../etc' })).rejects.toBeInstanceOf(BoundaryError);
    await expect(getPublicSource({ source: 'irs_1098t', ref: 'C:/x' })).rejects.toBeInstanceOf(BoundaryError);
  });
  it('every source family states its coverage and gaps', () => {
    for (const f of SOURCE_FAMILIES) expect(COVERAGE[f], f).toBeDefined();
    expect(COVERAGE.fsa_technical_references.missing).toMatch(/Only the volumes listed in pdf_index have page text/);
    expect(COVERAGE.fsa_application_processing.missing).toMatch(/Only the volumes listed in pdf_index have page text/);
  });
});

describe('server with discovery on', () => {
  it('the guard still refuses every non-official host', () => {
    const r = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${ROOT}`, join(ROOT, 'test/fixtures/probe-discovery-egress.mjs')], { encoding: 'utf8', timeout: 20000 });
    const out = JSON.parse(r.stdout);
    expect(out.allowlist).toEqual(['www.federalregister.gov', 'www.ecfr.gov', 'api.govinfo.gov', 'www.govinfo.gov', 'fsapartners.ed.gov', 'www.irs.gov']);
    for (const k of ['fetch_other_host', 'fetch_lookalike_host', 'net_other_host', 'dns_other_host']) expect(out[k], k).toBe('EgressBlockedError');
  });

  const run = (env: Record<string, string>, calls: unknown[]) =>
    new Promise<{ stderr: string; out: any[] }>((resolve) => {
      const child = spawn(process.execPath, [join(ROOT, 'bin/launch.mjs')], { env: { ...process.env, ...env } });
      let buf = '';
      let stderr = '';
      const out: any[] = [];
      child.stderr.on('data', (d) => (stderr += d));
      child.stdout.on('data', (d) => {
        buf += d;
        for (let i; (i = buf.indexOf('\n')) >= 0; ) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          if (line.trim()) out.push(JSON.parse(line));
        }
        if (out.length === calls.length + 1) {
          child.kill();
          resolve({ stderr, out });
        }
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }) + '\n');
      calls.forEach((c, n) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n + 1, ...(c as object) }) + '\n'));
    });

  const TRACES = [
    { method: 'tools/call', params: { name: 'irs_trace', arguments: { topic: 'irs.iris-a2a-correction-vs-replacement', ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' } } },
    { method: 'tools/call', params: { name: 'irs_trace', arguments: { topic: 'irs.iris-a2a-correction-vs-replacement', ack_status: 'Accepted', record_issue: 'incorrect_amounts', original_intake: 'FIRE' } } },
    { method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: 'fsa.cod-50e-rollout', award_year: '2026-27', document_kind: 'unsolicited_response' } } },
    { method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: 'fsa.cod-50e-rollout', award_year: '2027-28', document_kind: 'outbound_document' } } },
  ];
  const packets = (r: { out: any[] }) => r.out.slice(1).map((m) => JSON.stringify(m.result.structuredContent).replace(/"(generated_at|checked_at|retrieved_at)":"[^"]*"/g, ''));

  it('lists the four discovery tools only when turned on, and the traces answer identically', async () => {
    const off = await run({}, [{ method: 'tools/list' }, ...TRACES]);
    const on = await run({ HECM_DISCOVERY: 'on' }, [{ method: 'tools/list' }, ...TRACES]);
    expect(off.stderr).toMatch(/ready \(stdio, sandboxed, egress blocked\)/);
    expect(on.stderr).toMatch(/ready \(stdio, sandboxed, egress limited to official hosts\)/);
    expect(off.out[1].result.tools.map((t: any) => t.name)).toEqual(['fsa_trace', 'irs_trace']);
    expect(on.out[1].result.tools.map((t: any) => t.name)).toEqual(['fsa_trace', 'irs_trace', 'search_public_sources', 'get_public_source', 'whats_new_public_sources', 'describe_public_sources']);
    expect(packets({ out: on.out.slice(1) })).toEqual(packets({ out: off.out.slice(1) }));
  }, 60000);

  it('refuses free text at the MCP boundary without echoing it or writing it to stderr', async () => {
    const secret = canary();
    const r = await run({ HECM_DISCOVERY: 'on' }, [{ method: 'tools/call', params: { name: 'search_public_sources', arguments: { source: 'federal_register', terms: [`student ${secret}`] } } }]);
    const res = r.out[1].result;
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res)).not.toContain(secret);
    expect(r.stderr).not.toContain(secret);
  }, 30000);
});
