/**
 * One-click meme lines for a clip.
 *
 * These are written for this app, not lifted from a template site: short
 * top/bottom pairs a streamer can drop on a moment and change afterwards. The
 * render only ever draws what is in the two fields, so a preset is a starting
 * point, never hidden text.
 */

export interface MemePreset {
  id: string;
  /** Button label. */
  label: string;
  top: string;
  bottom: string;
}

export const MEME_PRESETS: MemePreset[] = [
  { id: 'gg', label: 'GG', top: 'THE CLIP FINALLY LANDS', bottom: 'GG' },
  { id: 'nobody', label: 'Nobody saw', top: 'I DID NOT SEE THAT', bottom: 'NEITHER DID THEY' },
  { id: 'plan', label: 'The plan', top: 'POV: THE PLAN WORKED', bottom: 'IT DID NOT' },
  { id: 'onemore', label: 'One more', top: 'ONE MORE GAME', bottom: 'FIVE HOURS LATER' },
  { id: 'chat', label: 'Chat', top: 'CHAT IS TYPING', bottom: 'NOBODY KNOWS WHY' },
  { id: 'skill', label: 'Skill', top: 'THAT WAS NOT LAG', bottom: 'IT WAS SKILL' },
  { id: 'best', label: 'Personal best', top: 'NEW PERSONAL BEST', bottom: 'STILL LOST' },
  { id: 'process', label: 'Process', top: 'TRUST THE PROCESS', bottom: 'THE PROCESS LEFT' },
  { id: 'send', label: 'Full send', top: 'FULL SEND', bottom: 'ZERO REGRETS' },
  { id: 'back', label: 'So back', top: 'IT IS SO OVER', bottom: 'WE ARE SO BACK' },
  { id: 'watch', label: 'Watch this', top: 'WATCH THIS', bottom: 'INSTANT REGRET' },
  { id: 'clutch', label: 'Clutch', top: 'ONE HP LEFT', bottom: 'AND STILL STANDING' },
];

export function memePreset(id: string): MemePreset | null {
  return MEME_PRESETS.find((preset) => preset.id === id) ?? null;
}
