/**
 * Asset slot registry. Art is uploaded by an admin into a slot; code reads SLOTS, never file paths.
 * Every slot has a fallback of the same aspect ratio, so an empty slot causes no layout shift.
 */
export type SlotType = 'image' | 'video';
export type SlotFallback = 'gradient' | 'frame' | 'beam' | 'texture' | 'icon' | 'none';
export interface SlotDef {
  label: string;
  type: SlotType;
  maxBytes: number;
  priority: 'P1' | 'P2' | 'P3';
  /** CSS aspect-ratio of the box the asset (or its fallback) occupies. */
  aspect: string;
  fallback: SlotFallback;
}

const MB = 1024 * 1024;
const img = (label: string, priority: SlotDef['priority'], aspect = '16 / 9', fallback: SlotFallback = 'frame', mb = 8): SlotDef => ({ label, type: 'image', maxBytes: mb * MB, priority, aspect, fallback });
const vid = (label: string, priority: SlotDef['priority'], mb: number, aspect = '16 / 9', fallback: SlotFallback = 'gradient'): SlotDef => ({ label, type: 'video', maxBytes: mb * MB, priority, aspect, fallback });

export const SLOTS = {
  B1: img('Hero poster (16:9)', 'P1', '16 / 9', 'gradient'),
  'B1-mobile': img('Hero poster, phone (9:16)', 'P1', '9 / 16', 'gradient'),
  'B1-light': img('Hero poster, light theme', 'P2', '16 / 9', 'gradient'),
  B1d: img('Hero poster, daytime', 'P3', '16 / 9', 'gradient'),
  B2: vid('Hero loop video', 'P1', 3),
  'B3-cone': img('Spotlight, single cone', 'P2', '1 / 1', 'beam'),
  'B3-fan': img('Spotlight, X-fan', 'P2', '1 / 1', 'beam'),
  B4: vid('Sweeping beams loop', 'P2', 1, '16 / 9', 'beam'),
  B5: vid('Dust motes loop', 'P2', 1, '16 / 9', 'none'),
  B6: img('Film grain tile', 'P3', '1 / 1', 'none'),
  B7: img('Gold foil texture', 'P1', '1 / 1', 'texture'),
  B8: img('Velvet texture', 'P2', '1 / 1', 'texture'),
  C1: img('Closed curtains (16:9)', 'P1', '16 / 9', 'gradient'),
  'C1-mobile': img('Closed curtains, phone', 'P2', '9 / 16', 'gradient'),
  'C1-light': img('Closed curtains, light theme', 'P2', '16 / 9', 'gradient'),
  C2: vid('Curtains opening (16:9)', 'P2', 1.5),
  'C2-mobile': vid('Curtains opening, phone', 'P2', 1.5, '9 / 16'),
  C3: vid('Light-leak transition', 'P2', 1),
  D1: img('Foyer doors', 'P2'),
  D2: img('The aisle', 'P2'),
  D3: img('Centre stage', 'P2'),
  D4: img('View from stage', 'P2'),
  'D5-walk': vid('Three linking clips joined into one', 'P2', 15),
  E2: img('Stage spotlight decoration', 'P3', '1 / 1', 'beam'),
  'E4-gold': img('Gold wax seal (top view)', 'P2', '1 / 1', 'icon'),
  'E4-crimson': img('Cracked crimson seal', 'P2', '1 / 1', 'icon'),
  E5: img('Category icons, the whole 3x2 grid', 'P2', '3 / 2', 'icon'),
  E6: img('Floating shards', 'P3', '16 / 9', 'none'),
  E7: img('Mirror ball', 'P3', '1 / 1', 'icon'),
  F1: img('Lighting console panel', 'P2'),
  'F2-off': img('Stage lamp off', 'P1', '1 / 1', 'icon'),
  'F2-on': img('Stage lamp on', 'P1', '1 / 1', 'icon'),
  'F3-discover': img('How it works: discover', 'P2', '4 / 3'),
  'F3-hold': img('How it works: hold a slot', 'P2', '4 / 3'),
  'F3-approval': img('How it works: approval', 'P2', '4 / 3'),
  'F3-pay': img('How it works: pay', 'P2', '4 / 3'),
  'F3-ticket': img('How it works: QR ticket', 'P2', '4 / 3'),
  G1: vid('Envelope and ticket reveal', 'P2', 3),
  G2: vid('Gold confetti', 'P2', 1.5, '16 / 9', 'none'),
  G3: vid('Foil shimmer', 'P2', 1, '16 / 9', 'none'),
  H1: img('Approval card back', 'P2', '4 / 5'),
  H2a: vid('Approve stamp clip', 'P2', 1, '1 / 1', 'none'),
  H2b: vid('Reject stamp clip', 'P2', 1, '1 / 1', 'none'),
  I1: vid('Aurora login loop', 'P1', 3),
  I2: img('Admin background', 'P2', '16 / 9', 'gradient'),
  J1: img('Ghost light stage (404)', 'P1'),
  'J1-light': img('Ghost light, light theme', 'P3'),
  'J1-flicker': vid('Ghost light flicker clip', 'P2', 2),
  J2: img('Generic empty state', 'P2', '4 / 3'),
  J3: img('Error state (blown fuse)', 'P2', '4 / 3'),
  J4: img('Session expired', 'P2', '4 / 3'),
  'J5-generic': img('Venue placeholder: other', 'P1'),
  'J5-auditorium': img('Venue placeholder: auditorium', 'P1'),
  'J5-seminar': img('Venue placeholder: seminar hall', 'P1'),
  'J5-sports': img('Venue placeholder: sports hall', 'P1'),
  'J5-board': img('Venue placeholder: board room', 'P1'),
  'J5-lab': img('Venue placeholder: computer lab', 'P1'),
  'J5-grounds': img('Venue placeholder: open grounds', 'P1'),
  J6: img('No bookings yet', 'P2', '4 / 3'),
  J7: img('Approver inbox clear', 'P2', '4 / 3'),
  K1: img('Social share image (1200x630)', 'P1', '1200 / 630', 'gradient'),
  K2: img('App icon (square)', 'P1', '1 / 1', 'icon'),
  K3: img('Email header banner', 'P2', '3 / 1', 'gradient'),
  K4: img('Footer campus silhouette', 'P3', '6 / 1', 'none'),
  K5: img('360 panorama placeholder (2:1)', 'P3', '2 / 1', 'frame', 15),
} as const satisfies Record<string, SlotDef>;

export type SlotId = keyof typeof SLOTS;
export const SLOT_IDS = Object.keys(SLOTS) as SlotId[];
export const isSlotId = (s: string): s is SlotId => Object.hasOwn(SLOTS, s);

export const ACCEPTED_MIME: Record<SlotType, readonly string[]> = {
  image: ['image/webp', 'image/avif', 'image/png', 'image/jpeg'],
  video: ['video/mp4', 'video/webm'],
};
