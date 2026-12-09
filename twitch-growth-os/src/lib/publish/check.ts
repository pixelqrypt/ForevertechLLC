/**
 * Wording checks for the text that goes out with a clip.
 *
 * YouTube treats a new channel's words as a spam signal: a shouted title, bait
 * phrases, a link, or a pile of hashtags. These rules read the text only. They
 * cannot hear the music, see the video, or know who recorded the stream, so the
 * panel that shows them says that plainly.
 */
import type { ClipMetadata } from './types';

export type IssueField = 'title' | 'description' | 'tags';

export interface PostIssue {
  field: IssueField;
  /** What is wrong, in one sentence. */
  message: string;
  /** The smallest change that removes it. */
  hint: string;
}

/** Phrases YouTube's spam and misleading-metadata rules point at. */
const BAIT: Array<{ phrase: string; why: string }> = [
  { phrase: 'sub4sub', why: 'it asks for fake engagement' },
  { phrase: 'sub 4 sub', why: 'it asks for fake engagement' },
  { phrase: 'free vbucks', why: 'it looks like a scam' },
  { phrase: 'free robux', why: 'it looks like a scam' },
  { phrase: 'free money', why: 'it looks like a scam' },
  { phrase: 'giveaway', why: 'it needs rules and terms that are not in the text' },
  { phrase: 'give away', why: 'it needs rules and terms that are not in the text' },
  { phrase: 'clickbait', why: 'the word itself marks the post as bait' },
  { phrase: "you won't believe", why: 'it promises a reaction, not the clip' },
  { phrase: 'gone wrong', why: 'it is a shock phrase' },
  { phrase: 'drama alert', why: 'it is a shock phrase' },
  { phrase: 'leaked', why: 'it says the clip is not yours to post' },
  { phrase: 'hack', why: 'it reads as a cheat or a breach' },
  { phrase: 'cheat engine', why: 'it reads as a cheat' },
  { phrase: 'no copyright', why: 'it cannot make someone else\'s audio yours' },
  { phrase: 'not mine', why: 'it admits the clip belongs to someone else' },
];

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/i;
const HASHTAG_RE = /(^|\s)#[\p{L}\p{N}_]+/gu;
const EMOJI_RE = /\p{Extended_Pictographic}/gu;

function letters(text: string): string[] {
  return text.match(/\p{L}/gu) ?? [];
}

/** True for a title that is mostly capitals, which YouTube reads as shouting. */
export function isShouty(title: string): boolean {
  const list = letters(title);
  if (list.length < 8) return false;
  const upper = list.filter((char) => char === char.toUpperCase() && char !== char.toLowerCase());
  return upper.length / list.length >= 0.8;
}

export function hashtagCount(text: string): number {
  return (text.match(HASHTAG_RE) ?? []).length;
}

export function emojiCount(text: string): number {
  return (text.match(EMOJI_RE) ?? []).length;
}

/** Every text problem the app can see, in the order a person would fix them. */
export function postIssues(metadata: ClipMetadata): PostIssue[] {
  const issues: PostIssue[] = [];
  const title = metadata.title.trim();
  const text = metadata.description.trim();
  const whole = `${title}\n${text}`.toLowerCase();

  if (!title) {
    issues.push({
      field: 'title',
      message: 'The clip has no title, so YouTube will refuse the upload.',
      hint: 'Type a few words from the clip.',
    });
  } else if (isShouty(title)) {
    issues.push({
      field: 'title',
      message: 'The title is in capitals. YouTube reads that as shouting.',
      hint: 'Use normal case, for example: chat lost it — pixelqrypt',
    });
  }

  if (/[!?]{3,}/.test(title)) {
    issues.push({
      field: 'title',
      message: 'The title has a run of three or more marks (! or ?).',
      hint: 'Keep one mark at most.',
    });
  }

  if (emojiCount(title) > 2) {
    issues.push({
      field: 'title',
      message: 'The title has more than two emoji.',
      hint: 'Keep two at most.',
    });
  }

  if (text.length < 40) {
    issues.push({
      field: 'description',
      message: 'The text under the clip is too short to say what it is.',
      hint: 'Add one line: where the clip comes from.',
    });
  }

  const bait = BAIT.filter((item) => whole.includes(item.phrase));
  for (const item of bait) {
    issues.push({
      field: 'description',
      message: `The text says “${item.phrase}”, and ${item.why}.`,
      hint: 'Remove those words.',
    });
  }

  if (URL_RE.test(text)) {
    issues.push({
      field: 'description',
      message: 'The text holds a link. A link on a new channel is a common spam flag.',
      hint: 'Leave the link out until the channel is older.',
    });
  }

  if (hashtagCount(text) > 3) {
    issues.push({
      field: 'description',
      message: `The text has ${hashtagCount(text)} hashtags. YouTube reads a pile of them as spam.`,
      hint: 'Keep three at most.',
    });
  }

  if (metadata.tags.length > 10) {
    issues.push({
      field: 'tags',
      message: `There are ${metadata.tags.length} tags.`,
      hint: 'Keep ten at most, and use words from the clip.',
    });
  }

  return issues;
}

function cleanTitle(title: string): string {
  const flat = title.replace(/\s+/g, ' ').trim();
  if (!flat) return 'Untitled clip';
  const oneMark = flat.replace(/([!?])\1+/g, '$1');
  if (!isShouty(oneMark)) return oneMark;
  // Sentence case: "CHAT LOST IT" reads as a normal line again.
  const lowered = oneMark.toLocaleLowerCase();
  return lowered.charAt(0).toLocaleUpperCase() + lowered.slice(1);
}

function cleanText(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, index, all) => line.length > 0 || (index > 0 && index < all.length - 1));
  let kept = 0;
  const capped = lines
    .join('\n')
    .replace(HASHTAG_RE, (match) => {
      kept += 1;
      return kept <= 3 ? match : '';
    })
    .replace(/[ \t]{2,}/g, ' ');
  return capped.trim();
}

function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/^#/, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    if (!tag || seen.has(tag)) continue;
    if (BAIT.some((item) => tag.includes(item.phrase))) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}

/**
 * The text that will actually be posted: no shouted title, no run of marks, no
 * more than three hashtags, no bait tags. Words inside the text are left alone
 * and only reported, because removing a person's words silently is worse than
 * telling them.
 */
export function tidyMetadata(metadata: ClipMetadata): ClipMetadata {
  return {
    ...metadata,
    title: cleanTitle(metadata.title),
    description: cleanText(metadata.description),
    tags: cleanTags(metadata.tags),
  };
}
