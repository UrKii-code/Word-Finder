import type {
  DictionaryId,
  HexBoardData,
  PuzzleInput,
  SolveOptions,
  SolveOutput,
  WordResult,
} from '../types.ts';
import {
  buildDictionaryIndex,
  findSpecificWordInGrid,
  solvePuzzle,
  type DictionaryIndex,
} from '../engine/solver.ts';
import { findSpecificWordInHexBoard } from '../engine/hexSolver.ts';

type WorkerRequest =
  | { id: number; type: 'load'; dictionary: DictionaryId }
  | { id: number; type: 'solve'; puzzle: PuzzleInput; options: SolveOptions }
  | {
      id: number;
      type: 'findWord';
      grid: string[][];
      word: string;
      allowDiagonal: boolean;
      dictionary: DictionaryId;
    }
  | {
      id: number;
      type: 'findHexWord';
      hexBoard: HexBoardData;
      word: string;
      dictionary: DictionaryId;
    };

type WorkerResponse =
  | { id: number; ok: true; type: 'loaded'; dictionary: DictionaryId; wordCount: number }
  | { id: number; ok: true; type: 'solved'; payload: SolveOutput }
  | { id: number; ok: true; type: 'foundWord'; matches: WordResult[]; inDictionary: boolean }
  | { id: number; ok: false; error: string };

const indexCache = new Map<DictionaryId, DictionaryIndex>();
let commonWordsCache: string[] | null = null;
let properAbbrevCache: string[] | null = null;

async function fetchLines(url: string): Promise<string[]> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Could not load dictionary file (${url}): HTTP ${res.status}`);
  }
  const text = await res.text();
  return text.split(/\r?\n/).filter((line) => line.length >= 2);
}

async function ensureDictionary(dictionary: DictionaryId): Promise<DictionaryIndex> {
  const existing = indexCache.get(dictionary);
  if (existing) return existing;

  if (!commonWordsCache) {
    commonWordsCache = await fetchLines('/dictionaries/common.txt');
  }
  if (!properAbbrevCache) {
    properAbbrevCache = await fetchLines('/dictionaries/proper-abbrev.txt');
  }

  let words: string[];
  if (dictionary === 'common') {
    words = commonWordsCache;
  } else {
    words = await fetchLines(`/dictionaries/${dictionary}.txt`);
  }

  const built = buildDictionaryIndex(words, commonWordsCache, properAbbrevCache);
  indexCache.set(dictionary, built);
  return built;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'load') {
      const idx = await ensureDictionary(msg.dictionary);
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        type: 'loaded',
        dictionary: msg.dictionary,
        wordCount: idx.words.length,
      };
      self.postMessage(reply);
      return;
    }

    if (msg.type === 'solve') {
      const idx = await ensureDictionary(msg.options.dictionary);
      const payload = solvePuzzle(msg.puzzle, idx, msg.options);
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        type: 'solved',
        payload,
      };
      self.postMessage(reply);
      return;
    }

    if (msg.type === 'findWord') {
      const idx = await ensureDictionary(msg.dictionary);
      const matches = findSpecificWordInGrid(msg.grid, msg.word, msg.allowDiagonal, idx);
      const clean = msg.word.trim().toLowerCase().replace(/[^a-z]/g, '');
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        type: 'foundWord',
        matches,
        inDictionary: idx.wordSet.has(clean),
      };
      self.postMessage(reply);
      return;
    }

    if (msg.type === 'findHexWord') {
      const idx = await ensureDictionary(msg.dictionary);
      const matches = findSpecificWordInHexBoard(msg.hexBoard, msg.word, idx);
      const clean = msg.word.trim().toLowerCase().replace(/[^a-z]/g, '');
      const reply: WorkerResponse = {
        id: msg.id,
        ok: true,
        type: 'foundWord',
        matches,
        inDictionary: idx.wordSet.has(clean),
      };
      self.postMessage(reply);
    }
  } catch (err) {
    const reply: WorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : 'Word solver worker failed.',
    };
    self.postMessage(reply);
  }
};
