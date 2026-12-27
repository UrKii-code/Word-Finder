import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Crop,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCw,
  ScanLine,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  GAME_MODE_META,
  type GameMode,
  type HexBoardData,
  type PuzzleInput,
  type RecognitionResult,
  type UserSettings,
} from '../types.ts';
import {
  cropImageDataUrl,
  readFileAsDataUrl,
  rotateImageDataUrl,
  validateImageFile,
  type NormalizedCropRect,
} from '../services/imageProcessing.ts';
import {
  AI_UNAVAILABLE_PAGES_MESSAGE,
  checkAiAvailability,
  scanImageWithGemini,
  scanImageWithLocalOCR,
} from '../services/ocrService.ts';
import { createLevel89Board } from '../engine/hexGeometry.ts';
import { ImageCropperModal } from './ImageCropperModal.tsx';
import { LetterWheelVisual, ScrabbleRackVisual } from './LetterVisuals.tsx';
import { HexBoardEditor } from './HexBoardVisual.tsx';

interface ScannerViewProps {
  initialPuzzle: PuzzleInput;
  settings: UserSettings;
  onSolve: (puzzle: PuzzleInput, overrides: Partial<UserSettings>) => void;
  isSolving: boolean;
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

function createEmptyGrid(rows: number, cols: number, seed = ''): string[][] {
  const clean = seed.toUpperCase().replace(/[^A-Z?]/g, '');
  const grid: string[][] = [];
  let idx = 0;
  for (let r = 0; r < rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < cols; c++) {
      row.push(clean[idx++] ?? '');
    }
    grid.push(row);
  }
  return grid;
}

