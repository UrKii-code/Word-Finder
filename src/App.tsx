import React, { useEffect, useState } from 'react';
import { History, Home, ScanLine, Settings, WifiOff } from 'lucide-react';
import {
  GAME_MODE_META,
  type FavouriteWord,
  type GameMode,
  type NavTab,
  type PuzzleHistoryRecord,
  type PuzzleInput,
  type SamplePuzzle,
  type SolveOutput,
  type UserSettings,
  type WordResult,
} from './types.ts';
import {
  clearPuzzleHistory,
  deletePuzzleHistoryRecord,
  getFavouriteWords,
  getPuzzleHistory,
  loadRecentModes,
  loadSettings,
  pushRecentMode,
  removeFavouriteWord,
  saveFavouriteWord,
  savePuzzleHistoryRecord,
  saveSettings,
} from './services/storage.ts';
import {
  createThumbnailDataUrl,
  readFileAsDataUrl,
  validateImageFile,
} from './services/imageProcessing.ts';
import { solverClient } from './engine/solverClient.ts';
import { createLevel89Board } from './engine/hexGeometry.ts';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { HomeView } from './components/HomeView.tsx';
import { ScannerView } from './components/ScannerView.tsx';
import { ResultsView } from './components/ResultsView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { SettingsView } from './components/SettingsView.tsx';

function createEmptyPuzzle(mode: GameMode): PuzzleInput {
  if (mode === 'hex-sliding') {
    const board = createLevel89Board();
    return {
      gameMode: mode,
      letters: board.tiles.map((t) => t.letter).join(''),
      grid: [],
      rows: 4,
      cols: 5,
      hexBoard: board,
      targetWordLength: board.targetWordLength ?? 8,
    };
  }
  if (mode === 'boggle') {
    return {
      gameMode: mode,
      letters: '',
      grid: Array.from({ length: 4 }, () => Array(4).fill('')),
      rows: 4,
      cols: 4,
    };
  }
  if (mode === 'word-search') {
    return {
      gameMode: mode,
      letters: '',
      grid: Array.from({ length: 8 }, () => Array(8).fill('')),
      rows: 8,
      cols: 8,
    };
  }
  return {
    gameMode: mode,
    letters: '',
    grid: [[]],
    rows: 1,
    cols: 6,
  };
}

