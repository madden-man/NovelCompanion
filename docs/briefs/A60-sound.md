# A60 sound: the pure scan of a poem

Branch `a60-sound`, worktree `.claude/worktrees/a60-sound`, off `a60-experience`. Read `docs/briefs/A60-common.md` first. You own `src/shared/domain/sound/*`, `src/shared/domain/words.ts`, `src/shared/ipcWords.ts`, `src/main/words/datamuse.ts` and their tests. No screen, no stylesheet: wave 1's `a60-words` builds the Sound tab on what you export. Each numbered part is its own commit.

## 1. Syllables (EX-3)

`src/shared/domain/sound/syllables.ts`: `estimateSyllables(word: string): number` for English, pure and fast: lower-case, strip non-letters (keep apostrophes inside a word), count vowel groups (`a e i o u y`, with `y` a vowel only when not word-initial), then the rules: a final silent `e` (not after `l` with a consonant before it: `table` keeps its `-le`), `-es` and `-ed` endings that add no syllable (`moves`, `walked`) against those that do (`wishes`, `wanted`, `naked`), `-ia`, `-io`, `-ious` splits, a small exception table (at least: `every` 2, `poem` 2, `poet` 2, `fire` 1, `hour` 1, `quiet` 2, `science` 2, `area` 3, `idea` 3, `being` 2, `seeing` 2, `people` 2, `evening` 3 or 2 as you decide and test). Never below 1 for a word with letters; 0 for no letters. Export `countLine(line: string): number` (the sum over words) and `wordsOf(line: string): string[]`.

Test `tests/unit/sound-syllables.test.ts` with at least forty words and their known counts (name the source of the counts in a comment: a dictionary, not Datamuse), and a line of iambic pentameter at 10.

## 2. Rhymes (EX-3)

`src/shared/domain/sound/rhyme.ts`: `rhymePart(word: string): string` gives the word's last vowel group and everything after it with a small normalisation (`-ed` after a voiceless consonant reads as `t`; doubled consonants single; final `e` dropped; `y` final reads as `i`; `igh` reads as `i`; `ough` as its common `o` or `uf` where the exception table knows the word). `rhymeScheme(endWords: readonly string[], same?: (a: string, b: string) => boolean): string[]` gives letters `A`, `B`, `C` ... in order of first appearance, one per line, two lines sharing a letter when `same(a, b)` (default: equal `rhymePart`), identical end words rhyming with each other. Letters go on past `Z` as `AA`, `AB` (a long poem). An empty line gets `''`.

Test `tests/unit/sound-rhyme.test.ts`: Shakespeare's sonnet 18 end words give `ABAB CDCD EFEF GG` (as 14 letters); a limerick gives `AABBA`; `love`/`move` do not rhyme by `rhymePart` but do with a `same` that says so (the Datamuse path).

## 3. The scan (EX-3)

`src/shared/domain/sound/scan.ts`: `scanPoem(text: string, opts?: { syllables?: (word: string) => number | null; rhymes?: (a: string, b: string) => boolean | null }): Scan` where `Scan = { lines: { text: string; syllables: number | null; estimated: boolean; letter: string; blank: boolean }[]; stanzas: { from: number; to: number; counts: string; pattern: string }[] }`. A blank line (whitespace only) separates stanzas and has `blank: true`, `syllables: null`, `letter: ''`. A line's count is the sum over its words of `opts.syllables(word)` where that gives a number, else `estimateSyllables(word)`; `estimated` is true when any word fell back. Letters come from `rhymeScheme` over the end words (the last word of each non-blank line, punctuation stripped) with `same` = `opts.rhymes` where it answers, else `rhymePart` equality; one scheme for the whole poem, so a rhyme across stanzas keeps its letter. A stanza's `counts` is its lines' counts joined by spaces ("10 10 10 10"), its `pattern` its letters joined ("ABAB"). Pure, no I/O.

`manuscriptLines` in `src/shared/domain/continuity/lines.ts` splits a chapter's manuscript as the Continuity checker does; `scanPoem` takes raw text and splits on `\n` itself, keeping blank lines (do not reuse `manuscriptLines` if it drops them; say which in a comment).

Test `tests/unit/sound-scan.test.ts`: a two-stanza poem's lines, stanzas, counts and patterns; `opts.syllables` overriding one word flips `estimated` for that line only; `opts.rhymes` joining two lines the estimate kept apart.

## 4. Datamuse for one word (EX-3)

- `src/shared/domain/words.ts`: a new kind `syllables` in `WORD_KINDS` and `KINDS` (label "Syllables", hint "The syllable count of one word.", `syllables: true`), with `wordQuery('syllables', w)` giving `[['sp', w], ['md', 's'], ['max', '1']]`; the result parser already reads `numSyllables` into `syllables`. `kindInfo` and `posText` unchanged. Check every place that switches over `WordKind` (the renderer's `words.tsx` `Look up` select lists `KINDS`: the new kind will appear there; that is fine and wave 1 keeps it or hides it).
- `src/main/words/datamuse.ts`: nothing new if `lookupWords` is generic over the query; otherwise the smallest change so the new kind runs. `src/shared/ipcWords.ts`: `WordKindWire` follows `WORD_KINDS` automatically; confirm.
- Rhymes for the scan use the existing `rhymes` kind (`rel_rhy`); nothing to add.
- Tests: `tests/unit/words.test.ts` gains "EX-3 the syllables lookup asks Datamuse for one word with md=s" and a parse of a sample answer `[{ word: 'quiet', score: 1, numSyllables: 2 }]` to `syllables: 2`.

## Report

As `A60-common.md`. In "For wave 1": the exports of `syllables.ts`, `rhyme.ts`, `scan.ts`, the `Scan` shape, the new `WordKind`, and how a renderer should cache per-word answers for a sitting (a `Map` keyed by the lower-cased word, kept in the Sound tab's module, cleared on a bible switch).
