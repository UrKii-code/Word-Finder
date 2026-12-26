import React from 'react';
import {
  Camera,
  ChevronRight,
  Clock,
  Grid3x3,
  Hexagon,
  Keyboard,
  LayoutGrid,
  ScanLine,
  Search,
  Shuffle,
  Upload,
} from 'lucide-react';
import {
  GAME_MODE_META,
  type GameMode,
  type PuzzleHistoryRecord,
  type SamplePuzzle,
} from '../types.ts';
import { SAMPLE_PUZZLES } from '../engine/samplePuzzles.ts';

interface HomeViewProps {
  selectedMode: GameMode;
  recentModes: GameMode[];
  history: PuzzleHistoryRecord[];
  onSelectMode: (mode: GameMode) => void;
  onScanGame: () => void;
  onImageFileSelected: (file: File) => void;
  onManualInput: () => void;
  onLoadSample: (sample: SamplePuzzle) => void;
  onOpenHistoryRecord: (record: PuzzleHistoryRecord) => void;
  onViewAllHistory: () => void;
}

const MODE_ORDER: GameMode[] = [
  'hex-sliding',
  'letter-wheel',
  'scrambled',
  'boggle',
  'word-search',
  'scrabble',
  'custom',
];

function getModeIcon(mode: GameMode) {
  switch (mode) {
    case 'hex-sliding':
      return <Hexagon className="w-4 h-4" />;
    case 'letter-wheel':
      return <Shuffle className="w-4 h-4" />;
    case 'scrambled':
      return <Keyboard className="w-4 h-4" />;
    case 'boggle':
      return <Grid3x3 className="w-4 h-4" />;
    case 'word-search':
      return <Search className="w-4 h-4" />;
    case 'scrabble':
      return <LayoutGrid className="w-4 h-4" />;
    default:
      return <Keyboard className="w-4 h-4" />;
  }
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString();
}

export const HomeView: React.FC<HomeViewProps> = ({
  selectedMode,
  recentModes,
  history,
  onSelectMode,
  onScanGame,
  onImageFileSelected,
  onManualInput,
  onLoadSample,
  onOpenHistoryRecord,
  onViewAllHistory,
}) => {
  const recentHistory = history.slice(0, 4);

  return (
    <div className="animate-enter space-y-8">
      {/* Hero section */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-center rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-5">
            <img
              src={`${import.meta.env.BASE_URL}icon.svg`}
              alt="Word Finder AI logo"
              className="w-11 h-11 rounded-xl shrink-0"
              referrerPolicy="no-referrer"
            />
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                Word Finder AI
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Photo scanner · Offline English dictionary engine
              </p>
            </div>
          </div>

          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.15] [text-wrap:balance] max-w-xl">
            Scan any word puzzle and uncover every valid English word.
          </h2>
          <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Snap a photo or upload a screenshot of your game board. Letters are detected and laid out for editing, then solved locally with a 277,000-word Trie engine.
          </p>

          <div className="mt-6 flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={onScanGame}
              className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-semibold text-base shadow-sm active:scale-[0.99] transition min-h-[52px]"
            >
              <ScanLine className="w-5 h-5 shrink-0" />
              <span>Scan Game</span>
            </button>
            <button
              type="button"
              onClick={onManualInput}
              className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/90 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-semibold text-sm transition min-h-[52px]"
            >
              <Keyboard className="w-4 h-4 shrink-0" />
              <span>Manual Input</span>
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <label
              htmlFor="home-native-camera"
              className="cursor-pointer inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-sm font-medium text-slate-700 dark:text-slate-200 transition min-h-[48px] select-none"
            >
              <Camera className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Take Photo</span>
              <input
                id="home-native-camera"
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImageFileSelected(file);
                  e.target.value = '';
                }}
              />
            </label>
            <label
              htmlFor="home-upload-image"
              className="cursor-pointer inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-sm font-medium text-slate-700 dark:text-slate-200 transition min-h-[48px] select-none"
            >
              <Upload className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
              <span>Upload Screenshot</span>
              <input
                id="home-upload-image"
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onImageFileSelected(file);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        {/* Sample quick-launch panel */}
        <div className="lg:col-span-5 flex flex-col justify-between rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-6">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Try a sample puzzle
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Test the solving engine immediately without uploading an image.
            </p>
            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {SAMPLE_PUZZLES.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => onLoadSample(sample)}
                  className="w-full py-3.5 flex items-center justify-between gap-3 text-left hover:opacity-90 group min-h-[56px]"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                      {sample.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                      {sample.subtitle}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
                </button>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Works offline once cached</span>
            <span className="font-mono tabular-nums">277k words</span>
          </div>
        </div>
      </section>

      {/* Game Mode Selector */}
      <section>
        <div className="flex items-baseline justify-between gap-4 mb-4">
          <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Choose game mode
          </h3>
          {recentModes.length > 0 && (
            <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
              Recent: {recentModes.slice(0, 3).map((m) => GAME_MODE_META[m].shortLabel).join(' · ')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {MODE_ORDER.map((mode) => {
            const meta = GAME_MODE_META[mode];
            const active = selectedMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onSelectMode(mode)}
                className={`p-4 rounded-2xl border text-left transition min-h-[96px] flex flex-col justify-between ${
                  active
                    ? 'bg-blue-600/10 dark:bg-blue-500/15 border-blue-500 dark:border-blue-400 text-blue-700 dark:text-blue-200'
                    : 'bg-white dark:bg-[#111a2e] border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {getModeIcon(mode)}
                </div>
                <div className="mt-3">
                  <div className="text-sm font-semibold leading-snug">{meta.label}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Puzzles */}
      <section>
        <div className="flex items-center justify-between gap-4 mb-4">
          <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            Recent puzzles
          </h3>
          {history.length > 0 && (
            <button
              type="button"
              onClick={onViewAllHistory}
              className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap min-h-[44px] flex items-center"
            >
              View all ({history.length})
            </button>
          )}
        </div>

        {recentHistory.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  No solved puzzles yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Scan a game photo, enter letters manually, or open one of the samples above.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onScanGame}
              className="text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              Start first puzzle
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {recentHistory.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenHistoryRecord(item)}
                className="rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-500/70 p-4 text-left transition flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {GAME_MODE_META[item.gameMode].label} · {formatRelativeTime(item.createdAt)}
                    </div>
                    <div className="mt-1 font-mono font-semibold text-base text-slate-900 dark:text-white tracking-wider truncate">
                      {item.letters.slice(0, 12)}
                      {item.letters.length > 12 ? '…' : ''}
                    </div>
                  </div>
                  {item.thumbnailDataUrl && (
                    <img
                      src={item.thumbnailDataUrl}
                      alt={item.title}
                      className="w-11 h-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  )}
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {item.totalWords} words · Top {item.highestScore} pts
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