function resizeGrid(prev: string[][], rows: number, cols: number): string[][] {
  const next: string[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < cols; c++) {
      row.push(prev[r]?.[c] ?? '');
    }
    next.push(row);
  }
  return next;
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  initialPuzzle,
  settings,
  onSolve,
  isSolving,
}) => {
  const [gameMode, setGameMode] = useState<GameMode>(initialPuzzle.gameMode);
  const [letters, setLetters] = useState<string>(initialPuzzle.letters);
  const [grid, setGrid] = useState<string[][]>(() =>
    initialPuzzle.grid.length > 0 ? initialPuzzle.grid : createEmptyGrid(4, 4)
  );
  const [rows, setRows] = useState<number>(Math.max(1, initialPuzzle.rows || 4));
  const [cols, setCols] = useState<number>(Math.max(1, initialPuzzle.cols || 4));
  const [hexBoard, setHexBoard] = useState<HexBoardData>(
    () => initialPuzzle.hexBoard ?? createLevel89Board()
  );
  const [targetWordLength, setTargetWordLength] = useState<number | null>(
    initialPuzzle.targetWordLength ?? initialPuzzle.hexBoard?.targetWordLength ?? null
  );
  const [customTargetInput, setCustomTargetInput] = useState<string>(
    initialPuzzle.targetWordLength && initialPuzzle.targetWordLength > 8
      ? String(initialPuzzle.targetWordLength)
      : ''
  );
  const [bulkGridText, setBulkGridText] = useState('');
  const [showBulkPaste, setShowBulkPaste] = useState(false);

  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>(initialPuzzle.imageDataUrl);
  const [originalImageDataUrl, setOriginalImageDataUrl] = useState<string | undefined>(
    initialPuzzle.imageDataUrl
  );
  const [showCropper, setShowCropper] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanStage, setScanStage] = useState<string>('');
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [scanError, setScanError] = useState<string | null>(null);
  const [recognition, setRecognition] = useState<RecognitionResult | null>(
    initialPuzzle.recognitionEngine
      ? {
          gameMode: initialPuzzle.gameMode,
          letters: initialPuzzle.letters,
          rows: initialPuzzle.rows,
          cols: initialPuzzle.cols,
          grid: initialPuzzle.grid,
          positions: [],
          hexBoard: initialPuzzle.hexBoard,
          targetWordLength: initialPuzzle.targetWordLength ?? null,
          confidence: initialPuzzle.recognitionConfidence ?? 0,
          notes: '',
          engine: initialPuzzle.recognitionEngine,
        }
      : null
  );

  // Per-puzzle quick overrides
  const [allowReuse, setAllowReuse] = useState(settings.allowRepeatedLetters);
  const [allowDiagonal, setAllowDiagonal] = useState(settings.allowDiagonal);
  const [minLength, setMinLength] = useState(settings.minLength);

  const [isDragging, setIsDragging] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const isHexMode = gameMode === 'hex-sliding';
  const isGridMode = gameMode === 'boggle' || gameMode === 'word-search';

  // Sync when initialPuzzle changes (e.g. loading sample or history)
  useEffect(() => {
    setGameMode(initialPuzzle.gameMode);
    setLetters(initialPuzzle.letters);
    if (initialPuzzle.gameMode === 'hex-sliding') {
      const board = initialPuzzle.hexBoard ?? createLevel89Board();
      setHexBoard(board);
      const tLen =
        initialPuzzle.targetWordLength !== undefined
          ? initialPuzzle.targetWordLength
          : (board.targetWordLength ?? null);
      setTargetWordLength(tLen);
      setCustomTargetInput(tLen && tLen > 8 ? String(tLen) : '');
    } else if (initialPuzzle.gameMode === 'boggle' || initialPuzzle.gameMode === 'word-search') {
      const r = Math.max(2, initialPuzzle.rows || initialPuzzle.grid.length || 4);
      const c = Math.max(2, initialPuzzle.cols || initialPuzzle.grid[0]?.length || 4);
      setRows(r);
      setCols(c);
      setGrid(initialPuzzle.grid.length > 0 ? resizeGrid(initialPuzzle.grid, r, c) : createEmptyGrid(r, c));
    } else {
      setRows(1);
      setCols(Math.max(1, initialPuzzle.letters.length || 6));
      setGrid(initialPuzzle.grid.length > 0 ? initialPuzzle.grid : [initialPuzzle.letters.split('')]);
    }
    setImageDataUrl(initialPuzzle.imageDataUrl);
    setOriginalImageDataUrl(initialPuzzle.imageDataUrl);
    setScanError(null);
    if (initialPuzzle.recognitionEngine) {
      setRecognition({
        gameMode: initialPuzzle.gameMode,
        letters: initialPuzzle.letters,
        rows: initialPuzzle.rows,
        cols: initialPuzzle.cols,
        grid: initialPuzzle.grid,
        positions: [],
        hexBoard: initialPuzzle.hexBoard,
        targetWordLength: initialPuzzle.targetWordLength ?? null,
        confidence: initialPuzzle.recognitionConfidence ?? 0,
        notes: '',
        engine: initialPuzzle.recognitionEngine,
      });
    } else {
      setRecognition(null);
    }
  }, [initialPuzzle]);

  useEffect(() => {
    let mounted = true;
    checkAiAvailability().then((avail) => {
      if (mounted) setAiAvailable(avail);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setShowCamera(false);
  };

  // Stop camera stream on unmount, pagehide, or when switching away from the browser tab
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) stopCamera();
    };
    const handlePageHide = () => stopCamera();
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      stopCamera();
    };
  }, []);

  const openLiveCamera = async () => {
    setCameraError(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setCameraError(
        'Live camera preview requires a secure HTTPS connection. Tap "Take Photo" to use your device\'s native camera instead.'
      );
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraError(
        'Live camera preview is not supported in this browser. Tap "Take Photo" to open your device\'s native camera.'
      );
      return;
    }

    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraReady(false);
      setShowCamera(true);
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.onloadedmetadata = () => {
          setCameraReady(true);
          video.play().catch(() => {
            setCameraError(
              'Camera preview could not start automatically. Tap "Take Photo" to use your native camera.'
            );
            stopCamera();
          });
        };
      });
    } catch (err) {
      stopCamera();
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was denied. Allow camera access in browser settings, or tap "Take Photo" to use your native camera.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(
          'No camera was found on this device. You can upload a screenshot instead.'
        );
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setCameraError(
          'The camera is currently in use by another app or unavailable. Close other camera apps or use "Take Photo" below.'
        );
      } else if (name === 'OverconstrainedError') {
        setCameraError(
          'Rear camera constraints could not be satisfied. Tap "Take Photo" to use your native camera.'
        );
      } else if (name === 'SecurityError') {
        setCameraError(
          'Camera access was blocked by browser security rules. Tap "Take Photo" to use your native camera.'
        );
      } else {
        setCameraError(
          'Live camera could not be opened on this device. Tap "Take Photo" to use your native camera.'
        );
      }
    }
  };

  const captureFromCamera = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Camera frame is not ready yet. Wait a moment and try capturing again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Could not capture image from camera. Try using "Take Photo" instead.');
      stopCamera();
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    stopCamera();
    setImageDataUrl(dataUrl);
    setOriginalImageDataUrl(dataUrl);
    setScanError(null);
    setCameraError(null);
    setRecognition(null);
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      setScanError(err);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setImageDataUrl(dataUrl);
      setOriginalImageDataUrl(dataUrl);
      setScanError(null);
      setCameraError(null);
      setRecognition(null);
    } catch (e) {
      setScanError(e instanceof Error ? e.message : 'Failed to load image.');
    }
  };

  const handleRotate = async () => {
    if (!imageDataUrl) return;
    try {
      const rotated = await rotateImageDataUrl(imageDataUrl, 90);
      setImageDataUrl(rotated);
      setScanError(null);
    } catch {
      setScanError('Could not rotate image.');
    }
  };

  const handleApplyCrop = async (rect: NormalizedCropRect, sourceUrl?: string) => {
    const base = sourceUrl ?? imageDataUrl;
    if (!base) return;
    try {
      const cropped = await cropImageDataUrl(base, rect);
      setImageDataUrl(cropped);
      setShowCropper(false);
      setScanError(null);
      setRecognition(null);
    } catch {
      setShowCropper(false);
      setScanError('Could not crop image.');
    }
  };

  const handleApplyCropAndScan = async (rect: NormalizedCropRect, sourceUrl?: string) => {
    const base = sourceUrl ?? imageDataUrl;
    if (!base) return;
    try {
      const cropped = await cropImageDataUrl(base, rect);
      setImageDataUrl(cropped);
      setShowCropper(false);
      setScanError(null);
      setRecognition(null);
      await runLocalOCR(cropped);
    } catch {
      setShowCropper(false);
      setScanError('Could not crop image for scanning.');
    }
  };

  const handleRestoreOriginalImage = () => {
    if (!originalImageDataUrl) return;
    setImageDataUrl(originalImageDataUrl);
    setScanError(null);
    setRecognition(null);
  };

  const applyRecognitionResult = (res: RecognitionResult) => {
    setRecognition(res);
    setGameMode(res.gameMode);
    if (res.targetWordLength && res.targetWordLength >= 2) {
      setTargetWordLength(res.targetWordLength);
      setCustomTargetInput(res.targetWordLength > 8 ? String(res.targetWordLength) : '');
    }
    if (res.gameMode === 'hex-sliding') {
      if (res.hexBoard && res.hexBoard.tiles.length > 0) {
        setHexBoard(res.hexBoard);
        setLetters(res.hexBoard.tiles.map((t) => t.letter).join(''));
      }
      // Preserve existing hexagonal layout when OCR cannot supply tile coordinates
      return;
    }
    if (res.gameMode === 'boggle' || res.gameMode === 'word-search') {
      const r = Math.max(2, Math.min(16, res.grid.length || res.rows || 4));
      const c = Math.max(
        2,
        Math.min(16, res.grid.reduce((m, row) => Math.max(m, row.length), 0) || res.cols || 4)
      );
      setRows(r);
      setCols(c);
      setGrid(resizeGrid(res.grid, r, c));
      setLetters(res.grid.flat().join(''));
    } else {
      const flat = res.letters.toUpperCase().replace(/[^A-Z?]/g, '');
      setLetters(flat);
      setRows(1);
      setCols(Math.max(1, flat.length));
      setGrid([flat.split('')]);
    }
  };

  const handleScanWithAI = async () => {
    if (!imageDataUrl) return;
    setIsScanning(true);
    setScanError(null);
    setScanStage('Analyzing image with AI vision...');
    setScanProgress(45);
    try {
      const res = await scanImageWithGemini(imageDataUrl, gameMode);
      setScanProgress(100);
      applyRecognitionResult(res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'AI vision recognition failed.';
      setScanError(
        `${msg} You can try Local OCR below or enter the letters manually.`
      );
    } finally {
      setIsScanning(false);
      setScanStage('');
      setScanProgress(0);
    }
  };

  const runLocalOCR = async (targetUrl: string) => {
    setIsScanning(true);
    setScanError(null);
    setScanStage(gameMode === 'hex-sliding' ? 'Detecting hexagonal tiles' : 'Loading OCR engine');
    setScanProgress(5);
    let succeeded = false;
    try {
      const res = await scanImageWithLocalOCR(targetUrl, gameMode, (status, pct) => {
        setScanStage(status);
        setScanProgress(pct);
      });
      succeeded = true;
      setScanStage('Scan completed');
      setScanProgress(100);
      applyRecognitionResult(res);
    } catch (e) {
      setScanStage('Scan failed');
      setScanProgress(0);
      setScanError(
        e instanceof Error
          ? e.message
          : 'Scan failed. Please crop tightly around the playable board or edit tiles manually.'
      );
    } finally {
      setIsScanning(false);
      if (!succeeded) {
        setScanProgress(0);
      }
    }
  };

  const handleScanWithLocalOCR = async () => {
    if (!imageDataUrl) return;
    await runLocalOCR(imageDataUrl);
  };

  const switchMode = (nextMode: GameMode) => {
    const nextIsHex = nextMode === 'hex-sliding';
    const nextIsGrid = nextMode === 'boggle' || nextMode === 'word-search';
    const prevIsGrid = gameMode === 'boggle' || gameMode === 'word-search';
    setGameMode(nextMode);
    if (nextIsHex) {
      if (hexBoard.tiles.length === 0) {
        const preset = createLevel89Board();
        setHexBoard(preset);
        setTargetWordLength(preset.targetWordLength ?? 8);
      }
      return;
    }
    if (nextIsGrid && !prevIsGrid) {
      const size = nextMode === 'word-search' ? 8 : 4;
      setRows(size);
      setCols(size);
      setGrid(createEmptyGrid(size, size, letters));
    } else if (!nextIsGrid && prevIsGrid) {
      const flat = grid.flat().join('').replace(/[^A-Z?]/g, '');
      setLetters(flat.slice(0, 16));
      setRows(1);
      setCols(Math.max(1, flat.length));
    }
  };

  const updateGridDimensions = (nextRows: number, nextCols: number) => {
    const r = Math.max(2, Math.min(16, nextRows));
    const c = Math.max(2, Math.min(16, nextCols));
    setRows(r);
    setCols(c);
    setGrid((prev) => resizeGrid(prev, r, c));
  };

  const handleCellChange = (r: number, c: number, raw: string) => {
    const up = raw.toUpperCase().replace(/[^A-Z?]/g, '');
    let val = '';
    if (up === 'QU') val = 'QU';
    else if (up.length > 0) val = up.slice(-1);
    setGrid((prev) => {
      const copy = prev.map((row) => row.slice());
      copy[r][c] = val;
      return copy;
    });
  };

  const applyBulkGrid = () => {
    const lines = bulkGridText
      .split(/\r?\n/)
      .map((l) => l.toUpperCase().replace(/[^A-Z?]/g, ''))
      .filter((l) => l.length > 0);
    if (lines.length === 0) return;

    if (lines.length === 1) {
      // Auto-square a single flat string
      const side = Math.max(2, Math.min(16, Math.round(Math.sqrt(lines[0].length))));
      setRows(side);
      setCols(side);
      setGrid(createEmptyGrid(side, side, lines[0]));
    } else {
      const r = Math.min(16, lines.length);
      const c = Math.min(16, lines.reduce((m, l) => Math.max(m, l.length), 0));
      setRows(r);
      setCols(c);
      setGrid(lines.slice(0, r).map((l) => Array.from({ length: c }, (_, i) => l[i] ?? '')));
    }
    setShowBulkPaste(false);
    setBulkGridText('');
  };

  const canSolve = isHexMode
    ? hexBoard.tiles.length >= 2
    : isGridMode
      ? grid.flat().filter((c) => c.length > 0).length >= 2
      : letters.replace(/[^A-Z?]/g, '').length >= 2;

  const handleSolveClick = () => {
    if (!canSolve) return;

    if (isHexMode) {
      const updatedBoard: HexBoardData = {
        ...hexBoard,
        targetWordLength,
      };
      const flatHexLetters = updatedBoard.tiles.map((t) => t.letter).join('');
      onSolve(
        {
          gameMode: 'hex-sliding',
          letters: flatHexLetters,
          grid: [],
          rows: 4,
          cols: 5,
          hexBoard: updatedBoard,
          targetWordLength,
          imageDataUrl,
          recognitionConfidence: recognition?.confidence,
          recognitionEngine: recognition?.engine ?? 'manual',
        },
        {
          minLength: targetWordLength ? Math.min(minLength, 3) : minLength,
        }
      );
      return;
    }

    const flatLetters = isGridMode
      ? grid.flat().join('').replace(/[^A-Z?]/g, '')
      : letters.toUpperCase().replace(/[^A-Z?]/g, '');

    onSolve(
      {
        gameMode,
        letters: flatLetters,
        grid: isGridMode ? grid : [flatLetters.split('')],
        rows: isGridMode ? rows : 1,
        cols: isGridMode ? cols : Math.max(1, flatLetters.length),
        targetWordLength,
        imageDataUrl,
        recognitionConfidence: recognition?.confidence,
        recognitionEngine: recognition?.engine ?? 'manual',
      },
      {
        allowRepeatedLetters: allowReuse,
        allowDiagonal,
        minLength,
      }
    );
  };

  const confidencePct =
    recognition && recognition.confidence > 0 ? Math.round(recognition.confidence * 100) : null;

  return (
    <div className="animate-enter space-y-6">
      {/* Direct native camera & image picker inputs (triggered directly by <label> taps on Android) */}
      <input
        id="scanner-upload-image"
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        id="scanner-native-camera"
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Puzzle Scanner
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Scan a game photo or screenshot, review the letters, and solve offline.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Image Scanner Panel */}
        <section className="lg:col-span-5 space-y-4">
          <div
            className={`rounded-3xl bg-white dark:bg-[#111a2e] border transition p-4 sm:p-5 ${
              isDragging
                ? 'border-blue-500 ring-2 ring-blue-500/20'
                : 'border-slate-200 dark:border-slate-800'
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFileSelected(e.dataTransfer.files?.[0]);
            }}
          >
            {imageDataUrl ? (
              <div className="space-y-4">
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-700/80 flex items-center justify-center max-h-[340px]">
                  <img
                    src={imageDataUrl}
                    alt="Uploaded word game preview"
                    className="max-h-[340px] w-auto object-contain"
                    onError={() => {
                      setScanError(
                        'This image format could not be decoded by your browser (for example HEIC on older Android browsers). Please save or share as JPG, PNG, or WebP and try again.'
                      );
                    }}
                  />
                </div>

                {/* Image editing toolbar */}
                <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                  <label
                    htmlFor={isScanning ? undefined : 'scanner-native-camera'}
                    className={`cursor-pointer inline-flex flex-col items-center justify-center gap-1 px-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-medium text-slate-800 dark:text-slate-100 min-h-[48px] select-none ${
                      isScanning ? 'opacity-50 pointer-events-none' : ''
                    }`}
                    title="Take another photo"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>Retake</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCropper(true)}
                    disabled={isScanning}
                    className="inline-flex flex-col items-center justify-center gap-1 px-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-medium text-slate-800 dark:text-slate-100 min-h-[48px] disabled:opacity-50"
                  >
                    <Crop className="w-4 h-4 shrink-0" />
                    <span>Crop</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRotate}
                    disabled={isScanning}
                    className="inline-flex flex-col items-center justify-center gap-1 px-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-medium text-slate-800 dark:text-slate-100 min-h-[48px] disabled:opacity-50"
                  >
                    <RotateCw className="w-4 h-4 shrink-0" />
                    <span>Rotate</span>
                  </button>
                  <label
                    htmlFor={isScanning ? undefined : 'scanner-upload-image'}
                    className={`cursor-pointer inline-flex flex-col items-center justify-center gap-1 px-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-medium text-slate-800 dark:text-slate-100 min-h-[48px] select-none ${
                      isScanning ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <RefreshCw className="w-4 h-4 shrink-0" />
                    <span>Replace</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setImageDataUrl(undefined);
                      setOriginalImageDataUrl(undefined);
                      setScanError(null);
                      setCameraError(null);
                      setRecognition(null);
                      setScanStage('');
                      setScanProgress(0);
                    }}
                    disabled={isScanning}
                    className="inline-flex flex-col items-center justify-center gap-1 px-1.5 py-2.5 rounded-xl bg-slate-100 hover:bg-red-50 dark:bg-slate-800 dark:hover:bg-red-950/40 text-[11px] sm:text-xs font-medium text-slate-700 hover:text-red-600 dark:text-slate-300 dark:hover:text-red-300 min-h-[48px] disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Remove</span>
                  </button>
                </div>

                {originalImageDataUrl && originalImageDataUrl !== imageDataUrl && (
                  <button
                    type="button"
                    onClick={handleRestoreOriginalImage}
                    disabled={isScanning}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 min-h-[38px] disabled:opacity-50"
                  >
                    <Undo2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Restore original image</span>
                  </button>
                )}

                {/* Recognition triggers */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowCropper(true)}
                    disabled={isScanning}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-sm font-semibold transition min-h-[48px] disabled:opacity-60"
                  >
                    <Crop className="w-4 h-4 shrink-0" />
                    <span>Crop and Scan</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleScanWithLocalOCR}
                    disabled={isScanning}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition min-h-[48px] disabled:opacity-60"
                  >
                    {isScanning ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <ScanLine className="w-4 h-4 shrink-0" />
                    )}
                    <span>Local OCR</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleScanWithAI}
                  disabled={isScanning || aiAvailable === false}
                  title={aiAvailable === false ? AI_UNAVAILABLE_PAGES_MESSAGE : 'Scan with AI Vision'}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold transition min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>
                    {aiAvailable === false ? 'AI Vision (Unavailable)' : 'Scan with AI Vision'}
                  </span>
                </button>

                {aiAvailable === false && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 leading-relaxed">
                    {AI_UNAVAILABLE_PAGES_MESSAGE}
                  </p>
                )}

                {(isScanning || scanStage === 'Scan completed' || scanStage === 'Scan failed') && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span className="truncate font-medium">
                        {scanStage || 'Recognizing letters'}
                      </span>
                      <span className="font-mono tabular-nums">{scanProgress}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          scanStage === 'Scan failed'
                            ? 'bg-red-500'
                            : scanStage === 'Scan completed'
                              ? 'bg-emerald-500'
                              : 'bg-gradient-to-r from-blue-500 to-purple-500'
                        }`}
                        style={{ width: `${scanProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-8 px-3 text-center space-y-4">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-blue-600 dark:text-blue-400">
                  <ScanLine className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                    Upload or capture a puzzle
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                    Use your device camera, open a live preview, or upload a screenshot (JPG, PNG, WebP, or camera image).
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
                  <label
                    htmlFor="scanner-native-camera"
                    className="cursor-pointer inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold min-h-[48px] select-none"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>Take Photo</span>
                  </label>
                  <label
                    htmlFor="scanner-upload-image"
                    className="cursor-pointer inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-sm font-semibold min-h-[48px] select-none"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>Upload Image</span>
                  </label>
                </div>
                <div className="pt-0.5">
                  <button
                    type="button"
                    onClick={openLiveCamera}
                    className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline min-h-[36px] px-2"
                  >
                    <Video className="w-3.5 h-3.5 shrink-0" />
                    <span>Open Live Camera Preview</span>
                  </button>
                </div>
              </div>
            )}

            {cameraError && (
              <div className="mt-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-200 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{cameraError}</span>
                </div>
                <label
                  htmlFor="scanner-native-camera"
                  className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold min-h-[38px] select-none"
                >
                  <Camera className="w-3.5 h-3.5 shrink-0" />
                  <span>Open Native Camera</span>
                </label>
              </div>
            )}

            {scanError && (
              <div className="mt-3 p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/70 text-xs text-red-700 dark:text-red-300 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{scanError}</span>
                </div>
                {imageDataUrl && (
                  <div className="flex flex-wrap gap-2 pl-6">
                    <button
                      type="button"
                      onClick={() => setShowCropper(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold min-h-[34px]"
                    >
                      <Crop className="w-3.5 h-3.5" />
                      <span>Crop and Scan</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {recognition && !scanError && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-medium text-slate-900 dark:text-white">
                    {recognition.engine === 'gemini-vision'
                      ? 'Detected by AI Vision'
                      : recognition.engine === 'local-ocr'
                        ? 'Detected by Local OCR'
                        : 'Manual input'}
                    {confidencePct !== null && (
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {' '}
                        · {confidencePct}% confidence
                      </span>
                    )}
                  </div>
                  {recognition.detectedTileCount !== undefined && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{recognition.detectedTileCount} tiles detected</span>
                      {recognition.boardColumns !== undefined && (
                        <span>{recognition.boardColumns} cols</span>
                      )}
                      {recognition.uncertainCount !== undefined && recognition.uncertainCount > 0 && (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          {recognition.uncertainCount} uncertain
                        </span>
                      )}
                    </div>
                  )}
                  {recognition.notes && (
                    <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                      {recognition.notes}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: Mode Selector + Editable Letters / Grid + Solve */}
        <section className="lg:col-span-7 space-y-5">
          <div className="rounded-3xl bg-white dark:bg-[#111a2e] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
            {/* Game Mode Switcher */}
            <div>
              <label className="block text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
                Game mode
              </label>
              <div className="flex flex-wrap gap-2">
                {ALL_MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => switchMode(m)}
                    className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition whitespace-nowrap min-h-[40px] ${
                      gameMode === m
                        ? 'bg-blue-600 text-white border-blue-500'
                        : 'bg-slate-50 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                    }`}
                  >
                    {GAME_MODE_META[m].label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                {GAME_MODE_META[gameMode].description}
              </p>
            </div>

            {/* Hexagonal Editor vs Grid Editor vs Letter Input */}
            {isHexMode ? (
              <HexBoardEditor
                board={hexBoard}
                onChange={(next) => {
                  setHexBoard(next);
                  setLetters(next.tiles.map((t) => t.letter).join(''));
                }}
              />
            ) : isGridMode ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Presets:
                    </span>
                    {[4, 5, 6, 8].map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => updateGridDimensions(sz, sz)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition min-h-[34px] ${
                          rows === sz && cols === sz
                            ? 'bg-purple-600 text-white border-purple-500'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-transparent hover:border-slate-400'
                        }`}
                      >
                        {sz}×{sz}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-slate-400">Rows</span>
                      <button
                        type="button"
                        onClick={() => updateGridDimensions(rows - 1, cols)}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
                        aria-label="Decrease rows"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-5 text-center font-mono font-semibold tabular-nums">
                        {rows}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateGridDimensions(rows + 1, cols)}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
                        aria-label="Increase rows"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-500 dark:text-slate-400">Cols</span>
                      <button
                        type="button"
                        onClick={() => updateGridDimensions(rows, cols - 1)}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
                        aria-label="Decrease columns"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-5 text-center font-mono font-semibold tabular-nums">
                        {cols}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateGridDimensions(rows, cols + 1)}
                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
                        aria-label="Increase columns"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Editable Grid Tiles */}
                <div className="overflow-x-auto pb-1">
                  <div
                    className="grid gap-1.5 mx-auto w-fit p-3 rounded-2xl bg-slate-100 dark:bg-[#0d1629] border border-slate-200 dark:border-slate-800"
                    style={{
                      gridTemplateColumns: `repeat(${cols}, ${cols >= 10 ? 32 : cols >= 7 ? 38 : 48}px)`,
                    }}
                  >
                    {grid.map((rowArr, r) =>
                      rowArr.map((cell, c) => (
                        <input
                          key={`${r}-${c}`}
                          type="text"
                          value={cell}
                          onChange={(e) => handleCellChange(r, c, e.target.value)}
                          maxLength={2}
                          aria-label={`Row ${r + 1} column ${c + 1}`}
                          className={`text-center font-display font-bold uppercase rounded-xl bg-white dark:bg-[#192647] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25 outline-none transition ${
                            cols >= 10
                              ? 'w-8 h-8 text-xs'
                              : cols >= 7
                                ? 'w-9.5 h-9.5 text-sm'
                                : 'w-12 h-12 text-lg'
                          }`}
                        />
                      ))
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Type <code className="font-mono">QU</code> for a Boggle Qu cube or{' '}
                    <code className="font-mono">?</code> for a blank wildcard.
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowBulkPaste((v) => !v)}
                      className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                    >
                      {showBulkPaste ? 'Hide paste box' : 'Paste grid text'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setGrid(createEmptyGrid(rows, cols))}
                      className="text-slate-500 hover:text-red-500 font-medium"
                    >
                      Clear grid
                    </button>
                  </div>
                </div>

                {showBulkPaste && (
                  <div className="space-y-2 pt-1">
                    <textarea
                      value={bulkGridText}
                      onChange={(e) => setBulkGridText(e.target.value)}
                      rows={4}
                      placeholder={'STAR\nLONE\nPIDE\nTEST'}
                      className="w-full rounded-xl p-3 font-mono text-sm uppercase bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500 outline-none"
                    />
                    <button
                      type="button"
                      onClick={applyBulkGrid}
                      className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 min-h-[38px]"
                    >
                      Apply pasted grid
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label
                      htmlFor="letters-input"
                      className="text-sm font-semibold text-slate-900 dark:text-white"
                    >
                      Available letters
                    </label>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {letters.replace(/[^A-Z?]/g, '').length} tiles
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="letters-input"
                      type="text"
                      value={letters}
                      onChange={(e) =>
                        setLetters(e.target.value.toUpperCase().replace(/[^A-Z?]/g, '').slice(0, 20))
                      }
                      placeholder="e.g. STONER or QUARTE?"
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      className="flex-1 rounded-2xl px-4 py-3.5 font-display text-xl sm:text-2xl font-bold tracking-[0.2em] uppercase bg-slate-50 dark:bg-[#0d1629] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25 outline-none min-h-[56px]"
                    />
                    <button
                      type="button"
                      onClick={() => setLetters((prev) => `${prev}?`.slice(0, 20))}
                      className="px-3.5 rounded-2xl border border-dashed border-purple-400 dark:border-purple-500 text-purple-700 dark:text-purple-300 font-display font-bold text-lg hover:bg-purple-50 dark:hover:bg-purple-950/40 min-h-[56px] shrink-0"
                      title="Add blank wildcard tile (?)"
                    >
                      +?
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    Tap <span className="font-mono">+?</span> or type <span className="font-mono">?</span> for blank wildcard tiles (0 pts in Scrabble).
                  </p>
                </div>

                {/* Live visual preview */}
                {letters.length > 0 && (
                  <div className="py-4 rounded-2xl bg-slate-50 dark:bg-[#0d1629] border border-slate-100 dark:border-slate-800/80">
                    {gameMode === 'letter-wheel' ? (
                      <LetterWheelVisual letters={letters} />
                    ) : (
                      <ScrabbleRackVisual letters={letters} showScores={gameMode === 'scrabble'} />
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Quick rule controls */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
              {isHexMode && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Target word length
                    </span>
                    {hexBoard.detectedSlotCount ? (
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Detected {hexBoard.detectedSlotCount} answer slots
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[null, 3, 4, 5, 6, 7, 8].map((val) => {
                      const active = targetWordLength === val && !customTargetInput;
                      return (
                        <button
                          key={val === null ? 'any' : val}
                          type="button"
                          onClick={() => {
                            setTargetWordLength(val);
                            setCustomTargetInput('');
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition min-h-[34px] whitespace-nowrap ${
                            active
                              ? 'bg-purple-600 text-white border-purple-500'
                              : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                          }`}
                        >
                          {val === null ? 'Any' : `${val}L`}
                        </button>
                      );
                    })}
                    <input
                      type="number"
                      min={2}
                      max={18}
                      value={customTargetInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setCustomTargetInput(raw);
                        const num = parseInt(raw, 10);
                        if (Number.isFinite(num) && num >= 2 && num <= 18) {
                          setTargetWordLength(num);
                        } else if (!raw) {
                          setTargetWordLength(null);
                        }
                      }}
                      placeholder="Custom"
                      aria-label="Custom target word length"
                      className="w-20 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white min-h-[34px]"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
                <div className="flex items-center gap-2">
                  <label htmlFor="min-len-quick" className="text-slate-600 dark:text-slate-300 text-xs font-medium">
                    Min length
                  </label>
                  <select
                    id="min-len-quick"
                    value={minLength}
                    onChange={(e) => setMinLength(Number(e.target.value))}
                    className="rounded-lg px-2.5 py-1.5 text-xs font-mono font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} letters
                      </option>
                    ))}
                  </select>
                </div>

                {isGridMode ? (
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-medium text-slate-700 dark:text-slate-300 min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={allowDiagonal}
                      onChange={(e) => setAllowDiagonal(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-600"
                    />
                    <span>Allow diagonals</span>
                  </label>
                ) : !isHexMode ? (
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-medium text-slate-700 dark:text-slate-300 min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={allowReuse}
                      onChange={(e) => setAllowReuse(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-600"
                    />
                    <span>Allow repeated letters</span>
                  </label>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Each tile used at most once · max 6 neighbours
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleSolveClick}
              disabled={!canSolve || isSolving}
              className="w-full inline-flex items-center justify-center gap-2.5 py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 disabled:opacity-50 text-white font-semibold text-base shadow-sm active:scale-[0.99] transition min-h-[54px]"
            >
              {isSolving ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                  <span>Solving dictionary…</span>
                </>
              ) : (
                <>
                  <ScanLine className="w-5 h-5 shrink-0" />
                  <span>Solve Puzzle</span>
                </>
              )}
            </button>
          </div>
        </section>
      </div>

      {/* Interactive Cropper Modal */}
      {showCropper && imageDataUrl && (
        <ImageCropperModal
          imageUrl={imageDataUrl}
          originalImageUrl={originalImageDataUrl}
          defaultToHexBoard={isHexMode}
          onApply={handleApplyCrop}
          onApplyAndScan={handleApplyCropAndScan}
          onRestoreOriginal={handleRestoreOriginalImage}
          onCancel={() => setShowCropper(false)}
        />
      )}

      {/* Live Camera Modal */}
      {showCamera && (
        <div className="fixed inset-0 z-50 bg-black flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 text-white bg-slate-950/90">
            <span className="font-semibold text-sm">Align word game letters</span>
            <button
              type="button"
              onClick={stopCamera}
              className="p-2 rounded-lg text-slate-300 hover:text-white min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label="Close camera"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex-1 flex items-center justify-center overflow-hidden bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <div className="py-5 px-4 bg-slate-950 flex flex-col items-center justify-center gap-2.5">
            {!cameraReady && (
              <span className="text-xs text-slate-400">Starting camera preview…</span>
            )}
            <div className="flex items-center justify-center gap-6">
              <label
                htmlFor="scanner-native-camera"
                onClick={stopCamera}
                className="cursor-pointer px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium min-h-[40px] inline-flex items-center"
              >
                Native Camera
              </label>
              <button
                type="button"
                onClick={captureFromCamera}
                disabled={!cameraReady}
                className="w-16 h-16 rounded-full bg-white border-4 border-blue-500 active:scale-95 transition shadow-lg disabled:opacity-40"
                aria-label="Capture photo"
              />
              <button
                type="button"
                onClick={stopCamera}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium min-h-[40px]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
