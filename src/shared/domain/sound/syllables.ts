/**
 * EX-3: a pure English syllable estimate for the Sound tab. Fast and offline:
 * it counts vowel groups in the spelling and corrects them with a few rules
 * (the silent final e, the -le, -es and -ed endings, the -ia, -io and -ious
 * splits) and a small table of words the rules get wrong. When Datamuse
 * answers, its count for a word replaces this estimate (the scan's
 * `syllables` option); this module never reaches the network.
 */

/**
 * Words the rules miscount, with the count of the first pronunciation
 * Merriam-Webster gives (merriam-webster.com).
 */
const EXCEPTIONS: Readonly<Record<string, number>> = {
  every: 2,
  everything: 3,
  everyone: 3,
  poem: 2,
  poems: 2,
  poet: 2,
  poets: 2,
  poetry: 3,
  fire: 1,
  hour: 1,
  hours: 1,
  quiet: 2,
  science: 2,
  area: 3,
  idea: 3,
  ideas: 3,
  being: 2,
  seeing: 2,
  people: 2,
  evening: 2,
  eye: 1,
  eyes: 1,
  rhythm: 2,
  business: 2,
  naked: 2,
  wicked: 2,
  crooked: 2,
  ragged: 2,
  rugged: 2,
  jagged: 2,
  dogged: 2,
  wretched: 2,
  beloved: 3,
  recipe: 3,
  create: 2,
  created: 3,
  diet: 2,
  ruin: 2,
  cruel: 2,
  fuel: 2,
};

/**
 * Compounds whose first part ends in a silent e (sometime, fireside,
 * therefore): the rules would sound that e, so each part is counted alone.
 */
const COMPOUND_HEADS = [
  'some',
  'home',
  'life',
  'love',
  'fire',
  'care',
  'there',
  'where',
  'here',
  'none',
  'whole',
  'side',
  'more',
  'wise',
  'like',
  'name',
  'time',
  'fore',
] as const;
const COMPOUND_TAILS = new Set([
  'time',
  'times',
  'thing',
  'things',
  'one',
  'where',
  'how',
  'body',
  'what',
  'day',
  'days',
  'place',
  'way',
  'ways',
  'side',
  'ward',
  'wards',
  'less',
  'fore',
  'work',
  'land',
  'light',
  'sick',
  'born',
  'made',
  'room',
  'town',
  'while',
]);

/**
 * A word in the exception table with an ending added (creates, beings,
 * quietly, created): the table's count plus what the ending adds.
 */
function inflectedException(w: string): number | undefined {
  const at = (stem: string, add: number): number | undefined => {
    const n = EXCEPTIONS[stem];
    return n === undefined ? undefined : n + add;
  };
  if (w.endsWith('ing')) {
    const stem = w.slice(0, -3);
    const n = at(stem, 1) ?? at(`${stem}e`, 1);
    if (n !== undefined) return n;
  }
  if (w.endsWith('ly')) {
    const n = at(w.slice(0, -2), 1);
    if (n !== undefined) return n;
  }
  if (w.endsWith('ed')) {
    const bare = w.slice(0, -2);
    const n = at(bare, /[td]$/.test(bare) ? 1 : 0);
    if (n !== undefined) return n;
    const eStem = w.slice(0, -1);
    const m = at(eStem, /[td]e$/.test(eStem) ? 1 : 0);
    if (m !== undefined) return m;
  }
  if (w.endsWith('es')) {
    const bare = w.slice(0, -2);
    const n = at(bare, /(?:[sxz]|ch|sh)$/.test(bare) ? 1 : 0);
    if (n !== undefined) return n;
  }
  if (w.endsWith('s')) {
    const stem = w.slice(0, -1);
    return at(stem, /[cgsz]e$/.test(stem) ? 1 : 0);
  }
  return undefined;
}

const VOWELS = 'aeiou';
const SIBILANT_BEFORE_ES = /(?:[szxcg]|ch|sh)$/;

/**
 * A word as the rules read it: lower case, accents folded, curly apostrophes
 * straightened, then only the letters a to z (apostrophes inside a word are
 * read past, so `don't` counts as `dont`).
 */
