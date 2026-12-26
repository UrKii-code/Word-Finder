import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Loader2,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import {
  GAME_MODE_META,
  type CachedDefinition,
  type FavouriteWord,
  type PuzzleInput,
  type SolveOutput,
  type SortOption,
  type UserSettings,
  type WordResult,
} from '../types.ts';
import { lookupWordDefinition } from '../services/definitionService.ts';
import { solverClient } from '../engine/solverClient.ts';
import { GridBoardVisual, LetterWheelVisual, ScrabbleRackVisual } from './LetterVisuals.tsx';
import { HexBoardVisual } from './HexBoardVisual.tsx';

interface ResultsViewProps {
  puzzle: PuzzleInput;
  output: SolveOutput;
  settings: UserSettings;
  favourites: FavouriteWord[];
  onToggleFavourite: (word: WordResult) => void;
  onEditPuzzle: () => void;
  onNewPuzzle: () => void;
}

type LengthFilter = 'all' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '8+' | '9+';

const STANDARD_LENGTH_TABS: Array<{ id: LengthFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: '2', label: '2' },
  { id: '3', label: '3' },
  { id: '4', label: '4' },
  { id: '5', label: '5' },
  { id: '6', label: '6' },
  { id: '7', label: '7' },
  { id: '8+', label: '8+' },
];

const HEX_LENGTH_TABS: Array<{ id: LengthFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: '3', label: '3' },
  { id: '4', label: '4' },
  { id: '5', label: '5' },
  { id: '6', label: '6' },
  { id: '7', label: '7' },
  { id: '8', label: '8' },
  { id: '9+', label: '9+' },
];

const TARGET_PRESETS = [3, 4, 5, 6, 7, 8];

