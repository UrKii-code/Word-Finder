import React, { useState } from 'react';
import { BookOpen, Check, Clock, Copy, Star, Trash2, X } from 'lucide-react';
import {
  GAME_MODE_META,
  type CachedDefinition,
  type FavouriteWord,
  type PuzzleHistoryRecord,
} from '../types.ts';
import { lookupWordDefinition } from '../services/definitionService.ts';

interface HistoryViewProps {
  history: PuzzleHistoryRecord[];
  favourites: FavouriteWord[];
  onOpenPuzzle: (record: PuzzleHistoryRecord) => void;
  onDeletePuzzle: (id: string) => void;
  onRemoveFavourite: (word: string) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  favourites,
  onOpenPuzzle,
  onDeletePuzzle,
  onRemoveFavourite,
}) => {
  const [tab, setTab] = useState<'history' | 'favourites'>('history');
  const [copiedWord, setCopiedWord] = useState<string | null>(null);
  const [defModal, setDefModal] = useState<{
    word: string;
    loading: boolean;
    definition: CachedDefinition | null;
    message?: string;
  } | null>(null);

  const handleCopy = async (word: string) => {
    try {
      await navigator.clipboard.writeText(word);
      setCopiedWord(word);
      window.setTimeout(() => setCopiedWord((prev) => (prev === word ? null : prev)), 1400);
    } catch {
      // Ignore
    }
  };

  const openDefinition = async (word: string) => {
    setDefModal({ word, loading: true, definition: null });
    const res = await lookupWordDefinition(word);
    setDefModal({ word, loading: false, definition: res.definition, message: res.message });
  };

  return (
    <div className="animate-enter space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            History &amp; Favourites
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Saved locally on this device in IndexedDB. Available offline anytime.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800/80 self-start">
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition whitespace-nowrap min-h-[40px] ${
              tab === 'history'
                ? 'bg-white dark:bg-[#111a2e] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Puzzles ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('favourites')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition whitespace-nowrap min-h-[40px] ${
              tab === 'favourites'
                ? 'bg-white dark:bg-[#111a2e] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Favourites ({favourites.length})
          </button>
        </div>
      </div>

      {tab === 'history' ? (
        history.length === 0 ? (
          <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
            <Clock className="w-8 h-8 text-slate-400 mx-auto" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              No saved puzzles yet
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Every puzzle you solve is saved here automatically so you can revisit it offline.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {history.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-4 flex items-center gap-4"
              >
                {item.thumbnailDataUrl && (
                  <img
                    src={item.thumbnailDataUrl}
                    alt={item.title}
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                )}
                <button
                  type="button"
                  onClick={() => onOpenPuzzle(item)}
                  className="flex-1 min-w-0 text-left space-y-1"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {GAME_MODE_META[item.gameMode].label} ·{' '}
                    {new Date(item.createdAt).toLocaleDateString()}
                  </div>
                  <div className="font-display font-bold text-lg text-slate-900 dark:text-white tracking-wide truncate">
                    {item.letters.slice(0, 14)}
                    {item.letters.length > 14 ? '…' : ''}
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {item.totalWords} words · Longest: {item.longestWord || '—'} · Top{' '}
                    {item.highestScore} pts
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeletePuzzle(item.id)}
                  className="p-2.5 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
                  aria-label="Delete puzzle"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )
      ) : favourites.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <Star className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            No favourite words yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Tap the star icon next to any solved word to bookmark it for quick reference.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {favourites.map((fav) => (
            <div
              key={fav.word}
              className="px-5 py-3 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="font-display font-bold text-base text-slate-900 dark:text-white tracking-wide">
                  {fav.word}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {fav.score} pts · {GAME_MODE_META[fav.gameMode].shortLabel}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => openDefinition(fav.word)}
                  className="p-2 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 min-h-[40px] min-w-[40px] flex items-center justify-center"
                  aria-label={`Look up ${fav.word}`}
                >
                  <BookOpen className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(fav.word)}
                  className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white min-h-[40px] min-w-[40px] flex items-center justify-center"
                  aria-label={`Copy ${fav.word}`}
                >
                  {copiedWord === fav.word ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveFavourite(fav.word)}
                  className="p-2 rounded-lg text-amber-500 hover:text-red-500 min-h-[40px] min-w-[40px] flex items-center justify-center"
                  aria-label={`Remove ${fav.word}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {defModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          onClick={() => setDefModal(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-700 p-6 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {defModal.word}
              </h3>
              <button
                type="button"
                onClick={() => setDefModal(null)}
                className="p-2 rounded-lg text-slate-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {defModal.loading ? (
              <p className="text-sm text-slate-500">Loading definition…</p>
            ) : defModal.definition?.found ? (
              <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200">
                {defModal.definition.meanings.map((m, i) => (
                  <div key={i}>
                    <div className="text-xs italic font-semibold text-blue-600 dark:text-blue-400">
                      {m.partOfSpeech}
                    </div>
                    <p className="mt-0.5 leading-relaxed">{m.definitions[0]?.definition}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {defModal.message || 'No definition found.'}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
