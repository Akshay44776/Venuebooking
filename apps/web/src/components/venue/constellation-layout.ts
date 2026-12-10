/**
 * Layout for VenueConstellation (S14). Pure and deterministic: the same zones always give the same
 * stars, so server-rendered and client-rendered markup match (no Math.random anywhere).
 *
 * Admins enter only a zone name and a capacity, so zones are laid out in a grid automatically. A zone
 * may carry an optional SVG `path`; it is used ONLY when every zone has a simple absolute polygon
 * (M, L, H, V, Z with uppercase commands) inside the drawing area. Anything else is ignored, and the
 * path text is never put on the page: the outline is rebuilt from the parsed numbers.
 */
export const VIEWBOX = { width: 640, height: 360 } as const;
export const MAX_STARS = 120;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MAX_PATH_LENGTH = 2000;

export interface ZoneInput {
  id?: string;
  name: string;
  capacity: number;
  path?: string | undefined;
}

export interface Point {
  x: number;
  y: number;
}

export interface Star extends Point {
  r: number;
}

export interface ZoneLayout {
  id: string;
  name: string;
  capacity: number;
  center: Point;
  /** Where the label sits (below the cluster). */
  labelAt: Point;
  stars: Star[];
  /** Pairs of star indexes joined when the zone is highlighted. */
  links: [number, number][];
  /** Rebuilt polygon outline, or null when the zone is laid out automatically. */
  outline: string | null;
}

/**
 * Stars are proportional to capacity relative to the biggest zone, never more than MAX_STARS.
 * A zone with capacity but a tiny share still gets 3 stars so it stays visible; capacity 0 gets 1.
 */
export function starCount(capacity: number, maxCapacity: number): number {
  if (!(capacity > 0)) return 1;
  const max = Math.max(maxCapacity, capacity);
  return Math.min(MAX_STARS, Math.max(3, Math.round((capacity / max) * MAX_STARS)));
}

export function totalCapacity(zones: readonly { capacity: number }[]): number {
  return zones.reduce((sum, zone) => sum + cleanCapacity(zone.capacity), 0);
}

const cleanCapacity = (value: number): number => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Small seeded PRNG (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dist2 = (a: Point, b: Point): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Joins each star to its nearest unvisited neighbour, giving one connected line through the cluster. */
export function chainLinks(stars: readonly Point[]): [number, number][] {
  const n = stars.length;
  if (n < 2) return [];
  const visited = new Array<boolean>(n).fill(false);
  const links: [number, number][] = [];
  let current = 0;
  visited[0] = true;
  for (let step = 1; step < n; step += 1) {
    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    const from = stars[current] as Point;
    for (let j = 0; j < n; j += 1) {
      if (visited[j]) continue;
      const d = dist2(from, stars[j] as Point);
      if (d < bestDistance) {
        bestDistance = d;
        best = j;
      }
    }
    if (best < 0) break;
    links.push([current, best]);
    visited[best] = true;
    current = best;
  }
  return links;
}

const TOKEN = /([MLHVZ])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;

/** Parses "M x y L x y ... Z" style paths (absolute, uppercase only). Anything else returns null. */
export function parsePolygon(path: string): Point[] | null {
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return null;
  // After removing every token, only separators may remain (rejects lowercase/relative commands, arcs, curves).
  if (path.replace(TOKEN, '').replace(/[\s,]/g, '').length > 0) return null;

  const points: Point[] = [];
  let command = '';
  let numbers: number[] = [];
  let current: Point = { x: 0, y: 0 };
  let started = false;

  const flush = (): boolean => {
    if (command === 'M' || command === 'L') {
      if (numbers.length === 0 || numbers.length % 2 !== 0) return false;
      for (let i = 0; i < numbers.length; i += 2) {
        current = { x: numbers[i] as number, y: numbers[i + 1] as number };
        points.push(current);
      }
    } else if (command === 'H') {
      if (!started || numbers.length === 0) return false;
      for (const x of numbers) {
        current = { x, y: current.y };
        points.push(current);
      }
    } else if (command === 'V') {
      if (!started || numbers.length === 0) return false;
      for (const y of numbers) {
        current = { x: current.x, y };
        points.push(current);
      }
    } else if (command === 'Z') {
      if (numbers.length > 0) return false;
    } else if (numbers.length > 0) {
      return false;
    }
    if (command === 'M' || command === 'L') started = true;
    numbers = [];
    return true;
  };

  for (const match of path.matchAll(TOKEN)) {
    if (match[1]) {
      if (!flush()) return null;
      command = match[1];
      if (command === 'Z') {
        if (!flush()) return null;
      }
    } else if (match[2] !== undefined) {
      const value = Number(match[2]);
      if (!Number.isFinite(value)) return null;
      numbers.push(value);
    }
  }
  if (!flush()) return null;

  if (points.length < 3) return null;
  const inside = points.every((p) => p.x >= 0 && p.x <= VIEWBOX.width && p.y >= 0 && p.y <= VIEWBOX.height);
  return inside ? points : null;
}

export function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i] as Point;
    const b = polygon[j] as Point;
    const crosses = a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function clusterAround(center: Point, radius: number, count: number, random: () => number): Star[] {
  const stars: Star[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = i * GOLDEN_ANGLE + random() * 0.5;
    const spread = Math.min(radius, radius * Math.sqrt((i + 0.5) / count) + (random() - 0.5) * radius * 0.12);
    stars.push({
      x: round2(center.x + Math.cos(angle) * spread),
      y: round2(center.y + Math.sin(angle) * spread),
      r: round2(1.1 + random() * 1.4),
    });
  }
  return stars;
}

