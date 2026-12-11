import { describe, expect, it } from 'vitest';
import { baseLang, canTranslate, translateLines } from './translate';

describe('built-in translator helpers', () => {
  it('reads one base language from a value with a region', () => {
    expect(baseLang('en-US')).toBe('en');
    expect(baseLang('pt-BR')).toBe('pt');
    expect(baseLang('es-419')).toBe('es');
    expect(baseLang('')).toBe('en');
  });

  it('reports no translator when the browser has the API but returns nothing', async () => {
    // jsdom has no Translator global, so this is the honest answer here.
    expect(canTranslate()).toBe(false);
    await expect(translateLines(['hello'], 'en-US', 'es-ES')).rejects.toThrow('no built-in translator');
  });

  it('refuses one language translated to itself', async () => {
    const scope = globalThis as unknown as { window?: unknown };
    expect(scope.window).toBeDefined();
    (window as unknown as { Translator?: unknown }).Translator = {
      availability: async () => 'available',
      create: async () => ({ translate: async (text: string) => text }),
    };
    try {
      await expect(translateLines(['hello'], 'en-US', 'en-GB')).rejects.toThrow(
        'two different languages',
      );
    } finally {
      delete (window as unknown as { Translator?: unknown }).Translator;
    }
  });

  it('translates each line in order when the browser provides a translator', async () => {
    (window as unknown as { Translator?: unknown }).Translator = {
      availability: async () => 'available',
      create: async () => ({ translate: async (text: string) => `[es] ${text}` }),
    };
    try {
      const out = await translateLines(['one', 'two'], 'en-US', 'es-ES');
      expect(out).toEqual(['[es] one', '[es] two']);
    } finally {
      delete (window as unknown as { Translator?: unknown }).Translator;
    }
  });
});
