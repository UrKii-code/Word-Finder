import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDictionaryIndex,
  findSpecificWordInGrid,
  solveBoggle,
  solveLetterSet,
  solvePuzzle,
  solveWordSearch,
} from '../solver.ts';
import { calculateWordScore } from '../scoring.ts';
import { WordTrie } from '../trie.ts';
import type { SolveOptions } from '../../types.ts';

function loadRealDictionary() {
  const dictPath = path.resolve(process.cwd(), 'public/dictionaries/comprehensive.txt');
  const commonPath = path.resolve(process.cwd(), 'public/dictionaries/common.txt');
  const abbrevPath = path.resolve(process.cwd(), 'public/dictionaries/proper-abbrev.txt');
  const words = fs.readFileSync(dictPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const common = fs.readFileSync(commonPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const abbrevs = fs.readFileSync(abbrevPath, 'utf8').split(/\r?\n/).filter(Boolean);
  return buildDictionaryIndex(words, common, abbrevs);
}

const baseOptions: SolveOptions = {
  minLength: 3,
  maxLength: 15,
  allowReuse: false,
  allowDiagonal: true,
  commonWordsOnly: false,
  excludeProperAndAbbrevs: false,
  dictionary: 'comprehensive',
};

describe('WordTrie', () => {
  it('supports exact lookup and prefix pruning', () => {
    const trie = new WordTrie(['stone', 'stoner', 'tone', 'toners']);
    expect(trie.has('stone')).toBe(true);
    expect(trie.has('stoner')).toBe(true);
    expect(trie.has('ston')).toBe(false);
    expect(trie.hasPrefix('ston')).toBe(true);
    expect(trie.hasPrefix('xyz')).toBe(false);
    expect(trie.wordCount).toBe(4);
  });
});

describe('Scrabble scoring', () => {
  it('scores standard letters and treats wildcard blanks as 0 points', () => {
    expect(calculateWordScore('QUIZ')).toBe(22);
    expect(calculateWordScore('QUIZ', [0])).toBe(12); // Q as blank = 0
    expect(calculateWordScore('STONER')).toBe(6);
  });
});

describe('Word solving engine (against real 277k dictionary)', () => {
  const index = loadRealDictionary();

  it('finds all prompt example words for STONER with no duplicates', () => {
    const results = solveLetterSet('STONER', index, baseOptions);
    const words = results.map((r) => r.word);
    const uniqueWords = new Set(words);
    expect(uniqueWords.size).toBe(words.length);

    const expected = [
      'STONER',
      'TONERS',
      'STONE',
      'NOTES',
      'TONES',
      'ONSET',
      'STORE',
      'TONE',
      'NOTE',
      'ROSE',
      'REST',
      'SENT',
      'SORT',
      'ONE',
      'TEN',
      'SON',
      'NET',
      'SET',
      'TOE',
    ];
    for (const w of expected) {
      expect(uniqueWords.has(w)).toBe(true);
    }
    // Must never exceed available letter counts when allowReuse is false
    expect(uniqueWords.has('STREET')).toBe(false);
  });

  it('respects repeated letters and allowReuse toggle', () => {
    const noReuse = solveLetterSet('STONER', index, { ...baseOptions, allowReuse: false });
    expect(noReuse.some((r) => r.word === 'STREET')).toBe(false);

    const withReuse = solveLetterSet('STONER', index, { ...baseOptions, allowReuse: true, maxLength: 7 });
    expect(withReuse.some((r) => r.word === 'STREET')).toBe(true);
    expect(withReuse.some((r) => r.word === 'ROOSTER')).toBe(true);
  });

  it('handles blank wildcard tiles (?) and assigns 0 points to wildcard slots', () => {
    const results = solveLetterSet('QUARTE?', index, {
      ...baseOptions,
      minLength: 4,
      maxLength: 7,
    });
    const quartz = results.find((r) => r.word === 'QUARTZ');
    expect(quartz).toBeDefined();
    expect(quartz?.usesWildcard).toBe(true);
    // Q(10)+U(1)+A(1)+R(1)+T(1)+Z(0 wildcard) = 14
    expect(quartz?.score).toBe(14);
  });

  it('filters common words only and enforces min/max length', () => {
    const common = solveLetterSet('STONER', index, {
      ...baseOptions,
      minLength: 5,
      maxLength: 5,
      commonWordsOnly: true,
    });
    expect(common.length).toBeGreaterThan(0);
    expect(common.every((r) => r.length === 5 && r.isCommon)).toBe(true);
  });

  it('solves 4x4 Boggle grids with QU cubes and saves valid adjacent paths', () => {
    const grid = [
      ['S', 'T', 'A', 'R'],
      ['L', 'O', 'N', 'E'],
      ['P', 'I', 'D', 'G'],
      ['QU', 'E', 'S', 'T'],
    ];
    const results = solveBoggle(grid, index, { ...baseOptions, minLength: 3 });
    const quest = results.find((r) => r.word === 'QUEST');
    expect(quest).toBeDefined();
    expect(quest?.path?.length).toBe(4); // QU + E + S + T

    // Verify no tile is reused in any discovered Boggle path
    for (const r of results.slice(0, 50)) {
      const seen = new Set(r.path!.map((p) => `${p.row},${p.col}`));
      expect(seen.size).toBe(r.path!.length);
    }

    // Disabling diagonals removes diagonal-only words
    const ortho = solveBoggle(grid, index, { ...baseOptions, minLength: 3, allowDiagonal: false });
    expect(ortho.length).toBeLessThan(results.length);
  });

  it('solves Word Search grids in all 8 directions and finds specific target words', () => {
    const grid = [
      ['P', 'U', 'Z', 'Z', 'L', 'E', 'K', 'T'],
      ['L', 'S', 'E', 'A', 'R', 'C', 'H', 'I'],
      ['A', 'W', 'O', 'R', 'D', 'B', 'A', 'L'],
      ['N', 'G', 'A', 'M', 'E', 'O', 'R', 'E'],
      ['E', 'R', 'S', 'T', 'O', 'N', 'E', 'S'],
      ['T', 'I', 'M', 'E', 'R', 'D', 'A', 'M'],
      ['S', 'D', 'I', 'R', 'G', 'R', 'A', 'C'],
      ['B', 'R', 'A', 'I', 'N', 'W', 'A', 'Y'],
    ];
    const results = solveWordSearch(grid, index, { ...baseOptions, minLength: 4 });
    const puzzle = results.find((r) => r.word === 'PUZZLE');
    expect(puzzle).toBeDefined();
    expect(puzzle?.direction).toBe('E');
    expect(puzzle?.start).toEqual({ row: 0, col: 0 });
    expect(puzzle?.end).toEqual({ row: 0, col: 5 });

    // Both downward (col 1, rows 3..6) and reversed horizontal (row 6, cols 4..1) GRID exist
    const gridHits = findSpecificWordInGrid(grid, 'GRID', true, index);
    expect(gridHits.some((h) => h.direction === 'W')).toBe(true);
    expect(gridHits.some((h) => h.direction === 'S')).toBe(true);
  });

  it('sorts Scrabble rack output by highest score first', () => {
    const out = solvePuzzle(
      {
        gameMode: 'scrabble',
        letters: 'QUARTE?',
        grid: [['Q', 'U', 'A', 'R', 'T', 'E', '?']],
        rows: 1,
        cols: 7,
      },
      index,
      { ...baseOptions, minLength: 2 }
    );
    expect(out.stats.totalWords).toBeGreaterThan(50);
    expect(out.results[0].score).toBe(out.stats.highestScore);
  });
});
