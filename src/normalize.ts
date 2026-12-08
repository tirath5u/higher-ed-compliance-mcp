// Shared text normalizer for evidence matching. Typographic quotes, dashes and
// bullet glyphs are folded to ASCII so crosswalk quotes stay ASCII-only.
const C = (n: number): string => String.fromCharCode(n);
const SQ = new RegExp('[' + C(0x2018) + C(0x2019) + '`]', 'g');
const DQ = new RegExp('[' + C(0x201c) + C(0x201d) + ']', 'g');
const DASH = new RegExp('[' + C(0x2010) + C(0x2011) + C(0x2012) + C(0x2013) + C(0x2014) + ']', 'g');
const NBSP = new RegExp(C(0xa0), 'g');
const BULLET = new RegExp('[' + C(0x2022) + C(0x25fc) + C(0x25e6) + C(0x25aa) + ']', 'g');

export function normalize(s: string): string {
  return String(s)
    .replace(NBSP, ' ')
    .replace(SQ, "'")
    .replace(DQ, '"')
    .replace(DASH, '-')
    .replace(BULLET, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The same normalization, also returning for each output character the offset of
 * the input character it came from, so a match can be mapped back to the original.
 */
export function normalizeWithMap(s: string): { text: string; map: number[] } {
  const out: string[] = [];
  const map: number[] = [];
  let pendingSpace = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (/\s/.test(ch) || ch === C(0xa0)) {
      if (pendingSpace < 0) pendingSpace = i;
      continue;
    }
    if (pendingSpace >= 0 && out.length) {
      out.push(' ');
      map.push(pendingSpace);
    }
    pendingSpace = -1;
    out.push(normalize(ch) || ch);
    map.push(i);
  }
  return { text: out.join(''), map };
}
