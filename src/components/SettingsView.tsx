import React, { useEffect, useState } from 'react';
import { Moon, Sun, Trash2 } from 'lucide-react';
import {
  GAME_MODE_META,
  type DictionaryId,
  type DictionaryMeta,
  type GameMode,
  type UserSettings,
} from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface SettingsViewProps {
  settings: UserSettings;
  historyCount: number;
  onUpdate: (next: UserSettings) => void;
  onClearHistory: () => void;
}

const ALL_MODES: GameMode[] = [
  'hex-sliding',
  'letter-wheel',
  'scrambled',
  'boggle',
  'word-search',
  'scrabble',
  'custom',
];

const FALLBACK_DICTS: Array<{
  id: DictionaryId;
  label: string;
  description: string;
  countLabel: string;
}> = [
  {
    id: 'common',
    label: 'Common English',
    description: 'Everyday English words (SCOWL tiers 10–40)',
    countLabel: '45,090 words',
  },
  {
    id: 'standard',
    label: 'Standard English',
    description: 'US, UK, CA & AU standard vocabulary (SCOWL 10–70)',
    countLabel: '115,510 words',
  },
  {
    id: 'comprehensive',
    label: 'Comprehensive Game Dictionary',
    description: 'Maximum valid words for Scrabble, Boggle & anagrams (MIT Letterpress + SCOWL)',
    countLabel: '277,080 words',
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  historyCount,
  onUpdate,
  onClearHistory,
}) => {
  const [dictMeta, setDictMeta] = useState<DictionaryMeta | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    const base = import.meta.env.BASE_URL || '/';
    fetch(`${base}dictionaries/meta.json`)
      .then((r) => {
        const ct = r.headers.get('content-type') || '';
        return r.ok && ct.includes('application/json') ? r.json() : null;
      })
      .then((data) => {
        if (data) setDictMeta(data as DictionaryMeta);
      })
      .catch(() => {});
  }, []);

  const update = <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => {
    onUpdate({ ...settings, [key]: value });
  };

  return (
    <div className="animate-enter space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Preferences are saved automatically on this device. No account required.
        </p>
      </div>

      {/* Appearance */}
      <section className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          Appearance
        </h2>
        <div className="grid grid-cols-2 gap-3 max-w-sm">
          <button
            type="button"
            onClick={() => update('theme', 'dark')}
            className={`inline-flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-semibold transition min-h-[48px] ${
              settings.theme === 'dark'
                ? 'bg-blue-600 text-white border-blue-500'
                : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span>Dark mode</span>
          </button>
          <button
            type="button"
            onClick={() => update('theme', 'light')}
            className={`inline-flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-semibold transition min-h-[48px] ${
              settings.theme === 'light'
                ? 'bg-blue-600 text-white border-blue-500'
                : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Sun className="w-4 h-4" />
            <span>Light mode</span>
          </button>
        </div>
      </section>

      {/* Solver Rules */}
      <section className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          Solver rules &amp; defaults
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="set-min-len" className="font-medium text-slate-700 dark:text-slate-200">
                Minimum word length
              </label>
              <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                {settings.minLength} letters
              </span>
            </div>
            <input
              id="set-min-len"
              type="range"
              min={2}
              max={8}
              value={settings.minLength}
              onChange={(e) => {
                const nextMin = Number(e.target.value);
                onUpdate({
                  ...settings,
                  minLength: nextMin,
                  maxLength: Math.max(nextMin, settings.maxLength),
                });
              }}
              className="w-full accent-blue-600"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="set-max-len" className="font-medium text-slate-700 dark:text-slate-200">
                Maximum word length
              </label>
              <span className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                {settings.maxLength} letters
              </span>
            </div>
            <input
              id="set-max-len"
              type="range"
              min={Math.max(2, settings.minLength)}
              max={20}
              value={settings.maxLength}
              onChange={(e) => update('maxLength', Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="set-default-mode"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Default game mode
          </label>
          <select
            id="set-default-mode"
            value={settings.defaultGameMode}
            onChange={(e) => update('defaultGameMode', e.target.value as GameMode)}
            className="w-full sm:w-auto min-w-[220px] rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white min-h-[44px]"
          >
            {ALL_MODES.map((m) => (
              <option key={m} value={m}>
                {GAME_MODE_META[m].label}
              </option>
            ))}
          </select>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-1">
          {[
            {
              key: 'commonWordsOnly' as const,
              title: 'Common words only',
              desc: 'Filter results to everyday English vocabulary (SCOWL tiers 10–40).',
            },
            {
              key: 'excludeProperAndAbbrevs' as const,
              title: 'Exclude proper nouns & abbreviations',
              desc: 'Hide capitalized-only names and short abbreviations from results.',
            },
            {
              key: 'allowRepeatedLetters' as const,
              title: 'Allow repeated letters',
              desc: 'Let Letter Wheel, Scrambled, and Custom modes reuse available tiles.',
            },
            {
              key: 'allowDiagonal' as const,
              title: 'Allow diagonal connections',
              desc: 'Enable 8-direction search for Boggle and Word Search grids.',
            },
          ].map((toggle) => (
            <label
              key={toggle.key}
              className="py-3.5 flex items-center justify-between gap-4 cursor-pointer select-none"
            >
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  {toggle.title}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">{toggle.desc}</div>
              </div>
              <input
                type="checkbox"
                checked={settings[toggle.key]}
                onChange={(e) => update(toggle.key, e.target.checked)}
                className="w-5 h-5 rounded accent-blue-600 shrink-0"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Dictionary Selection */}
      <section className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Offline dictionary
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            All word validation runs locally using properly licensed open-source word lists.
          </p>
        </div>

        <div className="space-y-2.5">
          {FALLBACK_DICTS.map((d) => {
            const meta = dictMeta?.dictionaries?.[d.id];
            const active = settings.dictionary === d.id;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => update('dictionary', d.id)}
                className={`w-full p-4 rounded-2xl border text-left transition ${
                  active
                    ? 'bg-blue-600/10 dark:bg-blue-500/15 border-blue-500 dark:border-blue-400'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {meta?.label || d.label}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {meta ? `${meta.count.toLocaleString()} words` : d.countLabel}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {meta?.description || d.description}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Install PWA */}
      <section className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          Install as an app
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Install Word Finder AI on your home screen for fast launching and full offline word solving.
        </p>
        <PWAInstallButton variant="full" />
      </section>

      {/* Clear Data */}
      <section className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Puzzle history
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {historyCount === 0
              ? 'No saved puzzles in local storage.'
              : `${historyCount} saved ${historyCount === 1 ? 'puzzle' : 'puzzles'} stored locally on this device.`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmClear(true)}
          disabled={historyCount === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40 text-sm font-semibold min-h-[44px] whitespace-nowrap"
        >
          <Trash2 className="w-4 h-4" />
          <span>Clear History</span>
        </button>
      </section>

      {confirmClear && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
          onClick={() => setConfirmClear(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-700 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Clear all puzzle history?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              This will remove all {historyCount} saved puzzles from this device. Your favourite words and settings will remain intact.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-4 py-2.5 rounded-xl text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearHistory();
                  setConfirmClear(false);
                }}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-500 text-white min-h-[44px]"
              >
                Clear history
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
