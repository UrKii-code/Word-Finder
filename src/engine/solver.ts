import type {
  GridPoint,
  PuzzleInput,
  SolveOptions,
  SolveOutput,
  WordDirectionCode,
  WordResult,
} from '../types.ts';
import { calculateWordScore } from './scoring.ts';
import { computeLetterMask, WordTrie } from './trie.ts';
import { solveHexBoard } from './hexSolver.ts';

const CHAR_CODE_A = 97;

export interface DictionaryIndex {
  words: string[];
  masks: Uint32Array;
  trie: WordTrie;
  commonSet: Set<string>;
  properAbbrevSet: Set<string>;
  wordSet: Set<string>;
}

export function buildDictionaryIndex(
  rawWords: string[],
  commonWords: Iterable<string> = [],
  properAbbrevs: Iterable<string> = []
): DictionaryIndex {
  const unique = new Set<string>();
  for (const raw of rawWords) {
    const w = raw.trim().toLowerCase();
    if (w.length >= 2 && /^[a-z]+$/.test(w)) {
      unique.add(w);
    }
  }
  const words = Array.from(unique);
  const masks = new Uint32Array(words.length);
  const trie = new WordTrie();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    masks[i] = computeLetterMask(w);
    trie.insert(w);
  }
  const commonSet = new Set<string>();
  for (const cw of commonWords) {
    const w = cw.trim().toLowerCase();
    if (w) commonSet.add(w);
  }
  const properAbbrevSet = new Set<string>();
  for (const pw of properAbbrevs) {
    const w = pw.trim().toLowerCase();
    if (w) properAbbrevSet.add(w);
  }
  return {
    words,
    masks,
    trie,
    commonSet,
    properAbbrevSet,
    wordSet: unique,
  };
}

interface ParsedLetters {
  counts: Uint8Array;
  mask: number;
  wildcards: number;
  totalLetters: number;
}

export function parseAvailableLetters(raw: string): ParsedLetters {
  const counts = new Uint8Array(26);
  let mask = 0;
  let wildcards = 0;
  let totalLetters = 0;

  const normalized = raw.toLowerCase().replace(/[*_]/g, '?');
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '?') {
      wildcards++;
      totalLetters++;
    } else {
      const code = ch.charCodeAt(0) - CHAR_CODE_A;
      if (code >= 0 && code <= 25) {
        counts[code]++;
        mask |= 1 << code;
        totalLetters++;
      }
    }
  }

  return { counts, mask, wildcards, totalLetters };
}

