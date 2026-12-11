// Regression tests for the independent review of the live discovery slice: PDF page evidence for
// COD edits and ISIR rejects, strict award-year results, exact box retrieval, operative Federal
// Register text, update accounting and partial failures, the request boundary, and key scoping.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canary } from './helpers.js';
import { checkTerms, BoundaryError } from '../dist/discovery/vocab.js';
import { officialFetch, UpstreamError } from '../dist/discovery/fetch.js';
import { frBlocks } from '../dist/discovery/adapters/federal-register.js';
import * as fsa from '../dist/discovery/adapters/fsa.js';
import * as irs from '../dist/discovery/adapters/irs.js';
import * as pdfindex from '../dist/discovery/adapters/pdfindex.js';
import * as govinfo from '../dist/discovery/adapters/govinfo.js';
import { searchPublicSources, getPublicSource, whatsNew, describe as describeSources, __setFetcher, ecfrInScope } from '../dist/discovery/tools.js';
import { repeatsKey } from '../dist/discovery/adapters/ecfr.js';

const ok = (body: string, url = 'https://x') => ({ url, status: 200, contentType: 'text/html', body: Buffer.from(body), retrievedAt: '2026-12-09T00:00:00.000Z' });
const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected a refusal');
};
const offline = (async () => {
  throw new UpstreamError('network_error', 'test');
}) as never;

afterEach(() => {
  __setFetcher(offline);
  fsa.__resetCache();
  irs.__resetCache();
  vi.unstubAllGlobals();
});

