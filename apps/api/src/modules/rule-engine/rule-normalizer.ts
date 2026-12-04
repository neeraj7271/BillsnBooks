/**
 * Normalization and lightweight fuzzy matching utilities for the Rule Engine.
 * Mirrors the normalization strategy from reference/ant-ocr-engine/src/engine/smart_rule/.
 */

const LEGAL_SUFFIXES = [
  'private limited',
  'pvt limited',
  'pvt ltd',
  'private ltd',
  'p ltd',
  'limited',
  'ltd',
  'llp',
  'inc',
  'corp',
  'corporation',
  'co',
  'company',
  'enterprises',
  'enterprise',
  'traders',
  'trading',
  'industries',
  'services',
  'solutions',
  'associates',
  'and sons',
  'sons',
];

const STOP_WORDS = new Set([
  'the',
  'and',
  'of',
  'for',
  'to',
  'from',
  'by',
  'in',
  'at',
  'on',
  'with',
  'mr',
  'mrs',
  'ms',
  'shri',
  'm/s',
  'ms.',
]);

/**
 * Memory key normalization: NFKC lowercase, keeps alphanumerics and `&`,
 * collapses whitespace. Used as `source_norm` for exact rule lookup.
 */
export function normMemory(text: string): string {
  if (!text) return '';
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9&\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 290);
}

/**
 * Match normalization: strips legal suffixes (Pvt Ltd, LLP, etc.) and packs
 * spaced single-letter initials (`a b c` -> `abc`).
 */
export function normMatch(text: string): string {
  let s = normMemory(text);
  if (!s) return '';
  for (const suffix of LEGAL_SUFFIXES) {
    const re = new RegExp(`\\b${suffix.replace(/\s+/g, '\\s+')}\\b`, 'g');
    s = s.replace(re, ' ');
  }
  s = s.replace(/\s+/g, ' ').trim();
  // Pack consecutive single-letter tokens (e.g. "t c s" -> "tcs")
  s = s.replace(/\b([a-z])(?:\s+([a-z]))+\b/g, (m) => m.replace(/\s+/g, ''));
  return s.trim();
}

/**
 * Tokenizes a normalized string into meaningful words (skipping stop words
 * and pure numeric reference tokens).
 */
export function coreTokens(text: string): string[] {
  const n = normMatch(text);
  if (!n) return [];
  return n
    .split(' ')
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

/**
 * Computes a symmetric token-overlap similarity score (0..100) between two strings.
 * Prevents numeric-only tokens (IFSCs, account refs) from causing false matches.
 */
export function tokenOverlapScore(a: string, b: string): number {
  const na = normMatch(a);
  const nb = normMatch(b);
  if (!na || !nb) return 0;
  if (na === nb) return 100;

  const ta = coreTokens(na);
  const tb = coreTokens(nb);
  if (!ta.length || !tb.length) return 0;

  const setA = new Set(ta);
  const setB = new Set(tb);
  let exactHits = 0;
  for (const tok of setA) {
    if (setB.has(tok)) exactHits++;
  }

  // Dice coefficient on core tokens
  const dice = (2 * exactHits) / (setA.size + setB.size);
  let score = Math.round(dice * 100);

  // Bonus if one core string cleanly contains the other (min 5 chars)
  const compactA = ta.join('');
  const compactB = tb.join('');
  if (compactA.length >= 5 && compactB.length >= 5) {
    if (compactA === compactB) return 99;
    if (compactA.includes(compactB) || compactB.includes(compactA)) {
      const ratio = Math.min(compactA.length, compactB.length) / Math.max(compactA.length, compactB.length);
      score = Math.max(score, Math.round(75 + ratio * 22));
    }
  }

  return score;
}