function shouldKeepWord(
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

function buildStats(results: WordResult[], durationMs: number, dictionarySize: number) {
  let longestWord = '';
  let longestLength = 0;
  let highestScoringWord = '';
  let highestScore = 0;

  for (const r of results) {
    if (
      r.length > longestLength ||
      (r.length === longestLength && r.score > calculateWordScore(longestWord))
    ) {
      longestLength = r.length;
      longestWord = r.word;
    }
    if (
      r.score > highestScore ||
      (r.score === highestScore && r.length > highestScoringWord.length)
    ) {
      highestScore = r.score;
      highestScoringWord = r.word;
    }
  }

  return {
    totalWords: results.length,
    longestWord,
    longestLength,
    highestScoringWord,
    highestScore,
    durationMs: Math.round(durationMs * 10) / 10,
    dictionarySize,
  };
}

/**
 * Solves Letter Wheel, Scrambled Letters, Scrabble Letter Rack, and Custom Letter Input.
 * Uses bitmask pre-filtering + exact letter-frequency matching + blank wildcard tracking.
 */
export function solveLetterSet(
  rawLetters: string,
  index: DictionaryIndex,
  options: SolveOptions
): WordResult[] {
  const parsed = parseAvailableLetters(rawLetters);
  if (parsed.totalLetters === 0) return [];

  const minLen = Math.max(2, options.minLength);
  const maxLen = options.allowReuse
    ? Math.max(minLen, options.maxLength)
    : Math.min(Math.max(minLen, options.maxLength), parsed.totalLetters);

  const results: WordResult[] = [];
  const usedCounts = new Uint8Array(26);
  const { words, masks, commonSet } = index;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const len = word.length;
    if (len < minLen || len > maxLen) continue;

    // Fast bitmask reject when no wildcards are available
    if (parsed.wildcards === 0 && (masks[i] & ~parsed.mask) !== 0) {
      continue;
    }

    if (options.allowReuse) {
      if (parsed.wildcards === 0) {
        // Bitmask already guaranteed every letter exists in available set
      } else {
        // With reuse + wildcard, any letter is allowed
      }
      if (!shouldKeepWord(word, index, options)) continue;
      const wildcardIndices: number[] = [];
      if (parsed.wildcards > 0) {
        for (let j = 0; j < len; j++) {
          const code = word.charCodeAt(j) - CHAR_CODE_A;
          if (parsed.counts[code] === 0) wildcardIndices.push(j);
        }
      }
      results.push({
        word: word.toUpperCase(),
        length: len,
        score: calculateWordScore(word, wildcardIndices),
        isCommon: commonSet.has(word),
        usesWildcard: wildcardIndices.length > 0,
        wildcardIndices,
      });
      continue;
    }

    // Respect exact letter counts (with optional wildcards)
    let wildcardsUsed = 0;
    let valid = true;
    const wildcardIndices: number[] = [];

    for (let j = 0; j < len; j++) {
      const code = word.charCodeAt(j) - CHAR_CODE_A;
      usedCounts[code]++;
      if (usedCounts[code] > parsed.counts[code]) {
        wildcardsUsed++;
        if (wildcardsUsed > parsed.wildcards) {
          valid = false;
          // Roll back touched counts up to j
          for (let k = 0; k <= j; k++) {
            usedCounts[word.charCodeAt(k) - CHAR_CODE_A] = 0;
          }
          break;
        }
        wildcardIndices.push(j);
      }
    }

    if (valid) {
      for (let j = 0; j < len; j++) {
        usedCounts[word.charCodeAt(j) - CHAR_CODE_A] = 0;
      }
      if (!shouldKeepWord(word, index, options)) continue;
      results.push({
        word: word.toUpperCase(),
        length: len,
        score: calculateWordScore(word, wildcardIndices),
        isCommon: commonSet.has(word),
        usesWildcard: wildcardIndices.length > 0,
        wildcardIndices,
      });
    }
  }

  results.sort((a, b) => b.length - a.length || b.score - a.score || a.word.localeCompare(b.word));
  return results;
}

const CARDINAL_DIRS: Array<{ dr: number; dc: number; code: WordDirectionCode; label: string }> = [
  { dr: 0, dc: 1, code: 'E', label: 'Right' },
  { dr: 0, dc: -1, code: 'W', label: 'Left' },
  { dr: 1, dc: 0, code: 'S', label: 'Down' },
  { dr: -1, dc: 0, code: 'N', label: 'Up' },
];

const DIAGONAL_DIRS: Array<{ dr: number; dc: number; code: WordDirectionCode; label: string }> = [
  { dr: 1, dc: 1, code: 'SE', label: 'Down-Right' },
  { dr: 1, dc: -1, code: 'SW', label: 'Down-Left' },
  { dr: -1, dc: 1, code: 'NE', label: 'Up-Right' },
  { dr: -1, dc: -1, code: 'NW', label: 'Up-Left' },
];

function normalizeGrid(grid: string[][]): string[][] {
  return grid
    .map((row) =>
      row.map((cell) => {
        const up = String(cell ?? '').toUpperCase().trim();
        if (up === '?' || up === '*' || up === '_') return '?';
        if (up === 'QU') return 'QU';
        const m = up.match(/[A-Z]/);
        return m ? m[0] : '';
      })
    )
    .filter((row) => row.length > 0);
}

/**
 * Solves Boggle grids (4x4, 5x5, 6x6, or custom dimensions) using Trie + DFS.
 * Never reuses the same tile within a word, supports QU tiles and ? wildcards,
 * and saves the exact tile path for every discovered word.
 */
