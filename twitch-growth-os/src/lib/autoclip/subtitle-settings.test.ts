import { describe, expect, it } from 'vitest';
import {
  applyWordFixes,
  formatWordFixes,
  parseWordFixes,
} from './subtitle-settings';

describe('word fixes', () => {
  it('reads one wrong word and right word per line', () => {
    const fixes = parseWordFixes('pokemon = Pokémon\n\n# comment\nrun it back => run it back\nkoby -> Kobe');
    expect(fixes).toEqual([
      { from: 'pokemon', to: 'Pokémon' },
      { from: 'run it back', to: 'run it back' },
      { from: 'koby', to: 'Kobe' },
    ]);
    expect(formatWordFixes(fixes)).toContain('koby = Kobe');
  });

  it('applies fixes as whole words and ignores case', () => {
    const fixes = [{ from: 'koby', to: 'Kobe' }, { from: 'run it back', to: 'run it back' }];
    expect(applyWordFixes('Koby said RUn it back, not kobyb.', fixes)).toBe(
      'Kobe said run it back, not kobyb.',
    );
  });
});
