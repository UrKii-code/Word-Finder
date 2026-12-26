import type { HexBoardData, HexTile, SolveOptions, WordResult } from '../types.ts';
import type { DictionaryIndex } from './solver.ts';
import { calculateWordScore } from './scoring.ts';
import { validateHexPath } from './hexGeometry.ts';

const CHAR_CODE_A = 97;
const MAX_ALT_PATHS = 5;
const DEFAULT_MAX_HEX_VISITS = 850000;

export interface HexSolveOutput {
  results: WordResult[];
  incomplete: boolean;
  searchLimitNote?: string;
}

function shouldKeepHexWord(
  word: string,
  index: DictionaryIndex,
  options: SolveOptions
): boolean {
  if (options.commonWordsOnly && index.commonSet.size > 0 && !index.commonSet.has(word)) {
    return false;
  }
  if (options.excludeProperAndAbbrevs && index.properAbbrevSet.has(word)) {
    return false;
  }
  return true;
}

/**
 * Graph-based DFS solver for Hexagonal Sliding Word boards.
 * - Explores ONLY directly connected tile neighbors in tile.neighbors.
 * - Uses Trie prefix pruning to halt dead paths immediately.
 * - Never reuses the same tile ID within a single word path.
 * - Allows repeated letters when they live on distinct tiles.
 * - Tracks exact ordered tile ID paths plus up to 5 alternative valid paths per word.
 * - Explicitly reports incomplete=true if the safety visit cap is hit (never silently truncates).
 */
export function solveHexBoard(
  board: HexBoardData,
  index: DictionaryIndex,
  options: SolveOptions,
  maxVisits = DEFAULT_MAX_HEX_VISITS
): HexSolveOutput {
  if (!board || board.tiles.length === 0) {
    return { results: [], incomplete: false };
  }

  const tileMap = new Map<string, HexTile>();
  for (const tile of board.tiles) {
    if (tile.letter && tile.letter.trim().length > 0) {
      tileMap.set(tile.id, tile);
    }
  }
  const playableTiles = Array.from(tileMap.values());
  if (playableTiles.length === 0) {
    return { results: [], incomplete: false };
  }

  const minLen = Math.max(2, options.minLength);
  const maxLen = Math.max(minLen, Math.min(options.maxLength, playableTiles.length));
  const { trie, commonSet } = index;

  const foundMap = new Map<
    string,
    {
      result: WordResult;
      pathKeys: Set<string>;
      altPaths: string[][];
    }
  >();

  const visited = new Set<string>();
  const pathIds: string[] = [];
  let visits = 0;
  let incomplete = false;

  function recordWord(
    wordLower: string,
    wildcardIndices: number[],
    currentPath: string[]
  ): void {
    const upper = wordLower.toUpperCase();
    const pathKey = currentPath.join('>');
    const score = calculateWordScore(wordLower, wildcardIndices);
    const existing = foundMap.get(upper);

    if (!existing) {
      const startTile = tileMap.get(currentPath[0]);
      const endTile = tileMap.get(currentPath[currentPath.length - 1]);
      foundMap.set(upper, {
        result: {
          word: upper,
          length: wordLower.length,
          score,
          isCommon: commonSet.has(wordLower),
          usesWildcard: wildcardIndices.length > 0,
          wildcardIndices: wildcardIndices.slice(),
          hexPath: currentPath.slice(),
          altHexPaths: [],
          start: startTile ? { row: startTile.row ?? 0, col: startTile.col ?? 0 } : undefined,
          end: endTile ? { row: endTile.row ?? 0, col: endTile.col ?? 0 } : undefined,
        },
        pathKeys: new Set([pathKey]),
        altPaths: [],
      });
      return;
    }

    if (score > existing.result.score) {
      existing.altPaths.unshift(existing.result.hexPath!);
      if (existing.altPaths.length > MAX_ALT_PATHS) existing.altPaths.length = MAX_ALT_PATHS;
      existing.result.score = score;
      existing.result.usesWildcard = wildcardIndices.length > 0;
      existing.result.wildcardIndices = wildcardIndices.slice();
      existing.result.hexPath = currentPath.slice();
      existing.pathKeys.add(pathKey);
    } else if (!existing.pathKeys.has(pathKey) && existing.altPaths.length < MAX_ALT_PATHS) {
      existing.pathKeys.add(pathKey);
      existing.altPaths.push(currentPath.slice());
    }
  }

  function dfs(
    tile: HexTile,
    parentNodeIdx: number,
    wordSoFar: string,
    wildcardIndices: number[]
  ): void {
    if (visits >= maxVisits) {
      incomplete = true;
      return;
    }

    const token = tile.letter.toUpperCase();
    if (token === '?') {
      const children = trie.getChildren(parentNodeIdx);
      for (const [offset, nextNodeIdx] of children) {
        if (visits >= maxVisits) {
          incomplete = true;
          return;
        }
        const ch = String.fromCharCode(CHAR_CODE_A + offset);
        continueStep(tile, nextNodeIdx, wordSoFar + ch, [...wildcardIndices, wordSoFar.length]);
      }
      return;
    }

    let nextNodeIdx = parentNodeIdx;
    const lower = token.toLowerCase();
    for (let i = 0; i < lower.length; i++) {
      const code = lower.charCodeAt(i) - CHAR_CODE_A;
      if (code < 0 || code > 25) return;
      nextNodeIdx = trie.getChild(nextNodeIdx, code);
      if (nextNodeIdx === -1) return;
    }

    continueStep(tile, nextNodeIdx, wordSoFar + lower, wildcardIndices);
  }

  function continueStep(
    tile: HexTile,
    nodeIdx: number,
    wordSoFar: string,
    wildcardIndices: number[]
  ): void {
    visits++;
    if (visits >= maxVisits) {
      incomplete = true;
      return;
    }

    const len = wordSoFar.length;
    if (len > maxLen) return;

    visited.add(tile.id);
    pathIds.push(tile.id);

    if (len >= minLen && trie.isWordNode(nodeIdx)) {
      if (shouldKeepHexWord(wordSoFar, index, options)) {
        recordWord(wordSoFar, wildcardIndices, pathIds);
      }
    }

    if (len < maxLen) {
      for (let i = 0; i < tile.neighbors.length; i++) {
        const nextId = tile.neighbors[i];
        if (visited.has(nextId)) continue;
        const nextTile = tileMap.get(nextId);
        if (!nextTile) continue;
        dfs(nextTile, nodeIdx, wordSoFar, wildcardIndices);
        if (incomplete) break;
      }
    }

    pathIds.pop();
    visited.delete(tile.id);
  }

  const root = trie.getRoot();
  for (const tile of playableTiles) {
    if (incomplete) break;
    dfs(tile, root, '', []);
  }

  const results: WordResult[] = [];
  for (const entry of foundMap.values()) {
    entry.result.altHexPaths = entry.altPaths;
    results.push(entry.result);
  }

  // Prioritize common English words first by default, then length, score, alphabetical
  results.sort(
    (a, b) =>
      Number(b.isCommon) - Number(a.isCommon) ||
      b.length - a.length ||
      b.score - a.score ||
      a.word.localeCompare(b.word)
  );

  return {
    results,
    incomplete,
    searchLimitNote: incomplete
      ? `Search stopped after ${maxVisits.toLocaleString()} steps to keep your device responsive. Some longer paths may not have been checked. Try raising the minimum length or narrowing max length.`
      : undefined,
  };
}