export function solveBoggle(
  rawGrid: string[][],
  index: DictionaryIndex,
  options: SolveOptions
): WordResult[] {
  const grid = normalizeGrid(rawGrid);
  const rows = grid.length;
  if (rows === 0) return [];
  const cols = grid.reduce((m, r) => Math.max(m, r.length), 0);
  if (cols === 0) return [];

  const minLen = Math.max(2, options.minLength);
  const maxLen = Math.max(minLen, options.maxLength);
  const dirs = options.allowDiagonal ? [...CARDINAL_DIRS, ...DIAGONAL_DIRS] : CARDINAL_DIRS;

  const { trie, commonSet } = index;
  const visited: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
  const foundMap = new Map<string, WordResult>();
  const path: GridPoint[] = [];

  // Guard against combinatorial explosion if a huge grid has many wildcards
  const MAX_VISITS = 350000;
  let visits = 0;

  function stepToken(
    nodeIdx: number,
    token: string,
    wordSoFar: string,
    wildcardIndices: number[],
    r: number,
    c: number
  ): void {
    if (visits > MAX_VISITS) return;

    if (token === '?') {
      const children = trie.getChildren(nodeIdx);
      for (const [offset, nextIdx] of children) {
        const ch = String.fromCharCode(CHAR_CODE_A + offset);
        const nextWord = wordSoFar + ch;
        const nextWildcards = [...wildcardIndices, wordSoFar.length];
        continueFromNode(nextIdx, nextWord, nextWildcards, r, c);
      }
      return;
    }

    let currNode = nodeIdx;
    for (let i = 0; i < token.length; i++) {
      const code = token.toLowerCase().charCodeAt(i) - CHAR_CODE_A;
      if (code < 0 || code > 25) return;
      currNode = trie.getChild(currNode, code);
      if (currNode === -1) return;
    }

    const nextWord = wordSoFar + token.toLowerCase();
    continueFromNode(currNode, nextWord, wildcardIndices, r, c);
  }

  function continueFromNode(
    nodeIdx: number,
    wordSoFar: string,
    wildcardIndices: number[],
    r: number,
    c: number
  ): void {
    visits++;
    if (visits > MAX_VISITS) return;

    const len = wordSoFar.length;
    if (len > maxLen) return;

    visited[r][c] = true;
    path.push({ row: r, col: c });

    if (len >= minLen && trie.isWordNode(nodeIdx)) {
      if (shouldKeepWord(wordSoFar, index, options)) {
        const upper = wordSoFar.toUpperCase();
        const existing = foundMap.get(upper);
        const score = calculateWordScore(wordSoFar, wildcardIndices);
        // Prefer paths that use fewer wildcards (higher score)
        if (!existing || score > existing.score) {
          foundMap.set(upper, {
            word: upper,
            length: len,
            score,
            isCommon: commonSet.has(wordSoFar),
            usesWildcard: wildcardIndices.length > 0,
            wildcardIndices: wildcardIndices.slice(),
            path: path.map((pt) => ({ row: pt.row, col: pt.col })),
            start: { row: path[0].row, col: path[0].col },
            end: { row: r, col: c },
          });
        }
      }
    }

    if (len < maxLen) {
      for (let d = 0; d < dirs.length; d++) {
        const nr = r + dirs[d].dr;
        const nc = c + dirs[d].dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= grid[nr].length) continue;
        if (visited[nr][nc]) continue;
        const cell = grid[nr][nc];
        if (!cell) continue;
        stepToken(nodeIdx, cell, wordSoFar, wildcardIndices, nr, nc);
      }
    }

    path.pop();
    visited[r][c] = false;
  }

  const root = trie.getRoot();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      if (!cell) continue;
      stepToken(root, cell, '', [], r, c);
    }
  }

  const results = Array.from(foundMap.values());
  results.sort((a, b) => b.length - a.length || b.score - a.score || a.word.localeCompare(b.word));
  return results;
}

/**
 * Solves Word Search grids across 8 directions (or 4 cardinal when allowDiagonal=false).
 * Returns exact start/end coordinates, tile path, and direction for every word found.
 */
