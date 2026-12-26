import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { GoogleGenAI } from '@google/genai';
import { normalizeDetectedHexTiles } from './src/engine/hexGeometry.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_GAME_MODES = new Set([
  'hex-sliding',
  'letter-wheel',
  'scrambled',
  'boggle',
  'word-search',
  'scrabble',
  'custom',
]);

const MAX_BASE64_LENGTH = 14 * 1024 * 1024; // ~10 MB binary image

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface ScanPosition {
  char: string;
  row: number;
  col: number;
  confidence: number;
}

interface RawHexTileInput {
  id?: string;
  letter?: string;
  x: number;
  y: number;
  col?: number;
  row?: number;
  confidence?: number;
}

interface ScanResultPayload {
  gameMode: string;
  letters: string;
  rows: number;
  cols: number;
  grid: string[][];
  positions: ScanPosition[];
  hexBoard?: ReturnType<typeof normalizeDetectedHexTiles>;
  targetWordLength?: number | null;
  confidence: number;
  notes: string;
}

const SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    gameMode: {
      type: 'string',
      enum: [
        'hex-sliding',
        'letter-wheel',
        'scrambled',
        'boggle',
        'word-search',
        'scrabble',
        'custom',
      ],
      description:
        'The most likely word game mode visible in the image. Use hex-sliding for any staggered hexagonal sliding tile board.',
    },
    letters: {
      type: 'string',
      description:
        'For non-hex games, detected game letters concatenated row by row in uppercase A-Z (use ? for blanks). For hex-sliding, leave empty or list tile letters.',
    },
    rows: {
      type: 'integer',
      description: 'Number of rows for rectangular grid modes (use 1 for rack/wheel).',
    },
    cols: {
      type: 'integer',
      description: 'Number of columns for rectangular grid modes.',
    },
    grid: {
      type: 'array',
      description: '2D array of uppercase single letters for rectangular grids (boggle / word-search). Empty for hex-sliding.',
      items: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    hexTiles: {
      type: 'array',
      description:
        'ONLY for hex-sliding boards: every playable hexagonal letter tile with exact center coordinates (x, y) normalized from 0 to 1000 relative to image width/height, column index, row index, and recognition confidence (0..1). Preserve staggered offsets and empty spaces. NEVER include answer slots, question marks, UI buttons, level numbers, coins, or ads.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          letter: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          col: { type: 'integer' },
          row: { type: 'integer' },
          confidence: { type: 'number' },
        },
        required: ['letter', 'x', 'y', 'confidence'],
      },
    },
    targetWordLength: {
      type: 'integer',
      description:
        'If the screenshot shows blank answer slots/boxes representing a single target word length (e.g. 8 empty boxes with ?), return that exact count. Otherwise return 0.',
    },
    positions: {
      type: 'array',
      description: 'Individual detected letters with their grid row/col indices and recognition confidence (0 to 1).',
      items: {
        type: 'object',
        properties: {
          char: { type: 'string' },
          row: { type: 'integer' },
          col: { type: 'integer' },
          confidence: { type: 'number' },
        },
        required: ['char', 'row', 'col', 'confidence'],
      },
    },
    confidence: {
      type: 'number',
      description: 'Overall letter recognition confidence from 0.0 to 1.0.',
    },
    notes: {
      type: 'string',
      description: 'Brief plain-language note about what was detected or any uncertain tiles.',
    },
  },
  required: ['gameMode', 'letters', 'rows', 'cols', 'grid', 'positions', 'confidence', 'notes'],
} as const;

function sanitizeChar(raw: string): string {
  const upper = raw.toUpperCase().trim();
  if (upper === 'QU') return 'QU';
  if (upper === '?' || upper === '_' || upper === 'BLANK' || upper === '*') return '?';
  const match = upper.match(/[A-Z]/);
  return match ? match[0] : '';
}

