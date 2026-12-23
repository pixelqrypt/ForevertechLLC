import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/types/twitch-growth';
import { analyzeChat, formatOffset, twitchTimeParam } from './analyze';
import { parseChatLog } from './chatLog';
import { scoreText } from './sentiment';

function message(offsetMs: number, user: string, text: string): ChatMessage {
  return {
    id: `${user}-${offsetMs}`,
    at: offsetMs,
    offsetMs,
    user,
    text,
    emotes: [],
    isMod: false,
    isSub: false,
    color: null,
  };
}

/** One message every 5s for two minutes, then a 12-message burst. */
function chatWithSpike(): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (let offset = 0; offset < 120_000; offset += 5_000) {
    messages.push(message(offset, `steady${offset}`, 'hello stream'));
  }
  for (let index = 0; index < 12; index += 1) {
    messages.push(message(125_000 + index * 200, `burst${index}`, 'KEKW that was insane LUL'));
  }
  return messages;
}

describe('analyzeChat', () => {
  it('returns no moments for a flat chat', () => {
    const flat = Array.from({ length: 40 }, (_, index) =>
      message(index * 5_000, `user${index % 6}`, 'nice'),
    );
    const report = analyzeChat(flat, { bucketMs: 5_000, clipSeconds: 30, zThreshold: 2.5 });
    expect(report.moments).toHaveLength(0);
    expect(report.messageCount).toBe(40);
    expect(report.uniqueChatters).toBe(6);
  });

  it('detects a burst against a steady baseline', () => {
    const report = analyzeChat(chatWithSpike(), {
      bucketMs: 5_000,
      clipSeconds: 30,
      zThreshold: 2.5,
      minGapMs: 30_000,
    });
    expect(report.moments.length).toBeGreaterThan(0);

    const moment = report.moments[0];
    expect(moment.peakMs).toBeGreaterThan(110_000);
    expect(moment.messages).toBeGreaterThan(10);
    expect(moment.uniqueChatters).toBeGreaterThan(5);
    expect(moment.score).toBeGreaterThan(0);
    expect(moment.score).toBeLessThanOrEqual(1);
    expect(moment.reasons[0]).toMatch(/chat rate/);
    expect(moment.dimensions.hype).toBeGreaterThan(0);
    expect(Object.values(moment.dimensions).every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(Object.values(report.dimensions).every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(report.stateCounts).toHaveProperty('hyped');
    expect(report.dominantState).toBeTruthy();
    expect(moment.quantumScore).toBeGreaterThanOrEqual(0);
    expect(moment.quantumScore).toBeLessThanOrEqual(1);
    expect(report.quantum.variables).toBe(report.moments.length);
    expect(report.quantum.selectedIds.length).toBeLessThanOrEqual(report.moments.length);
  });

  it('scores each moment within the session window', () => {
    const report = analyzeChat(chatWithSpike(), { bucketMs: 5_000, clipSeconds: 45 });
    for (const moment of report.moments) {
      expect(moment.startMs).toBeGreaterThanOrEqual(0);
      expect(moment.endMs - moment.startMs).toBeLessThanOrEqual(45_000);
      expect(moment.trendScore).toBeGreaterThanOrEqual(0);
      expect(moment.trendScore).toBeLessThanOrEqual(100);
    }
  });

  it('returns an empty report for no chat', () => {
    const report = analyzeChat([]);
    expect(report.moments).toHaveLength(0);
    expect(report.messageCount).toBe(0);
    expect(report.buckets).toHaveLength(3);
  });
});

describe('sentiment', () => {
  it('scores positive, negative and neutral text', () => {
    expect(scoreText('this is amazing, love it').score).toBeGreaterThan(0);
    expect(scoreText('this is broken and awful').score).toBeLessThan(0);
    expect(scoreText('the stream is at 8pm').score).toBe(0);
    expect(scoreText('not good at all').score).toBeLessThan(0);
  });
});

describe('chat log import', () => {
  it('parses timestamped lines and bases offsets at zero', () => {
    const parsed = parseChatLog('[10:00:05] alice: first\n[10:00:20] bob: second');
    expect(parsed.messages).toHaveLength(2);
    expect(parsed.messages[0].offsetMs).toBe(0);
    expect(parsed.messages[1].offsetMs).toBe(15_000);
    expect(parsed.estimatedTiming).toBe(false);
  });

  it('flags logs without timestamps instead of inventing real times', () => {
    const parsed = parseChatLog('alice: first\nbob: second\nnot a chat line');
    expect(parsed.messages).toHaveLength(2);
    expect(parsed.estimatedTiming).toBe(true);
    expect(parsed.skipped).toBe(1);
  });
});

describe('time formatting', () => {
  it('formats offsets and Twitch VOD parameters', () => {
    expect(formatOffset(0)).toBe('0:00');
    expect(formatOffset(65_000)).toBe('1:05');
    expect(formatOffset(3_725_000)).toBe('1:02:05');
    expect(twitchTimeParam(65_000)).toBe('1m5s');
    expect(twitchTimeParam(3_725_000)).toBe('1h2m5s');
  });
});