export function solveWordSearch(
  rawGrid: string[][],
  index: DictionaryIndex,
  options: SolveOptions
): WordResult[] {
  const grid = normalizeGrid(rawGrid);
  const rows = grid.length;
  if (rows === 0) return [];

  const minLen = Math.max(2, options.minLength);
  const maxLen = Math.max(minLen, options.maxLength);
  const dirs = options.allowDiagonal ? [...CARDINAL_DIRS, ...DIAGONAL_DIRS] : CARDINAL_DIRS;

  const { trie, commonSet } = index;
  const foundMap = new Map<string, WordResult>();
  const root = trie.getRoot();

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const startCell = grid[r][c];
      if (!startCell) continue;

      for (const dir of dirs) {
        let nodeIdx = root;
        let word = '';
        const path: GridPoint[] = [];
        const wildcardIndices: number[] = [];
        let cr = r;
        let cc = c;

        // Recursive ray traversal handles rare '?' wildcard tiles while staying O(len) otherwise
        const walkRay = (nIdx: number, w: string, rr: number, cc2: number, wIdx: number[]) => {
          if (rr < 0 || rr >= rows || cc2 < 0 || cc2 >= grid[rr].length) return;
          const token = grid[rr][cc2];
          if (!token) return;

          if (token === '?') {
            const children = trie.getChildren(nIdx);
            for (const [offset, nextNode] of children) {
              const ch = String.fromCharCode(CHAR_CODE_A + offset);
              const nw = w + ch;
              if (nw.length > maxLen) continue;
              const nextPath = [...path, { row: rr, col: cc2 }];
              const nextWild = [...wIdx, w.length];
              if (nw.length >= minLen && trie.isWordNode(nextNode)) {
                if (shouldKeepWord(nw, index, options)) {
                  const upper = nw.toUpperCase();
                  if (!foundMap.has(upper)) {
                    foundMap.set(upper, {
                      word: upper,
                      length: nw.length,
                      score: calculateWordScore(nw, nextWild),
                      isCommon: commonSet.has(nw),
                      usesWildcard: true,
                      wildcardIndices: nextWild,
                      path: nextPath,
                      start: { row: r, col: c },
                      end: { row: rr, col: cc2 },
                      direction: dir.code,
                      directionLabel: dir.label,
                    });
                  }
                }
              }
              path.push({ row: rr, col: cc2 });
              walkRay(nextNode, nw, rr + dir.dr, cc2 + dir.dc, nextWild);
              path.pop();
            }
            return;
          }

          let nextNode = nIdx;
          for (let k = 0; k < token.length; k++) {
            const code = token.toLowerCase().charCodeAt(k) - CHAR_CODE_A;
            if (code < 0 || code > 25) return;
            nextNode = trie.getChild(nextNode, code);
            if (nextNode === -1) return;
          }
          const nw = w + token.toLowerCase();
          if (nw.length > maxLen) return;
          path.push({ row: rr, col: cc2 });

          if (nw.length >= minLen && trie.isWordNode(nextNode)) {
            if (shouldKeepWord(nw, index, options)) {
              const upper = nw.toUpperCase();
              const existing = foundMap.get(upper);
              const score = calculateWordScore(nw, wIdx);
              if (!existing || score > existing.score) {
                foundMap.set(upper, {
                  word: upper,
                  length: nw.length,
                  score,
                  isCommon: commonSet.has(nw),
                  usesWildcard: wIdx.length > 0,
                  wildcardIndices: wIdx.slice(),
                  path: path.map((pt) => ({ row: pt.row, col: pt.col })),
                  start: { row: r, col: c },
                  end: { row: rr, col: cc2 },
                  direction: dir.code,
                  directionLabel: dir.label,
                });
              }
            }
          }

          walkRay(nextNode, nw, rr + dir.dr, cc2 + dir.dc, wIdx);
          path.pop();
        };

        // Fast non-recursive path when there are no wildcards along the ray
        let hasWildcardAhead = false;
        while (cr >= 0 && cr < rows && cc >= 0 && cc < grid[cr].length && word.length < maxLen) {
          const token = grid[cr][cc];
          if (!token) break;
          if (token === '?') {
            hasWildcardAhead = true;
            break;
          }
          let valid = true;
          for (let k = 0; k < token.length; k++) {
            const code = token.toLowerCase().charCodeAt(k) - CHAR_CODE_A;
            if (code < 0 || code > 25) {
              valid = false;
              break;
            }
            nodeIdx = trie.getChild(nodeIdx, code);
            if (nodeIdx === -1) {
              valid = false;
              break;
            }
          }
          if (!valid) break;
          word += token.toLowerCase();
          path.push({ row: cr, col: cc });

          if (word.length >= minLen && trie.isWordNode(nodeIdx)) {
            if (shouldKeepWord(word, index, options)) {
              const upper = word.toUpperCase();
              if (!foundMap.has(upper)) {
                foundMap.set(upper, {
                  word: upper,
                  length: word.length,
                  score: calculateWordScore(word),
                  isCommon: commonSet.has(word),
                  usesWildcard: false,
                  wildcardIndices: [],
                  path: path.map((pt) => ({ row: pt.row, col: pt.col })),
                  start: { row: r, col: c },
                  end: { row: cr, col: cc },
                  direction: dir.code,
                  directionLabel: dir.label,
                });
              }
            }
          }

          cr += dir.dr;
          cc += dir.dc;
        }

        if (hasWildcardAhead) {
          walkRay(nodeIdx, word, cr, cc, wildcardIndices);
        }
      }
    }
  }

  const results = Array.from(foundMap.values());
  results.sort((a, b) => b.length - a.length || b.score - a.score || a.word.localeCompare(b.word));
  return results;
}

