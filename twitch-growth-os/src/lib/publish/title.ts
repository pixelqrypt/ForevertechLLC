/** A title reduced to letters and numbers, so two spellings of it compare equal. */
export function normalTitle(title: string): string {
  return title
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
