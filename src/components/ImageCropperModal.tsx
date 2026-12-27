import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Crop, ScanLine, X } from 'lucide-react';
import {
  computePixelCropBounds,
  type NormalizedCropRect,
} from '../services/imageProcessing.ts';

interface ImageCropperModalProps {
  imageUrl: string;
  originalImageUrl?: string;
  defaultToHexBoard?: boolean;
  onApply: (rect: NormalizedCropRect, workingImageUrl: string) => void;
  onApplyAndScan?: (rect: NormalizedCropRect, workingImageUrl: string) => void;
  onRestoreOriginal?: () => void;
  onCancel: () => void;
}

type DragHandle = 'move' | 'tl' | 'tr' | 'bl' | 'br' | 't' | 'b' | 'l' | 'r' | null;

const DEFAULT_RECT: NormalizedCropRect = { x: 0.06, y: 0.1, width: 0.88, height: 0.8 };

function getHexBoardFallbackRect(naturalW: number, naturalH: number): NormalizedCropRect {
  const isPortrait = naturalH > naturalW * 1.15;
  if (isPortrait) {
    return { x: 0.06, y: 0.22, width: 0.88, height: 0.62 };
  }
  return { x: 0.1, y: 0.15, width: 0.8, height: 0.7 };
}

export const ImageCropperModal: React.FC<ImageCropperModalProps> = ({
  imageUrl,
  defaultToHexBoard = false,
  onApply,
  onApplyAndScan,
  onCancel,
}) => {
  const [rect, setRect] = useState<NormalizedCropRect>(DEFAULT_RECT);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [initializedRect, setInitializedRect] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragState = useRef<{
    handle: DragHandle;
    pointerId: number | null;
    startX: number;
    startY: number;
    startRect: NormalizedCropRect;
    bounds: { width: number; height: number };
  }>({
    handle: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    startRect: DEFAULT_RECT,
    bounds: { width: 1, height: 1 },
  });

  // Lock background page scroll while crop modal is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const handleImageLoad = () => {
    const img = imgRef.current;
    if (!img) return;
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    setNaturalSize({ width: nw, height: nh });
    if (defaultToHexBoard && !initializedRect) {
      setRect(getHexBoardFallbackRect(nw, nh));
      setInitializedRect(true);
    }
  };

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    if (!imgRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    const bounds = imgRef.current.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on older mobile webviews
    }

    dragState.current = {
      handle,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...rect },
      bounds: { width: bounds.width, height: bounds.height },
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const state = dragState.current;
    if (!state.handle || (state.pointerId !== null && e.pointerId !== state.pointerId)) return;
    e.preventDefault();

    const dx = (e.clientX - state.startX) / state.bounds.width;
    const dy = (e.clientY - state.startY) / state.bounds.height;
    const sr = state.startRect;
    const minSize = 0.06;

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

    if (state.handle === 'tl' || state.handle === 'bl' || state.handle === 'l') {
      left = Math.max(0, Math.min(right - minSize, sr.x + dx));
    }
    if (state.handle === 'tr' || state.handle === 'br' || state.handle === 'r') {
      right = Math.min(1, Math.max(left + minSize, sr.x + sr.width + dx));
    }
    if (state.handle === 'tl' || state.handle === 'tr' || state.handle === 't') {
      top = Math.max(0, Math.min(bottom - minSize, sr.y + dy));
    }
    if (state.handle === 'bl' || state.handle === 'br' || state.handle === 'b') {
      bottom = Math.min(1, Math.max(top + minSize, sr.y + sr.height + dy));
    }

    setRect({
      x: left,
      y: top,
      width: Math.max(minSize, right - left),
      height: Math.max(minSize, bottom - top),
    });
  };

  const endDrag = (e: React.PointerEvent) => {
    const state = dragState.current;
    if (state.pointerId !== null && e.pointerId !== state.pointerId) return;
    dragState.current.handle = null;
    dragState.current.pointerId = null;
  };

  const pixelReadout = naturalSize
    ? computePixelCropBounds(naturalSize.width, naturalSize.height, rect)
    : null;

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex flex-col h-[100dvh] w-screen bg-slate-950 text-white overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Crop game board"
    >
      {/* Compact Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Crop className="w-4 h-4 text-blue-400 shrink-0" />
          <div className="min-w-0 flex items-baseline gap-2">
            <h2 className="text-sm sm:text-base font-semibold truncate">Crop Game Board</h2>
            {pixelReadout && (
              <span className="text-[11px] font-mono text-slate-400 tabular-nums whitespace-nowrap">
                {pixelReadout.sw} × {pixelReadout.sh} px
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="p-2 rounded-lg text-slate-400 hover:text-white min-h-[40px] min-w-[40px] flex items-center justify-center shrink-0"
          aria-label="Cancel crop"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Image + Exact-Bound Crop Overlay */}
      <div
        className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 overflow-hidden select-none touch-none"
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="relative leading-none max-w-full max-h-full inline-flex items-center justify-center">
          <img
            ref={imgRef}
            src={imageUrl}
            alt="Image to crop"
            draggable={false}
            onLoad={handleImageLoad}
            className="block max-w-full max-h-[calc(100dvh-148px)] w-auto h-auto pointer-events-none select-none"
          />

          {/* Dimmed scrim outside crop selection */}
          <div
            className="absolute inset-x-0 top-0 bg-slate-950/65 pointer-events-none"
            style={{ height: `${rect.y * 100}%` }}
          />
          <div
            className="absolute inset-x-0 bottom-0 bg-slate-950/65 pointer-events-none"
            style={{ height: `${Math.max(0, 1 - rect.y - rect.height) * 100}%` }}
          />
          <div
            className="absolute left-0 bg-slate-950/65 pointer-events-none"
            style={{
              top: `${rect.y * 100}%`,
              height: `${rect.height * 100}%`,
              width: `${rect.x * 100}%`,
            }}
          />
          <div
            className="absolute right-0 bg-slate-950/65 pointer-events-none"
            style={{
              top: `${rect.y * 100}%`,
              height: `${rect.height * 100}%`,
              width: `${Math.max(0, 1 - rect.x - rect.width) * 100}%`,
            }}
          />

          {/* Interactive crop frame */}
          <div
            className="absolute border-2 border-blue-400 cursor-move touch-none"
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

            {/* Edge drag handles */}
            <div
              onPointerDown={(e) => startDrag('t', e)}
              className="absolute -top-4 left-6 right-6 h-8 flex items-center justify-center cursor-ns-resize touch-none"
              aria-label="Drag top edge"
            >
              <span className="w-8 h-1 rounded-full bg-white/80 shadow" />
            </div>
            <div
              onPointerDown={(e) => startDrag('b', e)}
              className="absolute -bottom-4 left-6 right-6 h-8 flex items-center justify-center cursor-ns-resize touch-none"
              aria-label="Drag bottom edge"
            >
              <span className="w-8 h-1 rounded-full bg-white/80 shadow" />
            </div>
            <div
              onPointerDown={(e) => startDrag('l', e)}
              className="absolute -left-4 top-6 bottom-6 w-8 flex items-center justify-center cursor-ew-resize touch-none"
              aria-label="Drag left edge"
            >
              <span className="h-8 w-1 rounded-full bg-white/80 shadow" />
            </div>
            <div
              onPointerDown={(e) => startDrag('r', e)}
              className="absolute -right-4 top-6 bottom-6 w-8 flex items-center justify-center cursor-ew-resize touch-none"
              aria-label="Drag right edge"
            >
              <span className="h-8 w-1 rounded-full bg-white/80 shadow" />
            </div>

            {/* Four large corner touch handles (48x48 hit target) */}
            {(
              [
                { id: 'tl', hit: '-top-6 -left-6', label: 'Drag top-left corner' },
                { id: 'tr', hit: '-top-6 -right-6', label: 'Drag top-right corner' },
                { id: 'bl', hit: '-bottom-6 -left-6', label: 'Drag bottom-left corner' },
                { id: 'br', hit: '-bottom-6 -right-6', label: 'Drag bottom-right corner' },
              ] as const
            ).map((corner) => (
              <div
                key={corner.id}
                onPointerDown={(e) => startDrag(corner.id, e)}
                aria-label={corner.label}
                className={`absolute ${corner.hit} w-12 h-12 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none z-10`}
              >
                <span className="w-6 h-6 rounded-full bg-blue-500 border-2 border-white shadow-md" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Single-row action bar pinned to bottom — no scrolling needed */}
      <div className="px-3 py-3 pb-safe border-t border-slate-800 bg-slate-950 shrink-0">
        <div className="flex items-center justify-center gap-2 max-w-lg mx-auto">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 sm:flex-none px-3 sm:px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 min-h-[46px] whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(rect, imageUrl)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-slate-700 hover:bg-slate-600 min-h-[46px] whitespace-nowrap"
          >
            <Check className="w-4 h-4 shrink-0" />
            <span>Apply crop</span>
          </button>
          {onApplyAndScan && (
            <button
              type="button"
              onClick={() => onApplyAndScan(rect, imageUrl)}
              className="flex-[1.35] sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 min-h-[46px] whitespace-nowrap"
            >
              <ScanLine className="w-4 h-4 shrink-0" />
              <span>Crop and Scan</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
};