/**
 * Finds all exact straight-line occurrences of a specific target word in a Word Search grid.
 */
export function findSpecificWordInGrid(
  rawGrid: string[][],
  targetWord: string,
  allowDiagonal = true,
  index?: DictionaryIndex
): WordResult[] {
  const grid = normalizeGrid(rawGrid);
  const rows = grid.length;
  const clean = targetWord.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (rows === 0 || clean.length < 2) return [];

  const dirs = allowDiagonal ? [...CARDINAL_DIRS, ...DIAGONAL_DIRS] : CARDINAL_DIRS;
  const matches: WordResult[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      for (const dir of dirs) {
        let cr = r;
        let cc = c;
        let pos = 0;
        const path: GridPoint[] = [];
        const wildcardIndices: number[] = [];

        while (pos < clean.length && cr >= 0 && cr < rows && cc >= 0 && cc < grid[cr].length) {
          const token = grid[cr][cc].toLowerCase();
          if (!token) break;
          if (token === '?') {
            wildcardIndices.push(pos);
            path.push({ row: cr, col: cc });
            pos += 1;
          } else if (clean.startsWith(token, pos)) {
            path.push({ row: cr, col: cc });
            pos += token.length;
          } else {
            break;
          }
          cr += dir.dr;
          cc += dir.dc;
        }

        if (pos === clean.length && path.length > 0) {
          matches.push({
            word: clean.toUpperCase(),
            length: clean.length,
            score: calculateWordScore(clean, wildcardIndices),
            isCommon: index ? index.commonSet.has(clean) : false,
            usesWildcard: wildcardIndices.length > 0,
            wildcardIndices,
            path,
            start: path[0],
            end: path[path.length - 1],
            direction: dir.code,
            directionLabel: dir.label,
          });
        }
      }
    }
  }

  return matches;
}

export function solvePuzzle(
  puzzle: PuzzleInput,
  index: DictionaryIndex,
  options: SolveOptions
): SolveOutput {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let results: WordResult[];
  let incomplete = false;
  let searchLimitNote: string | undefined;

  if (puzzle.gameMode === 'hex-sliding' && puzzle.hexBoard) {
    const hexOut = solveHexBoard(puzzle.hexBoard, index, options);
    results = hexOut.results;
    incomplete = hexOut.incomplete;
    searchLimitNote = hexOut.searchLimitNote;
  } else if (puzzle.gameMode === 'boggle') {
    results = solveBoggle(puzzle.grid, index, options);
  } else if (puzzle.gameMode === 'word-search') {
    results = solveWordSearch(puzzle.grid, index, options);
  } else {
    // Letter Wheel, Scrambled Letters, Scrabble Letter Rack, Custom
    const sourceLetters =
      puzzle.letters && puzzle.letters.trim().length > 0
        ? puzzle.letters
        : puzzle.grid.flat().join('');
    results = solveLetterSet(sourceLetters, index, options);
    if (puzzle.gameMode === 'scrabble') {
      results.sort((a, b) => b.score - a.score || b.length - a.length || a.word.localeCompare(b.word));
    }
  }

  const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const baseStats = buildStats(results, endTime - startTime, index.words.length);
  return {
    results,
    stats: {
      ...baseStats,
      incomplete,
      searchLimitNote,
    },
    incomplete,
    searchLimitNote,
  };
}
