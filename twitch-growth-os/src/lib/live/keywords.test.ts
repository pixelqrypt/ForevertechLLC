import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYWORDS,
  describeKeywords,
  findSpokenKeyword,
  formatKeywordInput,
  normalizeSpeech,
  parseKeywordInput,
} from './keywords';

describe('normalizeSpeech', () => {
  it('lowercases, drops punctuation and collapses spaces', () => {
    expect(normalizeSpeech('  Clip   This!! ')).toBe('clip this');
  });

  it('strips accents so Spanish and Portuguese match either way', () => {
    expect(normalizeSpeech('Clipeá ésto')).toBe('clipea esto');
    expect(normalizeSpeech('CORTAR O CLIPE')).toBe('cortar o clipe');
  });

  it('keeps Chinese untouched', () => {
    expect(normalizeSpeech('剪这段。')).toBe('剪这段');
  });
});

describe('findSpokenKeyword', () => {
  it('finds an English phrase inside a longer transcript', () => {
    expect(findSpokenKeyword('okay chat clip this right now', ['clip this'])).toBe('clip this');
  });

  it('needs whole words, so "clippers" does not fire on "clipper ship"', () => {
    expect(findSpokenKeyword('the clipper ship sailed', ['clippers'])).toBeNull();
    expect(findSpokenKeyword('the clippers are here', ['clippers'])).toBe('clippers');
  });

  it('matches Spanish and Portuguese phrases from the defaults', () => {
    expect(findSpokenKeyword('dale clipea esto ya', DEFAULT_KEYWORDS)).toBe('clipea esto');
    expect(findSpokenKeyword('agora clipe isso', DEFAULT_KEYWORDS)).toBe('clipe isso');
  });

  it('matches Chinese without spaces', () => {
    expect(findSpokenKeyword('好，剪这段', DEFAULT_KEYWORDS)).toBe('剪这段');
  });

  it('prefers the longest phrase when several match', () => {
    expect(findSpokenKeyword('clip this moment', ['clip this', 'clip this moment'])).toBe(
      'clip this moment',
    );
  });

  it('ignores ordinary talk', () => {
    expect(findSpokenKeyword('we should play ranked later', DEFAULT_KEYWORDS)).toBeNull();
    expect(findSpokenKeyword('', DEFAULT_KEYWORDS)).toBeNull();
  });

  it('matches a keyword the user typed in any case', () => {
    expect(findSpokenKeyword('Okay CLIP IT', ['Clip It'])).toBe('clip it');
  });
});

describe('parseKeywordInput', () => {
  it('splits on commas, semicolons and new lines and trims', () => {
    expect(parseKeywordInput('clip this, clip it;\n剪这段 ,')).toEqual([
      'clip this',
      'clip it',
      '剪这段',
    ]);
  });

  it('lowercases, collapses inner spaces and removes duplicates', () => {
    expect(parseKeywordInput('Clip  This, clip this, CLIP IT')).toEqual(['clip this', 'clip it']);
  });

  it('returns nothing for blank or comma-only input', () => {
    expect(parseKeywordInput('  , ; \n ')).toEqual([]);
  });
});

describe('keyword helpers', () => {
  it('round-trips through the textarea format', () => {
    expect(parseKeywordInput(formatKeywordInput(['clip this', '剪这段']))).toEqual([
      'clip this',
      '剪这段',
    ]);
  });

  it('describes an empty list honestly', () => {
    expect(describeKeywords([])).toBe('No words yet');
    expect(describeKeywords(['a', 'b', 'c'], 2)).toBe('a, b +1 more');
  });
});
