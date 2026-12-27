import type { GameMode, RecognitionResult } from '../types.ts';
import { normalizeAndResizeImage, preprocessForLocalOCR } from './imageProcessing.ts';
import {
  buildHexBoardFromDetections,
  detectHexTilesFromPixels,
  isIsolatedVerticalBarGlyph,
  loadImagePixels,
  pixelBufferToDataUrl,
  prepareTileBitmapForOCR,
} from './hexTileDetector.ts';

export const AI_UNAVAILABLE_PAGES_MESSAGE =
  'AI Vision is unavailable on GitHub Pages because it requires a secure backend server. Use Local OCR for client-side scanning, or edit the tiles manually.';

let cachedAiAvailability: boolean | null = null;
let aiCheckPromise: Promise<boolean> | null = null;

/**
 * Returns true when running on static hosting (such as GitHub Pages) where no
 * /api backend server exists. Prevents repeated 404 requests to /api/health.
 */
export function isStaticHosting(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  if (host.endsWith('.github.io')) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app')) {
    return false;
  }
  const baseUrl = import.meta.env?.BASE_URL || '/';
  if (baseUrl !== '/' && !baseUrl.startsWith('./')) {
    return true;
  }
  return false;
}

export async function checkAiAvailability(forceRefresh = false): Promise<boolean> {
  if (isStaticHosting()) {
    cachedAiAvailability = false;
    return false;
  }
  if (!forceRefresh && cachedAiAvailability !== null) {
    return cachedAiAvailability;
  }
  if (!forceRefresh && aiCheckPromise) {
    return aiCheckPromise;
  }

  aiCheckPromise = (async () => {
    try {
      const res = await fetch('/api/health', { method: 'GET' });
      if (!res.ok) {
        cachedAiAvailability = false;
        return false;
      }
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        cachedAiAvailability = false;
        return false;
      }
      const data = (await res.json()) as { aiConfigured?: boolean };
      cachedAiAvailability = Boolean(data.aiConfigured);
      return cachedAiAvailability;
    } catch {
      cachedAiAvailability = false;
      return false;
    } finally {
      aiCheckPromise = null;
    }
  })();

  return aiCheckPromise;
}

export async function scanImageWithGemini(
  dataUrl: string,
  hintMode?: GameMode
): Promise<RecognitionResult> {
  if (isStaticHosting()) {
    throw new Error(AI_UNAVAILABLE_PAGES_MESSAGE);
  }

  const prepared = await normalizeAndResizeImage(dataUrl, 1600, 0.88);
  const base64 = prepared.dataUrl.split(',')[1] ?? '';

  const res = await fetch('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType: prepared.mimeType,
      hintMode,
    }),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(AI_UNAVAILABLE_PAGES_MESSAGE);
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      payload?.error ||
        `AI vision scan failed (HTTP ${res.status}). You can try Local OCR or enter letters manually.`
    );
  }

  return payload as RecognitionResult;
}

function mapOcrStatusLabel(rawStatus: string): string {
  const s = rawStatus.toLowerCase();
  if (s.includes('loading tesseract') || s.includes('initializing tesseract') || s.includes('loading api')) {
    return 'Loading OCR engine';
  }
  if (s.includes('loading language') || s.includes('downloading') || s.includes('initializing api')) {
    return 'Downloading language data';
  }
  if (s.includes('recognizing')) {
    return 'Recognizing letters';
  }
  return rawStatus;
}

/**
 * Parses a single-tile OCR string into an uppercase A-Z letter and confidence.
 * Maps unambiguous English game-tile lookalikes that Tesseract LSTM frequently emits
 * for isolated bold geometric glyphs ('0' -> 'O', '1' / '|' / 'l' -> 'I').
 */
export function parseSingleLetterResult(
  rawText: string,
  rawConfidence: number
): { letter: string; confidence: number } {
  const trimmed = (rawText || '').trim();
  const normalized = trimmed
    .replace(/0/g, 'O')
    .replace(/[1|l]/g, 'I')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');

  if (normalized.length === 0) {
    return { letter: '?', confidence: 0.2 };
  }
  if (normalized.length === 1) {
    const wasRemapped = /^[01|l]$/.test(trimmed);
    const rawNorm = Math.min(1, Math.max(0.05, (rawConfidence ?? 0) / 100));
    // Keep remapped lookalikes slightly conservative if raw confidence was very low
    const conf = wasRemapped ? Math.max(0.68, Math.min(0.86, rawNorm)) : rawNorm;
    return { letter: normalized, confidence: conf };
  }
  // If extra border noise slipped in (e.g. "IO" or "EI"), prefer the first plausible letter
  // with lowered confidence so the user can visually verify the amber dashed tile.
  const conf = Math.min(0.55, Math.max(0.15, ((rawConfidence ?? 0) / 100) * 0.6));
  return { letter: normalized[0], confidence: conf };
}

