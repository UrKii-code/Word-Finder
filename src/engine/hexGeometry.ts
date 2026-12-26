import type { HexBoardData, HexTile } from '../types.ts';

export const HEX_DEFAULT_RADIUS = 44;
export const SQRT3 = Math.sqrt(3);

export interface HexRawDetectedTile {
  id?: string;
  letter?: string;
  char?: string;
  x: number;
  y: number;
  col?: number;
  row?: number;
  confidence?: number;
}

export function sanitizeHexLetter(raw: string): string {
  const up = String(raw ?? '').toUpperCase().trim();
  if (up === '?' || up === '*' || up === '_') return '?';
  const match = up.match(/[A-Z]/);
  return match ? match[0] : '';
}

/**
 * Computes vertices for a flat-top hexagon centered at (cx, cy) with outer radius r.
 */
export function getFlatTopHexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i);
    const px = cx + r * Math.cos(angle);
    const py = cy + r * Math.sin(angle);
    pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }
  return pts.join(' ');
}

/**
 * Estimates characteristic center-to-center distance between directly adjacent hex tiles.
 * Uses the lower quartile of nearest-neighbor distances so outliers or isolated tiles
 * do not distort spacing.
 */
export function estimateNeighborDistance(tiles: Array<{ x: number; y: number }>, fallbackRadius = HEX_DEFAULT_RADIUS): number {
  if (tiles.length < 2) return fallbackRadius * SQRT3;

  const nearest: number[] = [];
  for (let i = 0; i < tiles.length; i++) {
    let minD = Infinity;
    for (let j = 0; j < tiles.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(tiles[i].x - tiles[j].x, tiles[i].y - tiles[j].y);
      if (d > 1e-3 && d < minD) minD = d;
    }
    if (Number.isFinite(minD)) nearest.push(minD);
  }

  if (nearest.length === 0) return fallbackRadius * SQRT3;
  nearest.sort((a, b) => a - b);
  // Lower-middle sample (35th percentile) resists isolated tiles separated by gaps
  const sampleIdx = Math.min(nearest.length - 1, Math.floor(nearest.length * 0.35));
  return nearest[sampleIdx];
}

/**
 * Computes real Euclidean 6-neighbor adjacency for flat-top hexagonal boards.
 * - Never connects tiles across missing-tile gaps (threshold = 1.28 * baseSpacing).
 * - Caps every tile at most 6 physically adjacent neighbors.
 * - Ensures symmetric undirected edges (A<->B) so finger sliding works identically both ways.
 */
export function computeHexNeighbors(
  inputTiles: Array<Omit<HexTile, 'neighbors'> & { neighbors?: string[] }>,
  explicitBaseDistance?: number
): HexTile[] {
  const tiles: HexTile[] = inputTiles.map((t) => ({
    ...t,
    letter: sanitizeHexLetter(t.letter),
    neighbors: [],
  }));

  if (tiles.length < 2) return tiles;

  const baseDist =
    explicitBaseDistance && explicitBaseDistance > 0
      ? explicitBaseDistance
      : estimateNeighborDistance(tiles);

  // Gap between non-adjacent hexes skipping 1 empty tile is >= 1.732 * baseDist (or 2.0 * baseDist).
  // A 1.26x cutoff handles slight perspective distortion & hand nudging without ever jumping gaps.
  const maxDist = baseDist * 1.26;
  const minDist = baseDist * 0.35;

  const candidates = new Map<string, Array<{ id: string; dist: number }>>();
  for (const t of tiles) candidates.set(t.id, []);

  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      const a = tiles[i];
      const b = tiles[j];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist >= minDist && dist <= maxDist) {
        candidates.get(a.id)!.push({ id: b.id, dist });
        candidates.get(b.id)!.push({ id: a.id, dist });
      }
    }
  }

  // Keep up to 6 closest candidates per tile
  const allowedSets = new Map<string, Set<string>>();
  for (const t of tiles) {
    const list = candidates.get(t.id)!;
    list.sort((a, b) => a.dist - b.dist);
    allowedSets.set(t.id, new Set(list.slice(0, 6).map((c) => c.id)));
  }

  // Build symmetric undirected neighbor lists sorted cleanly by clock angle around tile
  const tileMap = new Map(tiles.map((t) => [t.id, t]));
  for (const a of tiles) {
    const aAllowed = allowedSets.get(a.id)!;
    const finalNeighbors: string[] = [];
    for (const bId of aAllowed) {
      if (allowedSets.get(bId)?.has(a.id)) {
        finalNeighbors.push(bId);
      }
    }
    finalNeighbors.sort((id1, id2) => {
      const t1 = tileMap.get(id1)!;
      const t2 = tileMap.get(id2)!;
      return Math.atan2(t1.y - a.y, t1.x - a.x) - Math.atan2(t2.y - a.y, t2.x - a.x);
    });
    a.neighbors = finalNeighbors;
  }

  return tiles;
}

