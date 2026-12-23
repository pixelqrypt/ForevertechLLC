import { describe, expect, it } from 'vitest';
import { parseKickContent, parseKickMessage, parseKickMessages } from './chat';

describe('Kick chat parsing', () => {
  it('turns emote tokens into names and clean text', () => {
    const parsed = parseKickContent('[emote:1153261:xqcLK] that was clean KEKW');
    expect(parsed.emotes).toContain('xqcLK');
    expect(parsed.text).toContain(':xqcLK:');
    expect(parsed.text).toContain('KEKW');
    expect(parsed.text).not.toContain('[emote:');
  });

  it('reads badges, colour and timestamps from a wire message', () => {
    const message = parseKickMessage(
      {
        id: 'm1',
        content: 'GG [emote:1:KEKW]',
        created_at: '2026-12-23T10:00:00Z',
        type: 'message',
        sender: {
          username: 'alice',
          identity: {
            color: '#ff0000',
            badges_v2: [{ name: 'Moderator' }, { name: 'Subscriber' }],
          },
        },
      },
      0,
    );
    expect(message).not.toBeNull();
    expect(message?.user).toBe('alice');
    expect(message?.isMod).toBe(true);
    expect(message?.isSub).toBe(true);
    expect(message?.color).toBe('#ff0000');
    expect(message?.at).toBe(Date.parse('2026-12-23T10:00:00Z'));
    expect(message?.emotes).toContain('KEKW');
  });

  it('keeps only messages and replies, and ignores duplicates', () => {
    const payload = {
      data: {
        messages: [
          { id: 'b', content: 'second', created_at: '2026-12-23T10:00:02Z', sender: { username: 'bob' } },
          { id: 'a', content: 'first', created_at: '2026-12-23T10:00:01Z', sender: { username: 'amy' } },
          { id: 'a', content: 'first', created_at: '2026-12-23T10:00:01Z', sender: { username: 'amy' } },
          { id: 'c', content: '', created_at: '2026-12-23T10:00:03Z', sender: { username: 'eve' } },
        ],
      },
    };
    const messages = parseKickMessages(payload, 0);
    expect(messages.map((message) => message.text)).toEqual(['first', 'second']);
    expect(messages[0].at).toBeLessThan(messages[1].at);
  });
});
