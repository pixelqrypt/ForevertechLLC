import { describe, expect, it } from 'vitest';
import { parsePrivmsg, parseTags } from './chat';

const LINE =
  '@badge-info=subscriber/24;badges=moderator/1,subscriber/24;color=#1E90FF;display-name=SomeMod;' +
  'emotes=25:0-4/425618:6-10;mod=1;subscriber=1;user-id=42 ' +
  ':somemod!somemod@somemod.tmi.twitch.tv PRIVMSG #channel :Kappa Keepo hello chat';

describe('parseTags', () => {
  it('parses key/value tags and the remaining line', () => {
    const { tags, rest } = parseTags('@mod=1;color=#fff :nick!nick@nick PRIVMSG #c :hi');
    expect(tags.mod).toBe('1');
    expect(tags.color).toBe('#fff');
    expect(rest).toBe(':nick!nick@nick PRIVMSG #c :hi');
  });

  it('returns the line untouched when there are no tags', () => {
    const { tags, rest } = parseTags(':nick!nick@nick PRIVMSG #c :hi');
    expect(tags).toEqual({});
    expect(rest).toBe(':nick!nick@nick PRIVMSG #c :hi');
  });
});

describe('parsePrivmsg', () => {
  it('reads the author, text, badges and exact emote names', () => {
    const message = parsePrivmsg(LINE);
    expect(message).not.toBeNull();
    expect(message?.user).toBe('SomeMod');
    expect(message?.text).toBe('Kappa Keepo hello chat');
    expect(message?.emotes).toEqual(['Kappa', 'Keepo']);
    expect(message?.isMod).toBe(true);
    expect(message?.isSub).toBe(true);
    expect(message?.color).toBe('#1E90FF');
  });

  it('keeps the message body when it contains colons', () => {
    const message = parsePrivmsg(':nick!nick@nick PRIVMSG #c :note: this is 1:30 long');
    expect(message?.text).toBe('note: this is 1:30 long');
  });

  it('ignores non-chat lines', () => {
    expect(parsePrivmsg(':tmi.twitch.tv 001 justinfan1 :Welcome, GLHF!')).toBeNull();
    expect(parsePrivmsg('PING :tmi.twitch.tv')).toBeNull();
  });
});
