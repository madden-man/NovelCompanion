import { describe, expect, test } from 'vitest';
import { poemText } from '../../src/shared/domain/sound/poemText';
import { scanPoem } from '../../src/shared/domain/sound/scan';

describe('EX-3 a chapter manuscript read as a poem', () => {
  test('EX-3 paragraphs with line breaks are stanzas, and the stanzas stay apart', () => {
    const stored =
      'The cat sat on the mat\nThe dog ran in the sun\n\nA *bird* sang in the tree\nThe bee flew to the sea';
    expect(poemText(stored)).toBe(
      'The cat sat on the mat\nThe dog ran in the sun\n\nA bird sang in the tree\nThe bee flew to the sea',
    );
    expect(scanPoem(poemText(stored)).stanzas.map((s) => s.pattern)).toEqual(['AB', 'CC']);
  });

  test('EX-3 HTML from before A44 reads the same, a line break inside a paragraph kept', () => {
    expect(poemText('<p>One line<br>two lines</p><p>three<br>four</p>')).toBe(
      'One line\ntwo lines\n\nthree\nfour',
    );
  });

  test('EX-3 one line per paragraph is one stanza, and a scene break parts the stanzas', () => {
    expect(poemText('one\n\ntwo\n\n* * *\n\nthree\n\nfour')).toBe('one\ntwo\n\nthree\nfour');
    expect(poemText('<p>one</p><p>two</p><hr><p>three</p>')).toBe('one\ntwo\n\nthree');
  });

  test('EX-3 no text, or a scene break alone, is no poem', () => {
    expect(poemText(undefined)).toBe('');
    expect(poemText('   ')).toBe('');
    expect(poemText('* * *')).toBe('');
  });
});
