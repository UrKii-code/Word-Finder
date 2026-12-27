import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { HexBoardData, HexTile } from '../types.ts';
import {
  buildStaggeredHexBoard,
  computeHexNeighbors,
  createHexClusterPreset,
  createLevel89Board,
  getFlatTopHexPoints,
  getHexBoardViewBox,
  getHexDirectionLabel,
  HEX_DEFAULT_RADIUS,
  sanitizeHexLetter,
  SQRT3,
} from '../engine/hexGeometry.ts';

interface HexBoardVisualProps {
  board: HexBoardData;
  highlightPath?: string[];
  altPaths?: string[][];
  showNeighborsDefault?: boolean;
}

export const HexBoardVisual: React.FC<HexBoardVisualProps> = ({
  board,
  highlightPath = [],
  altPaths = [],
  showNeighborsDefault = false,
}) => {
  const [showNeighbors, setShowNeighbors] = useState(showNeighborsDefault);
  const [activePathIndex, setActivePathIndex] = useState(0);
  const [animProgress, setAnimProgress] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const rafRef = useRef<number | null>(null);

  const allPaths = useMemo(() => {
    if (highlightPath.length === 0) return [];
    return [highlightPath, ...altPaths];
  }, [highlightPath, altPaths]);

  // Reset selected path index & stop animation when word changes
  useEffect(() => {
    setActivePathIndex(0);
    stopAnimation();
  }, [highlightPath.join('|')]);

  const stopAnimation = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
    setAnimProgress(null);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const currentPath = allPaths[activePathIndex] ?? [];
  const tileMap = useMemo(
    () => new Map(board.tiles.map((t) => [t.id, t])),
    [board.tiles]
  );

  const pathTiles = useMemo(
    () => currentPath.map((id) => tileMap.get(id)).filter((t): t is HexTile => Boolean(t)),
    [currentPath, tileMap]
  );

  const pathOrderMap = useMemo(() => {
    const m = new Map<string, number>();
    currentPath.forEach((id, i) => m.set(id, i));
    return m;
  }, [currentPath]);

  const playPath = () => {
    if (pathTiles.length < 2) return;
    stopAnimation();
    setIsPlaying(true);
    setAnimProgress(0);

    const totalSegments = pathTiles.length - 1;
    const msPerSegment = 460;
    const totalDuration = totalSegments * msPerSegment;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const p = Math.min(1, elapsed / totalDuration);
      setAnimProgress(p * totalSegments);
      if (p < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setIsPlaying(false);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  // Compute unique undirected neighbor edges for optional graph overlay
  const neighborEdges = useMemo(() => {
    const seen = new Set<string>();
    const edges: Array<[HexTile, HexTile]> = [];
    for (const a of board.tiles) {
      for (const nId of a.neighbors) {
        const key = a.id < nId ? `${a.id}|${nId}` : `${nId}|${a.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const b = tileMap.get(nId);
        if (b) edges.push([a, b]);
      }
    }
    return edges;
  }, [board.tiles, tileMap]);

  const viewBox = getHexBoardViewBox(board);
  const r = board.radius || HEX_DEFAULT_RADIUS;

  // Determine animated finger cursor position & visible path segment count
  let cursorPos: { x: number; y: number } | null = null;
  let visibleStepIndex = pathTiles.length - 1;
  if (animProgress !== null && pathTiles.length >= 2) {
    const segIdx = Math.min(pathTiles.length - 2, Math.floor(animProgress));
    const localT = Math.min(1, Math.max(0, animProgress - segIdx));
    const from = pathTiles[segIdx];
    const to = pathTiles[segIdx + 1];
    cursorPos = {
      x: from.x + (to.x - from.x) * localT,
      y: from.y + (to.y - from.y) * localT,
    };
    visibleStepIndex = animProgress >= pathTiles.length - 1 ? pathTiles.length - 1 : segIdx + (localT > 0.2 ? 1 : 0);
  }

  return (
    <div className="space-y-3">
      <div className="relative rounded-2xl bg-slate-100 dark:bg-[#0d1629] border border-slate-200 dark:border-slate-800 p-2 overflow-hidden">
        <svg
          className="w-full h-auto block max-h-[380px] select-none"
          viewBox={`${viewBox.minX} ${viewBox.minY} ${viewBox.width} ${viewBox.height}`}
          role="img"
          aria-label="Hexagonal sliding word board"
        >
          {/* Optional thin graph edges */}
          {showNeighbors &&
            neighborEdges.map(([a, b]) => (
              <line
                key={`${a.id}-${b.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="currentColor"
                className="text-slate-300 dark:text-slate-700"
                strokeWidth={2}
              />
            ))}

          {/* Hexagonal tiles */}
          {board.tiles.map((tile) => {
            const step = pathOrderMap.get(tile.id);
            const isInPath = step !== undefined;
            const isLit = isInPath && (animProgress === null || step <= visibleStepIndex);
            const isStart = isLit && step === 0;
            const isEnd = isLit && step === pathTiles.length - 1 && pathTiles.length > 1;
            const isMid = isLit && !isStart && !isEnd;

            let fill = '';
            let stroke = '';
            let textCls = '';
            if (isStart) {
              fill = '#10b981'; // emerald green start
              stroke = '#6ee7b7';
              textCls = 'fill-white';
            } else if (isEnd) {
              fill = '#f97316'; // orange final tile
              stroke = '#fdba74';
              textCls = 'fill-white';
            } else if (isMid) {
              fill = '#3b82f6'; // blue intermediate tile
              stroke = '#93c5fd';
              textCls = 'fill-white';
            } else {
              fill = 'var(--hex-fill, #192647)';
              stroke = 'var(--hex-stroke, #334a85)';
              textCls = 'fill-slate-900 dark:fill-slate-100';
            }

            return (
              <g key={tile.id}>
                <polygon
                  points={getFlatTopHexPoints(tile.x, tile.y, r - 2.5)}
                  fill={isLit ? fill : undefined}
                  stroke={isLit ? stroke : undefined}
                  strokeWidth={isLit ? 3 : 1.75}
                  className={
                    isLit
                      ? 'transition-colors duration-150'
                      : 'fill-white dark:fill-[#192647] stroke-slate-300 dark:stroke-slate-700 transition-colors duration-150'
                  }
                />
                <text
                  x={tile.x}
                  y={tile.y + 1}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={`font-display font-bold text-[24px] pointer-events-none ${textCls}`}
                >
                  {tile.letter}
                </text>
                {isLit && step !== undefined && (
                  <g>
                    <circle
                      cx={tile.x + r * 0.44}
                      cy={tile.y - r * 0.42}
                      r={10.5}
                      fill="#0b1120"
                      fillOpacity={0.78}
                    />
                    <text
                      x={tile.x + r * 0.44}
                      y={tile.y - r * 0.42 + 0.5}
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="fill-white font-mono text-[10px] font-bold pointer-events-none"
                    >
                      {step + 1}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Sliding path connector lines between tile centers */}
          {pathTiles.length >= 2 && (
            <g className="pointer-events-none">
              <polyline
                fill="none"
                stroke="#0b1120"
                strokeOpacity={0.35}
                strokeWidth={9}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={pathTiles.map((t) => `${t.x},${t.y}`).join(' ')}
              />
              <polyline
                fill="none"
                stroke="#f8fafc"
                strokeOpacity={0.9}
                strokeWidth={4.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={pathTiles.map((t) => `${t.x},${t.y}`).join(' ')}
              />
            </g>
          )}

          {/* Animated sliding finger indicator */}
          {cursorPos && (
            <g className="pointer-events-none">
              <circle cx={cursorPos.x} cy={cursorPos.y} r={18} fill="#ffffff" fillOpacity={0.28} />
              <circle
                cx={cursorPos.x}
                cy={cursorPos.y}
                r={10}
                fill="#ffffff"
                stroke="#0b1120"
                strokeWidth={2.5}
              />
            </g>
          )}
        </svg>
      </div>

      {/* Path legend & sequence controls */}
      {pathTiles.length >= 2 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-display font-bold">
            {pathTiles.map((t, idx) => {
              const isStart = idx === 0;
              const isEnd = idx === pathTiles.length - 1;
              return (
                <React.Fragment key={`${t.id}-${idx}`}>
                  <span
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs text-white ${
                      isStart ? 'bg-emerald-500' : isEnd ? 'bg-orange-500' : 'bg-blue-500'
                    }`}
                    title={
                      idx > 0
                        ? `Step ${idx + 1}: ${getHexDirectionLabel(pathTiles[idx - 1], t)}`
                        : 'Start tile'
                    }
                  >
                    {t.letter}
                  </span>
                  {idx < pathTiles.length - 1 && (
                    <span className="text-slate-400 text-xs font-sans">→</span>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={playPath}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold min-h-[38px] whitespace-nowrap"
              >
                {animProgress !== null && !isPlaying ? (
                  <RotateCcw className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current" />
                )}
                <span>{isPlaying ? 'Playing…' : animProgress !== null ? 'Replay Path' : 'Play Path'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowNeighbors((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium min-h-[38px] whitespace-nowrap ${
                  showNeighbors
                    ? 'bg-slate-200 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                <span>Links</span>
              </button>
            </div>

            {allPaths.length > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    stopAnimation();
                    setActivePathIndex((i) => (i - 1 + allPaths.length) % allPaths.length);
                  }}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[34px] min-w-[34px] flex items-center justify-center"
                  aria-label="Previous path"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 font-mono tabular-nums">
                  Path {activePathIndex + 1} / {allPaths.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    stopAnimation();
                    setActivePathIndex((i) => (i + 1) % allPaths.length);
                  }}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[34px] min-w-[34px] flex items-center justify-center"
                  aria-label="Next path"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Green: start · Blue: middle · Orange: end
          </div>
        </div>
      )}

      {pathTiles.length < 2 && (
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Tap any word to highlight its exact sliding path.</span>
          <button
            type="button"
            onClick={() => setShowNeighbors((v) => !v)}
            className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
          >
            {showNeighbors ? 'Hide links' : 'Show links'}
          </button>
        </div>
      )}
    </div>
  );
};

interface HexBoardEditorProps {
  board: HexBoardData;
  onChange: (next: HexBoardData) => void;
}

export const HexBoardEditor: React.FC<HexBoardEditorProps> = ({ board, onChange }) => {
  const [selectedTileId, setSelectedTileId] = useState<string | null>(
    board.tiles[0]?.id ?? null
  );
  const [showLinks, setShowLinks] = useState(true);
  const [addMode, setAddMode] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragInfo = useRef<{
    tileId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const viewBox = getHexBoardViewBox(board);
  const r = board.radius || HEX_DEFAULT_RADIUS;
  const tileMap = useMemo(
    () => new Map(board.tiles.map((t) => [t.id, t])),
    [board.tiles]
  );

  const selectedTile = selectedTileId ? tileMap.get(selectedTileId) ?? null : null;

  const neighborEdges = useMemo(() => {
    const seen = new Set<string>();
    const edges: Array<[HexTile, HexTile]> = [];
    for (const a of board.tiles) {
      for (const nId of a.neighbors) {
        const key = a.id < nId ? `${a.id}|${nId}` : `${nId}|${a.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const b = tileMap.get(nId);
        if (b) edges.push([a, b]);
      }
    }
    return edges;
  }, [board.tiles, tileMap]);

  const toSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const scaleX = viewBox.width / rect.width;
    const scaleY = viewBox.height / rect.height;
    return {
      x: viewBox.minX + (clientX - rect.left) * scaleX,
      y: viewBox.minY + (clientY - rect.top) * scaleY,
    };
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!addMode) return;
    const pt = toSvgCoords(e.clientX, e.clientY);
    const id = `hex-custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
    const nextTiles = computeHexNeighbors(
      [
        ...board.tiles,
        {
          id,
          letter: 'A',
          x: Math.round(pt.x * 10) / 10,
          y: Math.round(pt.y * 10) / 10,
          confidence: 1,
        },
      ],
      r * SQRT3
    );
    onChange({ ...board, tiles: nextTiles });
    setSelectedTileId(id);
    setAddMode(false);
  };

  const handleTilePointerDown = (tile: HexTile, e: React.PointerEvent) => {
    if (addMode) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setSelectedTileId(tile.id);
    dragInfo.current = {
      tileId: tile.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: tile.x,
      origY: tile.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const info = dragInfo.current;
    const svg = svgRef.current;
    if (!info || !svg) return;
    const rect = svg.getBoundingClientRect();
    const dx = ((e.clientX - info.startClientX) * viewBox.width) / Math.max(1, rect.width);
    const dy = ((e.clientY - info.startClientY) * viewBox.height) / Math.max(1, rect.height);
    if (Math.hypot(dx, dy) > 4) info.moved = true;
    if (!info.moved) return;

    const updated = board.tiles.map((t) =>
      t.id === info.tileId
        ? {
            ...t,
            x: Math.round((info.origX + dx) * 10) / 10,
            y: Math.round((info.origY + dy) * 10) / 10,
          }
        : t
    );
    onChange({ ...board, tiles: updated });
  };

  const handlePointerUp = () => {
    const info = dragInfo.current;
    dragInfo.current = null;
    if (info?.moved) {
      // Automatically recalculate neighbor graph after repositioning
      onChange({
        ...board,
        tiles: computeHexNeighbors(board.tiles, r * SQRT3),
      });
    }
  };

  const updateSelectedLetter = (raw: string) => {
    if (!selectedTileId) return;
    const clean = sanitizeHexLetter(raw);
    if (!clean) return;
    onChange({
      ...board,
      tiles: board.tiles.map((t) =>
        t.id === selectedTileId ? { ...t, letter: clean, confidence: 1 } : t
      ),
    });
  };

  const nudgeSelected = (dx: number, dy: number) => {
    if (!selectedTileId) return;
    const moved = board.tiles.map((t) =>
      t.id === selectedTileId
        ? { ...t, x: Math.round((t.x + dx) * 10) / 10, y: Math.round((t.y + dy) * 10) / 10 }
        : t
    );
    onChange({ ...board, tiles: computeHexNeighbors(moved, r * SQRT3) });
  };

  const deleteSelected = () => {
    if (!selectedTileId) return;
    const remaining = board.tiles.filter((t) => t.id !== selectedTileId);
    const recomputed = computeHexNeighbors(remaining, r * SQRT3);
    onChange({ ...board, tiles: recomputed });
    setSelectedTileId(recomputed[0]?.id ?? null);
  };

  const recalculateNeighbors = () => {
    onChange({ ...board, tiles: computeHexNeighbors(board.tiles) });
  };

  return (
    <div className="space-y-4">
      {/* Layout Presets */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Layouts:</span>
        <button
          type="button"
          onClick={() => {
            const preset = createLevel89Board();
            onChange(preset);
            setSelectedTileId(preset.tiles[0]?.id ?? null);
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 min-h-[34px]"
        >
          Level 89 (18)
        </button>
        <button
          type="button"
          onClick={() => {
            const preset = buildStaggeredHexBoard(
              [
                ['S', 'T', 'A', 'R'],
                ['E', 'L', 'O'],
                ['N', 'I', 'D', 'S'],
                ['R', 'E', 'A'],
                ['T', 'O', 'N', 'E'],
              ],
              { radius: HEX_DEFAULT_RADIUS, targetWordLength: null }
            );
            onChange(preset);
            setSelectedTileId(preset.tiles[0]?.id ?? null);
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 min-h-[34px]"
        >
          5-Col Staggered
        </button>
        <button
          type="button"
          onClick={() => {
            const preset = buildStaggeredHexBoard(
              [
                ['C', 'A', 'R'],
                ['O', 'T', 'E'],
                ['L', 'S', 'D'],
                ['I', 'N', 'G'],
              ],
              { radius: HEX_DEFAULT_RADIUS, targetWordLength: null }
            );
            onChange(preset);
            setSelectedTileId(preset.tiles[0]?.id ?? null);
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 min-h-[34px]"
        >
          4-Col Compact
        </button>
        <button
          type="button"
          onClick={() => {
            const preset = createHexClusterPreset();
            onChange(preset);
            setSelectedTileId(preset.tiles[0]?.id ?? null);
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 min-h-[34px]"
        >
          Hex Cluster (19)
        </button>
        <button
          type="button"
          onClick={() => {
            onChange({ ...board, tiles: [] });
            setSelectedTileId(null);
            setAddMode(true);
          }}
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-red-500 min-h-[34px]"
        >
          Clear
        </button>
      </div>

      {/* Interactive Flat-Top Hex SVG Canvas */}
      <div className="relative rounded-2xl bg-slate-100 dark:bg-[#0d1629] border border-slate-200 dark:border-slate-800 p-2 overflow-hidden">
        {addMode && (
          <div className="absolute top-3 left-3 right-3 z-10 text-center pointer-events-none">
            <span className="inline-block px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold shadow-sm">
              Tap anywhere on the board to add a new hexagon
            </span>
          </div>
        )}
        <svg
          ref={svgRef}
          className={`w-full h-auto block max-h-[420px] select-none touch-none ${
            addMode ? 'cursor-crosshair' : 'cursor-default'
          }`}
          viewBox={`${viewBox.minX} ${viewBox.minY} ${viewBox.width} ${viewBox.height}`}
          onClick={handleSvgClick}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Graph neighbor lines */}
          {showLinks &&
            neighborEdges.map(([a, b]) => (
              <line
                key={`${a.id}-${b.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#3b82f6"
                strokeOpacity={0.38}
                strokeWidth={2.5}
              />
            ))}

          {board.tiles.map((tile) => {
            const isSelected = tile.id === selectedTileId;
            const isUnknown = tile.letter === '?';
            const isLowConf = isUnknown || (tile.confidence !== undefined && tile.confidence < 0.65);
            return (
              <g
                key={tile.id}
                onPointerDown={(e) => handleTilePointerDown(tile, e)}
                className={addMode ? '' : 'cursor-grab active:cursor-grabbing'}
              >
                <polygon
                  points={getFlatTopHexPoints(tile.x, tile.y, r - 2.5)}
                  strokeWidth={isSelected ? 3.5 : isLowConf ? 2.5 : 1.75}
                  strokeDasharray={isLowConf && !isSelected ? '5 3' : undefined}
                  className={
                    isSelected
                      ? 'fill-blue-600 stroke-blue-300'
                      : isLowConf
                        ? 'fill-amber-50 dark:fill-amber-950/50 stroke-amber-500'
                        : 'fill-white dark:fill-[#192647] stroke-slate-300 dark:stroke-slate-700 hover:stroke-blue-400'
                  }
                />
                <text
                  x={tile.x}
                  y={tile.y + 1}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={`font-display font-bold text-[24px] pointer-events-none ${
                    isSelected
                      ? 'fill-white'
                      : isLowConf
                        ? 'fill-amber-900 dark:fill-amber-200'
                        : 'fill-slate-900 dark:fill-white'
                  }`}
                >
                  {tile.letter}
                </text>
                {/* Tiny neighbor count badge */}
                <text
                  x={tile.x}
                  y={tile.y + r * 0.56}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={`font-mono text-[9px] font-semibold pointer-events-none ${
                    isSelected ? 'fill-blue-100' : 'fill-slate-400 dark:fill-slate-500'
                  }`}
                >
                  {tile.neighbors.length}n
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Board Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAddMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border font-semibold min-h-[38px] ${
              addMode
                ? 'bg-blue-600 text-white border-blue-500'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{addMode ? 'Cancel Add' : 'Add Tile'}</span>
          </button>
          <button
            type="button"
            onClick={recalculateNeighbors}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium min-h-[38px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Recalculate Neighbours</span>
          </button>
          <button
            type="button"
            onClick={() => setShowLinks((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium min-h-[38px]"
          >
            <Network className="w-3.5 h-3.5" />
            <span>{showLinks ? 'Hide Links' : 'Show Links'}</span>
          </button>
        </div>

        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          {board.tiles.length} tiles · {neighborEdges.length} links
        </span>
      </div>

      {/* Selected Tile Inspector */}
      {selectedTile && (
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <label
              htmlFor="hex-tile-letter-input"
              className="text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Selected tile
            </label>
            <input
              id="hex-tile-letter-input"
              type="text"
              value={selectedTile.letter}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => updateSelectedLetter(e.target.value)}
              maxLength={2}
              autoCapitalize="characters"
              className="w-12 h-11 text-center font-display font-bold text-xl uppercase rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white focus:border-blue-500 outline-none"
            />
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {selectedTile.neighbors.length}/6 neighbours
              {selectedTile.confidence !== undefined && (
                <span> · {Math.round(selectedTile.confidence * 100)}% conf</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => nudgeSelected(-12, 0)}
              className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[38px] min-w-[38px] flex items-center justify-center"
              aria-label="Move tile left"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => nudgeSelected(0, -12)}
              className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[38px] min-w-[38px] flex items-center justify-center"
              aria-label="Move tile up"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => nudgeSelected(0, 12)}
              className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[38px] min-w-[38px] flex items-center justify-center"
              aria-label="Move tile down"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => nudgeSelected(12, 0)}
              className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[38px] min-w-[38px] flex items-center justify-center"
              aria-label="Move tile right"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={deleteSelected}
              className="ml-1 inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 min-h-[38px]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        Drag any hexagon to adjust its position, tap a tile to change its letter, or delete gaps to prevent connecting across empty spaces. Dashed amber tiles mark low scan confidence.
      </p>
    </div>
  );
};
