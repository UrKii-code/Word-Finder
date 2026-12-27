import { describe, expect, it } from 'vitest';
import {
  buildHexBoardFromDetections,
  detectHexTilesFromPixels,
  isIsolatedVerticalBarGlyph,
  prepareTileBitmapForOCR,
  type PixelBuffer,
} from '../hexTileDetector.ts';
import { computePixelCropBounds } from '../imageProcessing.ts';
import { AI_UNAVAILABLE_PAGES_MESSAGE, parseSingleLetterResult } from '../ocrService.ts';
import { validateHexPath } from '../../engine/hexGeometry.ts';
import { findSpecificWordInHexBoard } from '../../engine/hexSolver.ts';

function fillRect(
  buf: PixelBuffer,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(buf.width, Math.ceil(x + w));
  const y1 = Math.min(buf.height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const i = (py * buf.width + px) * 4;
      buf.data[i] = r;
      buf.data[i + 1] = g;
      buf.data[i + 2] = b;
      buf.data[i + 3] = 255;
    }
  }
}

function drawFlatTopHex(
  buf: PixelBuffer,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number
): void {
  const verts: Array<[number, number]> = [];
  for (let k = 0; k < 6; k++) {
    const angle = (Math.PI / 180) * (60 * k);
    verts.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
  }
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(buf.width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(buf.height - 1, Math.ceil(cy + radius));

  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      // Point-in-convex-polygon test (ray casting)
      let inside = false;
      for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
        const xi = verts[i][0];
        const yi = verts[i][1];
        const xj = verts[j][0];
        const yj = verts[j][1];
        const intersect =
          yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
        if (intersect) inside = !inside;
      }
      if (inside) {
        const i = (py * buf.width + px) * 4;
        buf.data[i] = r;
        buf.data[i + 1] = g;
        buf.data[i + 2] = b;
        buf.data[i + 3] = 255;
      }
    }
  }
}

/**
 * Generates a realistic synthetic Level 89 mobile screenshot (540x960) containing:
 * - Game title bar, level badge, currency counter (top)
 * - 8 small answer slots (below header)
 * - 18 staggered flat-top hex tiles across 5 columns (playable center board)
 * - Hint/Shuffle buttons
 * - Wide advertisement banner (bottom)
 */