describe('PDF index: page evidence for COD edits and ISIR rejects', () => {
  it('every indexed document matches its manifest hash', () => {
    const docs = pdfindex.describeIndex();
    expect(docs.length).toBeGreaterThanOrEqual(4);
    for (const d of docs) expect(d, d.ref).toMatchObject({ verified: true, award_year: '2026-27' });
    for (const d of docs) expect(d.pdf_sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('COD reject edit 150 retrieves the edit 150 row of the COD Edits table first, with its PDF page', async () => {
    const s = (await searchPublicSources({ source: 'fsa_technical_references', terms: ['cod reject edit 150'], award_year: '2026-27' })) as any;
    expect(s.results[0]).toMatchObject({ ref: 'index/cod-2627-vol2', award_year: '2026-27', evidence_status: 'search_hit' });
    // Offline: the live sitemap was not checked, so the status says so even though bundled results exist.
    expect(s).toMatchObject({ check_status: 'could_not_check', results_from: 'bundled_pdf_index_only', could_not_check: ['fsapartners.ed.gov sitemap'] });
    const g = (await getPublicSource({ source: 'fsa_technical_references', ref: 'index/cod-2627-vol2', terms: ['cod reject edit 150'], max_passages: 3 })) as any;
    expect(g.evidence_status).toBe('retrieved');
    expect(g.passages[0].pinpoint).toMatch(/^COD Tech Ref 2026-27 Vol\. 2, PDF page \d+ \(printed page \d+\), Section 4, COD Edits table, entry 150$/);
    expect(g.passages[0].excerpt).toMatch(/^150 R Award Incorrect Student/);
    expect(g.passages[0].excerpt).toContain('Grade Level');
  });
  it('2026-27 ISIR reject codes reach the reject code tables of FAFSA Specifications Guide Volume 5', async () => {
    const s = (await searchPublicSources({ source: 'fsa_application_processing', terms: ['2026-27 isir reject codes'] })) as any;
    expect(s.results[0]).toMatchObject({ ref: 'index/fsg-2627-vol5', award_year: '2026-27' });
    expect(s.results.every((h: any) => h.award_year === '2026-27')).toBe(true);
    const g = (await getPublicSource({ source: 'fsa_application_processing', ref: 'index/fsg-2627-vol5', terms: ['reject 23'], max_passages: 2 })) as any;
    expect(g.passages[0].pinpoint).toMatch(/Non-Verifiable Reject Codes and Resolutions, entry 23$/);
    expect(g.passages[0].excerpt).toMatch(/^23 Student spouse/);
  });
  it('a comment code retrieves its row of Volume 7', async () => {
    const g = (await getPublicSource({ source: 'fsa_application_processing', ref: 'index/fsg-2627-vol7', terms: ['comment code 306'], max_passages: 1 })) as any;
    expect(g.passages[0].pinpoint).toMatch(/entry 306$/);
  });
  it('indexed volumes are never offered for a different award year', async () => {
    const s = (await searchPublicSources({ source: 'fsa_technical_references', terms: ['cod reject edit 150'], award_year: '2025-26' })) as any;
    expect(s.results.some((h: any) => String(h.ref).startsWith('index/'))).toBe(false);
  });
});

describe('FSA sitemap: strict award year, retries, honest dates', () => {
  const page = (paths: [string, string][]) => paths.map(([p, d]) => `<url><loc>https://fsapartners.ed.gov/${p}</loc><lastmod>${d}T00:00Z</lastmod></url>`).join('');
  const sitemap = (child: string, failFirst = 0) => {
    let calls = 0;
    return (async (url: string) => {
      calls++;
      if (calls <= failFirst) throw new UpstreamError('http_error', 'fsapartners.ed.gov', 404);
      if (url.endsWith('/sitemap.xml')) return ok('<sitemapindex><sitemap><loc>https://fsapartners.ed.gov/sitemap.xml?page=1</loc></sitemap></sitemapindex>');
      return ok(child);
    }) as never;
  };
  it('other award years go to other_award_year_results, never the main results', async () => {
    __setFetcher(sitemap(page([['knowledge-center/library/application-processing-information/2004-07-01/2005-06-isir-reject-codes', '2010-01-01']])));
    const s = (await searchPublicSources({ source: 'fsa_application_processing', terms: ['isir reject codes'], award_year: '2031-32' })) as any;
    expect(s.results).toEqual([]);
    expect(s.other_award_year_results.map((h: any) => h.award_year)).toEqual(['2005-06']);
    expect(s.notes.join(' ')).toMatch(/do not apply them to 2031-32/);
  });
  it('retries a transient 404 from the FSA sitemap', async () => {
    __setFetcher(sitemap(page([['knowledge-center/library/electronic-announcements/2026-12-08/saig-message-class-file-update', '2026-12-08']]), 1));
    const s = (await searchPublicSources({ source: 'fsa_announcements', terms: ['message class'] })) as any;
    expect(s.check_status).toBe('checked');
    expect(s.results).toHaveLength(1);
  });
  it('a sitemap hit reports its URL date as url_date, not as a publication date', async () => {
    __setFetcher(sitemap(page([['knowledge-center/library/guides-worksheets/2025-02-26/2026-27-fafsa-specifications-guide-november-2026-update', '2026-11-05']])));
    const s = (await searchPublicSources({ source: 'fsa_application_processing', terms: ['fafsa specifications guide'], award_year: '2026-27' })) as any;
    const hit = s.results.find((h: any) => h.ref.startsWith('knowledge-center/'));
    expect(hit).toMatchObject({ url_date: '2025-02-26', revision: 'page last modified 2026-11-05' });
    expect(hit.publication_date).toBeUndefined();
  });
  it('reads the Posted Date shown on a page', () => {
    expect(fsa.postedDate('<div class="field__label">Posted Date</div>\n  <div class="field__item">February 27, 2026</div>')).toBe('2026-02-27');
  });
  it('an outage never echoes a document ref', async () => {
    __setFetcher((async () => {
      throw new UpstreamError('http_error', 'fsapartners.ed.gov', 404);
    }) as never);
    const ref = 'knowledge-center/library/electronic-announcements/synthetic-student-123456';
    const g = await getPublicSource({ source: 'fsa_announcements', ref });
    expect(g).toMatchObject({ evidence_status: 'source_unavailable', check_status: 'could_not_check' });
    expect(JSON.stringify(g)).not.toContain('synthetic');
    __setFetcher(sitemap(page([['knowledge-center/library/electronic-announcements/2026-12-08/real-page', '2026-12-08']])));
    const n = await getPublicSource({ source: 'fsa_announcements', ref });
    expect(n).toMatchObject({ evidence_status: 'not_found' });
    expect(JSON.stringify(n)).not.toContain('synthetic');
    const x = await getPublicSource({ source: 'fsa_technical_references', ref: 'index/synthetic-student' });
    expect(JSON.stringify(x)).not.toContain('synthetic');
  });
});

describe('IRS 1098-T: exact box retrieval', () => {
  const html = [
    '<main><h1>Instructions for Forms 1098-E and 1098-T (2026)</h1>',
    '<h4 class="role-hd1">Specific Instructions for Form 1098-E</h4><h4 class="role-hd2"><a name="e1"></a>Box 1. Student Loan Interest Received by Lender</h4><p>Enter the interest received on the student loan.</p>',
    '<h4 class="role-hd1">Specific Instructions for Form 1098-T</h4><h4 class="role-hd2"><a name="ed"></a>Electronic delivery of Form 1098-T.</h4><p>You may furnish Form 1098-T electronically. The statement shows the amount in box 1 and the other boxes of Form 1098-T for the student.</p>',
    '<h4 class="role-hd2"><a name="t1"></a>Box 1. Payments Received for Qualified Tuition and Related Expenses</h4><p>Enter the total amount of payments received for qualified tuition and related expenses.</p>',
    '<h4 class="role-hd2"><a name="t10"></a>Box 10. Insurance Contract Reimbursements or Refunds</h4><p>Enter the total amount of reimbursements or refunds of qualified tuition.</p>',
    '<p>Page Last Reviewed or Updated: 01-Dec-2026</p></main>',
  ].join('');
  it('"1098-T Box 1" ranks the Box 1 heading first and never returns Box 10 or 1098-E', async () => {
    __setFetcher((async () => ok(html)) as never);
    const g = (await getPublicSource({ source: 'irs_1098t', ref: 'i1098et', terms: ['1098-T Box 1'], max_passages: 3 })) as any;
    expect(g.passages[0].pinpoint).toMatch(/Form 1098-T, Box 1\. Payments Received/);
    expect(g.passages.map((p: any) => p.pinpoint).join(' ')).not.toMatch(/Box 10|Form 1098-E,/);
    const s = (await searchPublicSources({ source: 'irs_1098t', terms: ['1098-T Box 1'] })) as any;
    expect(s.results[0].snippet).toMatch(/Box 1\. Payments Received/);
  });
});

describe('Federal Register: operative text first', () => {
  const raw = [
    'SUMMARY: The Department amends the loan limits.',
    '',
    'Graduate Professional',
    '',
    '    Credential level      Federal loan     Federal loan',
    '    Graduate              borrowers        disbursements over the annual loan limits',
    '',
    'The loan limits for graduate students reduce the average loan amounts in the analysis of loan limits.',
    '',
    '[[Page 23880]]',
    '',
    'List of Subjects in 34 CFR Part 685',
    '',
    'PART 685--WILLIAM D. FORD FEDERAL DIRECT LOAN PROGRAM',
    '',
    '10. Section 685.203 is amended by:',
    '',
    'Sec.  685.203  Loan Limits.',
    '',
    '    (iv) Loan limits for graduate and professional students for periods of enrollment beginning on or after July 1, 2026.',
    '',
    '[FR Doc. 2026-08556 Filed 4-30-26; 8:45 am]',
  ].join('\n');
  it('table fragments are never headings; amendatory text carries its CFR section', () => {
    const b = frBlocks(raw);
    expect(b.map((x: any) => x.heading)).not.toContain('Graduate Professional');
    const amend = b.find((x: any) => x.amendatory);
    expect(amend).toMatchObject({ cfr_section: '685.203', heading: 'Sec. 685.203 Loan Limits.' });
  });
  it('a final rule ranks its regulatory text above impact analysis and lists exact amended sections', async () => {
    __setFetcher((async (url: string) =>
      url.includes('/documents/2026-08556.json')
        ? ok(JSON.stringify({ document_number: '2026-08556', title: 'Final Regulations', type: 'Rule', volume: 91, start_page: 23800, raw_text_url: 'https://www.federalregister.gov/documents/full_text/text/2026/05/01/2026-08556.txt', cfr_references: [{ title: 34, part: '685' }], regulation_id_numbers: [] }))
        : ok(raw)) as never);
    const g = (await getPublicSource({ source: 'federal_register', ref: '2026-08556', terms: ['loan limits', 'graduate'], max_passages: 2 })) as any;
    expect(g.passages[0].pinpoint).toBe('91 FR 23880, Sec. 685.203 Loan Limits. (regulatory text, amending 34 CFR 685.203)');
    expect(g.related).toEqual(expect.arrayContaining([{ relation: 'amends_cfr_section', source: 'ecfr', ref: '34 CFR 685.203' }, { relation: 'cfr_part_referenced', source: 'ecfr', ref: '34 CFR 685' }]));
    expect(g.official_url).toBe('https://www.federalregister.gov/d/2026-08556');
  });
});

describe('source integrity: retrieved text belongs to the requested ref', () => {
  const textOf = (doc: string) => `[[Page 23880]]\n\nSec. 685.203 Loan Limits.\n\nThe annual loan limits for graduate and professional students are set in this section for each award year.\n\n[FR Doc. ${doc} Filed 4-30-26; 8:45 am]\n`;
  const fr = (meta: Record<string, unknown>, text: string) => {
    const seen: string[] = [];
    __setFetcher((async (url: string) => {
      seen.push(url);
      return url.includes('/api/v1/documents/2026-08556.json') ? ok(JSON.stringify({ title: 'Final Regulations', type: 'Rule', volume: 91, start_page: 23880, regulation_id_numbers: [], ...meta })) : ok(text);
    }) as never);
    return seen;
  };
  const real = 'https://www.federalregister.gov/documents/full_text/text/2026/05/01/2026-08556.txt';
  const withheld = (g: any) => {
    expect(g).toMatchObject({ evidence_status: 'source_unavailable', check_status: 'could_not_check' });
    expect(g.passages ?? []).toEqual([]);
    expect(JSON.stringify(g)).not.toContain('annual loan limits');
  };
  it('a raw_text_url naming another document is never fetched or quoted', async () => {
    const seen = fr({ document_number: '2026-08556', raw_text_url: 'https://www.federalregister.gov/documents/full_text/text/2026/01/30/2026-01912.txt' }, textOf('2026-01912'));
    withheld(await getPublicSource({ source: 'federal_register', ref: '2026-08556', terms: ['loan limits'] }));
    expect(seen.some((u) => u.includes('2026-01912'))).toBe(false);
  });
  it('metadata for a different document number is withheld', async () => {
    const seen = fr({ document_number: '2026-01912', raw_text_url: real }, textOf('2026-08556'));
    withheld(await getPublicSource({ source: 'federal_register', ref: '2026-08556', terms: ['loan limits'] }));
    expect(seen).toHaveLength(1);
  });
  it('text with no FR Doc marker is withheld', async () => {
    fr({ document_number: '2026-08556', raw_text_url: real }, textOf('2026-08556').replace(/\[FR Doc\.[^\]]*\]/, ''));
    withheld(await getPublicSource({ source: 'federal_register', ref: '2026-08556', terms: ['loan limits'] }));
  });
  it('an eCFR extra section hidden in inline markup is withheld, and only the validated section is quoted', async () => {
    const titles = ok(JSON.stringify({ titles: [{ number: 34, up_to_date_as_of: '2026-12-08' }] }));
    const ecfr = (xml: string) => __setFetcher((async (url: string) => (url.includes('/full/') ? ok(xml) : url.includes('titles.json') ? titles : ok(JSON.stringify({ content_versions: [] })))) as never);
    const good = '<DIV8 N="685.203" TYPE="SECTION"><HEAD>&#167; 685.203 Loan limits.</HEAD><P>(a) The annual loan limits for graduate students are stated in this section.</P></DIV8>';
    const extra = '<DIV8 N="685.204" TYPE="SECTION"><HEAD>&#167; <E T="03">685.204</E> Deferment.</HEAD><P>(a) Deferment text about annual loan limits for graduate students goes here.</P></DIV8>';
    for (const xml of [
      good + extra,
      good.replace('</DIV8>', '') + extra.replace('<DIV8 N="685.204" TYPE="SECTION">', '').replace('</DIV8>', '') + '</DIV8>',
      good.replace('</P></DIV8>', '</P><HEAD>&#167; <B>685</B>.<B>204</B> Deferment.</HEAD><P>(b) Deferment text about annual loan limits for graduate students goes here.</P></DIV8>'),
      good.replace('N="685.203"', 'N="&#167; <I>685.204</I>"'),
      '<DIV8 N="685.203" TYPE="SECTION"><HEAD>&#167; <E T="03">685.204</E> Deferment.</HEAD><P>(a) Deferment text about annual loan limits for graduate students goes here.</P></DIV8>',
    ]) {
      ecfr(xml);
      withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    }
    ecfr('<?xml version="1.0"?>\n' + good.replace('<HEAD>&#167; 685.203', '<HEAD>&#167; <E T="03">685.203</E>') + '<P>(z) Stray annual loan limits text outside the section element entirely.</P>');
    const g = (await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] })) as any;
    expect(g.evidence_status).toBe('retrieved');
    expect(JSON.stringify(g.passages)).not.toContain('Stray');
  });
  it('a same-origin redirect to a different FSA posting, IRS publication or GovInfo granule is withheld', async () => {
    const posting = 'knowledge-center/library/electronic-announcements/2026-12-08/saig-message-class-file-update';
    process.env.GOVINFO_API_KEY = canary();
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
      const url = new URL(String(u));
      const p = url.pathname;
      if (p === '/sitemap.xml' && !url.search) return new Response('<sitemap><loc>https://fsapartners.ed.gov/sitemap.xml?page=1</loc></sitemap>', { status: 200 });
      if (p === '/sitemap.xml') return new Response(`<url><loc>https://fsapartners.ed.gov/${posting}</loc><lastmod>2026-12-08T00:00Z</lastmod></url>`, { status: 200 });
      if (p === `/${posting}`) return new Response(null, { status: 302, headers: { location: '/knowledge-center/library/electronic-announcements/2026-12-01/other-posting' } });
      if (p === '/instructions/i1098et') return new Response(null, { status: 301, headers: { location: '/instructions/i1099gi' } });
      if (p.endsWith('/summary')) return new Response(JSON.stringify({ title: 'Notice', download: { txtLink: 'x' } }), { status: 200 });
      if (p === '/packages/FR-2026-04-17/granules/2026-07540/htm') return new Response(null, { status: 302, headers: { location: '/packages/FR-2026-04-17/granules/2026-99999/htm' } });
      return new Response('<main><h1>Other document</h1><p>The message class file update, Box 1 payments received and the tuition statement are described here in full.</p></main>', { status: 200 });
    }));
    __setFetcher(officialFetch);
    for (const [source, ref, terms] of [
      ['fsa_announcements', posting, ['message class']],
      ['irs_1098t', 'i1098et', ['box 1']],
      ['govinfo', 'FR-2026-04-17/2026-07540', ['tuition statement']],
    ] as const) {
      const g = (await getPublicSource({ source, ref, terms: [...terms] })) as any;
      expect(g, source).toMatchObject({ evidence_status: 'source_unavailable', check_status: 'could_not_check' });
      expect(JSON.stringify(g), source).not.toContain('Other document');
    }
    delete process.env.GOVINFO_API_KEY;
  });
  it('a redirect that keeps the path (trailing slash) is still followed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => (new URL(String(u)).pathname === '/instructions/i1098et' ? new Response(null, { status: 301, headers: { location: '/instructions/i1098et/' } }) : new Response('<main><p>Box 1 payments received.</p></main>', { status: 200 }))));
    const d = await officialFetch('https://www.irs.gov/instructions/i1098et', { sameDocument: true });
    expect(d.url).toBe('https://www.irs.gov/instructions/i1098et/');
  });
  it('eCFR sections are validated on a parsed XML tree, whatever the attributes or quoting', async () => {
    const titles = ok(JSON.stringify({ titles: [{ number: 34, up_to_date_as_of: '2026-12-08' }] }));
    const ecfr = (xml: string) => __setFetcher((async (url: string) => (url.includes('/full/') ? ok(xml) : url.includes('titles.json') ? titles : ok(JSON.stringify({ content_versions: [] })))) as never);
    const open = '<DIV8 N="685.203" TYPE="SECTION" hierarchy_metadata="{&quot;path&quot;:&quot;/on/_SUBSTITUTE_DATE_/title-34/section-685.203&quot;,&quot;citation&quot;:&quot;34 CFR 685.203&quot;}"><HEAD>&#167; 685.203 Loan limits.</HEAD><P>(a) The annual loan limits for graduate students are stated in this section.</P>';
    const other = '(b) Deferment text about annual loan limits for graduate students that belongs to 685.204.';
    for (const xml of [
      `${open}<HEAD class="x">&#167; 685.204 Deferment.</HEAD><P>${other}</P></DIV8>`,
      `${open}<HEAD\n  X = 'y' >&#167; <E T='03'>685.204</E> Deferment.</HEAD><P>${other}</P></DIV8>`,
      `${open}<DIV9 N='685.204' TYPE='SECTION'><HEAD>&#167; 685.204 Deferment.</HEAD><P>${other}</P></DIV9></DIV8>`,
      `${open}<EXTRACT TYPE='section'><HEAD>Deferment.</HEAD><P>${other}</P></EXTRACT></DIV8>`,
      `${open}<EXTRACT N="685.204"><P>${other}</P></EXTRACT></DIV8>`,
      `${open}<EDNOTE><HED>&#167; 685.204 Deferment.</HED><P>${other}</P></EDNOTE></DIV8>`,
      `${open}<P>${other}</P>`,
      `${open}<P>${other}</DIV8></P>`,
      `<!DOCTYPE x [<!ENTITY h "&#167; 685.204">]>${open}<HEAD>&h;</HEAD><P>${other}</P></DIV8>`,
      `${open}<P TYPE=SECTION>${other}</P></DIV8>`,
    ]) {
      ecfr(xml);
      withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    }
    // The real response shape: metadata attributes, a typed citation, an editorial note and attributes on paragraphs.
    ecfr(`<?xml version="1.0" encoding="UTF-8"?>\n${open}<P class="indent">(b) More annual loan limits for graduate students, per <I>this</I> paragraph.</P><CITA TYPE="N">[91 FR 23883]</CITA><EDNOTE><HED>Editorial Note:</HED><PSPACE>At 91 FR 23883, &#167; 685.203 was amended.</PSPACE></EDNOTE><SECAUTH TYPE="N">Authority note.</SECAUTH></DIV8>`);
    const g = (await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] })) as any;
    expect(g.evidence_status).toBe('retrieved');
    expect(JSON.stringify(g.passages)).toContain('34 CFR 685.203(b)');
    expect(JSON.stringify(g.passages)).not.toContain('685.204');
  });
  it('a redirect that keeps the path but changes the query is withheld, for every document source', async () => {
    const posting = 'knowledge-center/library/electronic-announcements/2026-12-08/saig-message-class-file-update';
    process.env.GOVINFO_API_KEY = canary();
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
      const url = new URL(String(u));
      const p = url.pathname;
      calls.push(p + url.search.replace(/api_key=[^&]*/, 'api_key=K'));
      if (p === '/sitemap.xml' && !url.search) return new Response('<sitemap><loc>https://fsapartners.ed.gov/sitemap.xml?page=1</loc></sitemap>', { status: 200 });
      if (p === '/sitemap.xml') return new Response(`<url><loc>https://fsapartners.ed.gov/${posting}</loc><lastmod>2026-12-08T00:00Z</lastmod></url>`, { status: 200 });
      if (p === `/${posting}` && !url.search) return new Response(null, { status: 302, headers: { location: `/${posting}?id=other` } });
      if (p === '/instructions/i1098et' && !url.search) return new Response(null, { status: 301, headers: { location: '/instructions/i1098et?form=i1099gi' } });
      if (p.endsWith('/summary')) return new Response(JSON.stringify({ title: 'Notice', download: { txtLink: 'x' } }), { status: 200 });
      if (p === '/packages/FR-2026-04-17/granules/2026-07540/htm' && !url.searchParams.has('granuleId')) return new Response(null, { status: 302, headers: { location: '/packages/FR-2026-04-17/granules/2026-07540/htm?granuleId=2026-99999' } });
      return new Response('<main><h1>Other document</h1><p>The message class file update, Box 1 payments received and the tuition statement are described here in full.</p></main>', { status: 200 });
    }));
    __setFetcher(officialFetch);
    for (const [source, ref, terms] of [
      ['fsa_announcements', posting, ['message class']],
      ['irs_1098t', 'i1098et', ['box 1']],
      ['govinfo', 'FR-2026-04-17/2026-07540', ['tuition statement']],
    ] as const) {
      const g = (await getPublicSource({ source, ref, terms: [...terms] })) as any;
      expect(g, source).toMatchObject({ evidence_status: 'source_unavailable', check_status: 'could_not_check' });
      expect(JSON.stringify(g), source).not.toContain('Other document');
    }
    expect(calls.some((c) => c.includes('granuleId=2026-99999') || c.includes('id=other') || c.includes('form=i1099gi'))).toBe(false);
    delete process.env.GOVINFO_API_KEY;
  });
  it('an eCFR heading for another section in any tag, or a conflicting identifier, is refused before passages', async () => {
    const titles = ok(JSON.stringify({ titles: [{ number: 34, up_to_date_as_of: '2026-12-08' }, { number: 26, up_to_date_as_of: '2026-12-08' }] }));
    const ecfr = (xml: string) => __setFetcher((async (url: string) => (url.includes('/full/') ? ok(xml) : url.includes('titles.json') ? titles : ok(JSON.stringify({ content_versions: [] })))) as never);
    const open = '<DIV8 N="685.203" TYPE="SECTION"><HEAD>&#167; 685.203 Loan limits.</HEAD><P>(a) The annual loan limits for graduate students are stated in this section.</P>';
    const other = '<P>(b) Deferment text about annual loan limits for graduate students that belongs elsewhere.</P>';
    for (const xml of [
      `${open}<H2>&#167; 685.204 Deferment.</H2>${other}</DIV8>`,
      `${open}<P>&#167; 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P> <B>Sec.</B> 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>&#167;&#167; 685.204 and 685.205 Deferment.</P>${other}</DIV8>`,
      `${open}&#167; 685.204 Deferment.${other}</DIV8>`,
      `${open}<GPOTABLE><TTITLE>&#167; 685.204 Deferment.</TTITLE></GPOTABLE>${other}</DIV8>`,
      `${open}<P hierarchy_metadata='{"citation":"34 CFR 685.204"}'>x</P>${other}</DIV8>`,
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.204","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.204"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"26 CFR 685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='not json'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"path":"/on/_SUBSTITUTE_DATE_/title-26/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/_SUBSTITUTE_DATE_/title-26/section-685.203"}'`) + '</DIV8>',
      `${open}<P>&#167;&#167; 685.203, 685.204 Loan limits and deferment.</P>${other}</DIV8>`,
      `${open}<P>&#167;&#167; 685.203 through 685.205.</P>${other}</DIV8>`,
      `${open}<P>&#167; 685.204(a)(1) Deferment.</P>${other}</DIV8>`,
      open.replace('<HEAD>&#167; 685.203 Loan limits.</HEAD>', '<HEAD>&#167;&#167; 685.203, 685.204 Loan limits.</HEAD>') + '</DIV8>',
      // Mixed or repeated prefixes after a separator.
      `${open}<P>&#167;&#167; 685.203 and Sec. 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>&#167;&#167; 685.203; &#167; 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>&#167;&#167; 685.203, and &#167; 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>&#167;&#167; 685.203 &#167; 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>Secs. 685.203 through Sec. 685.205.</P>${other}</DIV8>`,
      open.replace('<HEAD>&#167; 685.203 Loan limits.</HEAD>', '<HEAD>&#167;&#167; 685.203 and Sec. 685.204 Loan limits.</HEAD>') + `${other}</DIV8>`,
      open.replace('<HEAD>&#167; 685.203 Loan limits.</HEAD>', '<HEAD>&#167;&#167; 685.203; &#167; 685.204 Loan limits.</HEAD>') + `${other}</DIV8>`,
      // Incomplete metadata: both fields are required when metadata is present.
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='null'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":34,"path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      // An opening reference in any letter case.
      `${open}<P>sec. 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>SEC. 685.204 Deferment.</P>${other}</DIV8>`,
      `${open}<P>secs. 685.203 and 685.204 Deferment.</P>${other}</DIV8>`,
      open.replace('<HEAD>&#167; 685.203 Loan limits.</HEAD>', '<HEAD>sec. 685.204 Deferment.</HEAD>') + `${other}</DIV8>`,
      // A dated path for another date, or a path that is not exactly eCFR's form.
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/2020-01-01/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/2026-12-08/x/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"https://example.com/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      // A key named twice has no single value, whichever copy would match and however it is spelled.
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.204","citation":"34 CFR 685.203","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.204","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","\\u0070ath":"/on/_SUBSTITUTE_DATE_/title-34/section-685.204","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '</DIV8>',
      open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203","extra":{"a":1,"a":2}}'`) + '</DIV8>',
    ]) {
      ecfr(xml);
      withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    }
    // Cross-references inside a paragraph, in any letter case, and matching metadata are ordinary content.
    ecfr(open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203"}'`) + '<P>(b) Annual loan limits for graduate students, as provided in &#167; 685.204 of this part.</P><P>(c) Annual loan limits as described in sec. 685.204 of this part.</P></DIV8>');
    expect(((await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] })) as any).evidence_status).toBe('retrieved');
    // A dated path must be the date the passages are labeled with.
    const dated = (d: string) => open.replace('TYPE="SECTION"', `TYPE="SECTION" hierarchy_metadata='{"citation":"34 CFR 685.203","path":"/on/${d}/title-34/section-685.203"}'`) + '</DIV8>';
    ecfr(dated('2026-12-08'));
    expect(((await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] })) as any).evidence_status).toBe('retrieved');
    ecfr(dated('2025-06-01'));
    expect(((await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'], as_of: '2025-06-01' })) as any).evidence_status).toBe('retrieved');
    ecfr(dated('2026-12-08'));
    withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'], as_of: '2025-06-01' }));
    ecfr(dated('2025-06-01'));
    withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    // The same identity attribute twice, in different letter case, is ambiguous whatever the order.
    const meta = (name: string, d: string) => ` ${name}='{"citation":"34 CFR 685.203","path":"/on/${d}/title-34/section-685.203"}'`;
    for (const extra of [
      meta('hierarchy_metadata', '2025-06-01') + meta('HIERARCHY_METADATA', '2024-01-01'),
      meta('HIERARCHY_METADATA', '2024-01-01') + meta('hierarchy_metadata', '2025-06-01'),
      meta('hierarchy_metadata', '2025-06-01') + meta('Hierarchy_Metadata', '2025-06-01'),
      ` n="685.204"`,
      ` type="APPENDIX"`,
    ]) {
      ecfr(open.replace('TYPE="SECTION"', `TYPE="SECTION"${extra}`) + '</DIV8>');
      withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'], as_of: '2025-06-01' }));
    }
    ecfr(`${open}<P class="a" CLASS="b">(b) Annual loan limits.</P></DIV8>`);
    withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    // A Title 26 table-of-contents section lists other sections as its content.
    ecfr('<DIV8 N="301.6721-0" TYPE="SECTION"><HEAD>&#167; 301.6721-0 Table of contents.</HEAD><P>&#167; 301.6721-1 Failure to file correct information returns.</P><P>&#167; 301.6722-1 Failure to furnish correct payee statements.</P></DIV8>');
    expect(((await getPublicSource({ source: 'ecfr', ref: '26 CFR 301.6721-0', terms: ['information returns'] })) as any).evidence_status).toBe('retrieved');
    ecfr('<DIV8 N="301.6721-0" TYPE="SECTION"><HEAD>&#167; 301.6721-0 Table of contents.</HEAD><HED>&#167; 301.6722-1 Failure.</HED><P>Failure to file correct information returns.</P></DIV8>');
    withheld(await getPublicSource({ source: 'ecfr', ref: '26 CFR 301.6721-0', terms: ['information returns'] }));
    // The contents exception is Title 26 only: a Title 34 section ending -0 gets the full check.
    ecfr('<DIV8 N="685.203-0" TYPE="SECTION"><HEAD>&#167; 685.203-0 Loan limits.</HEAD><P>&#167; 685.204 Deferment.</P><P>(a) Deferment text about annual loan limits for graduate students that belongs elsewhere.</P></DIV8>');
    withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203-0', terms: ['loan limits'] }));
  });
  it('a redirect that reorders repeated values, or adds api_key to an unkeyed request, is withheld', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
      const url = new URL(String(u));
      seen.push(url.search);
      if (url.search === '?doc=a&doc=b') return new Response(null, { status: 302, headers: { location: `${url.pathname}?doc=b&doc=a` } });
      if (url.search === '') return new Response(null, { status: 301, headers: { location: `${url.pathname}?api_key=other` } });
      return new Response('<main><p>Other document text.</p></main>', { status: 200 });
    }));
    await expect(officialFetch('https://www.irs.gov/instructions/i1098et?doc=a&doc=b', { sameDocument: true })).rejects.toMatchObject({ reason: 'source_mismatch' });
    await expect(officialFetch('https://www.irs.gov/instructions/i1098et', { sameDocument: true })).rejects.toMatchObject({ reason: 'source_mismatch' });
    await expect(officialFetch('https://fsapartners.ed.gov/knowledge-center/x', { sameDocument: true })).rejects.toMatchObject({ reason: 'source_mismatch' });
    expect(seen).not.toContain('?doc=b&doc=a');
    expect(seen).not.toContain('?api_key=other');
  });
  it('a redirect that only reorders the query or moves api_key is still followed', async () => {
    process.env.GOVINFO_API_KEY = canary();
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
      const url = new URL(String(u));
      if (url.searchParams.get('b') === '2' && [...url.searchParams.keys()][0] === 'a') return new Response(null, { status: 302, headers: { location: `${url.pathname}?b=2&a=1` } });
      return new Response('{"ok":true}', { status: 200 });
    }));
    const d = await officialFetch('https://api.govinfo.gov/packages/X/summary?a=1&b=2', { apiKeyEnv: 'GOVINFO_API_KEY', sameDocument: true });
    expect(d.status).toBe(200);
    expect(d.url).not.toContain(canary());
    delete process.env.GOVINFO_API_KEY;
  });
  it('text whose FR Doc line names another document is withheld', async () => {
    fr({ document_number: '2026-08556', raw_text_url: real }, textOf('2026-01912'));
    withheld(await getPublicSource({ source: 'federal_register', ref: '2026-08556', terms: ['loan limits'] }));
  });
  it('matching metadata and text are retrieved, with a link to the same document', async () => {
    fr({ document_number: '2026-08556', raw_text_url: real, html_url: 'https://www.federalregister.gov/documents/2026/01/30/2026-01912/other' }, textOf('2026-08556'));
    const g = (await getPublicSource({ source: 'federal_register', ref: '2026-08556', terms: ['loan limits'] })) as any;
    expect(g.evidence_status).toBe('retrieved');
    expect(g.official_url).toBe('https://www.federalregister.gov/d/2026-08556');
  });
  it('an eCFR response for a different section is withheld', async () => {
    const section = (n: string, h: string) => `<DIV8 N="${n}" TYPE="SECTION"><HEAD>&#167; ${n} ${h}</HEAD><P>(a) The annual loan limits for graduate students are set here in detail.</P></DIV8>`;
    const ecfr = (xml: string) =>
      __setFetcher((async (url: string) =>
        url.includes('/full/') ? ok(xml) : url.includes('titles.json') ? ok(JSON.stringify({ titles: [{ number: 34, up_to_date_as_of: '2026-12-08' }] })) : ok(JSON.stringify({ content_versions: [] }))) as never);
    ecfr(section('685.204', 'Deferment.'));
    withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    ecfr(section('685.203', 'Loan limits.') + section('685.204', 'Deferment.'));
    withheld(await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] }));
    ecfr(section('685.203', 'Loan limits.'));
    const g = (await getPublicSource({ source: 'ecfr', ref: '34 CFR 685.203', terms: ['loan limits'] })) as any;
    expect(g.evidence_status).toBe('retrieved');
  });
  it('a search hit with a malformed document number or another document link is cleaned', async () => {
    __setFetcher((async () => ok(JSON.stringify({ results: [{ document_number: '../x', title: 'bad' }, { document_number: '2026-08556', title: 'Final', type: 'Rule', html_url: 'https://www.federalregister.gov/documents/2026/01/30/2026-01912/other' }] }))) as never);
    const s = (await searchPublicSources({ source: 'federal_register', terms: ['loan limits'] })) as any;
    expect(s.results.map((h: any) => [h.ref, h.official_url])).toEqual([['2026-08556', 'https://www.federalregister.gov/d/2026-08556']]);
  });
});