export function foldWord(word: string): string {
  return word
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

/** True when the letter at `i` sounds as a vowel: y only when not word-initial and not between vowels. */
export function isVowelAt(w: string, i: number): boolean {
  const c = w[i];
  if (!c) return false;
  if (VOWELS.includes(c)) {
    // The u of qu is a consonant sound (queen, quite).
    if (c === 'u' && w[i - 1] === 'q') return false;
    return true;
  }
  if (c !== 'y' || i === 0) return false;
  const before = w[i - 1] ?? '';
  const after = w[i + 1] ?? '';
  // A y between two vowels is a consonant (player, beyond).
  return !(VOWELS.includes(before) && VOWELS.includes(after));
}

/** The vowel groups of a folded word, as [start, end) spans. */
export function vowelGroups(w: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  while (i < w.length) {
    if (!isVowelAt(w, i)) {
      i++;
      continue;
    }
    const start = i;
    while (i < w.length && isVowelAt(w, i)) i++;
    out.push([start, i]);
  }
  return out;
}

const isConsonant = (w: string, i: number): boolean => i >= 0 && i < w.length && !isVowelAt(w, i);

/**
 * True when the stem before a final `e` ends in a consonant plus l or r
 * (table, acre, troubled, hundred): that e keeps a syllable of its own.
 */
function syllabicLeRe(w: string, eAt: number): boolean {
  const c = w[eAt - 1];
  return (c === 'l' || c === 'r') && isConsonant(w, eAt - 2) && w[eAt - 2] !== c;
}

/**
 * True when the word ends in a silent `-e`, `-es` or `-ed`: the e stands alone
 * after a consonant and adds no syllable. Shared with the rhyme part, which
 * drops the same e.
 */
export function silentEnding(w: string): 'e' | 'es' | 'ed' | null {
  let ending: 'e' | 'es' | 'ed';
  if (w.endsWith('e')) ending = 'e';
  else if (w.endsWith('es')) ending = 'es';
  else if (w.endsWith('ed')) ending = 'ed';
  else return null;
  const eAt = ending === 'e' ? w.length - 1 : w.length - 2;
  if (!isConsonant(w, eAt - 1)) return null;
  const stem = w.slice(0, eAt);
  if (vowelGroups(stem).length === 0) return null;
  if (syllabicLeRe(w, eAt)) return null;
  if (ending === 'es' && SIBILANT_BEFORE_ES.test(stem)) return null;
  if (ending === 'ed' && /[td]$/.test(stem)) return null;
  return ending;
}

/**
 * The -ia, -io, -iu splits: an i before a, o or u is its own syllable, except
 * after these letters, where it glides into the next vowel (nation, special,
 * precious, region, anxious, fashion, million, and union for -ion only).
 */
const GLIDE_BEFORE_I = /(?:[tcsgxh]|ll)$/;
const GLIDE_BEFORE_ION = /n$/;

/**
 * EX-3: the estimated syllable count of one English word. Never below 1 for a
 * word with letters, 0 for a word with none.
 */
export function estimateSyllables(word: string): number {
  const w = foldWord(word);
  if (!w) return /\p{L}/u.test(word) ? 1 : 0;
  const known = EXCEPTIONS[w];
  if (known !== undefined) return known;
  const inflected = inflectedException(w);
  if (inflected !== undefined) return inflected;
  for (const head of COMPOUND_HEADS) {
    if (w.startsWith(head) && COMPOUND_TAILS.has(w.slice(head.length))) {
      return estimateSyllables(head) + estimateSyllables(w.slice(head.length));
    }
  }
  const groups = vowelGroups(w);
  let n = groups.length;

  for (const [start, end] of groups) {
    const g = w.slice(start, end);
    // -ia, -io, -iu: radio, piano, glorious, medium; not nation, precious, million.
    const at = g.search(/i[aou]/);
    if (at < 0) continue;
    const before = w.slice(0, start + at);
    const ion = w.startsWith('ion', start + at);
    if (!GLIDE_BEFORE_I.test(before) && !(ion && GLIDE_BEFORE_ION.test(before))) n++;
  }

  // -ing after a vowel in the same group: going, flying.
  const last = groups[groups.length - 1];
  if (last && w.endsWith('ing') && last[1] === w.length - 2 && last[1] - last[0] > 1) n++;

  if (silentEnding(w)) n--;

  // A silent e inside a common suffix: lovely, completely, movement, careful.
  // Not element or supplement, where the e before -ment is sounded.
  const inner = /([a-z])e(ly|ments?|ful|less|ness)$/.exec(w);
  if (inner && !(inner[1] === 'l' && inner[2]?.startsWith('ment'))) {
    const eAt = inner.index + 1;
    if (isConsonant(w, eAt - 1) && !syllabicLeRe(w, eAt) && vowelGroups(w.slice(0, eAt)).length)
      n--;
  }

  // -sm: prism, chasm, spasm, and their plurals.
  if (/[aeiouy]sms?$/.test(w)) n++;

  return Math.max(1, n);
}

/**
 * The words of a line as written, punctuation dropped: runs of letters with
 * apostrophes kept inside a word (curly ones straightened), split at hyphens,
 * dashes and spaces.
 */
export function wordsOf(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu)) {
    out.push(m[0].replace(/’/g, "'"));
  }
  return out;
}

/** EX-3: the estimated syllable count of a line, the sum over its words. */
export function countLine(line: string): number {
  let n = 0;
  for (const w of wordsOf(line)) n += estimateSyllables(w);
  return n;
}
