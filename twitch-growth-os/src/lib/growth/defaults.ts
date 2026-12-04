import type { CtaKind } from '@/types/twitch-growth';

/** Site the funnel drives traffic to. */
export const SITE_ORIGIN = 'https://pixelqrypt.com';

export interface CtaTemplate {
  name: string;
  kind: CtaKind;
  path: string;
  sourceContext: string;
}

/**
 * CTA library. Paths stay at the site root on purpose: a link to a route that
 * does not exist would 404 for viewers. Edit the path per campaign once the
 * target route is confirmed.
 */
export const CTA_LIBRARY: CtaTemplate[] = [
  {
    name: 'Start creating',
    kind: 'start-creating',
    path: '/',
    sourceContext: 'Use after a live build reveal, when chat has just seen the result.',
  },
  {
    name: 'Browse the gallery',
    kind: 'browse-gallery',
    path: '/',
    sourceContext: 'Use after showing finished pieces, when viewers ask where to see more.',
  },
  {
    name: 'See the product',
    kind: 'product',
    path: '/',
    sourceContext: 'Use when a specific item is on screen and someone asks how to get it.',
  },
  {
    name: 'Custom campaign',
    kind: 'custom',
    path: '/',
    sourceContext: 'Any destination you add yourself.',
  },
];

export interface PromptTemplate {
  id: string;
  text: string;
  kind: 'engagement' | 'build' | 'shoutout' | 'reminder';
}

/** Prompts written to be answerable in chat, not generic filler. */
export const PROMPT_BANK: PromptTemplate[] = [
  { id: 'p1', kind: 'build', text: 'What is the first thing you would change on the site?' },
  { id: 'p2', kind: 'build', text: 'Gallery or creator flow first — which one do you actually use?' },
  { id: 'p3', kind: 'build', text: 'Drop one word that should set the next colour palette.' },
  { id: 'p4', kind: 'build', text: 'What made you close the page last time you visited?' },
  { id: 'p5', kind: 'engagement', text: 'Rate the last design 1–10 and say why in three words.' },
  { id: 'p6', kind: 'engagement', text: 'Guess how many revisions this took before it looked right.' },
  { id: 'p7', kind: 'engagement', text: 'Which part of the build should I show next: the generator or the checkout?' },
  { id: 'p8', kind: 'shoutout', text: 'New here? Say hi and I will name the next test build after you.' },
  { id: 'p9', kind: 'shoutout', text: 'Shout out the last person who gave feedback I actually shipped.' },
  { id: 'p10', kind: 'reminder', text: 'The link is at the top of chat — no pressure, it just helps me see what people open.' },
  { id: 'p11', kind: 'reminder', text: 'Ideas go in the build room, not just chat, so they do not get lost.' },
  { id: 'p12', kind: 'reminder', text: 'If you are here for the first time, the plan for tonight is pinned.' },
];

export const AGENDA_TEMPLATE: string[] = [
  'Warm-up + tonight’s goal',
  'Show what shipped since last stream',
  'Build the highest-voted idea live',
  'Open questions for chat',
  'Wrap-up, next stream plan, soft CTA',
];

export const STREAM_THEMES = [
  'Build with chat',
  'Design review',
  'Ship day',
  'Deep work session',
  'Community workshop',
];