/**
 * Position-based hexagonal OCR pipeline:
 * 1. Segments playable flat-top hex tiles from full-resolution image pixels.
 * 2. Ignores disconnected UI (ads, title, level numbers, buttons, answer slots).
 * 3. Crops each tile individually, removes borders, normalizes contrast to dark-on-white.
 * 4. Runs a single shared Tesseract.js worker per tile using PSM.SINGLE_CHAR.
 * 5. Converts detected pixel centers into staggered board coordinates and valid 6-neighbor links.
 * 6. Leaves unrecognizable tiles as editable '?' markers (never substitutes Level 89).
 */
async function scanHexBoardWithLocalOCR(
  dataUrl: string,
  onProgress?: (status: string, pct: number) => void
): Promise<RecognitionResult> {
  onProgress?.('Detecting hexagonal tiles', 6);
  const pixels = await loadImagePixels(dataUrl);
  const detection = detectHexTilesFromPixels(pixels);

  if (detection.tiles.length < 2) {
    onProgress?.('Scan failed', 0);
    throw new Error(
      detection.notes ||
        'Could not detect hexagonal tiles in this image. Use "Crop and Scan" to frame only the playable game board, or edit the tiles manually.'
    );
  }

  onProgress?.(`Detected ${detection.tiles.length} tiles — loading OCR engine`, 16);

  let tesseract: typeof import('tesseract.js');
  try {
    tesseract = await import('tesseract.js');
  } catch (err) {
    onProgress?.('Scan failed', 0);
    throw new Error(
      err instanceof Error
        ? `Could not load OCR engine: ${err.message}`
        : 'Could not load OCR engine.'
    );
  }

  let worker: Awaited<ReturnType<typeof tesseract.createWorker>>;
  try {
    worker = await tesseract.createWorker('eng', 1, {
      logger: (m: { status?: string; progress?: number }) => {
        if (m.status && typeof m.progress === 'number') {
          const pct = Math.min(34, Math.round(16 + m.progress * 18));
          onProgress?.(mapOcrStatusLabel(m.status), pct);
        }
      },
    });
  } catch {
    onProgress?.('Scan failed', 0);
    throw new Error(
      'Could not initialize Local OCR (first use requires an internet connection to download English language data). You can still edit tiles manually.'
    );
  }

  try {
    // PSM.SINGLE_CHAR = '10', PSM.SINGLE_WORD = '8'
    const PSM_SINGLE_CHAR = (tesseract.PSM?.SINGLE_CHAR ?? '10') as import('tesseract.js').PSM;
    const PSM_SINGLE_WORD = (tesseract.PSM?.SINGLE_WORD ?? '8') as import('tesseract.js').PSM;

    await worker.setParameters({
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      tessedit_pageseg_mode: PSM_SINGLE_CHAR,
    });

    const recognized: Array<{ letter: string; confidence: number }> = [];
    const totalTiles = detection.tiles.length;

    for (let i = 0; i < totalTiles; i++) {
      const tile = detection.tiles[i];
      const pct = Math.min(94, Math.round(35 + ((i + 1) / totalTiles) * 58));
      onProgress?.(`Recognizing tile ${i + 1} of ${totalTiles}`, pct);

      let best = { letter: '?', confidence: 0.2 };

      try {
        // Attempt 1: Soft normalized grayscale with border-touching icon/shadow removal + tight centering
        const primaryBuf = prepareTileBitmapForOCR(pixels, tile, {
          insetRatio: 0.19,
          targetGlyphSize: 108,
          padding: 34,
          binarize: false,
          clearBorderBlobs: true,
          tightCenter: true,
        });
        const primaryRes = await worker.recognize(pixelBufferToDataUrl(primaryBuf));
        best = parseSingleLetterResult(primaryRes.data.text || '', primaryRes.data.confidence ?? 0);

        // Attempt 2: Retry with Otsu binarization, border cleanup, and relaxed whitelist (allows 0->O, 1/|/l->I)
        if (best.letter === '?' || best.confidence < 0.68) {
          await worker.setParameters({
            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ01l|',
            tessedit_pageseg_mode: PSM_SINGLE_CHAR,
          });
          const retryBuf = prepareTileBitmapForOCR(pixels, tile, {
            insetRatio: 0.22,
            targetGlyphSize: 112,
            padding: 36,
            binarize: true,
            clearBorderBlobs: true,
            tightCenter: true,
          });
          const retryRes = await worker.recognize(pixelBufferToDataUrl(retryBuf));
          const candidate = parseSingleLetterResult(
            retryRes.data.text || '',
            retryRes.data.confidence ?? 0
          );
          if (
            candidate.letter !== '?' &&
            (best.letter === '?' || candidate.confidence > best.confidence)
          ) {
            best = candidate;
          }
          await worker.setParameters({
            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
          });
        }

        // Attempt 3: Fallback to SINGLE_WORD mode (with 0/1/l/| allowed) for geometric O and thin I
        if (best.letter === '?') {
          await worker.setParameters({
            tessedit_pageseg_mode: PSM_SINGLE_WORD,
            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ01l|',
          });
          const wordBuf = prepareTileBitmapForOCR(pixels, tile, {
            insetRatio: 0.2,
            targetGlyphSize: 116,
            padding: 38,
            binarize: true,
            clearBorderBlobs: true,
            tightCenter: true,
          });
          const wordRes = await worker.recognize(pixelBufferToDataUrl(wordBuf));
          const candidate = parseSingleLetterResult(
            wordRes.data.text || '',
            wordRes.data.confidence ?? 0
          );
          if (candidate.letter !== '?') {
            best = { letter: candidate.letter, confidence: Math.max(0.66, Math.min(candidate.confidence, 0.8)) };
          }
          await worker.setParameters({
            tessedit_pageseg_mode: PSM_SINGLE_CHAR,
            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
          });
        }

        // Attempt 4: Geometric single solid vertical bar check for sans-serif capital 'I'
        if (best.letter === '?' && isIsolatedVerticalBarGlyph(pixels, tile, 0.2)) {
          best = { letter: 'I', confidence: 0.78 };
        }
      } catch {
        best = { letter: '?', confidence: 0.2 };
      }

      recognized.push(best);
    }

    onProgress?.('Building hexagonal board', 96);
    const { board, uncertainTileIds } = buildHexBoardFromDetections(detection.tiles, recognized);

    // Order letters by column then row for readable summary
    const sortedTiles = board.tiles
      .slice()
      .sort((a, b) => (a.col ?? 0) - (b.col ?? 0) || (a.row ?? 0) - (b.row ?? 0));
    const letters = sortedTiles.map((t) => t.letter).join('');

    const recognizedConfs = sortedTiles
      .filter((t) => t.letter !== '?')
      .map((t) => t.confidence ?? 0);
    const avgConfidence =
      recognizedConfs.length > 0
        ? recognizedConfs.reduce((s, v) => s + v, 0) / recognizedConfs.length
        : 0;

    const unknownCount = sortedTiles.filter((t) => t.letter === '?').length;
    const uncertainCount = uncertainTileIds.length;
    const parts = [
      `Detected ${board.tiles.length} hexagonal tile${board.tiles.length === 1 ? '' : 's'} across ${detection.columns} column${detection.columns === 1 ? '' : 's'}.`,
    ];
    if (unknownCount > 0) {
      parts.push(
        `${unknownCount} tile${unknownCount === 1 ? ' could' : 's could'} not be recognized and ${unknownCount === 1 ? 'is' : 'are'} marked with "?".`
      );
    } else if (uncertainCount > 0) {
      parts.push(
        `${uncertainCount} uncertain tile${uncertainCount === 1 ? ' is' : 's are'} highlighted in amber — tap to verify.`
      );
    } else {
      parts.push('Review the board below and adjust any letters before solving.');
    }

    onProgress?.('Scan completed', 100);
    return {
      gameMode: 'hex-sliding',
      letters,
      rows: Math.max(1, ...sortedTiles.map((t) => (t.row ?? 0) + 1)),
      cols: Math.max(1, detection.columns),
      grid: [],
      positions: sortedTiles.map((t) => ({
        char: t.letter,
        row: t.row ?? 0,
        col: t.col ?? 0,
        confidence: t.confidence ?? 0,
      })),
      hexBoard: board,
      detectedTileCount: board.tiles.length,
      uncertainCount,
      uncertainTileIds,
      boardColumns: detection.columns,
      confidence: Math.min(1, Math.max(0, avgConfidence)),
      notes: parts.join(' '),
      engine: 'local-ocr',
    };
  } catch (err) {
    onProgress?.('Scan failed', 0);
    throw err;
  } finally {
    await worker.terminate().catch(() => {});
  }
}