/**
 * Builds a canonical flat-top staggered hex board from column arrays.
 * Odd columns (col % 2 === 1, i.e., 2nd, 4th, ...) are offset downward by half a tile,
 * matching standard flat-top odd-q hexagonal layouts.
 * Pass '' or null for empty/missing slots to create irregular boards or gaps.
 */
export function buildStaggeredHexBoard(
  columns: Array<Array<string | null>>,
  options: {
    radius?: number;
    targetWordLength?: number | null;
    detectedSlotCount?: number | null;
    /** Which column parity shifts down by +0.5 tile. Defaults to 1 (columns 2, 4, ...). */
    shiftedParity?: 0 | 1;
    /** Optional per-column vertical offset overrides in tile heights (e.g. [0, 0.5, 0, 0.5, 0]). */
    columnOffsets?: number[];
  } = {}
): HexBoardData {
  const radius = options.radius ?? HEX_DEFAULT_RADIUS;
  const colSpacing = 1.5 * radius;
  const rowSpacing = SQRT3 * radius;
  const shiftedParity = options.shiftedParity ?? 1;

  const rawTiles: Array<Omit<HexTile, 'neighbors'>> = [];
  const pad = radius + 24;

  for (let col = 0; col < columns.length; col++) {
    const colArr = columns[col];
    const offsetUnits =
      options.columnOffsets?.[col] !== undefined
        ? options.columnOffsets[col]
        : col % 2 === shiftedParity
          ? 0.5
          : 0;

    for (let row = 0; row < colArr.length; row++) {
      const val = colArr[row];
      if (!val) continue;
      const letter = sanitizeHexLetter(val);
      if (!letter) continue;
      rawTiles.push({
        id: `hex-${col}-${row}`,
        letter,
        x: Math.round((pad + col * colSpacing) * 10) / 10,
        y: Math.round((pad + (row + offsetUnits) * rowSpacing) * 10) / 10,
        col,
        row,
      });
    }
  }

  return {
    tiles: computeHexNeighbors(rawTiles, rowSpacing),
    layout: 'flat-top',
    radius,
    targetWordLength: options.targetWordLength ?? null,
    detectedSlotCount: options.detectedSlotCount ?? null,
  };
}

/**
 * Exact reference arrangement from Level 89 screenshot:
 * 18 flat-top staggered hex tiles across 5 columns.
 * Col 1: Y, I, N, E
 * Col 2: P, O, S  (offset down +0.5 tile)
 * Col 3: S, E, O, L
 * Col 4: T, R, F  (offset down +0.5 tile)
 * Col 5: E, K, A, M
 * Answer slots at top: 8 unknown letters.
 */
export function createLevel89Board(): HexBoardData {
  return buildStaggeredHexBoard(
    [
      ['Y', 'I', 'N', 'E'],
      ['P', 'O', 'S'],
      ['S', 'E', 'O', 'L'],
      ['T', 'R', 'F'],
      ['E', 'K', 'A', 'M'],
    ],
    {
      radius: HEX_DEFAULT_RADIUS,
      targetWordLength: 8,
      detectedSlotCount: 8,
      shiftedParity: 1,
    }
  );
}

/**
 * Classic 19-tile hexagon cluster preset (column heights 3-4-5-4-3).
 */
export function createHexClusterPreset(): HexBoardData {
  return buildStaggeredHexBoard(
    [
      ['A', 'R', 'S'],
      ['T', 'E', 'N', 'O'],
      ['L', 'I', 'P', 'C', 'D'],
      ['S', 'O', 'R', 'E'],
      ['N', 'E', 'T'],
    ],
    {
      radius: HEX_DEFAULT_RADIUS,
      columnOffsets: [1, 0.5, 0, 0.5, 1],
      targetWordLength: null,
    }
  );
}

/**
 * Normalizes detected tile coordinates (from Gemini Vision or OCR) into clean SVG board space
 * while faithfully preserving the exact physical arrangement, relative spacing, and offsets.
 */