export default function App() {
  const [settings, setSettings] = useState<UserSettings>(() => loadSettings());
  const [recentModes, setRecentModes] = useState<GameMode[]>(() => loadRecentModes());
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [selectedMode, setSelectedMode] = useState<GameMode>(() => loadSettings().defaultGameMode);
  const [draftPuzzle, setDraftPuzzle] = useState<PuzzleInput>(() =>
    createEmptyPuzzle(loadSettings().defaultGameMode)
  );

  const [solvedPuzzle, setSolvedPuzzle] = useState<PuzzleInput | null>(null);
  const [solveOutput, setSolveOutput] = useState<SolveOutput | null>(null);
  const [isSolving, setIsSolving] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);

  const [history, setHistory] = useState<PuzzleHistoryRecord[]>([]);
  const [favourites, setFavourites] = useState<FavouriteWord[]>([]);
  const isOnline = useOnlineStatus();

  // Sync Tailwind v4 .dark class with user theme preference
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', settings.theme === 'dark' ? '#0b1120' : '#f8fafc');
    }
  }, [settings.theme]);

  // Hydrate history & favourites from IndexedDB and warm up the Web Worker dictionary
  useEffect(() => {
    getPuzzleHistory().then(setHistory);
    getFavouriteWords().then(setFavourites);
    solverClient.preload(settings.dictionary).catch(() => {
      // Dictionary loads lazily on solve if initial preload was interrupted
    });
  }, []);

  const handleUpdateSettings = (next: UserSettings) => {
    setSettings(next);
    saveSettings(next);
    if (next.dictionary !== settings.dictionary) {
      solverClient.preload(next.dictionary).catch(() => {});
    }
  };

  const handleSelectMode = (mode: GameMode) => {
    setSelectedMode(mode);
    setRecentModes(pushRecentMode(mode));
    setDraftPuzzle(createEmptyPuzzle(mode));
  };

  const openScanner = (mode = selectedMode) => {
    setDraftPuzzle((prev) =>
      prev.gameMode === mode && prev.letters.length > 0 ? prev : createEmptyPuzzle(mode)
    );
    setSelectedMode(mode);
    setActiveTab('scanner');
    setSolveError(null);
  };

  const handleHomeImageSelected = async (file: File) => {
    const err = validateImageFile(file);
    if (err) {
      setSolveError(err);
      setActiveTab('scanner');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setDraftPuzzle((prev) => {
        const base = prev.gameMode === selectedMode ? prev : createEmptyPuzzle(selectedMode);
        return {
          ...base,
          imageDataUrl: dataUrl,
          recognitionConfidence: undefined,
          recognitionEngine: undefined,
        };
      });
      setSolveError(null);
      setActiveTab('scanner');
    } catch (e) {
      setSolveError(e instanceof Error ? e.message : 'Could not read selected image.');
      setActiveTab('scanner');
    }
  };

  const handleSolve = async (puzzle: PuzzleInput, overrides: Partial<UserSettings> = {}) => {
    setIsSolving(true);
    setSolveError(null);
    const effectiveSettings: UserSettings = { ...settings, ...overrides };

    try {
      const output = await solverClient.solve(puzzle, {
        minLength: effectiveSettings.minLength,
        maxLength: effectiveSettings.maxLength,
        allowReuse: effectiveSettings.allowRepeatedLetters,
        allowDiagonal: effectiveSettings.allowDiagonal,
        commonWordsOnly: effectiveSettings.commonWordsOnly,
        excludeProperAndAbbrevs: effectiveSettings.excludeProperAndAbbrevs,
        dictionary: effectiveSettings.dictionary,
        targetWordLength: puzzle.targetWordLength ?? puzzle.hexBoard?.targetWordLength ?? null,
      });

      setSolvedPuzzle(puzzle);
      setSolveOutput(output);
      setDraftPuzzle(puzzle);
      setRecentModes(pushRecentMode(puzzle.gameMode));
      setActiveTab('results');
      window.scrollTo({ top: 0, behavior: 'smooth' });

      const thumbnailDataUrl = puzzle.imageDataUrl
        ? await createThumbnailDataUrl(puzzle.imageDataUrl, 240)
        : undefined;

      const record: PuzzleHistoryRecord = {
        id: puzzle.id || `pz-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
        title: puzzle.title || `${GAME_MODE_META[puzzle.gameMode].label} · ${puzzle.letters.slice(0, 8)}`,
        gameMode: puzzle.gameMode,
        letters: puzzle.letters,
        grid: puzzle.grid,
        rows: puzzle.rows,
        cols: puzzle.cols,
        hexBoard: puzzle.hexBoard,
        targetWordLength: puzzle.targetWordLength ?? puzzle.hexBoard?.targetWordLength ?? null,
        totalWords: output.stats.totalWords,
        longestWord: output.stats.longestWord,
        highestScore: output.stats.highestScore,
        dictionary: effectiveSettings.dictionary,
        thumbnailDataUrl,
        recognitionConfidence: puzzle.recognitionConfidence,
        recognitionEngine: puzzle.recognitionEngine,
      };
      await savePuzzleHistoryRecord(record);
      setHistory(await getPuzzleHistory());
    } catch (err) {
      setSolveError(
        err instanceof Error
          ? err.message
          : 'Could not solve this puzzle right now. Please try again.'
      );
    } finally {
      setIsSolving(false);
    }
  };

  const handleLoadSample = (sample: SamplePuzzle) => {
    const puzzle: PuzzleInput = {
      title: sample.title,
      gameMode: sample.gameMode,
      letters: sample.letters,
      grid: sample.grid,
      rows: sample.rows,
      cols: sample.cols,
      hexBoard: sample.hexBoard,
      targetWordLength: sample.targetWordLength ?? sample.hexBoard?.targetWordLength ?? null,
      recognitionEngine: 'manual',
    };
    setSelectedMode(sample.gameMode);
    setDraftPuzzle(puzzle);
    handleSolve(puzzle);
  };

  const handleOpenHistoryRecord = (record: PuzzleHistoryRecord) => {
    const puzzle: PuzzleInput = {
      id: record.id,
      title: record.title,
      gameMode: record.gameMode,
      letters: record.letters,
      grid: record.grid,
      rows: record.rows,
      cols: record.cols,
      hexBoard: record.hexBoard,
      targetWordLength: record.targetWordLength ?? record.hexBoard?.targetWordLength ?? null,
      recognitionConfidence: record.recognitionConfidence,
      recognitionEngine: record.recognitionEngine,
    };
    setSelectedMode(record.gameMode);
    setDraftPuzzle(puzzle);
    handleSolve(puzzle, { dictionary: record.dictionary });
  };

  const handleToggleFavourite = async (item: WordResult) => {
    const upper = item.word.toUpperCase();
    const exists = favourites.some((f) => f.word.toUpperCase() === upper);
    if (exists) {
      await removeFavouriteWord(upper);
    } else {
      await saveFavouriteWord({
        word: upper,
        score: item.score,
        gameMode: solvedPuzzle?.gameMode ?? selectedMode,
        savedAt: Date.now(),
      });
    }
    setFavourites(await getFavouriteWords());
  };

  const handleRemoveFavourite = async (word: string) => {
    await removeFavouriteWord(word);
    setFavourites(await getFavouriteWords());
  };

  const handleDeleteHistory = async (id: string) => {
    await deletePuzzleHistoryRecord(id);
    setHistory(await getPuzzleHistory());
  };

  const handleClearHistory = async () => {
    await clearPuzzleHistory();
    setHistory([]);
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-5 h-5" /> },
    { id: 'scanner', label: 'Scanner', icon: <ScanLine className="w-5 h-5" /> },
    { id: 'history', label: 'History', icon: <History className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  const activeNavTab: NavTab = activeTab === 'results' ? 'scanner' : activeTab;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0b1120] dark:text-slate-100 transition-colors">
      {/* Top navigation bar (3-zone contract on desktop, compact bar on mobile) */}
      <header className="sticky top-0 z-30 h-14 bg-white/85 dark:bg-[#0b1120]/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            Word Finder AI
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activeNavTab === item.id
                    ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                    : 'border-transparent hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => openScanner()}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[38px]"
            >
              Scan Game
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:pb-12">
        {solveError && (
          <div className="mb-5 p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/80 text-sm text-red-700 dark:text-red-300">
            {solveError}
          </div>
        )}

        {activeTab === 'home' && (
          <HomeView
            selectedMode={selectedMode}
            recentModes={recentModes}
            history={history}
            onSelectMode={handleSelectMode}
            onScanGame={() => openScanner()}
            onImageFileSelected={handleHomeImageSelected}
            onManualInput={() => openScanner()}
            onLoadSample={handleLoadSample}
            onOpenHistoryRecord={handleOpenHistoryRecord}
            onViewAllHistory={() => setActiveTab('history')}
          />
        )}

        {activeTab === 'scanner' && (
          <ScannerView
            initialPuzzle={draftPuzzle}
            settings={settings}
            onSolve={handleSolve}
            isSolving={isSolving}
          />
        )}

        {activeTab === 'results' && solvedPuzzle && solveOutput && (
          <ResultsView
            puzzle={solvedPuzzle}
            output={solveOutput}
            settings={settings}
            favourites={favourites}
            onToggleFavourite={handleToggleFavourite}
            onEditPuzzle={() => {
              setDraftPuzzle(solvedPuzzle);
              setActiveTab('scanner');
            }}
            onNewPuzzle={() => {
              setDraftPuzzle(createEmptyPuzzle(selectedMode));
              setActiveTab('scanner');
            }}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            history={history}
            favourites={favourites}
            onOpenPuzzle={handleOpenHistoryRecord}
            onDeletePuzzle={handleDeleteHistory}
            onRemoveFavourite={handleRemoveFavourite}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            historyCount={history.length}
            onUpdate={handleUpdateSettings}
            onClearHistory={handleClearHistory}
          />
        )}
      </main>

      {/* Non-intrusive offline indicator */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-4 left-4 z-40 inline-flex items-center gap-2 rounded-xl bg-amber-600 text-white px-3.5 py-2 text-xs font-medium shadow-lg">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline mode — solving locally with cached dictionary</span>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0b1120]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-4 h-16 items-center">
          {navItems.map((item) => {
            const isActive = activeNavTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors ${
                  isActive
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.icon}
                <span className="text-[11px] font-medium leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