function normalizeScanResult(
  raw: Partial<ScanResultPayload> & { hexTiles?: RawHexTileInput[]; targetWordLength?: number | null }
): ScanResultPayload {
  const gameMode =
    typeof raw.gameMode === 'string' && VALID_GAME_MODES.has(raw.gameMode)
      ? raw.gameMode
      : Array.isArray(raw.hexTiles) && raw.hexTiles.length >= 3
        ? 'hex-sliding'
        : 'scrambled';

  const detectedTargetLen =
    typeof raw.targetWordLength === 'number' &&
    Number.isFinite(raw.targetWordLength) &&
    raw.targetWordLength >= 2 &&
    raw.targetWordLength <= 20
      ? Math.round(raw.targetWordLength)
      : null;

  const confidence = Math.min(
    1,
    Math.max(0, Number.isFinite(Number(raw.confidence)) ? Number(raw.confidence) : 0.8)
  );

  // Preserve hexagonal geometry and compute physical 6-neighbor adjacency graph!
  if (gameMode === 'hex-sliding' && Array.isArray(raw.hexTiles) && raw.hexTiles.length > 0) {
    const cleanHexInputs = raw.hexTiles
      .slice(0, 80)
      .map((t, idx) => ({
        id:
          typeof t?.id === 'string' && t.id.trim()
            ? t.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
            : `hex-${idx}`,
        letter: sanitizeChar(String(t?.letter ?? '')),
        x: Number(t?.x),
        y: Number(t?.y),
        col: typeof t?.col === 'number' && Number.isFinite(t.col) ? Math.round(t.col) : undefined,
        row: typeof t?.row === 'number' && Number.isFinite(t.row) ? Math.round(t.row) : undefined,
        confidence:
          typeof t?.confidence === 'number' && Number.isFinite(t.confidence)
            ? Math.min(1, Math.max(0, t.confidence))
            : confidence,
      }))
      .filter((t) => t.letter.length > 0 && t.letter !== '?' && Number.isFinite(t.x) && Number.isFinite(t.y));

    const hexBoard = normalizeDetectedHexTiles(cleanHexInputs, detectedTargetLen);
    return {
      gameMode: 'hex-sliding',
      letters: hexBoard.tiles.map((t) => t.letter).join(''),
      rows: 1,
      cols: hexBoard.tiles.length,
      grid: [],
      positions: hexBoard.tiles.map((t, i) => ({
        char: t.letter,
        row: t.row ?? 0,
        col: t.col ?? i,
        confidence: t.confidence ?? confidence,
      })),
      hexBoard,
      targetWordLength: detectedTargetLen,
      confidence,
      notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 280) : '',
    };
  }

  const rawGrid = Array.isArray(raw.grid) ? raw.grid : [];
  let grid: string[][] = rawGrid
    .filter((row): row is string[] => Array.isArray(row))
    .map((row) => row.map((cell) => sanitizeChar(String(cell ?? ''))).filter((c) => c.length > 0))
    .filter((row) => row.length > 0);

  let letters = '';
  if (typeof raw.letters === 'string') {
    letters = raw.letters
      .toUpperCase()
      .replace(/[*_]/g, '?')
      .replace(/[^A-Z?]/g, '');
  }

  if (grid.length === 0 && letters.length > 0) {
    grid = [letters.split('')];
  } else if (grid.length > 0 && letters.length === 0) {
    letters = grid.flat().join('').replace(/[^A-Z?]/g, '');
  }

  const isGridMode = gameMode === 'boggle' || gameMode === 'word-search';
  const rows = isGridMode ? Math.max(1, grid.length) : 1;
  const cols = isGridMode
    ? Math.max(1, grid.reduce((max, r) => Math.max(max, r.length), 0))
    : Math.max(1, letters.length);

  if (isGridMode && grid.length > 0) {
    grid = grid.slice(0, 18).map((r) => r.slice(0, 18));
    letters = grid.flat().join('').replace(/[^A-Z?]/g, '');
  }

  const positions: ScanPosition[] = Array.isArray(raw.positions)
    ? raw.positions
        .map((p) => ({
          char: sanitizeChar(String(p?.char ?? '')),
          row: Number.isFinite(Number(p?.row)) ? Math.max(0, Math.floor(Number(p.row))) : 0,
          col: Number.isFinite(Number(p?.col)) ? Math.max(0, Math.floor(Number(p.col))) : 0,
          confidence: Math.min(
            1,
            Math.max(0, Number.isFinite(Number(p?.confidence)) ? Number(p.confidence) : 0.85)
          ),
        }))
        .filter((p) => p.char.length > 0)
    : grid.flatMap((rowArr, r) =>
        rowArr.map((char, c) => ({ char, row: r, col: c, confidence: 0.85 }))
      );

  return {
    gameMode,
    letters,
    rows,
    cols,
    grid,
    positions,
    targetWordLength: detectedTargetLen,
    confidence,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 280) : '',
  };
}