export const ResultsView: React.FC<ResultsViewProps> = ({
  puzzle,
  output,
  settings,
  favourites,
  onToggleFavourite,
  onEditPuzzle,
  onNewPuzzle,
}) => {
  const isHexMode = puzzle.gameMode === 'hex-sliding' && Boolean(puzzle.hexBoard);
  const isGridMode = puzzle.gameMode === 'boggle' || puzzle.gameMode === 'word-search';
  const hasInteractiveBoard = isHexMode || isGridMode;

  const initialTargetLength =
    puzzle.targetWordLength ?? puzzle.hexBoard?.targetWordLength ?? null;

  const [targetWordLength, setTargetWordLength] = useState<number | null>(initialTargetLength);
  const [customTargetInput, setCustomTargetInput] = useState<string>(
    initialTargetLength && initialTargetLength > 8 ? String(initialTargetLength) : ''
  );
  const [hexWordScope, setHexWordScope] = useState<'all' | 'common'>('all');
  const [showBonusWords, setShowBonusWords] = useState(false);

  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>(
    puzzle.gameMode === 'scrabble' ? 'score' : 'length'
  );
  const [query, setQuery] = useState('');
  const [selectedWord, setSelectedWord] = useState<WordResult | null>(() => {
    if (isHexMode && output.results.length > 0) {
      if (initialTargetLength) {
        const targetMatch =
          output.results.find((w) => w.length === initialTargetLength && w.isCommon) ??
          output.results.find((w) => w.length === initialTargetLength);
        if (targetMatch) return targetMatch;
      }
      return output.results[0];
    }
    return isGridMode && output.results.length > 0 ? output.results[0] : null;
  });

  // Specific-word finder (Word Search & Hexagonal Sliding Word)
  const [targetQuery, setTargetQuery] = useState('');
  const [targetSearching, setTargetSearching] = useState(false);
  const [targetFeedback, setTargetFeedback] = useState<{
    word: string;
    matches: WordResult[];
    inDictionary: boolean;
  } | null>(null);

  // Copy states
  const [copiedWord, setCopiedWord] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  // Definition modal state
  const [defModal, setDefModal] = useState<{
    word: string;
    loading: boolean;
    definition: CachedDefinition | null;
    message?: string;
  } | null>(null);

  // Pagination cap per length group so huge lists stay buttery fast on mobile
  const [expandedLengths, setExpandedLengths] = useState<Set<string>>(new Set());

  const favSet = useMemo(() => new Set(favourites.map((f) => f.word.toUpperCase())), [favourites]);
  const lengthTabs = isHexMode ? HEX_LENGTH_TABS : STANDARD_LENGTH_TABS;

  const matchesLengthFilter = (length: number, filter: LengthFilter): boolean => {
    if (filter === 'all') return true;
    if (filter === '8+') return length >= 8;
    if (filter === '9+') return length >= 9;
    return length === Number(filter);
  };

  const scopedResults = useMemo(() => {
    if (!isHexMode || hexWordScope === 'all') return output.results;
    return output.results.filter((item) => item.isCommon);
  }, [isHexMode, hexWordScope, output.results]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return scopedResults.filter((item) => {
      if (q && !item.word.includes(q)) return false;
      return matchesLengthFilter(item.length, lengthFilter);
    });
  }, [scopedResults, query, lengthFilter]);

  const sortList = (list: WordResult[], prioritizeCommon: boolean): WordResult[] => {
    const copy = list.slice();
    copy.sort((a, b) => {
      if (prioritizeCommon && a.isCommon !== b.isCommon) {
        return a.isCommon ? -1 : 1;
      }
      if (sortBy === 'score') {
        return b.score - a.score || b.length - a.length || a.word.localeCompare(b.word);
      }
      if (sortBy === 'alpha') {
        return a.word.localeCompare(b.word);
      }
      return b.length - a.length || b.score - a.score || a.word.localeCompare(b.word);
    });
    return copy;
  };

  const sorted = useMemo(
    () => sortList(filtered, isHexMode),
    [filtered, sortBy, isHexMode]
  );

  const groupWordsByLength = (list: WordResult[]) => {
    const groups = new Map<number, WordResult[]>();
    for (const item of list) {
      const bucket = groups.get(item.length);
      if (bucket) bucket.push(item);
      else groups.set(item.length, [item]);
    }
    const keys = Array.from(groups.keys()).sort((a, b) => b - a);
    return keys.map((len) => ({ length: len, words: groups.get(len)! }));
  };

  const groupedByLength = useMemo(() => groupWordsByLength(sorted), [sorted]);

  // Hex categorized sections: Target Answers, Other Valid Words (common), Bonus Words (uncommon)
  const hexCategories = useMemo(() => {
    if (!isHexMode) {
      return {
        targetAnswers: [] as WordResult[],
        otherValidGroups: [] as Array<{ length: number; words: WordResult[] }>,
        otherValidCount: 0,
        bonusGroups: [] as Array<{ length: number; words: WordResult[] }>,
        bonusCount: 0,
      };
    }

    const targetAnswers: WordResult[] = [];
    const otherValid: WordResult[] = [];
    const bonus: WordResult[] = [];

    for (const item of sorted) {
      if (targetWordLength !== null && item.length === targetWordLength) {
        targetAnswers.push(item);
      } else if (item.isCommon) {
        otherValid.push(item);
      } else {
        bonus.push(item);
      }
    }

    return {
      targetAnswers: sortList(targetAnswers, true),
      otherValidGroups: groupWordsByLength(otherValid),
      otherValidCount: otherValid.length,
      bonusGroups: groupWordsByLength(bonus),
      bonusCount: bonus.length,
    };
  }, [isHexMode, sorted, targetWordLength, sortBy]);

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        return true;
      } catch {
        return false;
      }
    }
  };

  const handleCopyOne = async (word: string) => {
    const ok = await copyText(word);
    if (ok) {
      setCopiedWord(word);
      window.setTimeout(() => setCopiedWord((prev) => (prev === word ? null : prev)), 1400);
    }
  };

  const handleCopyAll = async () => {
    if (sorted.length === 0) return;
    const ok = await copyText(sorted.map((w) => w.word).join(', '));
    if (ok) {
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    }
  };

  const handleOpenDefinition = async (word: string) => {
    setDefModal({ word, loading: true, definition: null });
    const res = await lookupWordDefinition(word);
    setDefModal({
      word,
      loading: false,
      definition: res.definition,
      message: res.message,
    });
  };

  const handleTargetWordSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = targetQuery.trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (clean.length < 2) return;
    setTargetSearching(true);
    try {
      const res =
        isHexMode && puzzle.hexBoard
          ? await solverClient.findHexWord(puzzle.hexBoard, clean, settings.dictionary)
          : await solverClient.findWord(
              puzzle.grid,
              clean,
              settings.allowDiagonal,
              settings.dictionary
            );
      if (isHexMode && res.matches.length > 0) {
        const primary = res.matches[0];
        const bundled: WordResult = {
          ...primary,
          altHexPaths: res.matches
            .slice(1)
            .map((m) => m.hexPath)
            .filter((p): p is string[] => Array.isArray(p) && p.length > 0),
        };
        setTargetFeedback({
          word: clean,
          matches: [bundled],
          inDictionary: res.inDictionary,
        });
        setSelectedWord(bundled);
      } else {
        setTargetFeedback({
          word: clean,
          matches: res.matches,
          inDictionary: res.inDictionary,
        });
        if (res.matches.length > 0) {
          setSelectedWord(res.matches[0]);
        }
      }
    } finally {
      setTargetSearching(false);
    }
  };

  const toggleGroupExpand = (key: string) => {
    setExpandedLengths((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleApplyCustomTarget = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '').slice(0, 2);
    setCustomTargetInput(digits);
    const n = Number(digits);
    if (n >= 2 && n <= 25) {
      setTargetWordLength(n);
    } else if (!digits) {
      setTargetWordLength(null);
    }
  };

  const renderWordRow = (item: WordResult) => {
    const isSelected = selectedWord?.word === item.word;
    const isFav = favSet.has(item.word);
    const altCount = item.altHexPaths?.length ?? 0;

    return (
      <div
        key={item.word}
        className={`px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
          isSelected
            ? 'bg-blue-50/90 dark:bg-blue-950/35'
            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            if (hasInteractiveBoard) {
              setSelectedWord(item);
            } else {
              handleOpenDefinition(item.word);
            }
          }}
          className="flex-1 min-w-0 text-left py-1 flex items-center gap-2.5 sm:gap-3 min-h-[40px]"
        >
          <span className="font-display font-semibold text-base tracking-wide text-slate-900 dark:text-white truncate">
            {item.word}
            {item.usesWildcard && (
              <span
                className="ml-1 text-purple-500 dark:text-purple-400"
                title="Uses a blank wildcard tile"
              >
                *
              </span>
            )}
          </span>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {item.score} pts
          </span>
          {isHexMode && !item.isCommon && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
              uncommon
            </span>
          )}
          {isHexMode && altCount > 0 && (
            <span className="hidden sm:inline text-[11px] font-mono text-blue-600/80 dark:text-blue-400/80 shrink-0 tabular-nums">
              {altCount + 1} paths
            </span>
          )}
          {item.directionLabel && (
            <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500 truncate">
              · {item.directionLabel}
            </span>
          )}
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => handleOpenDefinition(item.word)}
            className="p-2 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label={`Definition of ${item.word}`}
            title="View definition"
          >
            <BookOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleCopyOne(item.word)}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label={`Copy ${item.word}`}
            title="Copy word"
          >
            {copiedWord === item.word ? (
              <Check className="w-4 h-4 text-emerald-500" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onToggleFavourite(item)}
            className={`p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center ${
              isFav
                ? 'text-amber-500'
                : 'text-slate-400 hover:text-amber-500'
            }`}
            aria-label={isFav ? `Remove ${item.word} from favourites` : `Save ${item.word} to favourites`}
            title={isFav ? 'Remove favourite' : 'Save favourite'}
          >
            <Star className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>
    );
  };

  const renderLengthGroupCard = (
    group: { length: number; words: WordResult[] },
    keyPrefix: string
  ) => {
    const expandKey = `${keyPrefix}-${group.length}`;
    const limit = expandedLengths.has(expandKey) ? group.words.length : 60;
    const visible = group.words.slice(0, limit);
    const remaining = group.words.length - visible.length;

    return (
      <div
        key={expandKey}
        className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-slate-900 dark:text-white text-base">
            {group.length} letters
          </h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {group.words.length} {group.words.length === 1 ? 'word' : 'words'}
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {visible.map(renderWordRow)}
        </div>

        {remaining > 0 && (
          <button
            type="button"
            onClick={() => toggleGroupExpand(expandKey)}
            className="w-full py-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800 min-h-[44px]"
          >
            Show {remaining} more {group.length}-letter words
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="animate-enter space-y-6">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onEditPuzzle}
            className="p-2.5 rounded-xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
            aria-label="Back to scanner"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white truncate">
              {GAME_MODE_META[puzzle.gameMode].label} Results
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {output.stats.dictionarySize.toLocaleString()} dictionary words checked in{' '}
              {output.stats.durationMs} ms
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onEditPuzzle}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 min-h-[44px] whitespace-nowrap"
          >
            <Edit3 className="w-4 h-4 shrink-0" />
            <span>Edit Letters</span>
          </button>
          <button
            type="button"
            onClick={onNewPuzzle}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs sm:text-sm font-semibold min-h-[44px] whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Puzzle</span>
          </button>
        </div>
      </div>

      {/* Incomplete search warning (never silently truncate) */}
      {output.incomplete && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-4 py-3.5 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-sm">
            <div className="font-semibold text-amber-900 dark:text-amber-200">
              Search reached safety limit (incomplete results)
            </div>
            <p className="text-xs text-amber-800 dark:text-amber-300/90 leading-relaxed">
              {output.searchLimitNote ||
                'The board graph was too dense to finish exhaustively within the search budget. Try increasing minimum word length or switching to Common words only.'}
            </p>
          </div>
        </div>
      )}

      {/* Summary stats strip (clean, unboxed typographic metrics) */}
      <div className="rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 px-5 py-4 grid grid-cols-2 sm:grid-cols-4 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-slate-800">
        <div className="pt-0">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total words found</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {output.stats.totalWords.toLocaleString()}
          </div>
        </div>
        <div className="pt-0 sm:pl-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Longest word</div>
          <div className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white truncate">
            {output.stats.longestWord || '—'}
            {output.stats.longestLength > 0 && (
              <span className="ml-1.5 text-xs font-mono font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                ({output.stats.longestLength})
              </span>
            )}
          </div>
        </div>
        <div className="pt-3 sm:pt-0 sm:pl-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Highest score</div>
          <div className="mt-1 font-display text-xl font-bold text-blue-600 dark:text-blue-400 truncate tabular-nums">
            {output.stats.highestScoringWord || '—'}
            {output.stats.highestScore > 0 && (
              <span className="ml-1.5 text-xs font-mono font-normal text-slate-500 dark:text-slate-400">
                {output.stats.highestScore} pts
              </span>
            )}
          </div>
        </div>
        <div className="pt-3 sm:pt-0 sm:pl-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Showing</div>
          <div className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {sorted.length.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Original Puzzle Layout (sticky on desktop) */}
        <aside className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
          <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {isHexMode ? 'Hexagonal sliding board' : 'Puzzle layout'}
              </h2>
              {selectedWord && hasInteractiveBoard && (
                <button
                  type="button"
                  onClick={() => setSelectedWord(null)}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Clear highlight
                </button>
              )}
            </div>

            {isHexMode && puzzle.hexBoard ? (
              <HexBoardVisual
                board={puzzle.hexBoard}
                highlightPath={selectedWord?.hexPath ?? []}
                altPaths={selectedWord?.altHexPaths ?? []}
              />
            ) : isGridMode ? (
              <GridBoardVisual
                grid={puzzle.grid}
                highlightPath={selectedWord?.path ?? []}
                highlightMode={puzzle.gameMode === 'word-search' ? 'word-search' : 'boggle'}
              />
            ) : puzzle.gameMode === 'letter-wheel' ? (
              <div className="py-2">
                <LetterWheelVisual letters={puzzle.letters} />
              </div>
            ) : (
              <div className="py-3">
                <ScrabbleRackVisual letters={puzzle.letters} />
              </div>
            )}

            {/* Selected Grid Word Callout (Boggle / Word Search) */}
            {isGridMode && selectedWord && selectedWord.start && selectedWord.end && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-display font-bold text-lg text-slate-900 dark:text-white">
                    {selectedWord.word}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Start ({selectedWord.start.row + 1},{selectedWord.start.col + 1}) → End (
                    {selectedWord.end.row + 1},{selectedWord.end.col + 1})
                    {selectedWord.directionLabel ? ` · ${selectedWord.directionLabel}` : ''}
                  </div>
                </div>
                <span className="font-mono text-sm font-semibold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                  {selectedWord.score} pts
                </span>
              </div>
            )}

            {/* Selected Hex Word Summary */}
            {isHexMode && selectedWord && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-display font-bold text-lg text-slate-900 dark:text-white truncate">
                      {selectedWord.word}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {selectedWord.length}L
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedWord.isCommon ? 'Common English word' : 'Uncommon dictionary word'}
                    {selectedWord.altHexPaths && selectedWord.altHexPaths.length > 0
                      ? ` · ${selectedWord.altHexPaths.length + 1} valid paths`
                      : ' · 1 valid path'}
                  </div>
                </div>
                <span className="font-mono text-sm font-semibold text-blue-600 dark:text-blue-400 tabular-nums shrink-0">
                  {selectedWord.score} pts
                </span>
              </div>
            )}

            {(puzzle.gameMode === 'word-search' || isHexMode) && (
              <form
                onSubmit={handleTargetWordSearch}
                className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
              >
                <label
                  htmlFor="target-specific-word"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {isHexMode
                    ? 'Verify a specific sliding path'
                    : 'Find a specific word in this grid'}
                </label>
                <div className="flex gap-2">
                  <input
                    id="target-specific-word"
                    type="text"
                    value={targetQuery}
                    onChange={(e) => setTargetQuery(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                    placeholder={isHexMode ? 'e.g. POET' : 'e.g. PUZZLE'}
                    className="flex-1 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500 outline-none min-h-[44px]"
                  />
                  <button
                    type="submit"
                    disabled={targetSearching || targetQuery.trim().length < 2}
                    className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm font-semibold min-h-[44px] whitespace-nowrap"
                  >
                    {targetSearching ? 'Finding…' : isHexMode ? 'Check' : 'Locate'}
                  </button>
                </div>
                {targetFeedback && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {targetFeedback.matches.length > 0 ? (
                      isHexMode ? (
                        <>
                          Valid sliding path found for{' '}
                          <span className="font-mono font-semibold">{targetFeedback.word}</span>
                          {targetFeedback.matches[0].altHexPaths &&
                          targetFeedback.matches[0].altHexPaths.length > 0
                            ? ` (${targetFeedback.matches[0].altHexPaths.length + 1} paths available).`
                            : '.'}{' '}
                          {!targetFeedback.inDictionary && (
                            <span className="text-amber-600 dark:text-amber-400">
                              (Path exists, not listed in current dictionary.)
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          Found <span className="font-mono font-semibold">{targetFeedback.word}</span>{' '}
                          {targetFeedback.matches.length === 1
                            ? `going ${targetFeedback.matches[0].directionLabel}.`
                            : `in ${targetFeedback.matches.length} positions.`}{' '}
                          {!targetFeedback.inDictionary && (
                            <span className="text-amber-600 dark:text-amber-400">
                              (Not listed in current dictionary.)
                            </span>
                          )}
                        </>
                      )
                    ) : (
                      <>
                        <span className="font-mono font-semibold">{targetFeedback.word}</span>{' '}
                        {isHexMode
                          ? 'has no physically valid sliding path on this board.'
                          : 'was not found in a straight line in this grid.'}
                      </>
                    )}
                  </p>
                )}
              </form>
            )}

            {puzzle.gameMode === 'scrabble' && (
              <p className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Standard English Scrabble rack scores (blank <code className="font-mono">?</code> tiles score 0 pts). Board placement and multiplier squares depend on the live board layout.
              </p>
            )}
          </div>
        </aside>

        {/* Right: Filter Controls + Word Results */}
        <section className="lg:col-span-7 space-y-4">
          {/* Controls Card */}
          <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter found words…"
                  className="w-full pl-10 pr-9 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500 outline-none min-h-[44px]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    aria-label="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  aria-label="Sort words"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="px-3 py-2.5 rounded-xl text-sm font-medium bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white min-h-[44px]"
                >
                  <option value="length">Sort: Length</option>
                  <option value="score">Sort: Score</option>
                  <option value="alpha">Sort: A–Z</option>
                </select>
                <button
                  type="button"
                  onClick={handleCopyAll}
                  disabled={sorted.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-semibold disabled:opacity-40 min-h-[44px] whitespace-nowrap"
                >
                  {copiedAll ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedAll ? 'Copied' : 'Copy All'}</span>
                </button>
              </div>
            </div>

            {/* Hex-specific controls: Target Word Length + Common / All dictionary scope */}
            {isHexMode && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Target word length
                    {puzzle.hexBoard?.detectedSlotCount &&
                      puzzle.hexBoard.detectedSlotCount > 0 && (
                        <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                          ({puzzle.hexBoard.detectedSlotCount} answer slots)
                        </span>
                      )}
                  </span>
                  <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5">
                    <button
                      type="button"
                      onClick={() => setHexWordScope('all')}
                      className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition whitespace-nowrap ${
                        hexWordScope === 'all'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      All dictionary
                    </button>
                    <button
                      type="button"
                      onClick={() => setHexWordScope('common')}
                      className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition whitespace-nowrap ${
                        hexWordScope === 'common'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Common only
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTargetWordLength(null);
                      setCustomTargetInput('');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 min-h-[36px] ${
                      targetWordLength === null
                        ? 'bg-purple-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    Any
                  </button>
                  {TARGET_PRESETS.map((len) => {
                    const active = targetWordLength === len;
                    return (
                      <button
                        key={len}
                        type="button"
                        onClick={() => {
                          setTargetWordLength(len);
                          setCustomTargetInput('');
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 min-h-[36px] tabular-nums ${
                          active
                            ? 'bg-purple-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {len}L
                      </button>
                    );
                  })}
                  <input
                    type="text"
                    inputMode="numeric"
                    value={customTargetInput}
                    onChange={(e) => handleApplyCustomTarget(e.target.value)}
                    placeholder="Custom"
                    aria-label="Custom target word length"
                    className="w-[74px] px-2.5 py-1.5 rounded-xl text-xs font-mono text-center bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-purple-500 outline-none min-h-[36px] shrink-0"
                  />
                </div>
              </div>
            )}

            {/* Word length filters */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {lengthTabs.map((tab) => {
                const active = lengthFilter === tab.id;
                const count = scopedResults.filter((w) =>
                  matchesLengthFilter(w.length, tab.id)
                ).length;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLengthFilter(tab.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition min-h-[38px] tabular-nums ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {tab.label === 'All' ? 'All' : `${tab.label}L`}
                    <span className={`ml-1.5 font-mono font-normal ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Results area */}
          {sorted.length === 0 ? (
            <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
              <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                No matching words found
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {isHexMode && hexWordScope === 'common'
                  ? 'Try switching back to All dictionary words or clearing your filter.'
                  : 'Try clearing your filter, lowering minimum word length, or switching to the Comprehensive dictionary in Settings.'}
              </p>
            </div>
          ) : isHexMode ? (
            <div className="space-y-5">
              {/* 1. Target Answers */}
              {targetWordLength !== null &&
                (lengthFilter === 'all' || matchesLengthFilter(targetWordLength, lengthFilter)) && (
                  <div className="space-y-2.5">
                    <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-purple-200 dark:border-purple-800/70 overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-purple-100 dark:border-purple-900/50 bg-purple-50/60 dark:bg-purple-950/30 flex items-center justify-between gap-2">
                        <h3 className="font-display font-semibold text-purple-950 dark:text-purple-100 text-base">
                          Target Answers ({targetWordLength} letters)
                        </h3>
                        <span className="text-xs font-mono text-purple-700 dark:text-purple-300 tabular-nums">
                          {hexCategories.targetAnswers.length}{' '}
                          {hexCategories.targetAnswers.length === 1 ? 'word' : 'words'}
                        </span>
                      </div>
                      {hexCategories.targetAnswers.length > 0 ? (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {hexCategories.targetAnswers
                            .slice(
                              0,
                              expandedLengths.has('target-answers')
                                ? hexCategories.targetAnswers.length
                                : 60
                            )
                            .map(renderWordRow)}
                        </div>
                      ) : (
                        <p className="px-5 py-4 text-sm text-slate-500 dark:text-slate-400">
                          No valid {targetWordLength}-letter sliding paths were found in the current view.
                        </p>
                      )}
                      {hexCategories.targetAnswers.length > 60 &&
                        !expandedLengths.has('target-answers') && (
                          <button
                            type="button"
                            onClick={() => toggleGroupExpand('target-answers')}
                            className="w-full py-3 text-xs font-semibold text-purple-700 dark:text-purple-300 hover:bg-purple-50/50 dark:hover:bg-purple-950/20 border-t border-slate-100 dark:border-slate-800 min-h-[44px]"
                          >
                            Show {hexCategories.targetAnswers.length - 60} more target candidates
                          </button>
                        )}
                    </div>
                    <p className="px-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Every word above has a verified sliding path. Common English words are listed first, though not every dictionary word is guaranteed to be an accepted game answer.
                    </p>
                  </div>
                )}

              {/* 2. Other Valid Words (Common English words grouped by length) */}
              {hexCategories.otherValidCount > 0 && (
                <div className="space-y-3">
                  <div className="px-1 flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {targetWordLength !== null ? 'Other Valid Words' : 'Common Valid Words'}
                    </h2>
                    <span className="text-xs font-mono text-slate-400 tabular-nums">
                      {hexCategories.otherValidCount} words
                    </span>
                  </div>
                  <div className="space-y-4">
                    {hexCategories.otherValidGroups.map((group) =>
                      renderLengthGroupCard(group, 'hex-common')
                    )}
                  </div>
                </div>
              )}

              {/* 3. Bonus Words (Uncommon dictionary-valid words) */}
              {hexCategories.bonusCount > 0 && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setShowBonusWords((v) => !v)}
                    className="w-full px-5 py-3.5 rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 flex items-center justify-between gap-3 text-left min-h-[52px]"
                  >
                    <div>
                      <div className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                        Bonus Words (Uncommon Dictionary)
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Valid sliding-path words that may count as bonus words depending on the game dictionary.
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {hexCategories.bonusCount}
                      </span>
                      {showBonusWords ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </button>
                  {showBonusWords && (
                    <div className="space-y-4">
                      {hexCategories.bonusGroups.map((group) =>
                        renderLengthGroupCard(group, 'hex-bonus')
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedByLength.map((group) => renderLengthGroupCard(group, 'std'))}
            </div>
          )}
        </section>
      </div>

      {/* Dictionary Definition Modal */}
      {defModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          onClick={() => setDefModal(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-700 p-6 shadow-2xl space-y-4 max-h-[80vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-wide">
                  {defModal.word}
                </h3>
                {defModal.definition?.phonetic && (
                  <p className="text-sm font-mono text-slate-500 dark:text-slate-400">
                    {defModal.definition.phonetic}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDefModal(null)}
                className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center"
                aria-label="Close definition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {defModal.loading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Looking up definition…</span>
              </div>
            ) : defModal.definition?.found ? (
              <div className="space-y-4">
                {defModal.definition.meanings.map((meaning, idx) => (
                  <div key={`${meaning.partOfSpeech}-${idx}`} className="space-y-1.5">
                    <div className="text-xs font-semibold italic text-blue-600 dark:text-blue-400">
                      {meaning.partOfSpeech}
                    </div>
                    <ol className="space-y-2 list-decimal list-inside text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                      {meaning.definitions.map((d, dIdx) => (
                        <li key={dIdx}>
                          <span>{d.definition}</span>
                          {d.example && (
                            <p className="mt-1 ml-4 text-xs text-slate-500 dark:text-slate-400 italic">
                              &ldquo;{d.example}&rdquo;
                            </p>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                {defModal.message || 'No definition is available for this word.'}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
