import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseRequest } from '../../src/shared/ipc';
import { isPhoneChannel } from '../../src/shared/ipcPhone';
import { DATAMUSE_UNREACHABLE, lookupWords, setTestWords } from '../../src/main/words/datamuse';

const neverFetch = vi.fn(() => Promise.reject(new Error('the test table should answer')));

describe('EX-3 the test answer table for Datamuse', () => {
  afterEach(() => {
    setTestWords({ answers: null, otherwise: 'empty' });
    neverFetch.mockClear();
  });

  test('EX-3 a set table answers every lookup without a fetch', async () => {
    setTestWords(
      parseRequest('test.words', {
        answers: [
          {
            kind: 'syllables',
            word: 'Fire',
            results: [{ word: 'fire', score: 1, partsOfSpeech: [], syllables: 2 }],
          },
          { kind: 'rhymes', word: 'blue', unreachable: true },
        ],
      }),
    );
    const fire = await lookupWords({ kind: 'syllables', word: ' fire ' }, neverFetch);
    expect(fire).toEqual({
      kind: 'syllables',
      word: 'fire',
      results: [{ word: 'fire', score: 1, partsOfSpeech: [], syllables: 2 }],
    });
    // Not in the table: no results, as the request said by default.
    expect((await lookupWords({ kind: 'syllables', word: 'sea' }, neverFetch)).results).toEqual([]);
    await expect(lookupWords({ kind: 'rhymes', word: 'blue' }, neverFetch)).rejects.toThrow(
      DATAMUSE_UNREACHABLE,
    );
    expect(neverFetch).not.toHaveBeenCalled();
  });

  test('EX-3 otherwise unreachable makes every other lookup fail in plain words', async () => {
    setTestWords(parseRequest('test.words', { answers: [], otherwise: 'unreachable' }));
    await expect(lookupWords({ kind: 'syllables', word: 'sea' }, neverFetch)).rejects.toThrow(
      DATAMUSE_UNREACHABLE,
    );
    expect(neverFetch).not.toHaveBeenCalled();
  });

  test('EX-3 taken away, the table no longer answers and the fetch runs again', async () => {
    setTestWords(parseRequest('test.words', { answers: [] }));
    setTestWords(parseRequest('test.words', { answers: null }));
    const fetchImpl = vi.fn(async () => new Response('[]', { status: 200 }));
    await lookupWords({ kind: 'syllables', word: 'sea' }, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('EX-3 test.words is a desk channel, never on the phone', () => {
    expect(isPhoneChannel('test.words')).toBe(false);
  });
});
