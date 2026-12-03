/**
 * EX-3: end rhymes from spelling, for the Sound tab's left margin. Two words
 * rhyme here when their rhyme parts match: the last vowel group and what
 * follows it, after a small normalisation of English spelling. When Datamuse
 * answers (its perfect rhymes, `rel_rhy`), the scan passes a `same` test that
 * says so instead; this module never reaches the network.
 */
import { foldWord, isVowelAt, silentEnding, vowelGroups } from './syllables';

/** Letters before -es that make it a syllable of its own (roses, wishes, boxes). */
const SIBILANT = /(?:[szxcg]|ch|sh)$/;

/**
 * Words whose spelling misleads the rules, with their rhyme parts. A capital
 * vowel is a long one (the vowel a silent e or igh makes long).
 */
const RHYME_EXCEPTIONS: Readonly<Record<string, string>> = {
  love: 'uv',
  dove: 'uv',
  glove: 'uv',
  above: 'uv',
  shove: 'uv',
  move: 'oov',
  prove: 'oov',
  lose: 'ooz',
  whose: 'ooz',
  come: 'um',
  some: 'um',
  done: 'un',
  none: 'un',
  one: 'un',
  won: 'un',
  son: 'un',
  gone: 'on',
  have: 'av',
  give: 'iv',
  live: 'iv',
  eye: 'I',
  i: 'I',
  they: 'ai',
  grey: 'ai',
  prey: 'ai',
  obey: 'ai',
  // -ough: the common reading is o (though, dough); these read otherwise.
  rough: 'uf',
  tough: 'uf',
  enough: 'uf',
  slough: 'uf',
  cough: 'of',
  trough: 'of',
  through: 'oo',
  to: 'oo',
  too: 'oo',
  two: 'oo',
  do: 'oo',
  who: 'oo',
  into: 'oo',
  bough: 'ow',
  plough: 'ow',
  drought: 'owt',
};

/** Consonants after which a silent -ed reads as t (walked, wished, kissed). */
const VOICELESS = /(?:[pkcfsx]|sh|ch)$/;

const isMarked = (c: string | undefined): boolean => c !== undefined && /[AEIOUY]/.test(c);

/** A vowel letter in a word that may carry capital (long) vowels. */
const vowelIn = (w: string, i: number): boolean => isMarked(w[i]) || isVowelAt(w.toLowerCase(), i);

/** The last vowel group of a normalised word and everything after it. */
function lastGroupOn(w: string): string {
  let i = w.length - 1;
  while (i >= 0 && !vowelIn(w, i)) i--;
  if (i < 0) return w;
  while (i > 0 && vowelIn(w, i - 1)) i--;
  return w.slice(i);
}

function normalise(w0: string): string {
  let w = w0.replace(/^qu/, 'kw').replace(/qu/g, 'kw');
  // A silent final e makes a single vowel before a single consonant long (fade, shine).
  if (silentEnding(w) === 'e') {
    const c = w[w.length - 2] ?? '';
    const v = w[w.length - 3] ?? '';
    const before = w.length - 4;
    w = w.slice(0, -1);
    const single = before < 0 || !isVowelAt(w, before);
    if ('aeiou'.includes(v) && v !== '' && single && !'wxy'.includes(c)) {
      w = w.slice(0, -2) + v.toUpperCase() + c;
    }
  } else if (/[^aeiou][lr]e$/.test(w) && vowelGroups(w.slice(0, -2)).length > 0) {
    // The e of a sounded -le or -re adds no vowel of its own (table, acre).
    w = w.slice(0, -1);
  }
  w = w
    .replace(/ought$/, 'ot')
    .replace(/ough$/, 'O')
    .replace(/igh/g, 'I')
    // Doubled consonants read as one (dimm'd, untrimm'd).
    .replace(/([b-df-hj-np-tv-z])\1+/g, '$1')
    // A long e: ee anywhere and a final ea (see, free, sea, seas).
    .replace(/ee/g, 'E')
    .replace(/ea(s?)$/, 'E$1');
  // A final e in a word of one syllable is long too (me, be, she).
  if (vowelGroups(w0).length === 1 && /[^aeiouAEIOU]e$/.test(w)) w = `${w.slice(0, -1)}E`;
  // A final o after a consonant is long (go, so, though).
  if (/[^aeiouAEIOU]o$/.test(w)) w = `${w.slice(0, -1)}O`;
  // A final y, or a final ie in a word of one syllable, reads as i (sky, lie).
  if (w.endsWith('ie') && vowelGroups(w0).length === 1) w = `${w.slice(0, -2)}I`;
  else if (w.endsWith('y') && w.length > 1) {
    const afterConsonant = !vowelIn(w, w.length - 2);
    const oneSyllable = vowelGroups(w0).length === 1;
    w = `${w.slice(0, -1)}${afterConsonant && oneSyllable ? 'I' : 'i'}`;
  }
  return w;
}