function createSyntheticLevel89Screenshot(options?: {
  theme?: 'dark-bg' | 'light-bg';
  includeGlyphMarks?: boolean;
}): { buffer: PixelBuffer; expectedLettersByTileIndex: string[]; boardTopY: number; boardBottomY: number } {
  const theme = options?.theme ?? 'dark-bg';
  const width = 540;
  const height = 960;
  const data = new Uint8ClampedArray(width * height * 4);
  const buf: PixelBuffer = { width, height, data };

  // Background
  if (theme === 'dark-bg') {
    fillRect(buf, 0, 0, width, height, 22, 42, 78);
  } else {
    fillRect(buf, 0, 0, width, height, 244, 246, 250);
  }

  // Top game title bar + level number + coins
  fillRect(buf, 0, 0, width, 74, 15, 25, 48);
  fillRect(buf, 20, 18, 92, 36, 240, 195, 65); // Level 89 badge
  fillRect(buf, 390, 18, 128, 36, 52, 168, 83); // Currency pill

  // 8 small answer slots at top (must be ignored by board detector)
  const slotW = 36;
  const slotH = 42;
  const slotGap = 8;
  const totalSlotsW = 8 * slotW + 7 * slotGap;
  const slotStartX = (width - totalSlotsW) / 2;
  for (let i = 0; i < 8; i++) {
    fillRect(buf, slotStartX + i * (slotW + slotGap), 150, slotW, slotH, 232, 236, 244);
  }

  // Side hint button (isolated)
  fillRect(buf, 24, 710, 68, 54, 245, 166, 35);
  fillRect(buf, 448, 710, 68, 54, 245, 166, 35);

  // Bottom advertisement banner (must be ignored)
  fillRect(buf, 0, 825, width, 135, 230, 230, 235);
  fillRect(buf, 24, 850, 492, 86, 20, 130, 220);

  // Playable staggered flat-top hex board (exact Level 89 layout)
  const columns = [
    ['Y', 'I', 'N', 'E'],
    ['P', 'O', 'S'],
    ['S', 'E', 'O', 'L'],
    ['T', 'R', 'F'],
    ['E', 'K', 'A', 'M'],
  ];

  const radius = 44;
  const colPitch = 1.5 * radius;
  const rowPitch = Math.sqrt(3) * radius;
  const startX = width / 2 - 2 * colPitch;
  const startY = 340;
  const tileRGB: [number, number, number] =
    theme === 'dark-bg' ? [246, 238, 214] : [38, 84, 156];
  const glyphRGB: [number, number, number] =
    theme === 'dark-bg' ? [34, 34, 42] : [250, 250, 252];

  const expectedLettersByTileIndex: string[] = [];
  for (let c = 0; c < columns.length; c++) {
    const colOffset = c % 2 === 1 ? 0.5 : 0;
    for (let r = 0; r < columns[c].length; r++) {
      const cx = startX + c * colPitch;
      const cy = startY + (r + colOffset) * rowPitch;
      drawFlatTopHex(buf, cx, cy, radius - 3, tileRGB[0], tileRGB[1], tileRGB[2]);
      if (options?.includeGlyphMarks !== false) {
        // Simple centered glyph bar to simulate dark/light printed letter inside tile
        fillRect(buf, cx - 10, cy - 14, 20, 28, glyphRGB[0], glyphRGB[1], glyphRGB[2]);
      }
      expectedLettersByTileIndex.push(columns[c][r]);
    }
  }

  return {
    buffer: buf,
    expectedLettersByTileIndex,
    boardTopY: startY - radius,
    boardBottomY: startY + 3 * rowPitch + radius,
  };
}

