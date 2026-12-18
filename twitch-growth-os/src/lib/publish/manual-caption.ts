/**
 * Text the user typed for one clip: a title and a caption.
 *
 * The automatic title and caption come from the clip and its subtitles. A
 * manual title or caption replaces that text for the post: the clip card shows
 * it, Copy copies it, and a send uses it. It is kept per clip id in this
 * browser, so a reload keeps it. The automatic text is never changed.
 */
export const MANUAL_CAPTION_KEY = 'tgos.publish.captions.v1';
export const MANUAL_TITLE_KEY = 'tgos.publish.titles.v1';
/** Fired after a title or caption changes, so every open card shows the same words. */
export const MANUAL_CAPTION_EVENT = 'tgos:manual-caption';

interface ManualTextRow {
  text: string;
  updatedAt: number;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readAll(key: string): Record<string, ManualTextRow> {
  const store = storage();
  if (!store) return {};
  try {
    const raw = store.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ManualTextRow> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!id || !value || typeof value !== 'object') continue;
      const row = value as Partial<ManualTextRow>;
      if (typeof row.text !== 'string' || !row.text.trim()) continue;
      out[id] = {
        text: row.text,
        updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(key: string, all: Record<string, ManualTextRow>): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(all));
  } catch {
    // Private mode or a full quota: the text works for this session only.
  }
}

function announce(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(MANUAL_CAPTION_EVENT));
}

function readOne(key: string, id: string): string {
  if (!id) return '';
  return readAll(key)[id]?.text ?? '';
}

/**
 * Saves one manual text row. Blank text removes it, so the clip goes back to
 * its automatic text.
 */
function saveOne(key: string, id: string, text: string): string {
  if (!id) return '';
  const value = text.replace(/\r\n/g, '\n').trim();
  const all = readAll(key);
  if (!value) {
    if (all[id]) {
      delete all[id];
      writeAll(key, all);
      announce();
    }
    return '';
  }
  all[id] = { text: value, updatedAt: Date.now() };
  writeAll(key, all);
  announce();
  return value;
}

/** The caption typed for this clip, or '' when the auto text is in use. */
export function readManualCaption(id: string): string {
  return readOne(MANUAL_CAPTION_KEY, id);
}

/**
 * Saves the caption typed for one clip. Blank text removes it, so the clip
 * goes back to its automatic caption.
 */
export function saveManualCaption(id: string, text: string): string {
  return saveOne(MANUAL_CAPTION_KEY, id, text);
}

/** Drops the manual caption; the clip uses its automatic caption again. */
export function clearManualCaption(id: string): void {
  saveManualCaption(id, '');
}

/** The title typed for this clip, or '' when the auto title is in use. */
export function readManualTitle(id: string): string {
  return readOne(MANUAL_TITLE_KEY, id);
}

/**
 * Saves the title typed for one clip. Line breaks become spaces because a
 * title is one line. Blank text removes it, so the clip goes back to its
 * automatic title.
 */
export function saveManualTitle(id: string, text: string): string {
  return saveOne(MANUAL_TITLE_KEY, id, text.replace(/\s+/g, ' '));
}

/** Drops the manual title; the clip uses its automatic title again. */
export function clearManualTitle(id: string): void {
  saveManualTitle(id, '');
}
