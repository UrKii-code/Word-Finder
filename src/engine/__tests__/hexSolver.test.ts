import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildDictionaryIndex, solvePuzzle } from '../solver.ts';
import {
  buildStaggeredHexBoard,
  computeHexNeighbors,
  createLevel89Board,
  normalizeDetectedHexTiles,
  validateHexPath,
} from '../hexGeometry.ts';
import { findSpecificWordInHexBoard, solveHexBoard } from '../hexSolver.ts';
import type { HexBoardData, SolveOptions } from '../../types.ts';

function loadRealDictionary() {
  const dictPath = path.resolve(process.cwd(), 'public/dictionaries/comprehensive.txt');
  const commonPath = path.resolve(process.cwd(), 'public/dictionaries/common.txt');
  const abbrevPath = path.resolve(process.cwd(), 'public/dictionaries/proper-abbrev.txt');
  const words = fs.readFileSync(dictPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const common = fs.readFileSync(commonPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const abbrevs = fs.readFileSync(abbrevPath, 'utf8').split(/\r?\n/).filter(Boolean);
  return buildDictionaryIndex(words, common, abbrevs);
}

const baseHexOptions: SolveOptions = {
  minLength: 3,
  maxLength: 12,
  allowReuse: false,
  allowDiagonal: true,
  commonWordsOnly: false,
  excludeProperAndAbbrevs: false,
  dictionary: 'comprehensive',
};

describe('Hexagonal geometry and adjacency rules', () => {
  it('builds the exact Level 89 board (18 tiles, 5 staggered columns, 8 answer slots)', () => {
    const board = createLevel89Board();
    expect(board.tiles.length).toBe(18);
    expect(board.targetWordLength).toBe(8);
    expect(board.detectedSlotCount).toBe(8);

    const byCol = new Map<number, string[]>();
    for (const tile of board.tiles) {
      const col = tile.col ?? -1;
      const list = byCol.get(col) ?? [];
      list.push(tile.letter);
      byCol.set(col, list);
    }

    expect(byCol.get(0)).toEqual(['Y', 'I', 'N', 'E']);
    expect(byCol.get(1)).toEqual(['P', 'O', 'S']);
    expect(byCol.get(2)).toEqual(['S', 'E', 'O', 'L']);
    expect(byCol.get(3)).toEqual(['T', 'R', 'F']);
    expect(byCol.get(4)).toEqual(['E', 'K', 'A', 'M']);

    // Every tile has at most 6 physically adjacent neighbors, and edges are symmetric
    const tileMap = new Map(board.tiles.map((t) => [t.id, t]));
    for (const tile of board.tiles) {
      expect(tile.neighbors.length).toBeGreaterThan(0);
      expect(tile.neighbors.length).toBeLessThanOrEqual(6);
      for (const nId of tile.neighbors) {
        const neighbor = tileMap.get(nId);
        expect(neighbor).toBeDefined();
        expect(neighbor!.neighbors.includes(tile.id)).toBe(true);
      }
    }
  });

  it('preserves staggered half-tile column offsets (even vs odd columns)', () => {
    const board = createLevel89Board();
    const map = new Map(board.tiles.map((t) => [t.id, t]));

    const yTile = map.get('hex-0-0')!;
    const pTile = map.get('hex-1-0')!; // Odd col shifted DOWN by half a tile
    const sTopCol2 = map.get('hex-2-0')!;
    const eMidCol2 = map.get('hex-2-1')!;
    const oTile = map.get('hex-1-1')!;
    const tTile = map.get('hex-3-0')!;

    // Odd column tile P sits lower than Y (col 0 row 0) and S (col 2 row 0)
    expect(pTile.y).toBeGreaterThan(yTile.y);
    expect(pTile.y).toBeCloseTo(sTopCol2.y + (map.get('hex-2-1')!.y - sTopCol2.y) / 2, 1);

    // P touches Y, I, S(col2,row0), E(col2,row1), O — NOT N or O(col2,row2)
    expect(pTile.neighbors).toContain('hex-0-0'); // Y
    expect(pTile.neighbors).toContain('hex-0-1'); // I
    expect(pTile.neighbors).toContain('hex-2-0'); // S
    expect(pTile.neighbors).toContain('hex-2-1'); // E
    expect(pTile.neighbors).toContain('hex-1-1'); // O
    expect(pTile.neighbors).not.toContain('hex-0-2'); // N
    expect(pTile.neighbors).not.toContain('hex-2-2'); // O in col 2

    // POET path tiles are directly connected step by step
    expect(pTile.neighbors).toContain(oTile.id);
    expect(oTile.neighbors).toContain(eMidCol2.id);
    expect(eMidCol2.neighbors).toContain(tTile.id);
  });

  it('rejects non-adjacent jumps and duplicate tile reuse in validateHexPath', () => {
    const board = createLevel89Board();

    // Valid POET path
    const valid = validateHexPath(['hex-1-0', 'hex-1-1', 'hex-2-1', 'hex-3-0'], board);
    expect(valid.valid).toBe(true);
    expect(valid.word).toBe('POET');

    // Invalid jump: P (hex-1-0) directly to T (hex-3-0), skipping col 2
    const jump = validateHexPath(['hex-1-0', 'hex-3-0'], board);
    expect(jump.valid).toBe(false);

    // Invalid tile reuse: P -> O -> P
    const reuse = validateHexPath(['hex-1-0', 'hex-1-1', 'hex-1-0'], board);
    expect(reuse.valid).toBe(false);
  });

  it('never bridges across missing tiles or empty spaces', () => {
    // 1) Sparse 3-tile column with middle removed (using board's physical spacing)
    const base = buildStaggeredHexBoard([['A', 'B', 'C']]);
    const withoutMiddle = computeHexNeighbors(
      base.tiles.filter((t) => t.letter !== 'B'),
      base.radius * Math.sqrt(3)
    );
    const tileA = withoutMiddle.find((t) => t.letter === 'A')!;
    const tileC = withoutMiddle.find((t) => t.letter === 'C')!;
    expect(tileA.neighbors).not.toContain(tileC.id);
    expect(tileC.neighbors).not.toContain(tileA.id);

    // 2) Full board with center tile removed (auto-estimated spacing)
    const l89 = createLevel89Board();
    const withHole = computeHexNeighbors(l89.tiles.filter((t) => t.id !== 'hex-2-1')); // remove center E
    const pTile = withHole.find((t) => t.id === 'hex-1-0')!;
    const rTile = withHole.find((t) => t.id === 'hex-3-1')!;
    expect(pTile.neighbors).not.toContain(rTile.id);
    expect(rTile.neighbors).not.toContain(pTile.id);
  });

  it('handles irregular non-rectangular board layouts and normalized Vision coords', () => {
    // L-shaped cluster in normalized 0..1000 screenshot space
    const raw = [
      { letter: 'C', x: 100, y: 100, confidence: 0.98 },
      { letter: 'A', x: 100, y: 273, confidence: 0.95 },
      { letter: 'T', x: 100, y: 446, confidence: 0.97 },
      { letter: 'S', x: 250, y: 533, confidence: 0.92 },
    ];
    const board = normalizeDetectedHexTiles(raw, 4);
    expect(board.tiles.length).toBe(4);
    expect(board.targetWordLength).toBe(4);

    // Valid sliding path C -> A -> T -> S
    const c = board.tiles.find((t) => t.letter === 'C')!;
    const a = board.tiles.find((t) => t.letter === 'A')!;
    const t = board.tiles.find((t) => t.letter === 'T')!;
    const s = board.tiles.find((t) => t.letter === 'S')!;
    expect(validateHexPath([c.id, a.id, t.id, s.id], board).valid).toBe(true);
    // C does not jump to S
    expect(c.neighbors).not.toContain(s.id);
  });
});

describe('Hexagonal Sliding Word Solver (real 277k dictionary)', () => {
  const index = loadRealDictionary();

  it('finds POET on Level 89 with the exact sliding path P -> O -> E -> T', () => {
    const board = createLevel89Board();
    const hits = findSpecificWordInHexBoard(board, 'POET', index);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.hexPath?.join('>') === 'hex-1-0>hex-1-1>hex-2-1>hex-3-0')).toBe(true);

    // Ensure impossible jump words are not found when no adjacent path exists
    const impossible = findSpecificWordInHexBoard(board, 'YMKE', index);
    expect(impossible.length).toBe(0);
  });

  it('returns only deduplicated, physically valid paths on Level 89', () => {
    const board = createLevel89Board();
    const out = solveHexBoard(board, index, { ...baseHexOptions, minLength: 3, maxLength: 8 });
    expect(out.results.length).toBeGreaterThan(50);

    // No duplicate words
    const unique = new Set(out.results.map((r) => r.word));
    expect(unique.size).toBe(out.results.length);

    // POET must be present in solved output
    const poet = out.results.find((r) => r.word === 'POET');
    expect(poet).toBeDefined();
    expect(poet?.isCommon).toBe(true);

    // Every single returned word must reconstruct identically from its hexPath and pass validation
    for (const item of out.results) {
      expect(item.hexPath).toBeDefined();
      const check = validateHexPath(item.hexPath!, board);
      expect(check.valid).toBe(true);
      expect(check.word).toBe(item.word);

      // Alternative paths (if any) must also be valid and distinct
      if (item.altHexPaths) {
        const seen = new Set<string>([item.hexPath!.join('>')]);
        for (const alt of item.altHexPaths) {
          const altCheck = validateHexPath(alt, board);
          expect(altCheck.valid).toBe(true);
          expect(altCheck.word).toBe(item.word);
          const key = alt.join('>');
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    }
  });

  it('allows repeated letters when they exist on distinct adjacent tiles', () => {
    // Level 89 has two O tiles (hex-1-1, hex-2-2) that ARE adjacent,
    // and two S tiles (hex-1-2, hex-2-0) that are NOT adjacent.
    const board = createLevel89Board();
    const oTiles = board.tiles.filter((t) => t.letter === 'O');
    expect(oTiles.length).toBe(2);
    expect(oTiles[0].neighbors).toContain(oTiles[1].id);

    const sTiles = board.tiles.filter((t) => t.letter === 'S');
    expect(sTiles.length).toBe(2);
    expect(sTiles[0].neighbors).not.toContain(sTiles[1].id);

    // Verify SEES on a small custom hex board uses 4 distinct tile IDs
    const smallBoard: HexBoardData = buildStaggeredHexBoard([
      ['S', 'E'],
      ['E', 'S'],
    ]);
    const smallOut = solveHexBoard(smallBoard, index, { ...baseHexOptions, minLength: 4, maxLength: 4 });
    const sees = smallOut.results.find((r) => r.word === 'SEES');
    expect(sees).toBeDefined();
    expect(new Set(sees!.hexPath!).size).toBe(4);
  });

  it('supports target word length filtering through solvePuzzle and never silently truncates', () => {
    const board = createLevel89Board();
    const full = solvePuzzle(
      {
        gameMode: 'hex-sliding',
        letters: board.tiles.map((t) => t.letter).join(''),
        grid: [],
        rows: 4,
        cols: 5,
        hexBoard: board,
        targetWordLength: 8,
      },
      index,
      { ...baseHexOptions, minLength: 8, maxLength: 8 }
    );
    expect(full.results.every((r) => r.length === 8)).toBe(true);
    expect(full.incomplete).toBe(false);

    // Artificially tiny visit cap must explicitly set incomplete = true + searchLimitNote
    const capped = solveHexBoard(board, index, { ...baseHexOptions, minLength: 3, maxLength: 8 }, 50);
    expect(capped.incomplete).toBe(true);
    expect(capped.searchLimitNote).toBeTruthy();
  });
});