describe('Hexagonal tile detection and position-based board reconstruction', () => {
  it('detects all 18 staggered Level 89 tiles and ignores title, answer slots, buttons, and bottom ads', () => {
    const { buffer, expectedLettersByTileIndex, boardTopY, boardBottomY } =
      createSyntheticLevel89Screenshot({ theme: 'dark-bg' });

    const detection = detectHexTilesFromPixels(buffer);
    expect(detection.tiles.length).toBe(18);
    expect(detection.columns).toBe(5);
    expect(detection.suggestedCropRect).not.toBeNull();

    // Suggested crop excludes the top 8 answer slots (y=150..192) and bottom ad (y>=825)
    const cropTopPx = detection.suggestedCropRect!.y * buffer.height;
    const cropBottomPx =
      (detection.suggestedCropRect!.y + detection.suggestedCropRect!.height) * buffer.height;
    expect(cropTopPx).toBeGreaterThan(210);
    expect(cropTopPx).toBeLessThanOrEqual(boardTopY + 10);
    expect(cropBottomPx).toBeGreaterThanOrEqual(boardBottomY - 10);
    expect(cropBottomPx).toBeLessThan(815);

    // Check column counts match [4, 3, 4, 3, 4]
    const counts = new Map<number, number>();
    const ysByCol = new Map<number, number[]>();
    for (const tile of detection.tiles) {
      counts.set(tile.col, (counts.get(tile.col) ?? 0) + 1);
      const list = ysByCol.get(tile.col) ?? [];
      list.push(tile.cy);
      ysByCol.set(tile.col, list);
    }
    expect([0, 1, 2, 3, 4].map((c) => counts.get(c))).toEqual([4, 3, 4, 3, 4]);

    // Columns 2 and 4 (indices 1 and 3) are staggered downward relative to column 1 (index 0)
    const topY0 = Math.min(...ysByCol.get(0)!);
    const topY1 = Math.min(...ysByCol.get(1)!);
    const topY2 = Math.min(...ysByCol.get(2)!);
    const topY3 = Math.min(...ysByCol.get(3)!);
    expect(topY1).toBeGreaterThan(topY0 + 20);
    expect(topY3).toBeGreaterThan(topY2 + 20);

    // All tile IDs are strictly unique
    expect(new Set(detection.tiles.map((t) => t.id)).size).toBe(18);

    // Reconstruct board from simulated per-tile OCR results in detected order
    const orderedDetections = detection.tiles
      .slice()
      .sort((a, b) => a.col - b.col || a.row - b.row);
    const simulatedOcr = expectedLettersByTileIndex.map((letter) => ({
      letter,
      confidence: 0.94,
    }));

    const { board, uncertainTileIds } = buildHexBoardFromDetections(orderedDetections, simulatedOcr);
    expect(uncertainTileIds.length).toBe(0);
    expect(board.tiles.length).toBe(18);

    // Every tile has at most 6 symmetric neighbors
    const tileMap = new Map(board.tiles.map((t) => [t.id, t]));
    for (const t of board.tiles) {
      expect(t.neighbors.length).toBeGreaterThan(0);
      expect(t.neighbors.length).toBeLessThanOrEqual(6);
      for (const nId of t.neighbors) {
        expect(tileMap.get(nId)?.neighbors.includes(t.id)).toBe(true);
      }
    }

    // POET must be formable along the valid adjacent path hex-1-0 -> hex-1-1 -> hex-2-1 -> hex-3-0
    const poetHits = findSpecificWordInHexBoard(board, 'POET');
    expect(poetHits.length).toBeGreaterThan(0);
    const check = validateHexPath(poetHits[0].hexPath!, board);
    expect(check.valid).toBe(true);
    expect(check.word).toBe('POET');
  });

  it('detects dark/colored hexagonal tiles on a light background theme', () => {
    const { buffer } = createSyntheticLevel89Screenshot({ theme: 'light-bg' });
    const detection = detectHexTilesFromPixels(buffer);
    expect(detection.tiles.length).toBe(18);
    expect(detection.columns).toBe(5);
  });

  it('marks unrecognized tiles as editable "?" and never replaces with Level 89 sample data', () => {
    const { buffer } = createSyntheticLevel89Screenshot({ theme: 'dark-bg' });
    const detection = detectHexTilesFromPixels(buffer);
    // Simulate partial OCR failure where only 2 letters succeeded
    const ocrResults = detection.tiles.map((_, idx) =>
      idx === 0
        ? { letter: 'Q', confidence: 0.92 }
        : idx === 1
          ? { letter: 'Z', confidence: 0.52 }
          : { letter: '', confidence: 0.1 }
    );

    const { board, uncertainTileIds } = buildHexBoardFromDetections(detection.tiles, ocrResults);
    expect(board.tiles.length).toBe(detection.tiles.length);
    expect(board.tiles[0].letter).toBe('Q');
    expect(board.tiles[1].letter).toBe('Z');
    expect(board.tiles.slice(2).every((t) => t.letter === '?')).toBe(true);
    // Low-confidence Z plus all 16 '?' tiles are flagged uncertain
    expect(uncertainTileIds.length).toBe(detection.tiles.length - 1);
  });

  it('returns 0 tiles on a blank/featureless image instead of falling back to sample board', () => {
    const width = 400;
    const height = 400;
    const data = new Uint8ClampedArray(width * height * 4);
    data.fill(180);
    const detection = detectHexTilesFromPixels({ width, height, data });
    expect(detection.tiles.length).toBe(0);
    expect(detection.suggestedCropRect).toBeNull();
  });

  it('normalizes both dark-on-light and light-on-dark tiles to dark-glyph-on-white with quiet padding', () => {
    const makeTilePatch = (bgRGB: [number, number, number], fgRGB: [number, number, number]) => {
      const buf: PixelBuffer = { width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) };
      fillRect(buf, 0, 0, 100, 100, bgRGB[0], bgRGB[1], bgRGB[2]);
      fillRect(buf, 40, 28, 20, 44, fgRGB[0], fgRGB[1], fgRGB[2]);
      return prepareTileBitmapForOCR(
        buf,
        { bbox: { x: 0, y: 0, width: 100, height: 100 } },
        { insetRatio: 0.18, targetGlyphSize: 100, padding: 20 }
      );
    };

    for (const patch of [
      makeTilePatch([245, 238, 215], [25, 25, 32]), // dark letter on light tile
      makeTilePatch([32, 72, 148], [248, 248, 252]), // white letter on dark tile
    ]) {
      // Corner padding pixel is pure white
      expect(patch.data[0]).toBe(255);
      expect(patch.data[1]).toBe(255);
      expect(patch.data[2]).toBe(255);
      // Center pixel inside glyph is dark
      const midIdx = (Math.floor(patch.height / 2) * patch.width + Math.floor(patch.width / 2)) * 4;
      expect(patch.data[midIdx]).toBeLessThan(80);
    }
  });
});