describe("what's new: accounting and partial failures", () => {
  it('eCFR updates are scoped to student aid and 1098-T rules, with total and returned counts', async () => {
    const v = (items: [string, string][]) => ok(JSON.stringify({ content_versions: items.map(([identifier, name]) => ({ identifier, name, substantive: true, type: 'section', date: '2026-12-02', issue_date: '2026-12-02' })) }));
    __setFetcher((async (url: string) =>
      url.includes('title-34')
        ? v([['75.1', 'Unrelated grants'], ['685.203', 'Loan limits'], ['685.204', 'Deferment'], ['668.34', 'SAP'], ['690.63', 'Pell']])
        : v([['1.401-1', 'Retirement'], ['1.6050S-1', 'Form 1098-T'], ['1.25A-5', 'Credits']])) as never);
    const w = (await whatsNew({ sources: ['ecfr'], since: '2026-12-01', limit_per_source: 5 })) as any;
    const e = w.sources[0];
    expect(e.total_found).toBe(6);
    expect(e.returned).toBe(5);
    expect(e.items).toHaveLength(5);
    expect(e.items.map((i: any) => i.ref).join(' ')).not.toMatch(/75\.1|1\.401/);
    expect(e.scope).toMatch(/Title 34 parts 600-699/);
    expect(ecfrInScope('34', '75.1')).toBe(false);
    expect(ecfrInScope('26', '1.6050S-1')).toBe(true);
  });
  it('a partial IRS failure is reported as partial with the pages that failed', async () => {
    __setFetcher((async (url: string) => {
      if (url.endsWith('/instructions/i1098et')) return ok('<main><h1>Instructions (2026)</h1><h4 class="role-hd1">Box 1. Payments</h4><p>Enter payments received.</p><p>Page Last Reviewed or Updated: 05-Dec-2026</p></main>');
      throw new UpstreamError('http_error', 'www.irs.gov', 503);
    }) as never);
    const w = (await whatsNew({ sources: ['irs_1098t'], since: '2026-12-01' })) as any;
    expect(w.sources[0].check_status).toBe('partial');
    expect(w.sources[0].could_not_check).toEqual(['about-form-1098-t', 'i1099gi', 'p970', 'iris']);
  });
  it('a partial FSA sitemap outage keeps the postings that were read and lists the failed page', async () => {
    const posting = '<url><loc>https://fsapartners.ed.gov/knowledge-center/library/electronic-announcements/2026-12-08/saig-message-class-file-update</loc><lastmod>2026-12-08T00:00Z</lastmod></url>';
    const fetcher = (async (url: string) => {
      if (url.endsWith('/sitemap.xml')) return ok(['1', '2'].map((n) => `<sitemap><loc>https://fsapartners.ed.gov/sitemap.xml?page=${n}</loc></sitemap>`).join(''));
      if (url.endsWith('page=1')) return ok(posting);
      throw new UpstreamError('http_error', 'fsapartners.ed.gov', 503);
    }) as never;
    __setFetcher(fetcher);
    const w = (await whatsNew({ sources: ['fsa_announcements'], since: '2026-12-01' })) as any;
    expect(w.sources[0]).toMatchObject({ check_status: 'partial', could_not_check: ['fsapartners.ed.gov sitemap page 2'], total_found: 1 });
    expect(w.sources[0].items[0].ref).toContain('saig-message-class-file-update');
    fsa.__resetCache();
    const s = (await searchPublicSources({ source: 'fsa_announcements', terms: ['message class'] })) as any;
    expect(s).toMatchObject({ check_status: 'partial', could_not_check: ['fsapartners.ed.gov sitemap page 2'] });
    expect(s.results).toHaveLength(1);
    // A ref that may sit on the unread page is an outage, not "not found".
    const g = (await getPublicSource({ source: 'fsa_announcements', ref: 'knowledge-center/library/electronic-announcements/2026-12-01/other-page' })) as any;
    expect(g.evidence_status).toBe('source_unavailable');
  }, 20_000);
  it('an FSA sitemap with every page unreadable is could_not_check, not an empty success', async () => {
    __setFetcher((async (url: string) => {
      if (url.endsWith('/sitemap.xml')) return ok('<sitemap><loc>https://fsapartners.ed.gov/sitemap.xml?page=1</loc></sitemap>');
      throw new UpstreamError('http_error', 'fsapartners.ed.gov', 503);
    }) as never);
    const w = (await whatsNew({ sources: ['fsa_announcements'], since: '2026-12-01' })) as any;
    expect(w.sources[0].check_status).toBe('could_not_check');
    fsa.__resetCache();
    // Bundled PDF-index hits do not turn a total live outage into "partial".
    const s = (await searchPublicSources({ source: 'fsa_application_processing', terms: ['2026-27 isir reject codes'] })) as any;
    expect(s).toMatchObject({ check_status: 'could_not_check', results_from: 'bundled_pdf_index_only' });
    expect(s.results[0].ref).toBe('index/fsg-2627-vol5');
  }, 30_000);
});