function parseApiError(error: unknown): { status: number; message: string } {
  const err = error as { status?: number; message?: string; code?: string } | undefined;
  const msg = err?.message || 'Failed to analyze image with vision recognition.';
  if (err?.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
    return {
      status: 429,
      message: 'Vision recognition quota is temporarily exceeded. You can use local OCR or enter the letters manually.',
    };
  }
  if (err?.status === 400 && /API_KEY_INVALID/i.test(msg)) {
    return {
      status: 400,
      message: 'The configured API key is invalid. Check Settings > Secrets, or use local OCR / manual input.',
    };
  }
  if (err?.status === 403 || /PERMISSION_DENIED/i.test(msg)) {
    return {
      status: 403,
      message: 'Vision recognition permission was denied. Check Settings > Secrets, or use local OCR / manual input.',
    };
  }
  return {
    status: 502,
    message: msg,
  };
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiConfigured: Boolean(ai),
    });
  });

  app.post('/api/scan', async (req: Request, res: Response) => {
    try {
      if (!ai) {
        res.status(503).json({
          error: 'AI vision recognition is not configured on this server.',
          code: 'AI_NOT_CONFIGURED',
          suggestion: 'Use local OCR fallback or enter/edit the letters manually.',
        });
        return;
      }

      const { imageBase64, mimeType, hintMode } = req.body ?? {};
      if (typeof imageBase64 !== 'string' || imageBase64.length < 20) {
        res.status(400).json({ error: 'Please provide a valid base64-encoded image.' });
        return;
      }
      if (imageBase64.length > MAX_BASE64_LENGTH) {
        res.status(413).json({ error: 'Image is too large. Please upload an image under 10 MB.' });
        return;
      }
      if (typeof mimeType !== 'string' || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
        res.status(400).json({ error: 'Unsupported image format. Please use JPG, PNG, or WebP.' });
        return;
      }

      // Strip data URL prefix if accidentally included
      const cleanBase64 = imageBase64.includes(',')
        ? imageBase64.split(',').pop()!.trim()
        : imageBase64.trim();

      if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanBase64)) {
        res.status(400).json({ error: 'Image data contains invalid encoding.' });
        return;
      }

      const modeHint =
        typeof hintMode === 'string' && VALID_GAME_MODES.has(hintMode)
          ? `The user thinks this game might be "${hintMode}", but verify visually.`
          : 'Auto-detect which word game mode this image shows.';

      const systemInstruction =
        'You are a precision OCR and board-geometry engine for English word games. ' +
        'Extract ONLY the playable letter tiles. Strictly IGNORE unrelated UI chrome, advertisements, level numbers, coin/currency counters, question marks, empty answer slots, buttons, hints, timers, keyboards, and decorative text. ' +
        'For HEXAGONAL SLIDING WORD boards (staggered flat-top hexagons): set gameMode="hex-sliding", return every playable hex tile inside `hexTiles` with its exact single uppercase letter, exact center coordinates (x, y) normalized to 0..1000 relative to image width and height, and exact staggered column/row indices. NEVER flatten a hex board into a string or convert it into a rectangular grid. Carefully preserve missing tiles/empty gaps and vertical half-tile offsets. Also count any empty answer slots above the board (e.g. 8 question-mark boxes) and set `targetWordLength` to that exact number. ' +
        'For Letter Wheel (circular dial), list each wheel letter once in clockwise order (rows=1). ' +
        'For Scrabble racks, list each tile left-to-right; represent blank tiles with "?". ' +
        'For Boggle or Word Search grids, preserve exact row and column alignment; carefully double-check easily confused letters (I vs L vs T, O vs Q vs D, C vs G, M vs W, B vs E vs F, K vs R). ' +
        'Do NOT solve the puzzle or invent letters. Return clean structured JSON only.';

      const prompt =
        `${modeHint} Detect the gameMode, hexTiles (if hexagonal), targetWordLength (if empty answer slots are visible), letters/grid (for non-hex games), positions, confidence (0..1), and a short notes field.`;

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: cleanBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SCAN_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const text = interaction.output_text?.trim();
      if (!text) {
        res.status(502).json({
          error: 'Vision model returned an empty response. Try cropping closer to the letters or use manual input.',
        });
        return;
      }

      let parsed: Partial<ScanResultPayload>;
      try {
        parsed = JSON.parse(text);
      } catch {
        res.status(502).json({
          error: 'Could not parse structured letters from the image scan response.',
        });
        return;
      }

      const result = normalizeScanResult(parsed);
      res.json({
        ...result,
        engine: 'gemini-vision',
      });
    } catch (error) {
      const parsedErr = parseApiError(error);
      res.status(parsedErr.status).json({ error: parsedErr.message });
    }
  });

  const httpServer = http.createServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('App build not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Word Finder AI server listening on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