export async function scanImageWithLocalOCR(
  dataUrl: string,
  hintMode: GameMode = 'scrambled',
  onProgress?: (status: string, pct: number) => void
): Promise<RecognitionResult> {
  if (hintMode === 'hex-sliding') {
    return scanHexBoardWithLocalOCR(dataUrl, onProgress);
  }

  onProgress?.('Preparing image contrast...', 8);
  const processedUrl = await preprocessForLocalOCR(dataUrl);

  onProgress?.('Loading OCR engine', 18);
  let tesseract: typeof import('tesseract.js');
  try {
    tesseract = await import('tesseract.js');
  } catch (err) {
    onProgress?.('Scan failed', 0);
    throw new Error(
      err instanceof Error
        ? `Could not load OCR engine: ${err.message}`
        : 'Could not load OCR engine.'
    );
  }

  let worker: Awaited<ReturnType<typeof tesseract.createWorker>>;
  try {
    worker = await tesseract.createWorker('eng', 1, {
      logger: (m: { status?: string; progress?: number }) => {
        if (m.status && typeof m.progress === 'number') {
          const pct = Math.min(95, Math.round(20 + m.progress * 74));
          onProgress?.(mapOcrStatusLabel(m.status), pct);
        } else if (m.status) {
          onProgress?.(mapOcrStatusLabel(m.status), 35);
        }
      },
    });
  } catch {
    onProgress?.('Scan failed', 0);
    throw new Error(
      'Could not initialize Local OCR (check internet connection on first use to download language data). You can still edit letters manually.'
    );
  }

  try {
    onProgress?.('Recognizing letters', 62);
    await worker.setParameters({
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz?',
    });
    const { data } = await worker.recognize(processedUrl);

    const rawLines = (data.text || '')
      .split(/\r?\n/)
      .map((line: string) => line.toUpperCase().replace(/[^A-Z?]/g, ''))
      .filter((line: string) => line.length > 0);

    const confidence = Math.min(1, Math.max(0, (data.confidence ?? 0) / 100));

    const isGridHint = hintMode === 'boggle' || hintMode === 'word-search';
    let grid: string[][] = [];
    let gameMode: GameMode = hintMode;

    if (isGridHint && rawLines.length >= 2) {
      grid = rawLines.slice(0, 16).map((line) => line.slice(0, 16).split(''));
    } else if (
      rawLines.length >= 3 &&
      rawLines.every((l) => Math.abs(l.length - rawLines[0].length) <= 1)
    ) {
      gameMode = rawLines.length <= 6 && rawLines[0].length <= 6 ? 'boggle' : 'word-search';
      grid = rawLines.map((line) => line.split(''));
    } else {
      const flat = rawLines.join('');
      grid = flat.length > 0 ? [flat.split('')] : [];
    }

    const letters = grid.flat().join('');
    const rows =
      gameMode === 'boggle' || gameMode === 'word-search' ? Math.max(1, grid.length) : 1;
    const cols =
      gameMode === 'boggle' || gameMode === 'word-search'
        ? Math.max(1, grid.reduce((m, r) => Math.max(m, r.length), 0))
        : Math.max(1, letters.length);

    const positions = grid.flatMap((rowArr, r) =>
      rowArr.map((char, c) => ({ char, row: r, col: c, confidence }))
    );

    onProgress?.('Scan completed', 100);
    return {
      gameMode,
      letters,
      rows,
      cols,
      grid,
      positions,
      confidence,
      notes:
        letters.length > 0
          ? 'Scan completed using Local OCR. Review and adjust any uncertain tiles before solving.'
          : 'No clear letters were detected. Try cropping closer to the tiles or entering letters manually.',
      engine: 'local-ocr',
    };
  } catch (err) {
    onProgress?.('Scan failed', 0);
    throw err;
  } finally {
    await worker.terminate().catch(() => {});
  }
}