function clusterInPolygon(polygon: readonly Point[], count: number, random: () => number): Star[] {
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const stars: Star[] = [];
  let tries = 0;
  while (stars.length < count && tries < count * 40) {
    tries += 1;
    const candidate = { x: minX + random() * (maxX - minX), y: minY + random() * (maxY - minY) };
    if (pointInPolygon(candidate, polygon)) {
      stars.push({ x: round2(candidate.x), y: round2(candidate.y), r: round2(1.1 + random() * 1.4) });
    }
  }
  // A very thin polygon can starve the sampler: fill the rest at the centre so the count stays exact.
  const centre = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  while (stars.length < count) stars.push({ x: round2(centre.x + (random() - 0.5) * 4), y: round2(centre.y + (random() - 0.5) * 4), r: 1.2 });
  return stars;
}

const outlineOf = (polygon: readonly Point[]): string =>
  `${polygon.map((p, i) => `${i === 0 ? 'M' : 'L'}${round2(p.x)} ${round2(p.y)}`).join(' ')} Z`;

export function layoutZones(zones: readonly ZoneInput[]): ZoneLayout[] {
  if (zones.length === 0) return [];
  const maxCapacity = Math.max(...zones.map((z) => cleanCapacity(z.capacity)), 0);
  const polygons = zones.map((z) => (z.path ? parsePolygon(z.path) : null));
  const usePaths = polygons.every((p) => p !== null);

  const cols = Math.min(zones.length, Math.ceil(Math.sqrt(zones.length * (VIEWBOX.width / VIEWBOX.height))));
  const rows = Math.ceil(zones.length / cols);
  const cellW = VIEWBOX.width / cols;
  const cellH = VIEWBOX.height / rows;
  const radius = 0.34 * Math.min(cellW, cellH);

  return zones.map((zone, index) => {
    const zoneId = zone.id ?? `zone-${index}`;
    const capacity = cleanCapacity(zone.capacity);
    const count = starCount(capacity, maxCapacity);
    const random = seededRandom(hashString(`${zoneId}:${index}`));
    const polygon = usePaths ? (polygons[index] ?? null) : null;

    if (polygon) {
      const xs = polygon.map((p) => p.x);
      const ys = polygon.map((p) => p.y);
      const center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      const stars = clusterInPolygon(polygon, count, random);
      return {
        id: zoneId,
        name: zone.name,
        capacity,
        center,
        labelAt: { x: center.x, y: Math.min(VIEWBOX.height - 6, Math.max(...ys) + 14) },
        stars,
        links: chainLinks(stars),
        outline: outlineOf(polygon),
      };
    }

    const col = index % cols;
    const row = Math.floor(index / cols);
    const center = { x: (col + 0.5) * cellW, y: (row + 0.5) * cellH - 8 };
    const stars = clusterAround(center, radius, count, random);
    return {
      id: zoneId,
      name: zone.name,
      capacity,
      center,
      labelAt: { x: center.x, y: center.y + radius + 18 },
      stars,
      links: chainLinks(stars),
      outline: null,
    };
  });
}
