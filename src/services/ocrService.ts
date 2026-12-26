import type { GameMode, RecognitionResult } from '../types.ts';
import { normalizeAndResizeImage, preprocessForLocalOCR } from './imageProcessing.ts';

export async function checkAiAvailability(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', { method: 'GET' });
    if (!res.ok) return false;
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

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      payload?.error ||
        `AI vision scan failed (HTTP ${res.status}). You can try Local OCR or enter letters manually.`
    );
  }

  return payload as RecognitionResult;
}

export async function scanImageWithLocalOCR(
  dataUrl: string,
  hintMode: GameMode = 'scrambled',
  onProgress?: (status: string, pct: number) => void
): Promise<RecognitionResult> {
  onProgress?.('Preparing image contrast...', 10);
  const processedUrl = await preprocessForLocalOCR(dataUrl);

  onProgress?.('Loading local OCR engine...', 22);
  const tesseract = await import('tesseract.js');

  const worker = await tesseract.createWorker('eng', 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status && typeof m.progress === 'number') {
        const pct = Math.min(95, Math.round(25 + m.progress * 70));
        onProgress?.(m.status, pct);
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz?',
    });
    const { data } = await worker.recognize(processedUrl);

    const rawLines = (data.text || '')
      .split(/\r?\n/)
      .map((line: string) => line.toUpperCase().replace(/[^A-Z?]/g, ''))
      .filter((line: string) => line.length > 0);

    const isGridHint = hintMode === 'boggle' || hintMode === 'word-search';
    let grid: string[][] = [];
    let gameMode: GameMode = hintMode;

    if (isGridHint && rawLines.length >= 2) {
      grid = rawLines.slice(0, 16).map((line) => line.slice(0, 16).split(''));
    } else if (rawLines.length >= 3 && rawLines.every((l) => Math.abs(l.length - rawLines[0].length) <= 1)) {
      gameMode = rawLines.length <= 6 && rawLines[0].length <= 6 ? 'boggle' : 'word-search';
      grid = rawLines.map((line) => line.split(''));
    } else {
      const flat = rawLines.join('');
      grid = flat.length > 0 ? [flat.split('')] : [];
    }

    const letters = grid.flat().join('');
    const rows = gameMode === 'boggle' || gameMode === 'word-search' ? Math.max(1, grid.length) : 1;
    const cols =
      gameMode === 'boggle' || gameMode === 'word-search'
        ? Math.max(1, grid.reduce((m, r) => Math.max(m, r.length), 0))
        : Math.max(1, letters.length);

    const confidence = Math.min(1, Math.max(0, (data.confidence ?? 0) / 100));
    const positions = grid.flatMap((rowArr, r) =>
      rowArr.map((char, c) => ({ char, row: r, col: c, confidence }))
    );

    onProgress?.('Done', 100);
    const isHexHint = hintMode === 'hex-sliding';
    return {
      gameMode,
      letters,
      rows,
      cols,
      grid,
      positions,
      confidence,
      notes:
        isHexHint
          ? 'Local OCR cannot detect exact staggered hexagon coordinates reliably. Use AI Vision for automatic hex detection, or place/edit the letters in the hexagonal board editor below.'
          : letters.length > 0
            ? 'Detected locally using offline OCR. Review and adjust any uncertain tiles before solving.'
            : 'No clear letters were detected. Try cropping closer to the tiles or entering letters manually.',
      engine: 'local-ocr',
    };
  } finally {
    await worker.terminate();
  }
}
