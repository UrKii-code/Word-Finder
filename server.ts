import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VALID_GAME_MODES = new Set([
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

interface ScanResultPayload {
  gameMode: string;
  letters: string;
  rows: number;
  cols: number;
  grid: string[][];
  positions: ScanPosition[];
  confidence: number;
  notes: string;
}

const SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    gameMode: {
      type: 'string',
      enum: ['letter-wheel', 'scrambled', 'boggle', 'word-search', 'scrabble', 'custom'],
      description: 'The most likely word game mode visible in the image.',
    },
    letters: {
      type: 'string',
      description:
        'All detected game letters concatenated row by row in uppercase A-Z. Use ? for any blank/wildcard tile.',
    },
    rows: {
      type: 'integer',
      description: 'Number of rows in the detected letter arrangement. Use 1 for a rack, wheel, or single row of scrambled letters.',
    },
    cols: {
      type: 'integer',
      description: 'Number of columns in the detected letter arrangement.',
    },
    grid: {
      type: 'array',
      description: '2D array of uppercase single letters (or QU if a tile clearly displays Qu, or ? for blank).',
      items: {
        type: 'array',
        items: { type: 'string' },
      },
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

function normalizeScanResult(raw: Partial<ScanResultPayload>): ScanResultPayload {
  const gameMode = typeof raw.gameMode === 'string' && VALID_GAME_MODES.has(raw.gameMode)
    ? raw.gameMode
    : 'scrambled';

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
    // Pad uneven rows slightly if OCR missed a trailing letter only visually—leave empty string filtered
    grid = grid.slice(0, 18).map((r) => r.slice(0, 18));
    letters = grid.flat().join('').replace(/[^A-Z?]/g, '');
  }

  const positions: ScanPosition[] = Array.isArray(raw.positions)
    ? raw.positions
        .map((p) => ({
          char: sanitizeChar(String(p?.char ?? '')),
          row: Number.isFinite(Number(p?.row)) ? Math.max(0, Math.floor(Number(p.row))) : 0,
          col: Number.isFinite(Number(p?.col)) ? Math.max(0, Math.floor(Number(p.col))) : 0,
          confidence: Math.min(1, Math.max(0, Number.isFinite(Number(p?.confidence)) ? Number(p.confidence) : 0.85)),
        }))
        .filter((p) => p.char.length > 0)
    : grid.flatMap((rowArr, r) =>
        rowArr.map((char, c) => ({ char, row: r, col: c, confidence: 0.85 }))
      );

  const confidence = Math.min(
    1,
    Math.max(0, Number.isFinite(Number(raw.confidence)) ? Number(raw.confidence) : 0.8)
  );

  return {
    gameMode,
    letters,
    rows,
    cols,
    grid,
    positions,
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
        'You are a precision OCR engine for English word games. ' +
        'Extract ONLY the playable game letters, ignoring UI chrome, scores, timers, advertisements, word lists, keyboards, and menus. ' +
        'For Letter Wheel (circular dial like Wordscapes), list each wheel letter once in clockwise order (rows=1). ' +
        'For Scrabble racks, list each tile left-to-right; represent blank tiles with "?". ' +
        'For Boggle or Word Search grids, preserve exact row and column alignment; carefully double-check every row count, column count, and easily confused letters (I vs L vs T, O vs Q vs D, C vs G, M vs W, B vs E vs F). ' +
        'Do NOT solve the puzzle or invent letters. Return clean structured JSON only.';

      const prompt =
        `${modeHint} Detect the gameMode, letters, rows, cols, grid, positions with per-letter confidence (0..1), overall confidence (0..1), and a short notes field.`;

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
