import type { GameMode, RecognitionResult } from '../types.ts';
import { normalizeAndResizeImage, preprocessForLocalOCR } from './imageProcessing.ts';

export async function checkAiAvailability(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', { method: 'GET' });
    if (!res.ok) return false;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return false;
    const data = (await res.json()) as { aiConfigured?: boolean };
    return Boolean(data.aiConfigured);
  } catch {
    return false;
  }
}

export async function scanImageWithGemini(
  dataUrl: string,
  hintMode?: GameMode
): Promise<RecognitionResult> {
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
    throw new Error(
      'AI Vision requires a backend server and is not available on static hosting. Please use Local OCR or enter letters manually.'
    );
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

export async function scanImageWithLocalOCR(
  dataUrl: string,
  hintMode: GameMode = 'scrambled',
  onProgress?: (status: string, pct: number) => void
): Promise<RecognitionResult> {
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
  } catch (err) {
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

    // Preserve hexagonal mode strictly — never flatten a hexagonal board into a string
    if (hintMode === 'hex-sliding') {
      const detectedChars = rawLines.join('');
      onProgress?.('Scan completed', 100);
      return {
        gameMode: 'hex-sliding',
        letters: detectedChars,
        rows: 4,
        cols: 5,
        grid: [],
        positions: [],
        confidence,
        notes:
          detectedChars.length > 0
            ? `Local OCR read "${detectedChars.slice(0, 28)}"${detectedChars.length > 28 ? '…' : ''}, but cannot reliably detect exact staggered hexagon coordinates. Your hexagonal tile layout was preserved — please place or correct the letters on the hex board below.`
            : 'Local OCR could not reliably read staggered hexagon tiles. Your hexagonal tile layout was preserved — try cropping closer or editing the tiles directly below.',
        engine: 'local-ocr',
      };
    }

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