describe('request boundary: numbers need a word', () => {
  it('refuses bare numbers and number runs without echoing them', () => {
    for (const t of ['1234', '150', '12 34', 'edit 12 34 56']) {
      const e = refusal(() => checkTerms([t]));
      expect(e).toBeInstanceOf(BoundaryError);
      expect(e.message).not.toContain('1234');
      expect(e.message).not.toContain('34 56');
    }
    expect(refusal(() => checkTerms(['edit 1', 'edit 2', 'edit 3', 'edit 4', 'edit 5', 'edit 6 7']))).toBeInstanceOf(BoundaryError);
    expect(checkTerms(['edit 150', 'box 1', '1098-t box 1', '2026-27 isir'])).toEqual(['edit 150', 'box 1', '1098-t box 1', '2026-27 isir']);
  });
  it('limits words per term', () => {
    expect(refusal(() => checkTerms(['student loan grant award aid school level']))).toBeInstanceOf(BoundaryError);
  });
});

describe('GovInfo key scoping', () => {
  it('a key is only ever sent to api.govinfo.gov', async () => {
    const key = canary();
    process.env.HECM_TEST_KEY = key;
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    await expect(officialFetch('https://www.federalregister.gov/api/v1/documents.json', { apiKeyEnv: 'HECM_TEST_KEY' })).rejects.toMatchObject({ reason: 'host_not_allowed' });
    expect(f).not.toHaveBeenCalled();
    delete process.env.HECM_TEST_KEY;
  });
  it('a credentialed request refuses every redirect off the key host, before the second request', async () => {
    const key = canary();
    process.env.HECM_TEST_KEY = key;
    const enc2 = encodeURIComponent(encodeURIComponent(key));
    for (const loc of [
      `https://www.govinfo.gov/content/pkg/x.htm?api_key=${key}`,
      `https://www.govinfo.gov/content/pkg/x.htm?token=${key}`,
      `https://www.govinfo.gov/content/pkg/x.htm?a=1&API_KEY=${encodeURIComponent(key)}#${key}`,
      `https://www.govinfo.gov/content/pkg/x.htm?next=${encodeURIComponent(`https://a.b/?k=${key}`)}`,
      `https://www.govinfo.gov/${key}/x.htm`,
      `https://www.govinfo.gov/${enc2}/x.htm`,
      'https://www.govinfo.gov/content/pkg/clean.htm',
    ]) {
      const seen: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
        seen.push(String(u));
        return new Response(null, { status: 302, headers: { location: loc } });
      }));
      const e = await officialFetch('https://api.govinfo.gov/packages/x/htm', { apiKeyEnv: 'HECM_TEST_KEY' }).catch((x) => x);
      expect(e, loc).toMatchObject({ reason: 'redirect_not_allowed' });
      expect(seen, loc).toHaveLength(1);
      expect(new URL(seen[0]!).hostname).toBe('api.govinfo.gov');
      expect(`${e.message} ${JSON.stringify(e)}`).not.toContain(key);
    }
    delete process.env.HECM_TEST_KEY;
  });
  it('a same-host redirect chain keeps the key on api.govinfo.gov and a later cross-host hop is refused', async () => {
    const key = canary();
    process.env.HECM_TEST_KEY = key;
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
      seen.push(String(u));
      if (u.pathname === '/packages/x/htm') return new Response(null, { status: 302, headers: { location: `/packages/x/htm2?api_key=${key}&also=${key}` } });
      if (u.pathname === '/packages/x/htm2') return new Response(null, { status: 302, headers: { location: `https://www.govinfo.gov/content/pkg/x.htm?api_key=${key}` } });
      return new Response('ok', { status: 200 });
    }));
    const e = await officialFetch('https://api.govinfo.gov/packages/x/htm', { apiKeyEnv: 'HECM_TEST_KEY' }).catch((x) => x);
    expect(e).toMatchObject({ reason: 'redirect_not_allowed' });
    expect(seen.map((s) => new URL(s).hostname)).toEqual(['api.govinfo.gov', 'api.govinfo.gov']);
    // A same-host chain that ends in a body returns a URL with no trace of the key.
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => (u.pathname === '/packages/x/htm' ? new Response(null, { status: 302, headers: { location: `/packages/x/htm2?also=${key}#${key}` } }) : new Response('ok', { status: 200 }))));
    const d = await officialFetch('https://api.govinfo.gov/packages/x/htm', { apiKeyEnv: 'HECM_TEST_KEY' });
    expect(JSON.stringify(d)).not.toContain(key);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    const x = await officialFetch('https://api.govinfo.gov/packages/x', { apiKeyEnv: 'HECM_TEST_KEY' }).catch((y) => y);
    expect(x).toBeInstanceOf(UpstreamError);
    expect(`${x.message} ${JSON.stringify(x)}`).not.toContain(key);
    delete process.env.HECM_TEST_KEY;
  });
  it('a same-origin redirect carries the key only as api_key, in the request and the result', async () => {
    const key = canary();
    process.env.HECM_TEST_KEY = key;
    const e1 = encodeURIComponent(key);
    const e2 = encodeURIComponent(e1);
    // Paths carrying the key, at any encoding depth, are refused before the next request.
    for (const loc of [`/p/${key}/x`, `/p/${e1.replace(/-/g, '%2D')}/x`, `/p/${e2.replace(/-/g, '%252D')}/x`, `/p/${key.toLowerCase()}/x`]) {
      const seen: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
        seen.push(String(u));
        return new Response(null, { status: 302, headers: { location: loc } });
      }));
      const e = await officialFetch('https://api.govinfo.gov/packages/x/htm', { apiKeyEnv: 'HECM_TEST_KEY' }).catch((x) => x);
      expect(e, loc).toMatchObject({ reason: 'redirect_not_allowed' });
      expect(seen, loc).toHaveLength(1);
      expect(`${e.message} ${JSON.stringify(e)}`).not.toContain(key);
    }
    // Other URL fields drop the key; the next request carries it only as api_key.
    const seen: URL[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL) => {
      seen.push(new URL(String(u)));
      if (u.pathname === '/packages/x/htm') return new Response(null, { status: 302, headers: { location: `/packages/x/htm2?keep=1&token=${key}&${e1}=1&n=${e2}&api_key=other#${key}` } });
      return new Response('ok', { status: 200 });
    }));
    const d = await officialFetch('https://api.govinfo.gov/packages/x/htm', { apiKeyEnv: 'HECM_TEST_KEY' });
    expect(seen).toHaveLength(2);
    const hop = seen[1]!;
    expect(hop.pathname).toBe('/packages/x/htm2');
    expect([...hop.searchParams.keys()].sort()).toEqual(['api_key', 'keep']);
    expect(hop.searchParams.get('api_key')).toBe(key);
    expect(hop.hash).toBe('');
    const withoutKeyParam = new URL(hop);
    withoutKeyParam.searchParams.delete('api_key');
    expect(withoutKeyParam.toString()).not.toContain(key);
    expect(JSON.stringify(d)).not.toContain(key);
    expect(JSON.stringify(d)).not.toContain(e2);
    delete process.env.HECM_TEST_KEY;
  });
});

