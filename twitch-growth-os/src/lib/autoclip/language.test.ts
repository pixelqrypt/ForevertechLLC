import { describe, expect, it } from 'vitest';
import { languageLabel, withTranslations } from './language';

const spoken = [
  { startMs: 1000, endMs: 3000, text: 'we are so back' },
  { startMs: 4000, endMs: 6000, text: 'clip this' },
];

describe('withTranslations', () => {
  it('pairs one translated line per subtitle line, in order', () => {
    const result = withTranslations(spoken, 'ya volvimos\nclipea esto');
    expect(result.match).toBe('lines');
    expect(result.filled).toBe(2);
    expect(result.cues.map((cue) => cue.translation)).toEqual(['ya volvimos', 'clipea esto']);
    expect(result.cues.map((cue) => cue.text)).toEqual(['we are so back', 'clip this']);
  });

  it('pairs a translated .srt by the cue times', () => {
    const srt = `1
00:00:04,000 --> 00:00:06,000
clipea esto

2
00:00:01,000 --> 00:00:03,000
ya volvimos
`;
    const result = withTranslations(spoken, srt);
    expect(result.match).toBe('timed');
    expect(result.filled).toBe(2);
    expect(result.cues[0].translation).toBe('ya volvimos');
    expect(result.cues[1].translation).toBe('clipea esto');
  });

  it('keeps the spoken text when a timed cue has no overlap', () => {
    const srt = `1
00:00:30,000 --> 00:00:32,000
nadie habla aqui
`;
    const result = withTranslations(spoken, srt);
    expect(result.match).toBe('timed');
    expect(result.filled).toBe(0);
    expect(result.cues.every((cue) => cue.translation === undefined)).toBe(true);
  });

  it('refuses a line count that does not match instead of guessing', () => {
    const result = withTranslations(spoken, 'solo una linea');
    expect(result.match).toBe('none');
    expect(result.filled).toBe(0);
    expect(result.cues).toEqual(spoken);
  });

  it('returns the spoken cues untouched with no translation', () => {
    expect(withTranslations(spoken, '   ')).toEqual({
      cues: spoken,
      match: 'none',
      filled: 0,
      total: 2,
    });
    expect(withTranslations([], 'anything').cues).toEqual([]);
  });
});

describe('languageLabel', () => {
  it('names a stored language and falls back to the raw value', () => {
    expect(languageLabel('pt-BR')).toBe('Português (Brasil)');
    expect(languageLabel('xx-XX')).toBe('xx-XX');
  });
});