/**
 * A sounded -es or -ed: the e follows a consonant and is not silent (roses,
 * wanted, tables, troubled).
 */
function soundedEnding(w: string): 'es' | 'ed' | null {
  if (!/e[sd]$/.test(w) || silentEnding(w) !== null) return null;
  const stem = w.slice(0, -2);
  if (isVowelAt(w, w.length - 3) || vowelGroups(stem).length === 0) return null;
  return w.endsWith('s') ? 'es' : 'ed';
}

/**
 * EX-3: the rhyme part of a word: its last vowel group and everything after
 * it, from spelling. The word is folded to the letters a to z; a silent -ed
 * reads as t after a voiceless consonant (walked) and d otherwise; a silent
 * -es leaves its s (shines); doubled consonants read as one; a silent final e
 * is dropped and makes the single vowel before it long, written as a capital
 * (fade gives `Ad`, fad gives `ad`); a final y reads as i; igh reads as a long
 * i; a final o after a consonant is long; -ough reads as long o unless the exception table knows the word; ee, a final ea
 * and the final e of a one-syllable word read as a long e (me, see, sea); a
 * sounded -es or -ed is the stem's rhyme part plus `iz` or `id` (roses,
 * wanted), and after -le or -re plus `s` or `d` (tables, troubled). An empty
 * string for a word with no letters a to z.
 */
export function rhymePart(word: string): string {
  let w = foldWord(word);
  if (!w) return '';
  const sounded = soundedEnding(w);
  if (sounded === 'es') {
    return rhymePart(w.slice(0, -1)) + (SIBILANT.test(w.slice(0, -2)) ? 'iz' : 's');
  }
  if (sounded === 'ed') {
    const stem = w.slice(0, -2);
    return /[td]$/.test(stem) ? `${rhymePart(stem)}id` : `${rhymePart(w.slice(0, -1))}d`;
  }
  let tail = '';
  const ending = silentEnding(w);
  if (ending === 'ed') {
    const stem = w.slice(0, -2);
    tail = VOICELESS.test(stem) ? 't' : 'd';
    w = `${stem}e`;
  } else if (ending === 'es') {
    tail = 's';
    w = w.slice(0, -1);
  } else if (/[^s]s$/.test(w) && RHYME_EXCEPTIONS[w.slice(0, -1)] !== undefined) {
    tail = 's';
    w = w.slice(0, -1);
  }
  const known = RHYME_EXCEPTIONS[w];
  if (known !== undefined) return known + tail;
  return lastGroupOn(normalise(w)) + tail;
}

/** The default rhyme test: equal, non-empty rhyme parts. */
export function sameRhyme(a: string, b: string): boolean {
  const p = rhymePart(a);
  return p !== '' && p === rhymePart(b);
}

/** The scheme letter for the nth rhyme, from 0: A to Z, then AA, AB and on. */
export function schemeLetter(n: number): string {
  let s = '';
  let k = Math.floor(n) + 1;
  while (k > 0) {
    k--;
    s = String.fromCharCode(65 + (k % 26)) + s;
    k = Math.floor(k / 26);
  }
  return s;
}

const wordKey = (w: string): string => foldWord(w) || w.trim().toLowerCase();

/**
 * EX-3: the rhyme scheme of a poem's end words, one letter per line, in order
 * of first appearance. A line takes the letter of the first earlier line whose
 * end word is the same word or rhymes with it by `same`; otherwise the next
 * letter. An empty end word (a blank line, or one with no letters) gets ''.
 */
export function rhymeScheme(
  endWords: readonly string[],
  same: (a: string, b: string) => boolean = sameRhyme,
): string[] {
  const seen: { word: string; key: string; letter: string }[] = [];
  const out: string[] = [];
  let next = 0;
  for (const raw of endWords) {
    const word = raw.trim();
    if (!/\p{L}/u.test(word)) {
      out.push('');
      continue;
    }
    const key = wordKey(word);
    let letter = '';
    for (const s of seen) {
      if (s.key === key || same(s.word, word)) {
        letter = s.letter;
        break;
      }
    }
    if (!letter) letter = schemeLetter(next++);
    seen.push({ word, key, letter });
    out.push(letter);
  }
  return out;
}