describe('Crop coordinate accuracy and AI Vision messaging', () => {
  it('computes exact pixel crop bounds and clamps out-of-range coordinates', () => {
    expect(computePixelCropBounds(1080, 1920, { x: 0.1, y: 0.25, width: 0.8, height: 0.5 })).toEqual({
      sx: 108,
      sy: 480,
      sw: 864,
      sh: 960,
    });

    const clamped = computePixelCropBounds(1000, 500, { x: -0.2, y: 0.9, width: 0.9, height: 0.5 });
    expect(clamped.sx).toBe(0);
    expect(clamped.sy).toBe(450);
    expect(clamped.sx + clamped.sw).toBeLessThanOrEqual(1000);
    expect(clamped.sy + clamped.sh).toBeLessThanOrEqual(500);
  });

  it('exposes the exact GitHub Pages AI Vision unavailable message', () => {
    expect(AI_UNAVAILABLE_PAGES_MESSAGE).toBe(
      'AI Vision is unavailable on GitHub Pages because it requires a secure backend server. Use Local OCR for client-side scanning, or edit the tiles manually.'
    );
  });

  it('normalizes unambiguous OCR lookalikes (0->O, 1/|/l->I) instead of returning "?"', () => {
    expect(parseSingleLetterResult('0', 80).letter).toBe('O');
    expect(parseSingleLetterResult('1', 75).letter).toBe('I');
    expect(parseSingleLetterResult('|', 60).letter).toBe('I');
    expect(parseSingleLetterResult('l', 70).letter).toBe('I');
    expect(parseSingleLetterResult('', 0).letter).toBe('?');
    expect(parseSingleLetterResult('M', 91)).toEqual({ letter: 'M', confidence: 0.91 });
  });

  it('removes decorative corner blobs touching tile edges and classifies sans-serif I (while rejecting L)', () => {
    // Tile with centered vertical bar 'I' AND a dark brown decorative icon touching the top-left edge
    const iTile: PixelBuffer = { width: 120, height: 120, data: new Uint8ClampedArray(120 * 120 * 4) };
    fillRect(iTile, 0, 0, 120, 120, 240, 242, 246);
    fillRect(iTile, 54, 34, 12, 52, 32, 36, 44); // centered 'I'
    fillRect(iTile, 18, 18, 22, 22, 85, 58, 42); // corner brown acorn/icon touching crop edge

    const cleanedIUntight = prepareTileBitmapForOCR(
      iTile,
      { bbox: { x: 0, y: 0, width: 120, height: 120 } },
      { insetRatio: 0.19, targetGlyphSize: 108, padding: 34, binarize: true, clearBorderBlobs: true, tightCenter: false }
    );
    // Top-left area where the corner acorn icon touched the border must now be pure white
    const sampleCorner = (40 * cleanedIUntight.width + 40) * 4;
    expect(cleanedIUntight.data[sampleCorner]).toBe(255);

    const cleanedITight = prepareTileBitmapForOCR(
      iTile,
      { bbox: { x: 0, y: 0, width: 120, height: 120 } },
      { insetRatio: 0.19, targetGlyphSize: 108, padding: 34, binarize: true, clearBorderBlobs: true, tightCenter: true }
    );
    // With the corner icon removed, the tightly centered glyph is narrow and tall ('I')
    expect(cleanedITight.width).toBeLessThan(cleanedITight.height * 0.75);
    expect(isIsolatedVerticalBarGlyph(iTile, { bbox: { x: 0, y: 0, width: 120, height: 120 } }, 0.19)).toBe(true);

    // Tile with an 'L' shape must NOT be misclassified as 'I'
    const lTile: PixelBuffer = { width: 120, height: 120, data: new Uint8ClampedArray(120 * 120 * 4) };
    fillRect(lTile, 0, 0, 120, 120, 240, 242, 246);
    fillRect(lTile, 44, 34, 12, 52, 32, 36, 44); // vertical stroke
    fillRect(lTile, 44, 74, 36, 12, 32, 36, 44); // horizontal foot
    expect(isIsolatedVerticalBarGlyph(lTile, { bbox: { x: 0, y: 0, width: 120, height: 120 } }, 0.19)).toBe(false);
  });

  it('detects all 18 tightly-cropped hex tiles over a bright orange sunset to dark navy gradient background', () => {
    const width = 420;
    const height = 430;
    const data = new Uint8ClampedArray(width * height * 4);
    const buf: PixelBuffer = { width, height, data };

    // Bright orange/red sunset at top fading smoothly into dark navy-purple at bottom
    for (let y = 0; y < height; y++) {
      const t = y / (height - 1);
      const r = Math.round(225 * (1 - t) + 36 * t);
      const g = Math.round(92 * (1 - t) + 42 * t);
      const b = Math.round(48 * (1 - t) + 86 * t);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }

    const columns = [
      ['T', 'S', 'N', 'O'],
      ['A', 'L', 'I'],
      ['X', 'L', 'K', 'S'],
      ['I', 'A', 'H'],
      ['B', 'M', 'K', 'E'],
    ];
    const radius = 44;
    const colPitch = 1.5 * radius;
    const rowPitch = Math.sqrt(3) * radius;
    const startX = width / 2 - 2 * colPitch;
    const startY = 66;

    for (let c = 0; c < columns.length; c++) {
      const colOffset = c % 2 === 1 ? 0.5 : 0;
      for (let r = 0; r < columns[c].length; r++) {
        const cx = startX + c * colPitch;
        const cy = startY + (r + colOffset) * rowPitch;
        // Cool white/lavender hex border shadow + bright face
        drawFlatTopHex(buf, cx, cy, radius - 1, 130, 138, 175);
        drawFlatTopHex(buf, cx, cy, radius - 4, 224, 222, 238);
        fillRect(buf, cx - 9, cy - 13, 18, 26, 38, 42, 54);
      }
    }

    // Small brown decorative vertex icons sitting on tile corners
    fillRect(buf, startX + 2.35 * colPitch, startY + 0.55 * rowPitch, 18, 18, 92, 58, 42);
    fillRect(buf, startX + 4.05 * colPitch, startY + 0.9 * rowPitch, 18, 18, 92, 58, 42);
    fillRect(buf, startX + 1.25 * colPitch, startY + 2.05 * rowPitch, 18, 18, 92, 58, 42);

    const detection = detectHexTilesFromPixels(buf);
    expect(detection.tiles.length).toBe(18);
    expect(detection.columns).toBe(5);
  });
});
