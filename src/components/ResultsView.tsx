import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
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

interface ResultsViewProps {
  puzzle: PuzzleInput;
  output: SolveOutput;
  settings: UserSettings;
  favourites: FavouriteWord[];
  onToggleFavourite: (word: WordResult) => void;
  onEditPuzzle: () => void;
  onNewPuzzle: () => void;
}

type LengthFilter = 'all' | '2' | '3' | '4' | '5' | '6' | '7' | '8+';

const LENGTH_TABS: Array<{ id: LengthFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: '2', label: '2' },
  { id: '3', label: '3' },
  { id: '4', label: '4' },
  { id: '5', label: '5' },
  { id: '6', label: '6' },
  { id: '7', label: '7' },
  { id: '8+', label: '8+' },
];

export const ResultsView: React.FC<ResultsViewProps> = ({
  puzzle,
  output,
  settings,
  favourites,
  onToggleFavourite,
  onEditPuzzle,
  onNewPuzzle,
}) => {
  const isGridMode = puzzle.gameMode === 'boggle' || puzzle.gameMode === 'word-search';
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>(
    puzzle.gameMode === 'scrabble' ? 'score' : 'length'
  );
  const [query, setQuery] = useState('');
  const [selectedWord, setSelectedWord] = useState<WordResult | null>(() =>
    isGridMode && output.results.length > 0 ? output.results[0] : null
  );

  // Word Search specific-word finder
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

  // Pagination cap per length group so huge lists stay buttery fast on Android
  const [expandedLengths, setExpandedLengths] = useState<Set<number>>(new Set());

  const favSet = useMemo(() => new Set(favourites.map((f) => f.word.toUpperCase())), [favourites]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return output.results.filter((item) => {
      if (q && !item.word.includes(q)) return false;
      if (lengthFilter === 'all') return true;
      if (lengthFilter === '8+') return item.length >= 8;
      return item.length === Number(lengthFilter);
    });
  }, [output.results, query, lengthFilter]);

  const sorted = useMemo(() => {
    const copy = filtered.slice();
    if (sortBy === 'score') {
      copy.sort((a, b) => b.score - a.score || b.length - a.length || a.word.localeCompare(b.word));
    } else if (sortBy === 'alpha') {
      copy.sort((a, b) => a.word.localeCompare(b.word));
    } else {
      copy.sort((a, b) => b.length - a.length || b.score - a.score || a.word.localeCompare(b.word));
    }
    return copy;
  }, [filtered, sortBy]);

  const groupedByLength = useMemo(() => {
    const groups = new Map<number, WordResult[]>();
    for (const item of sorted) {
      const list = groups.get(item.length);
      if (list) list.push(item);
      else groups.set(item.length, [item]);
    }
    const keys = Array.from(groups.keys()).sort((a, b) => b - a);
    return keys.map((len) => ({ length: len, words: groups.get(len)! }));
  }, [sorted]);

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
      const res = await solverClient.findWord(
        puzzle.grid,
        clean,
        settings.allowDiagonal,
        settings.dictionary
      );
      setTargetFeedback({
        word: clean,
        matches: res.matches,
        inDictionary: res.inDictionary,
      });
      if (res.matches.length > 0) {
        setSelectedWord(res.matches[0]);
      }
    } finally {
      setTargetSearching(false);
    }
  };

  const toggleGroupExpand = (len: number) => {
    setExpandedLengths((prev) => {
      const next = new Set(prev);
      if (next.has(len)) next.delete(len);
      else next.add(len);
      return next;
    });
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
                Puzzle layout
              </h2>
              {selectedWord && isGridMode && (
                <button
                  type="button"
                  onClick={() => setSelectedWord(null)}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Clear highlight
                </button>
              )}
            </div>

            {isGridMode ? (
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

            {/* Selected Grid Word Callout */}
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

            {puzzle.gameMode === 'word-search' && (
              <form
                onSubmit={handleTargetWordSearch}
                className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
              >
                <label
                  htmlFor="target-ws-word"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Find a specific word in this grid
                </label>
                <div className="flex gap-2">
                  <input
                    id="target-ws-word"
                    type="text"
                    value={targetQuery}
                    onChange={(e) => setTargetQuery(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                    placeholder="e.g. PUZZLE"
                    className="flex-1 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500 outline-none min-h-[44px]"
                  />
                  <button
                    type="submit"
                    disabled={targetSearching || targetQuery.trim().length < 2}
                    className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-sm font-semibold min-h-[44px] whitespace-nowrap"
                  >
                    {targetSearching ? 'Finding…' : 'Locate'}
                  </button>
                </div>
                {targetFeedback && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {targetFeedback.matches.length > 0 ? (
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
                    ) : (
                      <>
                        <span className="font-mono font-semibold">{targetFeedback.word}</span> was not found in a straight line in this grid.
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

            {/* Word length filters */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {LENGTH_TABS.map((tab) => {
                const active = lengthFilter === tab.id;
                const count =
                  tab.id === 'all'
                    ? output.results.length
                    : tab.id === '8+'
                      ? output.results.filter((w) => w.length >= 8).length
                      : output.results.filter((w) => w.length === Number(tab.id)).length;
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

          {/* Results grouped by word length */}
          {groupedByLength.length === 0 ? (
            <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
              <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                No matching words found
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Try clearing your filter, lowering minimum word length, or switching to the Comprehensive dictionary in Settings.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedByLength.map((group) => {
                const limit = expandedLengths.has(group.length) ? group.words.length : 60;
                const visible = group.words.slice(0, limit);
                const remaining = group.words.length - visible.length;

                return (
                  <div
                    key={group.length}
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
                      {visible.map((item) => {
                        const isSelected = selectedWord?.word === item.word;
                        const isFav = favSet.has(item.word);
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
                                if (isGridMode) {
                                  setSelectedWord(item);
                                } else {
                                  handleOpenDefinition(item.word);
                                }
                              }}
                              className="flex-1 min-w-0 text-left py-1 flex items-center gap-3 min-h-[40px]"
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
                      })}
                    </div>

                    {remaining > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleGroupExpand(group.length)}
                        className="w-full py-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800 min-h-[44px]"
                      >
                        Show {remaining} more {group.length}-letter words
                      </button>
                    )}
                  </div>
                );
              })}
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