describe('GovInfo metadata never carries the key into a request or a result', () => {
  const run = async (summary: (key: string) => unknown, search?: (key: string) => unknown) => {
    const key = canary();
    process.env.GOVINFO_API_KEY = key;
    const sent: { url: string; init: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: URL, init: RequestInit) => {
      sent.push({ url: String(u), init: JSON.stringify(init?.headers ?? {}) + String(init?.body ?? '') });
      const p = new URL(String(u)).pathname;
      if (p.endsWith('/summary')) return new Response(JSON.stringify(summary(key)), { status: 200 });
      if (p === '/search') return new Response(JSON.stringify(search?.(key) ?? { results: [] }), { status: 200 });
      return new Response('<p>The tuition statement rule applies to eligible educational institutions filing information returns.</p>', { status: 200 });
    }));
    __setFetcher(officialFetch);
    return { key, sent };
  };
  const without = (url: string) => {
    const u = new URL(url);
    u.searchParams.delete('api_key');
    return u.toString();
  };
  afterEach(() => {
    delete process.env.GOVINFO_API_KEY;
  });
  it('download.txtLink and detailsLink from metadata are ignored: URLs come from the validated ref', async () => {
    const { key, sent } = await run((k) => ({
      title: 'Tuition statements',
      download: { txtLink: `https://api.govinfo.gov/packages/OTHER/htm?token=${k}&api_key=${k}#${k}` },
      detailsLink: `https://www.govinfo.gov/app/details/x?k=${k}`,
    }));
    const g = (await getPublicSource({ source: 'govinfo', ref: 'FR-2026-04-17/2026-07540', terms: ['tuition statement'] })) as any;
    expect(g.evidence_status).toBe('retrieved');
    expect(g.official_url).toBe('https://www.govinfo.gov/app/details/FR-2026-04-17/2026-07540');
    expect(sent.map((s) => without(s.url))).toEqual([
      'https://api.govinfo.gov/packages/FR-2026-04-17/granules/2026-07540/summary',
      'https://api.govinfo.gov/packages/FR-2026-04-17/granules/2026-07540/htm',
    ]);
    for (const s of sent) {
      expect([...new URL(s.url).searchParams.keys()]).toEqual(['api_key']);
      expect(without(s.url) + s.init).not.toContain(key);
    }
    expect(JSON.stringify(g)).not.toContain(key);
  });
  it('a summary field carrying the key withholds the whole result', async () => {
    const { key } = await run((k) => ({ title: `Notice ${k}`, citation: `91 FR ${encodeURIComponent(k)}`, download: {} }));
    const g = (await getPublicSource({ source: 'govinfo', ref: 'FR-2026-04-17/2026-07540' })) as any;
    expect(g).toMatchObject({ evidence_status: 'source_unavailable' });
    expect(JSON.stringify(g)).not.toContain(key);
  });
  it('search metadata carrying the key is withheld, and malformed refs are dropped', async () => {
    const { key } = await run(() => ({}), (k) => ({ results: [{ packageId: 'FR-2026-04-17', granuleId: '2026-07540', title: `See ${k}`, collectionCode: 'FR' }, { packageId: 'not a ref', title: 'x' }] }));
    const s = (await searchPublicSources({ source: 'govinfo', terms: ['tuition statement'] })) as any;
    expect(s.check_status).toBe('could_not_check');
    expect(JSON.stringify(s)).not.toContain(key);
    await run(() => ({}), () => ({ results: [{ packageId: 'not a ref', title: 'x' }, { packageId: 'FR-2026-04-17', granuleId: '2026-07540', title: 'Tuition statements', collectionCode: 'FR' }] }));
    const ok2 = (await searchPublicSources({ source: 'govinfo', terms: ['tuition statement'] })) as any;
    expect(ok2.results.map((h: any) => [h.ref, h.official_url])).toEqual([['FR-2026-04-17/2026-07540', 'https://www.govinfo.gov/app/details/FR-2026-04-17/2026-07540']]);
  });
  it('dot segments are never refs: search drops them and retrieval makes zero requests', async () => {
    const bad = ['FR-2026-04-17/..', 'FR-2026-04-17/.', 'FR-2026-04-17/../FR-2026-04-18', 'FR-2026-04-17/a..b', 'FR-2026-04-17/.hidden', 'FR-2026-04-17/2026-07540.', 'FR-./x', 'FR-2026-04-17./x'];
    const { sent } = await run(() => ({}), () => ({ results: [...bad.map((r) => { const [p, g] = r.split(/\/(.*)/); return { packageId: p, granuleId: g, title: 'x', collectionCode: 'FR' }; }), { packageId: 'FR-2026-04-17', granuleId: '2026-07540', title: 'Tuition statements', collectionCode: 'FR' }] }));
    const s = (await searchPublicSources({ source: 'govinfo', terms: ['tuition statement'] })) as any;
    expect(s.results.map((h: any) => h.ref)).toEqual(['FR-2026-04-17/2026-07540']);
    sent.length = 0;
    for (const ref of bad) {
      const e = await Promise.resolve(getPublicSource({ source: 'govinfo', ref })).then(() => undefined, (x) => x);
      expect(e, ref).toBeInstanceOf(BoundaryError);
      expect(e.message, ref).not.toContain(ref);
    }
    expect(sent).toHaveLength(0);
    for (const ok of ['FR-2026-04-17', 'FR-2026-04-17/2026-07540', 'CFR-2025-title34-vol4/CFR-2025-title34-vol4-sec685-203', 'PLAW-119publ21']) expect(ok).toMatch(govinfo.GOVINFO_REF);
  });
  it('a first request whose path, parameters or body carry the key is refused or cleaned before sending', async () => {
    const { key, sent } = await run(() => ({}));
    await expect(officialFetch(`https://api.govinfo.gov/packages/${key}/summary`, { apiKeyEnv: 'GOVINFO_API_KEY' })).rejects.toMatchObject({ reason: 'credential_in_request' });
    await expect(officialFetch(`https://api.govinfo.gov/packages/${encodeURIComponent(encodeURIComponent(key)).replace(/-/g, '%252D')}/summary`, { apiKeyEnv: 'GOVINFO_API_KEY' })).rejects.toMatchObject({ reason: 'credential_in_request' });
    await expect(officialFetch('https://api.govinfo.gov/search', { apiKeyEnv: 'GOVINFO_API_KEY', method: 'POST', json: { query: key } })).rejects.toMatchObject({ reason: 'credential_in_request' });
    expect(sent).toHaveLength(0);
    const d = await officialFetch(`https://api.govinfo.gov/packages/x/summary?token=${key}&keep=1#${key}`, { apiKeyEnv: 'GOVINFO_API_KEY' });
    expect(sent).toHaveLength(1);
    expect([...new URL(sent[0]!.url).searchParams.keys()].sort()).toEqual(['api_key', 'keep']);
    expect(without(sent[0]!.url)).not.toContain(key);
    expect(JSON.stringify(d)).not.toContain(key);
  });
});

describe('describe_public_sources lists the PDF index', () => {
  it('shows each indexed volume with its official PDF hash', () => {
    const d = describeSources() as any;
    expect(d.pdf_index.map((x: any) => x.ref)).toEqual(expect.arrayContaining(['index/cod-2627-vol2', 'index/fsg-2627-vol5']));
  });
});

describe('eCFR metadata keys', () => {
  it('finds a key named twice in any object, and nothing else', () => {
    for (const j of ['{"a":1,"a":2}', '{"a":1,"\u0061":2}', '{"x":[{"b":1,"b":1}]}', '{"x":{"y":{"c":"","c":""}}}', '[{"d":0},{"e":0,"e":0}]']) expect(repeatsKey(j)).toBe(true);
    for (const j of ['{}', 'null', '"a"', '{"a":"a","b":"a"}', '{"a":{"a":1},"b":{"a":1}}', '[{"a":1},{"a":1}]', '{"a\\"":1,"a":2}', '{"a":"x,\\"a\\":1"}', '{"path":"/on/_SUBSTITUTE_DATE_/title-34/section-685.203","citation":"34 CFR 685.203"}']) expect(repeatsKey(j)).toBe(false);
  });
});