export function normalizeDetectedHexTiles(
  rawTiles: HexRawDetectedTile[],
  targetWordLength?: number | null
): HexBoardData {
  const valid = rawTiles
    .map((t, idx) => ({
      id: t.id || `hex-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      letter: sanitizeHexLetter(t.letter ?? t.char ?? ''),
      x: Number(t.x),
      y: Number(t.y),
      col: typeof t.col === 'number' && Number.isFinite(t.col) ? Math.round(t.col) : undefined,
      row: typeof t.row === 'number' && Number.isFinite(t.row) ? Math.round(t.row) : undefined,
      confidence:
        typeof t.confidence === 'number' && Number.isFinite(t.confidence)
          ? Math.min(1, Math.max(0, t.confidence))
          : undefined,
    }))
    .filter((t) => t.letter.length > 0 && Number.isFinite(t.x) && Number.isFinite(t.y));

  if (valid.length === 0) {
    return {
      tiles: [],
      layout: 'flat-top',
      radius: HEX_DEFAULT_RADIUS,
      targetWordLength: targetWordLength ?? null,
    };
  }

  // Scale coordinates so typical nearest-neighbor center distance matches canonical hex spacing
  const rawDist = estimateNeighborDistance(valid, 100);
  const targetSpacing = HEX_DEFAULT_RADIUS * SQRT3;
  const scale = rawDist > 1e-3 ? targetSpacing / rawDist : 1;

  const minX = Math.min(...valid.map((t) => t.x));
  const minY = Math.min(...valid.map((t) => t.y));
  const pad = HEX_DEFAULT_RADIUS + 26;

  const scaled = valid.map((t) => ({
    ...t,
    x: Math.round((pad + (t.x - minX) * scale) * 10) / 10,
    y: Math.round((pad + (t.y - minY) * scale) * 10) / 10,
  }));

  return {
    tiles: computeHexNeighbors(scaled, targetSpacing),
    layout: 'flat-top',
    radius: HEX_DEFAULT_RADIUS,
    targetWordLength: targetWordLength ?? null,
    detectedSlotCount: targetWordLength ?? null,
  };
}

/**
 * Returns human-readable flat-top hex direction label between two adjacent tiles.
 */
export function getHexDirectionLabel(from: HexTile, to: HexTile): string {
  const angleDeg = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  if (angleDeg >= -120 && angleDeg < -60) return 'Up';
  if (angleDeg >= -60 && angleDeg < 0) return 'Upper-Right';
  if (angleDeg >= 0 && angleDeg < 60) return 'Lower-Right';
  if (angleDeg >= 60 && angleDeg < 120) return 'Down';
  if (angleDeg >= 120 && angleDeg <= 180) return 'Lower-Left';
  return 'Upper-Left';
}

/**
 * Strictly verifies whether an ordered list of tile IDs forms a physically valid
 * non-repeating sliding path on the hexagonal board.
 */
export function validateHexPath(
  tileIds: string[],
  board: HexBoardData
): { valid: boolean; word: string; reason?: string } {
  if (tileIds.length === 0) {
    return { valid: false, word: '', reason: 'Path is empty.' };
  }
  const tileMap = new Map(board.tiles.map((t) => [t.id, t]));
  const visited = new Set<string>();
  let word = '';

  for (let i = 0; i < tileIds.length; i++) {
    const id = tileIds[i];
    const tile = tileMap.get(id);
    if (!tile) {
      return { valid: false, word: '', reason: `Tile "${id}" does not exist on board.` };
    }
    if (visited.has(id)) {
      return { valid: false, word: '', reason: `Tile "${id}" is reused within the same path.` };
    }
    if (i > 0) {
      const prev = tileMap.get(tileIds[i - 1])!;
      if (!prev.neighbors.includes(id)) {
        return {
          valid: false,
          word: '',
          reason: `Tiles "${prev.letter}" (${prev.id}) and "${tile.letter}" (${tile.id}) are not adjacent neighbours.`,
        };
      }
    }
    visited.add(id);
    word += tile.letter;
  }

  return { valid: true, word: word.toUpperCase() };
}

/**
 * Reconstructs the SVG bounding box for a hexagonal board with generous padding.
 */
export function getHexBoardViewBox(board: HexBoardData): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  const r = board.radius || HEX_DEFAULT_RADIUS;
  if (board.tiles.length === 0) {
    return { minX: 0, minY: 0, width: 420, height: 320 };
  }
  const pad = r + 24;
  const minX = Math.min(...board.tiles.map((t) => t.x)) - pad;
  const maxX = Math.max(...board.tiles.map((t) => t.x)) + pad;
  const minY = Math.min(...board.tiles.map((t) => t.y)) - pad;
  const maxY = Math.max(...board.tiles.map((t) => t.y)) + pad;
  return {
    minX,
    minY,
    width: Math.max(260, maxX - minX),
    height: Math.max(220, maxY - minY),
  };
}
