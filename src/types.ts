export type GameMode =
  | 'letter-wheel'
  | 'scrambled'
  | 'boggle'
  | 'word-search'
  | 'scrabble'
  | 'custom';

export type DictionaryId = 'common' | 'standard' | 'comprehensive';

export type ThemeMode = 'dark' | 'light';

export type NavTab = 'home' | 'scanner' | 'results' | 'history' | 'settings';

export type SortOption = 'length' | 'score' | 'alpha';

export type WordDirectionCode = 'E' | 'W' | 'S' | 'N' | 'SE' | 'SW' | 'NE' | 'NW';

export interface GridPoint {
  row: number;
  col: number;
}

export interface RecognitionPosition {
  char: string;
  row: number;
  col: number;
  confidence: number;
}

export interface RecognitionResult {
  gameMode: GameMode;
  letters: string;
  rows: number;
  cols: number;
  grid: string[][];
  positions: RecognitionPosition[];
  confidence: number;
  notes: string;
  engine: 'gemini-vision' | 'local-ocr' | 'manual';
}

export interface UserSettings {
  theme: ThemeMode;
  minLength: number;
  maxLength: number;
  dictionary: DictionaryId;
  commonWordsOnly: boolean;
  excludeProperAndAbbrevs: boolean;
  allowRepeatedLetters: boolean;
  allowDiagonal: boolean;
  defaultGameMode: GameMode;
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'dark',
  minLength: 3,
  maxLength: 15,
  dictionary: 'comprehensive',
  commonWordsOnly: false,
  excludeProperAndAbbrevs: true,
  allowRepeatedLetters: false,
  allowDiagonal: true,
  defaultGameMode: 'letter-wheel',
};

export interface WordResult {
  word: string;
  length: number;
  score: number;
  isCommon: boolean;
  usesWildcard: boolean;
  wildcardIndices: number[];
  path?: GridPoint[];
  start?: GridPoint;
  end?: GridPoint;
  direction?: WordDirectionCode;
  directionLabel?: string;
}

export interface PuzzleInput {
  id?: string;
  title?: string;
  gameMode: GameMode;
  letters: string;
  grid: string[][];
  rows: number;
  cols: number;
  imageDataUrl?: string;
  recognitionConfidence?: number;
  recognitionEngine?: 'gemini-vision' | 'local-ocr' | 'manual';
}

export interface SolveOptions {
  minLength: number;
  maxLength: number;
  allowReuse: boolean;
  allowDiagonal: boolean;
  commonWordsOnly: boolean;
  excludeProperAndAbbrevs: boolean;
  dictionary: DictionaryId;
}

export interface SolveStats {
  totalWords: number;
  longestWord: string;
  longestLength: number;
  highestScoringWord: string;
  highestScore: number;
  durationMs: number;
  dictionarySize: number;
}

export interface SolveOutput {
  results: WordResult[];
  stats: SolveStats;
  targetMatches?: WordResult[];
}

export interface PuzzleHistoryRecord {
  id: string;
  createdAt: number;
  title: string;
  gameMode: GameMode;
  letters: string;
  grid: string[][];
  rows: number;
  cols: number;
  totalWords: number;
  longestWord: string;
  highestScore: number;
  dictionary: DictionaryId;
  thumbnailDataUrl?: string;
  recognitionConfidence?: number;
  recognitionEngine?: 'gemini-vision' | 'local-ocr' | 'manual';
}

export interface FavouriteWord {
  word: string;
  score: number;
  gameMode: GameMode;
  savedAt: number;
  definition?: string;
}

export interface CachedDefinition {
  word: string;
  phonetic?: string;
  meanings: Array<{
    partOfSpeech: string;
    definitions: Array<{
      definition: string;
      example?: string;
    }>;
  }>;
  fetchedAt: number;
  found: boolean;
}

export interface SamplePuzzle {
  id: string;
  title: string;
  subtitle: string;
  gameMode: GameMode;
  letters: string;
  grid: string[][];
  rows: number;
  cols: number;
}

export const GAME_MODE_META: Record<
  GameMode,
  { label: string; shortLabel: string; description: string; isGrid: boolean }
> = {
  'letter-wheel': {
    label: 'Letter Wheel',
    shortLabel: 'Wheel',
    description: 'Build words from a circular wheel of letters.',
    isGrid: false,
  },
  scrambled: {
    label: 'Scrambled Letters',
    shortLabel: 'Scrambled',
    description: 'Unscramble anagrams and all shorter combinations.',
    isGrid: false,
  },
  boggle: {
    label: 'Boggle Grid',
    shortLabel: 'Boggle',
    description: 'Chain adjacent tiles horizontally, vertically, or diagonally.',
    isGrid: true,
  },
  'word-search': {
    label: 'Word Search',
    shortLabel: 'Word Search',
    description: 'Scan full letter grids in straight lines across 8 directions.',
    isGrid: true,
  },
  scrabble: {
    label: 'Scrabble Letter Rack',
    shortLabel: 'Scrabble',
    description: 'Rank rack plays with standard tile scores and ? blank wildcards.',
    isGrid: false,
  },
  custom: {
    label: 'Custom Letter Input',
    shortLabel: 'Custom',
    description: 'Flexible letter solver with custom reuse, length, and wildcard rules.',
    isGrid: false,
  },
};

export interface DictionaryMeta {
  version: string;
  dictionaries: Record<
    DictionaryId,
    {
      label: string;
      description: string;
      license: string;
      count: number;
      file: string;
      bytes: number;
    }
  >;
  properAbbrevCount: number;
}
