import React from 'react';
import { getLetterScore } from '../engine/scoring.ts';
import type { GridPoint } from '../types.ts';

interface ScrabbleRackProps {
  letters: string;
  showScores?: boolean;
  compact?: boolean;
}

export const ScrabbleRackVisual: React.FC<ScrabbleRackProps> = ({
  letters,
  showScores = true,
  compact = false,
}) => {
  const chars = letters
    .toUpperCase()
    .replace(/[^A-Z?]/g, '')
    .split('');

  if (chars.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {chars.map((ch, idx) => {
        const score = getLetterScore(ch);
        const isBlank = ch === '?';
        return (
          <div
            key={`${ch}-${idx}`}
            className={`relative flex items-center justify-center font-display font-bold select-none border transition-transform ${
              compact ? 'w-10 h-10 text-lg rounded-lg' : 'w-12 h-12 sm:w-13 sm:h-13 text-xl rounded-xl'
            } ${
              isBlank
                ? 'bg-purple-50 dark:bg-purple-950/50 border-purple-300 dark:border-purple-600/70 text-purple-700 dark:text-purple-200 border-dashed'
                : 'bg-white dark:bg-[#192647] border-slate-200 dark:border-slate-600/70 text-slate-900 dark:text-white shadow-sm'
            }`}
            title={isBlank ? 'Blank wildcard tile (0 pts)' : `${ch} (${score} pts)`}
          >
            <span>{isBlank ? '?' : ch}</span>
            {showScores && (
              <span className="absolute bottom-0.5 right-1.5 font-mono text-[10px] font-semibold text-slate-400 dark:text-slate-400 tabular-nums">
                {score}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};

interface LetterWheelProps {
  letters: string;
}

export const LetterWheelVisual: React.FC<LetterWheelProps> = ({ letters }) => {
  const chars = letters
    .toUpperCase()
    .replace(/[^A-Z?]/g, '')
    .slice(0, 12)
    .split('');

  if (chars.length === 0) return null;

  const size = 220;
  const center = size / 2;
  const radius = 76;

  return (
    <div className="flex items-center justify-center">
      <div
        className="relative rounded-full bg-slate-100 dark:bg-[#14203b] border border-slate-200 dark:border-slate-700/80 shadow-inner"
        style={{ width: size, height: size }}
      >
        <div className="absolute inset-8 rounded-full border border-dashed border-slate-300 dark:border-slate-700/70" />
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {chars.length} tiles
          </span>
        </div>
        {chars.map((ch, idx) => {
          const angle = (idx / chars.length) * Math.PI * 2 - Math.PI / 2;
          const x = center + Math.cos(angle) * radius;
          const y = center + Math.sin(angle) * radius;
          const isBlank = ch === '?';
          return (
            <div
              key={`${ch}-${idx}`}
              className={`absolute -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center font-display font-bold text-lg shadow-sm border ${
                isBlank
                  ? 'bg-purple-600 text-white border-purple-400'
                  : 'bg-white dark:bg-[#1f3059] text-slate-900 dark:text-white border-slate-200 dark:border-slate-600'
              }`}
              style={{ left: x, top: y }}
            >
              {ch}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface GridBoardVisualProps {
  grid: string[][];
  highlightPath?: GridPoint[];
  highlightMode?: 'boggle' | 'word-search';
  maxCellPx?: number;
}

export const GridBoardVisual: React.FC<GridBoardVisualProps> = ({
  grid,
  highlightPath = [],
  highlightMode = 'boggle',
  maxCellPx = 56,
}) => {
  const rows = grid.length;
  const cols = grid.reduce((m, r) => Math.max(m, r.length), 0);
  if (rows === 0 || cols === 0) return null;

  const pathOrderMap = new Map<string, number>();
  highlightPath.forEach((pt, idx) => {
    pathOrderMap.set(`${pt.row},${pt.col}`, idx);
  });

  const cellSize = cols >= 12 ? 26 : cols >= 9 ? 32 : cols >= 7 ? 38 : cols >= 5 ? 46 : maxCellPx;
  const gap = cols >= 10 ? 2 : cols >= 7 ? 4 : 6;
  const totalW = cols * cellSize + (cols - 1) * gap;
  const totalH = rows * cellSize + (rows - 1) * gap;

  const linePoints = highlightPath.map((pt) => ({
    x: pt.col * (cellSize + gap) + cellSize / 2,
    y: pt.row * (cellSize + gap) + cellSize / 2,
  }));

  return (
    <div className="w-full overflow-x-auto pb-1 flex justify-center">
      <div
        className="relative inline-block p-2.5 rounded-2xl bg-slate-100 dark:bg-[#0e172a] border border-slate-200 dark:border-slate-800"
        style={{ minWidth: totalW + 20 }}
      >
        <div className="relative" style={{ width: totalW, height: totalH }}>
          {/* SVG Path Overlay */}
          {linePoints.length >= 2 && (
            <svg
              className="absolute inset-0 pointer-events-none z-10"
              width={totalW}
              height={totalH}
              viewBox={`0 0 ${totalW} ${totalH}`}
            >
              <defs>
                <linearGradient id="wfPathGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" />
                  <stop offset="100%" stopColor="#7c3aed" />
                </linearGradient>
              </defs>
              {highlightMode === 'word-search' ? (
                <line
                  x1={linePoints[0].x}
                  y1={linePoints[0].y}
                  x2={linePoints[linePoints.length - 1].x}
                  y2={linePoints[linePoints.length - 1].y}
                  stroke="url(#wfPathGrad)"
                  strokeWidth={Math.max(cellSize * 0.72, 16)}
                  strokeLinecap="round"
                  opacity={0.35}
                />
              ) : (
                <polyline
                  fill="none"
                  stroke="url(#wfPathGrad)"
                  strokeWidth={Math.max(4, cellSize * 0.14)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.78}
                  points={linePoints.map((p) => `${p.x},${p.y}`).join(' ')}
                />
              )}
            </svg>
          )}

          {/* Letter Grid Cells */}
          <div
            className="grid relative z-20"
            style={{
              gridTemplateColumns: `repeat(${cols}, ${cellSize}px)`,
              gridTemplateRows: `repeat(${rows}, ${cellSize}px)`,
              gap: `${gap}px`,
            }}
          >
            {grid.map((rowArr, r) =>
              Array.from({ length: cols }).map((_, c) => {
                const char = rowArr[c] ?? '';
                const order = pathOrderMap.get(`${r},${c}`);
                const isActive = order !== undefined;
                const isStart = order === 0;
                const isEnd = order === highlightPath.length - 1 && highlightPath.length > 1;
                const fontSize =
                  cols >= 12 ? 'text-xs' : cols >= 9 ? 'text-sm' : cols >= 7 ? 'text-base' : 'text-xl';

                return (
                  <div
                    key={`${r}-${c}`}
                    className={`relative flex items-center justify-center font-display font-bold select-none transition-colors ${
                      cols >= 10 ? 'rounded-md' : 'rounded-xl'
                    } ${fontSize} ${
                      isStart
                        ? 'bg-blue-600 text-white border border-blue-400 shadow-sm'
                        : isEnd
                          ? 'bg-purple-600 text-white border border-purple-400 shadow-sm'
                          : isActive
                            ? highlightMode === 'word-search'
                              ? 'bg-blue-500/25 dark:bg-blue-500/35 text-blue-950 dark:text-white border border-blue-400/70'
                              : 'bg-blue-500/90 text-white border border-blue-300'
                            : 'bg-white dark:bg-[#192647] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700/80'
                    }`}
                  >
                    <span>{char === '?' ? '?' : char}</span>
                    {isActive && highlightMode === 'boggle' && cellSize >= 36 && (
                      <span className="absolute top-0.5 left-1 text-[9px] font-mono font-semibold opacity-85 tabular-nums">
                        {order + 1}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
