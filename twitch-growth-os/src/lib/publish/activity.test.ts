import { beforeEach, describe, expect, it } from 'vitest';
import {
  finishSend,
  markDestinations,
  patchSend,
  readSendActivity,
  SEND_ACTIVITY_KEY,
  sendDestinations,
  startSend,
} from './activity';
import type { PublishPlatform } from './types';

function begin(id: string, platforms: PublishPlatform[] = ['youtube']) {
  return startSend({
    id,
    title: `Clip ${id}`,
    fileName: `clip-${id}.mp4`,
    size: 1024,
    seconds: 6,
    destinations: platforms.map((platform) => ({ platform, state: 'waiting' as const })),
  });
}

describe('auto-send activity', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('puts a new clip first and keeps one row per clip', () => {
    begin('a');
    begin('b');
    begin('a');

    const list = readSendActivity();
    expect(list.map((row) => row.id)).toEqual(['a', 'b']);
    expect(list[0].stage).toBe('processing');
  });

  it('keeps a patch and its order', () => {
    begin('a');
    begin('b');
    patchSend('a', { stage: 'sending', progress: 0.42 });

    const list = readSendActivity();
    expect(list.map((row) => row.id)).toEqual(['a', 'b']);
    expect(list[0]).toMatchObject({ stage: 'sending', progress: 0.42 });
  });

  it('ignores a patch for a clip the card does not hold', () => {
    begin('a');
    patchSend('missing', { stage: 'sending' });
    expect(readSendActivity()).toHaveLength(1);
  });

  it('shows a destination the check refused before the send starts', () => {
    expect(
      sendDestinations(['youtube', 'instagram'], [
        { platform: 'instagram', message: 'Too long for a Reel.' },
      ]),
    ).toEqual([
      { platform: 'youtube', state: 'waiting' },
      { platform: 'instagram', state: 'failed', message: 'Too long for a Reel.' },
    ]);
  });

  it('marks the destinations a step reached', () => {
    begin('a', ['youtube', 'instagram']);
    markDestinations('a', ['instagram'], 'sending');
    expect(readSendActivity()[0].destinations).toEqual([
      { platform: 'youtube', state: 'waiting' },
      { platform: 'instagram', state: 'sending' },
    ]);
  });

  it('closes the row with each answer and counts one post as sent', () => {
    begin('a', ['youtube', 'instagram']);
    finishSend('a', [
      { platform: 'youtube', ok: true, id: 'v1', url: 'https://youtu.be/v1', message: 'Uploaded.' },
      { platform: 'instagram', ok: false, message: 'Instagram had a temporary fault (2207085).' },
    ]);

    const [row] = readSendActivity();
    expect(row.stage).toBe('done');
    expect(row.progress).toBe(1);
    expect(row.message).toBe('Instagram had a temporary fault (2207085).');
    expect(row.destinations).toEqual([
      { platform: 'youtube', state: 'done', message: 'Uploaded.' },
      { platform: 'instagram', state: 'failed', message: 'Instagram had a temporary fault (2207085).' },
    ]);
  });

  it('reads a row with no answer as failed', () => {
    begin('a');
    finishSend('a', []);
    const [row] = readSendActivity();
    expect(row.stage).toBe('failed');
    expect(row.message).toBe('No destination answered.');
  });

  it('keeps only the newest six clips', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) begin(id);
    const list = readSendActivity();
    expect(list).toHaveLength(6);
    expect(list[0].id).toBe('g');
    expect(list.some((row) => row.id === 'a')).toBe(false);
  });

  it('ignores storage that is not a list of sends', () => {
    window.localStorage.setItem(SEND_ACTIVITY_KEY, '{"nope":true}');
    expect(readSendActivity()).toEqual([]);
    window.localStorage.setItem(SEND_ACTIVITY_KEY, 'not json');
    expect(readSendActivity()).toEqual([]);
  });
});
