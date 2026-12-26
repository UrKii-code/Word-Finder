import React, { useRef, useState } from 'react';
import { Check, Crop, RotateCcw, X } from 'lucide-react';
import type { NormalizedCropRect } from '../services/imageProcessing.ts';

interface ImageCropperModalProps {
  imageUrl: string;
  onApply: (rect: NormalizedCropRect) => void;
  onCancel: () => void;
}

type DragHandle = 'move' | 'tl' | 'tr' | 'bl' | 'br' | null;

const DEFAULT_RECT: NormalizedCropRect = { x: 0.08, y: 0.12, width: 0.84, height: 0.76 };

export const ImageCropperModal: React.FC<ImageCropperModalProps> = ({
  imageUrl,
  onApply,
  onCancel,
}) => {
  const [rect, setRect] = useState<NormalizedCropRect>(DEFAULT_RECT);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragState = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: NormalizedCropRect;
  }>({ handle: null, startX: 0, startY: 0, startRect: DEFAULT_RECT });

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragState.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...rect },
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const state = dragState.current;
    if (!state.handle || !containerRef.current) return;
    const bounds = containerRef.current.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const dx = (e.clientX - state.startX) / bounds.width;
    const dy = (e.clientY - state.startY) / bounds.height;
    const sr = state.startRect;
    const minSize = 0.14;

    if (state.handle === 'move') {
      setRect({
        x: Math.max(0, Math.min(1 - sr.width, sr.x + dx)),
        y: Math.max(0, Math.min(1 - sr.height, sr.y + dy)),
        width: sr.width,
        height: sr.height,
      });
      return;
    }

    let left = sr.x;
    let top = sr.y;
    let right = sr.x + sr.width;
    let bottom = sr.y + sr.height;

    if (state.handle === 'tl' || state.handle === 'bl') {
      left = Math.max(0, Math.min(right - minSize, sr.x + dx));
    }
    if (state.handle === 'tr' || state.handle === 'br') {
      right = Math.min(1, Math.max(left + minSize, sr.x + sr.width + dx));
    }
    if (state.handle === 'tl' || state.handle === 'tr') {
      top = Math.max(0, Math.min(bottom - minSize, sr.y + dy));
    }
    if (state.handle === 'bl' || state.handle === 'br') {
      bottom = Math.min(1, Math.max(top + minSize, sr.y + sr.height + dy));
    }

    setRect({ x: left, y: top, width: right - left, height: bottom - top });
  };

  const endDrag = () => {
    dragState.current.handle = null;
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 text-white">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <Crop className="w-5 h-5 text-blue-400" />
          <h2 className="text-base font-semibold">Crop to letters</h2>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="p-2 rounded-lg text-slate-400 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center"
          aria-label="Cancel crop"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 flex items-center justify-center p-4 overflow-hidden select-none touch-none">
        <div
          ref={containerRef}
          className="relative inline-block max-w-full max-h-[62vh] overflow-hidden rounded-lg bg-black"
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <img
            src={imageUrl}
            alt="Image to crop"
            draggable={false}
            className="block max-w-full max-h-[62vh] w-auto h-auto pointer-events-none"
          />

          {/* Dimmed scrim outside crop area */}
          <div
            className="absolute inset-x-0 top-0 bg-slate-950/60 pointer-events-none"
            style={{ height: `${rect.y * 100}%` }}
          />
          <div
            className="absolute inset-x-0 bottom-0 bg-slate-950/60 pointer-events-none"
            style={{ height: `${(1 - rect.y - rect.height) * 100}%` }}
          />
          <div
            className="absolute left-0 bg-slate-950/60 pointer-events-none"
            style={{
              top: `${rect.y * 100}%`,
              height: `${rect.height * 100}%`,
              width: `${rect.x * 100}%`,
            }}
          />
          <div
            className="absolute right-0 bg-slate-950/60 pointer-events-none"
            style={{
              top: `${rect.y * 100}%`,
              height: `${rect.height * 100}%`,
              width: `${(1 - rect.x - rect.width) * 100}%`,
            }}
          />

          {/* Interactive crop frame */}
          <div
            className="absolute border-2 border-blue-400 cursor-move"
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
            }}
            onPointerDown={(e) => startDrag('move', e)}
          >
            {/* Subtle rule-of-thirds guides */}
            <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
              <div className="border-r border-b border-white/25" />
              <div className="border-r border-b border-white/25" />
              <div className="border-b border-white/25" />
              <div className="border-r border-b border-white/25" />
              <div className="border-r border-b border-white/25" />
              <div className="border-b border-white/25" />
              <div className="border-r border-white/25" />
              <div className="border-r border-white/25" />
              <div />
            </div>

            {(
              [
                { id: 'tl', cls: '-top-2.5 -left-2.5' },
                { id: 'tr', cls: '-top-2.5 -right-2.5' },
                { id: 'bl', cls: '-bottom-2.5 -left-2.5' },
                { id: 'br', cls: '-bottom-2.5 -right-2.5' },
              ] as const
            ).map((corner) => (
              <div
                key={corner.id}
                onPointerDown={(e) => startDrag(corner.id, e)}
                className={`absolute ${corner.cls} w-6 h-6 rounded-full bg-blue-500 border-2 border-white shadow-md cursor-grab active:cursor-grabbing`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Presets & actions */}
      <div className="px-4 py-4 border-t border-slate-800 space-y-3 bg-slate-950">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setRect({ x: 0.04, y: 0.04, width: 0.92, height: 0.92 })}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[36px]"
          >
            Full
          </button>
          <button
            type="button"
            onClick={() => setRect({ x: 0.15, y: 0.45, width: 0.7, height: 0.42 })}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[36px]"
          >
            Bottom wheel
          </button>
          <button
            type="button"
            onClick={() => setRect({ x: 0.05, y: 0.65, width: 0.9, height: 0.24 })}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[36px]"
          >
            Tile rack
          </button>
          <button
            type="button"
            onClick={() => setRect({ x: 0.1, y: 0.2, width: 0.8, height: 0.55 })}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 min-h-[36px]"
          >
            Center grid
          </button>
          <button
            type="button"
            onClick={() => setRect(DEFAULT_RECT)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 min-h-[36px]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>

        <div className="flex items-center justify-end gap-3 max-w-xl mx-auto">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 min-h-[44px]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(rect)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 min-h-[44px]"
          >
            <Check className="w-4 h-4" />
            Apply crop
          </button>
        </div>
      </div>
    </div>
  );
};
