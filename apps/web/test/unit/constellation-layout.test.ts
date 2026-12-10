import { describe, expect, it } from 'vitest';
import {
  MAX_STARS,
  VIEWBOX,
  chainLinks,
  layoutZones,
  parsePolygon,
  pointInPolygon,
  seededRandom,
  starCount,
  totalCapacity,
} from '@/components/venue/constellation-layout';

describe('starCount (proportional, capped at 120)', () => {
  it('gives the biggest zone the maximum and others a proportional share', () => {
    expect(starCount(400, 400)).toBe(MAX_STARS);
    expect(starCount(200, 400)).toBe(60);
    expect(starCount(100, 400)).toBe(30);
  });

  it('never exceeds 120, even for a capacity larger than the stated maximum', () => {
    expect(starCount(5000, 400)).toBe(MAX_STARS);
    expect(starCount(1_000_000, 1_000_000)).toBe(MAX_STARS);
  });

  it('keeps tiny zones visible and gives an empty zone a single star', () => {
    expect(starCount(1, 1000)).toBe(3);
    expect(starCount(0, 1000)).toBe(1);
    expect(starCount(-4, 1000)).toBe(1);
    expect(starCount(Number.NaN, 1000)).toBe(1);
  });
});

describe('seededRandom', () => {
  it('repeats for the same seed and differs between seeds', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    const c = seededRandom(43);
    expect([c(), c(), c()]).not.toEqual(first);
    for (const n of first) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });
});

describe('layoutZones (automatic layout, no path)', () => {
  const zones = [
    { id: 'z1', name: 'Front rows', capacity: 120 },
    { id: 'z2', name: 'Middle', capacity: 240 },
    { id: 'z3', name: 'Balcony', capacity: 60 },
  ];

  it('is deterministic so server and client markup match', () => {
    expect(JSON.stringify(layoutZones(zones))).toBe(JSON.stringify(layoutZones(zones)));
  });

  it('returns nothing for no zones', () => {
    expect(layoutZones([])).toEqual([]);
  });

  it('draws stars in proportion to capacity and never above the cap', () => {
    const [front, middle, balcony] = layoutZones(zones);
    expect(middle?.stars).toHaveLength(MAX_STARS);
    expect(front?.stars).toHaveLength(60);
    expect(balcony?.stars).toHaveLength(30);
    for (const zone of layoutZones([{ id: 'big', name: 'Big', capacity: 99999 }])) {
      expect(zone.stars.length).toBeLessThanOrEqual(MAX_STARS);
    }
  });

  it('keeps every star inside the drawing area for 1 to 12 zones', () => {
    for (let n = 1; n <= 12; n += 1) {
      const input = Array.from({ length: n }, (_, i) => ({ id: `z${i}`, name: `Zone ${i}`, capacity: 50 + i * 30 }));
      for (const zone of layoutZones(input)) {
        for (const star of zone.stars) {
          expect(star.x).toBeGreaterThanOrEqual(0);
          expect(star.x).toBeLessThanOrEqual(VIEWBOX.width);
          expect(star.y).toBeGreaterThanOrEqual(0);
          expect(star.y).toBeLessThanOrEqual(VIEWBOX.height);
        }
        expect(zone.labelAt.y).toBeLessThanOrEqual(VIEWBOX.height);
      }
    }
  });

  it('joins each cluster with one connected chain and has no outline', () => {
    for (const zone of layoutZones(zones)) {
      expect(zone.links).toHaveLength(zone.stars.length - 1);
      expect(zone.outline).toBeNull();
    }
  });

  it('copes with bad capacities', () => {
    const [zone] = layoutZones([{ id: 'bad', name: 'Bad', capacity: Number.NaN }]);
    expect(zone?.capacity).toBe(0);
    expect(zone?.stars).toHaveLength(1);
  });

  it('adds up capacity ignoring invalid values', () => {
    expect(totalCapacity([{ capacity: 100 }, { capacity: 50.9 }, { capacity: -3 }, { capacity: Number.NaN }])).toBe(150);
  });
});

describe('chainLinks', () => {
  it('walks nearest neighbours from the first star', () => {
    const line = [0, 10, 20, 30, 40].map((x) => ({ x, y: 0 }));
    expect(chainLinks(line)).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
    expect(chainLinks([{ x: 1, y: 1 }])).toEqual([]);
    expect(chainLinks([])).toEqual([]);
  });
});

describe('parsePolygon (optional zone path)', () => {
  it('reads absolute M, L, H, V, Z paths', () => {
    expect(parsePolygon('M10 10 L100 10 L100 100 Z')).toEqual([
      { x: 10, y: 10 },
      { x: 100, y: 10 },
      { x: 100, y: 100 },
    ]);
    expect(parsePolygon('M10 10 H100 V100 H10 Z')).toEqual([
      { x: 10, y: 10 },
      { x: 100, y: 10 },
      { x: 100, y: 100 },
      { x: 10, y: 100 },
    ]);
    expect(parsePolygon('M10,10 L100,10 L100,100 L10,100')).toHaveLength(4);
  });

  it.each([
    ['relative commands', 'm10 10 l90 0 l0 90 z'],
    ['curves', 'M10 10 C20 20 30 30 40 40 L50 50 Z'],
    ['arcs', 'M10 10 A5 5 0 0 1 20 20 Z'],
    ['markup smuggled in', 'M10 10 L100 10 L100 100 Z<script>alert(1)</script>'],
    ['a stray letter', 'M10 10 L100 10 L100 100 Q'],
    ['too few points', 'M10 10 L20 20 Z'],
    ['outside the drawing area', 'M10 10 L9999 10 L100 100 Z'],
    ['an odd number of coordinates', 'M10 10 L100 Z'],
    ['empty', ''],
    ['too long', `M10 10 ${'L20 20 '.repeat(400)}Z`],
  ])('returns null for %s', (_name, path) => {
    expect(parsePolygon(path)).toBeNull();
  });

  it('detects points inside and outside', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: -1, y: 5 }, square)).toBe(false);
  });
});

describe('layoutZones with paths', () => {
  const square = (x: number, y: number, size: number) => `M${x} ${y} H${x + size} V${y + size} H${x} Z`;

  it('places stars inside each polygon and rebuilds the outline from numbers only', () => {
    const [a, b] = layoutZones([
      { id: 'a', name: 'A', capacity: 100, path: square(20, 20, 100) },
      { id: 'b', name: 'B', capacity: 100, path: square(300, 100, 100) },
    ]);
    expect(a?.outline).toBe('M20 20 L120 20 L120 120 L20 120 Z');
    for (const star of a?.stars ?? []) {
      expect(star.x).toBeGreaterThanOrEqual(20);
      expect(star.x).toBeLessThanOrEqual(120);
      expect(star.y).toBeGreaterThanOrEqual(20);
      expect(star.y).toBeLessThanOrEqual(120);
    }
    expect(b?.stars).toHaveLength(MAX_STARS);
  });

  it('falls back to the automatic layout for ALL zones if any path is unusable', () => {
    const layout = layoutZones([
      { id: 'a', name: 'A', capacity: 100, path: square(20, 20, 100) },
      { id: 'b', name: 'B', capacity: 100, path: 'M0 0 C1 1 2 2 3 3 Z' },
      { id: 'c', name: 'C', capacity: 100 },
    ]);
    expect(layout.every((zone) => zone.outline === null)).toBe(true);
  });
});
