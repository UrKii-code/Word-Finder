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
  | { id: number; type: 'load'; dictionary: DictionaryId; baseUrl?: string }
  | { id: number; type: 'solve'; puzzle: PuzzleInput; options: SolveOptions; baseUrl?: string }
  | {
      id: number;
      type: 'findWord';
      grid: string[][];
      word: string;
      allowDiagonal: boolean;
      dictionary: DictionaryId;
      baseUrl?: string;
    }
  | {
      id: number;
      type: 'findHexWord';
      hexBoard: HexBoardData;
      word: string;
      dictionary: DictionaryId;
      baseUrl?: string;
    };

type WorkerResponse =
  | { id: number; ok: true; type: 'loaded'; dictionary: DictionaryId; wordCount: number }
  | { id: number; ok: true; type: 'solved'; payload: SolveOutput }
  | { id: number; ok: true; type: 'foundWord'; matches: WordResult[]; inDictionary: boolean }
  | { id: number; ok: false; error: string };

const indexCache = new Map<DictionaryId, DictionaryIndex>();
let commonWordsCache: string[] | null = null;
let properAbbrevCache: string[] | null = null;
let currentBaseUrl: string =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/';

function normalizeBaseUrl(raw?: string): string {
  const value = (raw || currentBaseUrl || '/').trim();
  if (value.startsWith('http://') || value.startsWith('https://')) {
    return value.endsWith('/') ? value : `${value}/`;
  }
  const withLeading = value.startsWith('/') ? value : `/${value}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

function resolveDictionaryUrl(fileName: string, baseUrl?: string): string {
  const base = normalizeBaseUrl(baseUrl);
  const cleanFile = fileName.replace(/^\/+/, '');
  return `${base}dictionaries/${cleanFile}`;
}

async function fetchLines(fileName: string, baseUrl?: string): Promise<string[]> {
  const url = resolveDictionaryUrl(fileName, baseUrl);
  let res: Response;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new Error(
      `Could not download dictionary (${url}). Check your connection and try again.`
    );
  }
  if (!res.ok) {
    throw new Error(
      `Could not load dictionary file (${url}): HTTP ${res.status}.`
    );
  }
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error(
      `Dictionary file (${url}) returned an HTML page instead of word data. Verify the deployment base path includes all public dictionary files.`
    );
  }
  const text = await res.text();
  if (/^\s*<!doctype html/i.test(text) || /^\s*<html/i.test(text)) {
    throw new Error(
      `Dictionary file (${url}) returned HTML instead of word data.`
    );
  }
  return text.split(/\r?\n/).filter((line) => line.length >= 2);
}

async function ensureDictionary(
  dictionary: DictionaryId,
  baseUrl?: string
): Promise<DictionaryIndex> {
  if (baseUrl) currentBaseUrl = normalizeBaseUrl(baseUrl);
  const existing = indexCache.get(dictionary);
  if (existing) return existing;

  if (!commonWordsCache) {
    commonWordsCache = await fetchLines('common.txt', baseUrl);
  }
  if (!properAbbrevCache) {
    properAbbrevCache = await fetchLines('proper-abbrev.txt', baseUrl);
  }

  let words: string[];
  if (dictionary === 'common') {
    words = commonWordsCache;
  } else {
    words = await fetchLines(`${dictionary}.txt`, baseUrl);
  }

  if (words.length === 0) {
    throw new Error(`Dictionary "${dictionary}" was empty or could not be parsed.`);
  }

  const built = buildDictionaryIndex(words, commonWordsCache, properAbbrevCache);
  indexCache.set(dictionary, built);
  return built;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.baseUrl) currentBaseUrl = normalizeBaseUrl(msg.baseUrl);
  try {
    if (msg.type === 'load') {
      const idx = await ensureDictionary(msg.dictionary, msg.baseUrl);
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