/**
 * Finds all valid continuous sliding paths for a specific target word on a hexagonal board.
 */
export function findSpecificWordInHexBoard(
  board: HexBoardData,
  targetWord: string,
  index?: DictionaryIndex,
  maxPaths = 8
): WordResult[] {
  const clean = targetWord.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (clean.length < 2 || board.tiles.length === 0) return [];

  const tileMap = new Map(board.tiles.map((t) => [t.id, t]));
  const matches: WordResult[] = [];
  const visited = new Set<string>();
  const path: string[] = [];
  const wildcards: number[] = [];

  function dfs(tile: HexTile, pos: number): void {
    if (matches.length >= maxPaths) return;
    const token = tile.letter.toLowerCase();
    const isWild = token === '?';
    if (!isWild && !clean.startsWith(token, pos)) return;

    visited.add(tile.id);
    path.push(tile.id);
    if (isWild) wildcards.push(pos);

    const nextPos = pos + (isWild ? 1 : token.length);
    if (nextPos === clean.length) {
      const check = validateHexPath(path, board);
      if (check.valid) {
        matches.push({
          word: clean.toUpperCase(),
          length: clean.length,
          score: calculateWordScore(clean, wildcards),
          isCommon: index ? index.commonSet.has(clean) : false,
          usesWildcard: wildcards.length > 0,
          wildcardIndices: wildcards.slice(),
          hexPath: path.slice(),
        });
      }
    } else {
      for (const nId of tile.neighbors) {
        if (visited.has(nId)) continue;
        const nextTile = tileMap.get(nId);
        if (nextTile) dfs(nextTile, nextPos);
      }
    }

    if (isWild) wildcards.pop();
    path.pop();
    visited.delete(tile.id);
  }

  for (const tile of board.tiles) {
    if (matches.length >= maxPaths) break;
    dfs(tile, 0);
  }

  return matches;
}
