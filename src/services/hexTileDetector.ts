import type { HexBoardData, HexTile } from '../types.ts';
import type { NormalizedCropRect } from './imageProcessing.ts';
import {
  computeHexNeighbors,
  estimateNeighborDistance,
  HEX_DEFAULT_RADIUS,
  SQRT3,
} from '../engine/hexGeometry.ts';

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

export interface DetectedHexTile {
  id: string;
  /** Original full-resolution pixel center X */
  cx: number;
  /** Original full-resolution pixel center Y */
  cy: number;
  /** Original full-resolution pixel bounding box */
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  /** Estimated flat-top column index (0-based, left to right) */
  col: number;
  /** Estimated row index within column (0-based, top to bottom) */
  row: number;
  /** Pixel fill solidity inside bounding box (regular flat-top hex ≈ 0.75) */
  solidity: number;
  /** Area in original image pixels */
  area: number;
}

export interface HexBoardDetectionResult {
  tiles: DetectedHexTile[];
  columns: number;
  suggestedCropRect: NormalizedCropRect | null;
  confidence: number;
  strategy: string;
  notes: string;
}

interface RawBlob {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  area: number;
  solidity: number;
}

interface ScoredCluster {
  blobs: RawBlob[];
  score: number;
  strategy: string;
  confidence: number;
  cols: number;
}

function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function colorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Bilinearly downscales an RGBA PixelBuffer so its longest edge is at most maxDim.
 */
export function downscalePixelBuffer(
  src: PixelBuffer,
  maxDim = 720
): { buffer: PixelBuffer; scaleX: number; scaleY: number } {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxDim || src.width <= 0 || src.height <= 0) {
    return { buffer: src, scaleX: 1, scaleY: 1 };
  }
  const scale = maxDim / longest;
  const dstW = Math.max(1, Math.round(src.width * scale));
  const dstH = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const ratioX = src.width / dstW;
  const ratioY = src.height / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(src.height - 1, Math.floor((y + 0.5) * ratioY));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(src.width - 1, Math.floor((x + 0.5) * ratioX));
      const si = (sy * src.width + sx) * 4;
      const di = (y * dstW + x) * 4;
      out[di] = src.data[si];
      out[di + 1] = src.data[si + 1];
      out[di + 2] = src.data[si + 2];
      out[di + 3] = src.data[si + 3];
    }
  }

  return {
    buffer: { width: dstW, height: dstH, data: out },
    scaleX: src.width / dstW,
    scaleY: src.height / dstH,
  };
}

/**
 * Estimates dominant board/frame background RGB by sampling border pixels and
 * building a coarse RGB mode across the middle 65% of the image.
 */
function estimateBackgroundColor(buf: PixelBuffer): {
  r: number;
  g: number;
  b: number;
  luma: number;
} {
  const { width, height, data } = buf;
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const marginX = Math.max(2, Math.floor(width * 0.05));
  const marginY = Math.max(2, Math.floor(height * 0.05));
  const step = Math.max(1, Math.floor(Math.min(width, height) / 140));

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (x < marginX || x >= width - marginX || y < marginY || y >= height - marginY) {
        const i = (y * width + x) * 4;
        borderR.push(data[i]);
        borderG.push(data[i + 1]);
        borderB.push(data[i + 2]);
      }
    }
  }

  // Also check dominant mid-band background color (helpful when image is tightly cropped)
  const bins = new Map<number, { count: number; sumR: number; sumG: number; sumB: number }>();
  const startY = Math.floor(height * 0.15);
  const endY = Math.floor(height * 0.85);
  const startX = Math.floor(width * 0.08);
  const endX = Math.floor(width * 0.92);
  const midStep = Math.max(2, Math.floor(Math.min(width, height) / 90));

  for (let y = startY; y < endY; y += midStep) {
    for (let x = startX; x < endX; x += midStep) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const entry = bins.get(key);
      if (entry) {
        entry.count++;
        entry.sumR += r;
        entry.sumG += g;
        entry.sumB += b;
      } else {
        bins.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
      }
    }
  }

  const medR = median(borderR);
  const medG = median(borderG);
  const medB = median(borderB);

  let bestBin: { count: number; sumR: number; sumG: number; sumB: number } | null = null;
  for (const bin of bins.values()) {
    if (!bestBin || bin.count > bestBin.count) bestBin = bin;
  }

  // Prefer the border median when samples exist; fall back to mid-band mode if border is noisy
  const useMidMode = borderR.length === 0 && bestBin !== null;
  const r = useMidMode && bestBin ? bestBin.sumR / bestBin.count : medR;
  const g = useMidMode && bestBin ? bestBin.sumG / bestBin.count : medG;
  const b = useMidMode && bestBin ? bestBin.sumB / bestBin.count : medB;
  return { r, g, b, luma: luma(r, g, b) };
}

function computeSobelMagnitude(gray: Uint8Array, width: number, height: number): Uint8Array {
  const grad = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    const rowUp = (y - 1) * width;
    const row = y * width;
    const rowDn = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const gx =
        -gray[rowUp + x - 1] +
        gray[rowUp + x + 1] -
        2 * gray[row + x - 1] +
        2 * gray[row + x + 1] -
        gray[rowDn + x - 1] +
        gray[rowDn + x + 1];
      const gy =
        -gray[rowUp + x - 1] -
        2 * gray[rowUp + x] -
        gray[rowUp + x + 1] +
        gray[rowDn + x - 1] +
        2 * gray[rowDn + x] +
        gray[rowDn + x + 1];
      grad[row + x] = Math.min(255, Math.round((Math.abs(gx) + Math.abs(gy)) * 0.25));
    }
  }
  return grad;
}

/**
 * Extracts 4-connected foreground blobs whose size, aspect ratio, and solidity
 * resemble playable hexagonal letter tiles.
 */
function extractTileBlobs(mask: Uint8Array, width: number, height: number): RawBlob[] {
  const visited = new Uint8Array(width * height);
  const stackX = new Int32Array(width * height);
  const stackY = new Int32Array(width * height);

  const minDim = Math.min(width, height);
  const minSide = Math.max(14, Math.floor(minDim * 0.045));
  const maxSide = Math.floor(minDim * 0.44);
  const minArea = Math.max(120, Math.floor(minSide * minSide * 0.45));
  const maxArea = Math.floor(width * height * 0.16);

  const blobs: RawBlob[] = [];

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      if (mask[idx] === 0 || visited[idx] === 1) continue;

      let top = 0;
      stackX[top] = x;
      stackY[top] = y;
      top++;
      visited[idx] = 1;

      let area = 0;
      let sumX = 0;
      let sumY = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;

      while (top > 0) {
        top--;
        const cx = stackX[top];
        const cy = stackY[top];
        area++;
        sumX += cx;
        sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0) {
          const ni = cy * width + (cx - 1);
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            stackX[top] = cx - 1;
            stackY[top] = cy;
            top++;
          }
        }
        if (cx + 1 < width) {
          const ni = cy * width + (cx + 1);
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            stackX[top] = cx + 1;
            stackY[top] = cy;
            top++;
          }
        }
        if (cy > 0) {
          const ni = (cy - 1) * width + cx;
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            stackX[top] = cx;
            stackY[top] = cy - 1;
            top++;
          }
        }
        if (cy + 1 < height) {
          const ni = (cy + 1) * width + cx;
          if (mask[ni] && !visited[ni]) {
            visited[ni] = 1;
            stackX[top] = cx;
            stackY[top] = cy + 1;
            top++;
          }
        }
      }

      if (area < minArea || area > maxArea) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;

      const aspect = bw / bh;
      if (aspect < 0.56 || aspect > 1.82) continue;

      const solidity = area / (bw * bh);
      // Regular flat-top hex fills 0.75 of its bounding box; inner letter cutouts slightly lower solidity.
      if (solidity < 0.42 || solidity > 0.99) continue;

      blobs.push({
        minX,
        minY,
        maxX,
        maxY,
        width: bw,
        height: bh,
        cx: sumX / area,
        cy: sumY / area,
        area,
        solidity,
      });
    }
  }

  return suppressOverlappingBlobs(blobs);
}

function suppressOverlappingBlobs(blobs: RawBlob[]): RawBlob[] {
  const sorted = blobs.slice().sort((a, b) => b.area - a.area);
  const kept: RawBlob[] = [];
  for (const cand of sorted) {
    let shadowed = false;
    for (const prev of kept) {
      const ix1 = Math.max(cand.minX, prev.minX);
      const iy1 = Math.max(cand.minY, prev.minY);
      const ix2 = Math.min(cand.maxX, prev.maxX);
      const iy2 = Math.min(cand.maxY, prev.maxY);
      if (ix2 > ix1 && iy2 > iy1) {
        const inter = (ix2 - ix1) * (iy2 - iy1);
        const minBoxArea = Math.min(cand.width * cand.height, prev.width * prev.height);
        if (inter / Math.max(1, minBoxArea) > 0.45) {
          shadowed = true;
          break;
        }
      }
    }
    if (!shadowed) kept.push(cand);
  }
  return kept;
}

function groupIntoColumns(items: Array<{ cx: number; cy: number }>, baseSpacing: number): number {
  if (items.length <= 1) return items.length;
  const sorted = items.slice().sort((a, b) => a.cx - b.cx);
  const colThresh = baseSpacing * 0.48;
  let cols = 1;
  let colSumX = sorted[0].cx;
  let colCount = 1;

  for (let i = 1; i < sorted.length; i++) {
    const meanX = colSumX / colCount;
    if (Math.abs(sorted[i].cx - meanX) <= colThresh) {
      colSumX += sorted[i].cx;
      colCount++;
    } else {
      cols++;
      colSumX = sorted[i].cx;
      colCount = 1;
    }
  }
  return cols;
}

function scoreHexCluster(
  cluster: RawBlob[],
  imgW: number,
  imgH: number,
  strategy: string
): ScoredCluster {
  const n = cluster.length;
  if (n < 2) {
    return { blobs: cluster, score: -Infinity, strategy, confidence: 0, cols: n };
  }

  const widths = cluster.map((b) => b.width);
  const heights = cluster.map((b) => b.height);
  const medW = median(widths);
  const medH = median(heights);
  const medSol = median(cluster.map((b) => b.solidity));

  // Coefficient of variation for tile dimensions (lower = more uniform tiles)
  const wStd = Math.sqrt(widths.reduce((s, w) => s + (w - medW) ** 2, 0) / n);
  const hStd = Math.sqrt(heights.reduce((s, h) => s + (h - medH) ** 2, 0) / n);
  const sizeCV = (wStd / Math.max(1, medW) + hStd / Math.max(1, medH)) / 2;

  // Flat-top hex aspect ratio is ~1.155 (slightly wider than tall)
  const medAspect = medW / Math.max(1, medH);
  const hexAspectPenalty = Math.abs(medAspect - 1.155) * 16;

  // Hex solidity is ideally ~0.75 (0.52..0.82 common with letter cutouts & rounded corners)
  const solidityScore = Math.max(0, 1 - Math.abs(medSol - 0.68) / 0.35) * 14;

  // Nearest-neighbor distance consistency
  const nnDists: number[] = [];
  for (let i = 0; i < n; i++) {
    let minD = Infinity;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = Math.hypot(cluster[i].cx - cluster[j].cx, cluster[i].cy - cluster[j].cy);
      if (d < minD) minD = d;
    }
    if (Number.isFinite(minD)) nnDists.push(minD);
  }
  const medDist = median(nnDists);
  const distStd = Math.sqrt(nnDists.reduce((s, d) => s + (d - medDist) ** 2, 0) / Math.max(1, nnDists.length));
  const distCV = distStd / Math.max(1, medDist);

  // Compute bounding span of the whole cluster
  const minX = Math.min(...cluster.map((b) => b.minX));
  const maxX = Math.max(...cluster.map((b) => b.maxX));
  const minY = Math.min(...cluster.map((b) => b.minY));
  const maxY = Math.max(...cluster.map((b) => b.maxY));
  const spanW = maxX - minX;
  const spanH = maxY - minY;
  const centerYNorm = (minY + maxY) / (2 * Math.max(1, imgH));
  const cols = groupIntoColumns(cluster, Math.max(medDist, Math.max(medW, medH)));

  // Reject/heavily penalize pure 1D horizontal answer slot rows (high width, tiny height)
  const isSingleRow = spanH <= medH * 1.45 && n >= 3;
  const twoDBonus = isSingleRow ? -45 : cols >= 2 ? 22 : 6;

  // Check for staggered adjacent column offset (characteristic of flat-top hex grids!)
  let staggerBonus = 0;
  if (cols >= 2 && n >= 5) {
    const sortedByX = cluster.slice().sort((a, b) => a.cx - b.cx);
    const colGroups: RawBlob[][] = [[sortedByX[0]]];
    const colThresh = Math.max(medDist, medW) * 0.48;
    for (let i = 1; i < sortedByX.length; i++) {
      const grp = colGroups[colGroups.length - 1];
      const meanX = grp.reduce((s, b) => s + b.cx, 0) / grp.length;
      if (Math.abs(sortedByX[i].cx - meanX) <= colThresh) {
        grp.push(sortedByX[i]);
      } else {
        colGroups.push([sortedByX[i]]);
      }
    }
    let staggeredPairs = 0;
    let comparedPairs = 0;
    for (let c = 0; c < colGroups.length - 1; c++) {
      const colA = colGroups[c];
      const colB = colGroups[c + 1];
      let minDyMod = Infinity;
      for (const a of colA) {
        for (const b of colB) {
          const dy = Math.abs(a.cy - b.cy);
          const frac = (dy % Math.max(1, medDist)) / Math.max(1, medDist);
          const distToHalf = Math.abs(frac - 0.5);
          if (distToHalf < minDyMod) minDyMod = distToHalf;
        }
      }
      comparedPairs++;
      if (minDyMod < 0.2) staggeredPairs++;
    }
    if (comparedPairs > 0) {
      staggerBonus = (staggeredPairs / comparedPairs) * 26;
    }
  }

  // Reward count in the sweet spot of playable word-hex puzzles (4..36 tiles)
  const countScore = n >= 3 ? Math.min(n, 28) * 3.8 : 0;

  // Mild penalty if cluster sits right inside extreme top 12% or bottom 12% strip (title/ad zone)
  const edgePenalty =
    spanH < imgH * 0.25 && (centerYNorm < 0.14 || centerYNorm > 0.88) ? -30 : 0;

  // Reward tiles that occupy meaningful board size rather than tiny UI badges
  const tileSizeScore = Math.min(14, (medH / Math.max(1, imgH)) * 120);

  // Spacing sanity: touching/near-touching hexes have center distance ~ 0.9x..1.6x medH
  const ratio = medDist / Math.max(1, medH);
  const spacingPenalty = ratio > 2.2 || ratio < 0.65 ? -18 : 0;

  // Aspect coverage bonus if board fills a nice compact 2D shape
  const boardCompactness =
    spanW > 0 && spanH > 0 ? Math.max(0, 10 - Math.abs(spanW / spanH - 1.0) * 4) : 0;

  const score =
    countScore +
    twoDBonus +
    staggerBonus +
    solidityScore +
    tileSizeScore +
    boardCompactness +
    edgePenalty +
    spacingPenalty -
    sizeCV * 45 -
    distCV * 38 -
    hexAspectPenalty;

  const confidence = Math.max(
    0,
    Math.min(
      0.99,
      0.45 +
        (n >= 6 ? 0.16 : n >= 3 ? 0.08 : 0) +
        (1 - Math.min(1, sizeCV * 2)) * 0.14 +
        (1 - Math.min(1, distCV * 2)) * 0.14 +
        (staggerBonus > 10 ? 0.1 : 0)
    )
  );

  return { blobs: cluster, score, strategy, confidence, cols };
}

/**
 * Given candidate tile blobs from a single mask, groups them by similar size
 * and spatial proximity to isolate the primary playable hex board cluster.
 */
function findBestClusterInBlobs(
  blobs: RawBlob[],
  imgW: number,
  imgH: number,
  strategy: string
): ScoredCluster | null {
  if (blobs.length < 2) return null;

  // Build seed sizes using quantized log-area buckets so UI noise of a different size
  // cannot pollute the playable tile size estimate.
  const buckets = new Map<number, RawBlob[]>();
  for (const b of blobs) {
    const key = Math.round(Math.log(b.area) * 3.5);
    const list = buckets.get(key) ?? [];
    list.push(b);
    buckets.set(key, list);
  }

  // Test the largest 4 size buckets (plus overall median)
  const seedRefs: Array<{ w: number; h: number }> = Array.from(buckets.values())
    .sort((a, b) => b.length - a.length)
    .slice(0, 4)
    .map((group) => ({
      w: median(group.map((g) => g.width)),
      h: median(group.map((g) => g.height)),
    }));

  let best: ScoredCluster | null = null;

  for (const ref of seedRefs) {
    const filtered = blobs.filter(
      (b) =>
        b.width >= ref.w * 0.62 &&
        b.width <= ref.w * 1.48 &&
        b.height >= ref.h * 0.62 &&
        b.height <= ref.h * 1.48
    );
    if (filtered.length < 2) continue;

    // Group spatially connected tiles (up to ~2.15x tile diameter so single-tile holes stay in one board)
    const maxLink = Math.max(ref.w, ref.h) * 2.15;
    const minLink = Math.min(ref.w, ref.h) * 0.55;
    const seen = new Uint8Array(filtered.length);

    for (let i = 0; i < filtered.length; i++) {
      if (seen[i]) continue;
      const queue = [i];
      seen[i] = 1;
      const comp: RawBlob[] = [];
      while (queue.length > 0) {
        const cur = queue.pop()!;
        comp.push(filtered[cur]);
        for (let j = 0; j < filtered.length; j++) {
          if (seen[j]) continue;
          const d = Math.hypot(
            filtered[cur].cx - filtered[j].cx,
            filtered[cur].cy - filtered[j].cy
          );
          if (d >= minLink && d <= maxLink) {
            seen[j] = 1;
            queue.push(j);
          }
        }
      }
      if (comp.length < 2) continue;
      const scored = scoreHexCluster(comp, imgW, imgH, strategy);
      if (!best || scored.score > best.score) best = scored;
    }
  }

  return best;
}

/**
 * Assigns flat-top staggered column and row indices + unique tile IDs to detected tiles.
 */
export function assignHexColumnsAndRows(
  rawTiles: Array<{
    cx: number;
    cy: number;
    bbox: { x: number; y: number; width: number; height: number };
    solidity: number;
    area: number;
  }>
): { tiles: DetectedHexTile[]; columns: number } {
  if (rawTiles.length === 0) return { tiles: [], columns: 0 };

  const baseSpacing = estimateNeighborDistance(
    rawTiles.map((t) => ({ x: t.cx, y: t.cy })),
    Math.max(20, median(rawTiles.map((t) => t.bbox.height)))
  );

  // Flat-top column center pitch ≈ (sqrt(3) / 2) * neighborDistance ≈ 0.866 * baseSpacing
  const expectedColPitch = baseSpacing * (SQRT3 / 2);
  const colMergeThresh = baseSpacing * 0.46;

  const sortedByX = rawTiles.slice().sort((a, b) => a.cx - b.cx);
  const colGroups: Array<{ meanX: number; items: typeof rawTiles }> = [];

  for (const tile of sortedByX) {
    const last = colGroups[colGroups.length - 1];
    if (last && Math.abs(tile.cx - last.meanX) <= colMergeThresh) {
      const total = last.items.length;
      last.meanX = (last.meanX * total + tile.cx) / (total + 1);
      last.items.push(tile);
    } else {
      colGroups.push({ meanX: tile.cx, items: [tile] });
    }
  }

  const out: DetectedHexTile[] = [];
  const usedIds = new Set<string>();
  let colIdx = 0;

  for (let g = 0; g < colGroups.length; g++) {
    if (g > 0) {
      const dx = colGroups[g].meanX - colGroups[g - 1].meanX;
      // Preserve skipped empty columns when gap exceeds ~1.5x expected column pitch
      const stepCols = Math.max(1, Math.round(dx / Math.max(1, expectedColPitch)));
      colIdx += stepCols;
    }

    const colItems = colGroups[g].items.slice().sort((a, b) => a.cy - b.cy);
    const minColY = Math.min(...colItems.map((t) => t.cy));

    for (let i = 0; i < colItems.length; i++) {
      const item = colItems[i];
      const rowEst = Math.max(0, Math.round((item.cy - minColY) / Math.max(1, baseSpacing)));
      let id = `hex-${colIdx}-${rowEst}`;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `hex-${colIdx}-${rowEst}-${suffix++}`;
      }
      usedIds.add(id);

      out.push({
        id,
        cx: item.cx,
        cy: item.cy,
        bbox: item.bbox,
        col: colIdx,
        row: rowEst,
        solidity: item.solidity,
        area: item.area,
      });
    }
  }

  return { tiles: out, columns: colGroups.length };
}

/**
 * 4-neighbor 1-pixel morphological erosion: cleanly breaks thin 1-2px bright
 * bridges between touching hexagons without shrinking tiles out of their size bucket.
 */
function erodeMask(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      if (
        src[i] &&
        src[i - 1] &&
        src[i + 1] &&
        src[i - width] &&
        src[i + width]
      ) {
        out[i] = 1;
      }
    }
  }
  return out;
}

/**
 * Computes fast O(W*H) local box mean luminance via an integral image so
 * bright-to-dark gradient backgrounds (e.g. sunset sky over dark ground)
 * still expose every tile cleanly relative to its own neighborhood.
 */
function computeLocalMeanLuma(gray: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const stride = width + 1;
  const integral = new Int32Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const gRow = y * width;
    const iRow = (y + 1) * stride;
    const pRow = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += gray[gRow + x];
      integral[iRow + x + 1] = integral[pRow + x + 1] + rowSum;
    }
  }

  const mean = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    const r0 = y0 * stride;
    const r1 = y1 * stride;
    const outRow = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const area = (x1 - x0) * (y1 - y0);
      const sum = integral[r1 + x1] - integral[r0 + x1] - integral[r1 + x0] + integral[r0 + x0];
      mean[outRow + x] = Math.round(sum / Math.max(1, area));
    }
  }
  return mean;
}

/**
 * Detects playable flat-top hexagonal tiles in an image PixelBuffer while
 * excluding disconnected UI elements (ads, titles, level badges, buttons, answer slots).
 */
export function detectHexTilesFromPixels(src: PixelBuffer): HexBoardDetectionResult {
  if (src.width < 40 || src.height < 40) {
    return {
      tiles: [],
      columns: 0,
      suggestedCropRect: null,
      confidence: 0,
      strategy: 'none',
      notes: 'Image is too small to detect hexagonal tiles.',
    };
  }

  const { buffer, scaleX, scaleY } = downscalePixelBuffer(src, 720);
  const { width, height, data } = buffer;
  const total = width * height;

  const bg = estimateBackgroundColor(buffer);
  const gray = new Uint8Array(total);
  const minCh = new Uint8Array(total);
  const satArr = new Uint8Array(total);
  const distArr = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    gray[i] = Math.round(luma(r, g, b));
    const mn = Math.min(r, g, b);
    const mx = Math.max(r, g, b);
    minCh[i] = mn;
    satArr[i] = mx - mn;
    distArr[i] = colorDist(r, g, b, bg.r, bg.g, bg.b);
  }

  const grad = computeSobelMagnitude(gray, width, height);
  const localRadius = Math.max(20, Math.round(Math.min(width, height) * 0.14));
  const localMean = computeLocalMeanLuma(gray, width, height, localRadius);

  // Build complementary segmentation masks to cover light/dark/colored/gradient hex game themes
  const masks: Array<{ name: string; mask: Uint8Array; padPx?: number }> = [];

  // 1) Saturation-aware neutral bright tiles (isolates white/cream/cool-tinted hex tiles
  //    cleanly against ANY colorful sunset, wood, sky, or gradient background!)
  for (const cfg of [
    { name: 'neutral-bright', minFloor: 138, maxSat: 68, maxGrad: 42, erode: false },
    { name: 'neutral-bright-strict', minFloor: 150, maxSat: 58, maxGrad: 32, erode: false },
    { name: 'neutral-bright-eroded', minFloor: 132, maxSat: 72, maxGrad: 48, erode: true },
  ]) {
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (minCh[i] >= cfg.minFloor && satArr[i] <= cfg.maxSat && grad[i] < cfg.maxGrad) {
        mask[i] = 1;
      }
    }
    if (cfg.erode) {
      masks.push({ name: cfg.name, mask: erodeMask(mask, width, height), padPx: 1 });
    } else {
      masks.push({ name: cfg.name, mask });
    }
  }

  // 2) Local-adaptive bright tiles (immune to dark-to-bright vertical gradients across the board)
  {
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (gray[i] > localMean[i] + 18 && grad[i] < 42) mask[i] = 1;
    }
    masks.push({ name: 'local-adaptive-bright', mask });
    masks.push({ name: 'local-adaptive-eroded', mask: erodeMask(mask, width, height), padPx: 1 });
  }

  // 3) Global bright tiles on darker/colored backdrop
  {
    const mask = new Uint8Array(total);
    const thresh = bg.luma + 28;
    for (let i = 0; i < total; i++) {
      if (gray[i] > thresh) mask[i] = 1;
    }
    masks.push({ name: 'bright-tiles', mask });
  }

  // 4) Edge-separated bright tiles (splits touching cream/white hexes along their dark borders)
  {
    const mask = new Uint8Array(total);
    const thresh = bg.luma + 22;
    for (let i = 0; i < total; i++) {
      if (gray[i] > thresh && grad[i] < 48) mask[i] = 1;
    }
    masks.push({ name: 'edge-bright-tiles', mask });
  }

  // 5) Color distance from background (works for saturated blue/green/yellow/wooden tiles)
  for (const distThresh of [42, 68]) {
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (distArr[i] > distThresh && grad[i] < 65) mask[i] = 1;
    }
    masks.push({ name: `color-dist-${distThresh}`, mask });
  }

  // 6) Darker/colored tiles on a bright/white background
  if (bg.luma > 130) {
    const mask = new Uint8Array(total);
    const thresh = bg.luma - 28;
    for (let i = 0; i < total; i++) {
      if (gray[i] < thresh && grad[i] < 55) mask[i] = 1;
    }
    masks.push({ name: 'dark-tiles', mask });
  }

  // 7) Strong color-distance without edge carving (for thin-stroked flat screenshots)
  {
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (distArr[i] > 32) mask[i] = 1;
    }
    masks.push({ name: 'color-solid', mask });
  }

  let best: ScoredCluster | null = null;
  let bestPadPx = 0;
  for (const { name, mask, padPx = 0 } of masks) {
    const blobs = extractTileBlobs(mask, width, height);
    const candidate = findBestClusterInBlobs(blobs, width, height, name);
    if (candidate && (!best || candidate.score > best.score)) {
      best = candidate;
      bestPadPx = padPx;
    }
  }

  if (!best || best.blobs.length < 2) {
    return {
      tiles: [],
      columns: 0,
      suggestedCropRect: null,
      confidence: 0,
      strategy: 'none',
      notes:
        'Could not detect clear hexagonal tiles automatically. Try cropping tightly around the playable board, increasing lighting/contrast, or editing tiles manually.',
    };
  }

  // Map winning cluster blobs back to original full-resolution pixel coordinates
  const fullTiles = best.blobs.map((b) => {
    const x0 = Math.max(0, b.minX - bestPadPx);
    const y0 = Math.max(0, b.minY - bestPadPx);
    const x1 = Math.min(width - 1, b.maxX + bestPadPx);
    const y1 = Math.min(height - 1, b.maxY + bestPadPx);
    return {
      cx: b.cx * scaleX,
      cy: b.cy * scaleY,
      bbox: {
        x: Math.max(0, Math.round(x0 * scaleX)),
        y: Math.max(0, Math.round(y0 * scaleY)),
        width: Math.max(1, Math.round((x1 - x0 + 1) * scaleX)),
        height: Math.max(1, Math.round((y1 - y0 + 1) * scaleY)),
      },
      solidity: b.solidity,
      area: b.area * scaleX * scaleY,
    };
  });

  const { tiles, columns } = assignHexColumnsAndRows(fullTiles);

  // Build padded normalized suggested crop box covering only the playable board
  const padX = Math.max(8, median(tiles.map((t) => t.bbox.width)) * 0.25);
  const padY = Math.max(8, median(tiles.map((t) => t.bbox.height)) * 0.25);
  const cropMinX = Math.max(0, Math.min(...tiles.map((t) => t.bbox.x)) - padX);
  const cropMinY = Math.max(0, Math.min(...tiles.map((t) => t.bbox.y)) - padY);
  const cropMaxX = Math.min(src.width, Math.max(...tiles.map((t) => t.bbox.x + t.bbox.width)) + padX);
  const cropMaxY = Math.min(src.height, Math.max(...tiles.map((t) => t.bbox.y + t.bbox.height)) + padY);

  const suggestedCropRect: NormalizedCropRect = {
    x: cropMinX / src.width,
    y: cropMinY / src.height,
    width: Math.max(0.1, (cropMaxX - cropMinX) / src.width),
    height: Math.max(0.1, (cropMaxY - cropMinY) / src.height),
  };

  return {
    tiles,
    columns,
    suggestedCropRect,
    confidence: best.confidence,
    strategy: best.strategy,
    notes: `Detected ${tiles.length} hexagonal tiles across ${columns} column${columns === 1 ? '' : 's'}.`,
  };
}

function computeOtsuThreshold(values: Uint8Array): number {
  const hist = new Int32Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i]]++;

  const total = values.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];

  let sumBg = 0;
  let wBg = 0;
  let maxVar = -1;
  let bestT = 160;

  for (let t = 0; t < 256; t++) {
    wBg += hist[t];
    if (wBg === 0) continue;
    const wFg = total - wBg;
    if (wFg === 0) break;

    sumBg += t * hist[t];
    const mBg = sumBg / wBg;
    const mFg = (sumAll - sumBg) / wFg;
    const betweenVar = wBg * wFg * (mBg - mFg) * (mBg - mFg);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      bestT = t;
    }
  }
  return bestT;
}

/**
 * Cleans a binarized dark-on-white mask (0 = ink, 255 = white background):
 * 1) Removes connected ink blobs touching the outer crop edge (removes hex borders,
 *    corner shadows, and decorative icons sitting on tile vertices).
 * 2) Removes tiny isolated dust/JPEG specks far from the main central glyph.
 */
function cleanTileInkMask(
  mask: Uint8Array,
  width: number,
  height: number,
  clearBorder: boolean
): { cleaned: Uint8Array<ArrayBuffer>; bbox: { minX: number; minY: number; maxX: number; maxY: number } | null; componentCount: number; inkPixels: number } {
  const total = width * height;
  const cleaned: Uint8Array<ArrayBuffer> = new Uint8Array(mask);
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);

  interface InkComp {
    pixels: number[];
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    touchesBorder: boolean;
    distToCenter: number;
  }

  const comps: InkComp[] = [];
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const edgeMargin = 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (cleaned[startIdx] >= 128 || visited[startIdx]) continue;

      let top = 0;
      stack[top++] = startIdx;
      visited[startIdx] = 1;
      const pixels: number[] = [];
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let sumX = 0;
      let sumY = 0;
      let touchesBorder = false;

      while (top > 0) {
        const idx = stack[--top];
        pixels.push(idx);
        const py = Math.floor(idx / width);
        const px = idx - py * width;
        sumX += px;
        sumY += py;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px <= edgeMargin || px >= width - 1 - edgeMargin || py <= edgeMargin || py >= height - 1 - edgeMargin) {
          touchesBorder = true;
        }

        // 8-connectivity so thin diagonal strokes stay attached to the letter
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = px + dx;
            if (nx < 0 || nx >= width) continue;
            const ni = ny * width + nx;
            if (cleaned[ni] < 128 && !visited[ni]) {
              visited[ni] = 1;
              stack[top++] = ni;
            }
          }
        }
      }

      const cx = sumX / pixels.length;
      const cy = sumY / pixels.length;
      comps.push({
        pixels,
        minX,
        minY,
        maxX,
        maxY,
        touchesBorder,
        distToCenter: Math.hypot(cx - centerX, cy - centerY),
      });
    }
  }

  // First pass: erase border-touching blobs (if we still have a central candidate left!)
  const minCentralArea = Math.max(10, Math.round(total * 0.008));
  const hasInteriorGlyph = comps.some((c) => !c.touchesBorder && c.pixels.length >= minCentralArea);

  const keptComps: InkComp[] = [];
  for (const c of comps) {
    if (clearBorder && hasInteriorGlyph && c.touchesBorder) {
      for (const idx of c.pixels) cleaned[idx] = 255;
      continue;
    }
    if (c.pixels.length < Math.max(6, Math.round(total * 0.004))) {
      for (const idx of c.pixels) cleaned[idx] = 255;
      continue;
    }
    keptComps.push(c);
  }

  // Second pass: if multiple interior blobs remain (e.g. an acorn near an inner corner beside a letter),
  // keep the central primary glyph and erase much smaller off-center blobs.
  if (keptComps.length > 1) {
    const sorted = keptComps.slice().sort((a, b) => a.distToCenter - b.distToCenter);
    const primary = sorted[0];
    const maxRadius = Math.hypot(width, height) * 0.34;
    const finalKept: InkComp[] = [primary];

    for (let i = 1; i < sorted.length; i++) {
      const c = sorted[i];
      const looksLikeCornerIcon =
        c.distToCenter > maxRadius ||
        (c.distToCenter > primary.distToCenter + Math.min(width, height) * 0.2 &&
          c.pixels.length < primary.pixels.length * 0.9);
      if (looksLikeCornerIcon) {
        for (const idx of c.pixels) cleaned[idx] = 255;
      } else {
        finalKept.push(c);
      }
    }
    keptComps.length = 0;
    keptComps.push(...finalKept);
  }

  if (keptComps.length === 0) {
    return { cleaned, bbox: null, componentCount: 0, inkPixels: 0 };
  }

  let bMinX = width;
  let bMinY = height;
  let bMaxX = 0;
  let bMaxY = 0;
  let inkPixels = 0;
  for (const c of keptComps) {
    if (c.minX < bMinX) bMinX = c.minX;
    if (c.minY < bMinY) bMinY = c.minY;
    if (c.maxX > bMaxX) bMaxX = c.maxX;
    if (c.maxY > bMaxY) bMaxY = c.maxY;
    inkPixels += c.pixels.length;
  }

  return {
    cleaned,
    bbox: { minX: bMinX, minY: bMinY, maxX: bMaxX, maxY: bMaxY },
    componentCount: keptComps.length,
    inkPixels,
  };
}

/**
 * Checks whether a tile's cleaned interior glyph is unmistakably a single centered
 * vertical bar (sans-serif capital 'I'), which Tesseract LSTM SINGLE_CHAR mode often
 * drops or misreads as '|' or '1'.
 */
export function isIsolatedVerticalBarGlyph(
  src: PixelBuffer,
  tile: Pick<DetectedHexTile, 'bbox'>,
  insetRatio = 0.2
): boolean {
  const { x, y, width, height } = tile.bbox;
  const insetX = Math.round(width * insetRatio);
  const insetY = Math.round(height * insetRatio);
  const sx = Math.max(0, Math.min(src.width - 2, x + insetX));
  const sy = Math.max(0, Math.min(src.height - 2, y + insetY));
  const sw = Math.max(6, Math.min(src.width - sx, width - insetX * 2));
  const sh = Math.max(6, Math.min(src.height - sy, height - insetY * 2));

  const ringLumas: number[] = [];
  const gray = new Uint8Array(sw * sh);
  for (let ry = 0; ry < sh; ry++) {
    for (let rx = 0; rx < sw; rx++) {
      const si = ((sy + ry) * src.width + (sx + rx)) * 4;
      const v = Math.round(luma(src.data[si], src.data[si + 1], src.data[si + 2]));
      gray[ry * sw + rx] = v;
      if (rx < 3 || rx >= sw - 3 || ry < 3 || ry >= sh - 3) ringLumas.push(v);
    }
  }

  const faceBg = ringLumas.length > 0 ? median(ringLumas) : 200;
  let darkerDiff = 0;
  let lighterDiff = 0;
  let maxContrast = 0;
  for (let i = 0; i < gray.length; i++) {
    const d = gray[i] - faceBg;
    if (Math.abs(d) > maxContrast) maxContrast = Math.abs(d);
    if (d < -22) darkerDiff += -d;
    else if (d > 22) lighterDiff += d;
  }
  if (maxContrast < 35) return false;

  const invert = lighterDiff > darkerDiff;
  const norm = new Uint8Array(sw * sh);
  const span = Math.max(36, maxContrast * 0.78);
  for (let i = 0; i < gray.length; i++) {
    const d = invert ? gray[i] - faceBg : faceBg - gray[i];
    const ink = Math.max(0, Math.min(1, (d - 12) / span));
    norm[i] = Math.round(255 * (1 - ink));
  }

  const t = Math.min(200, Math.max(100, computeOtsuThreshold(norm)));
  const bin = new Uint8Array(sw * sh);
  for (let i = 0; i < norm.length; i++) bin[i] = norm[i] < t ? 0 : 255;

  const { cleaned, bbox, componentCount, inkPixels } = cleanTileInkMask(bin, sw, sh, true);
  if (!bbox || componentCount !== 1) return false;

  const gw = bbox.maxX - bbox.minX + 1;
  const gh = bbox.maxY - bbox.minY + 1;
  const gcx = (bbox.minX + bbox.maxX) / 2;
  const gcy = (bbox.minY + bbox.maxY) / 2;

  const centeredX = Math.abs(gcx - sw / 2) <= sw * 0.18;
  const centeredY = Math.abs(gcy - sh / 2) <= sh * 0.2;
  const tallEnough = gh >= sh * 0.36;
  const narrowBar = gw / Math.max(1, gh) <= 0.42;
  const solidBar = inkPixels / Math.max(1, gw * gh) >= 0.74;

  // Reject J / L / serif noise by verifying top half and bottom half have nearly identical width
  let topRowMaxSpan = 0;
  let botRowMaxSpan = 0;
  const midY = Math.floor((bbox.minY + bbox.maxY) / 2);
  for (let ry = bbox.minY; ry <= bbox.maxY; ry++) {
    let rowMin = sw;
    let rowMax = -1;
    for (let rx = bbox.minX; rx <= bbox.maxX; rx++) {
      if (cleaned[ry * sw + rx] < 128) {
        if (rx < rowMin) rowMin = rx;
        if (rx > rowMax) rowMax = rx;
      }
    }
    if (rowMax >= rowMin) {
      const spanW = rowMax - rowMin + 1;
      if (ry <= midY) topRowMaxSpan = Math.max(topRowMaxSpan, spanW);
      else botRowMaxSpan = Math.max(botRowMaxSpan, spanW);
    }
  }
  const uniformWidth =
    topRowMaxSpan > 0 &&
    botRowMaxSpan > 0 &&
    Math.max(topRowMaxSpan, botRowMaxSpan) / Math.min(topRowMaxSpan, botRowMaxSpan) <= 1.38;

  return centeredX && centeredY && tallEnough && narrowBar && solidBar && uniformWidth;
}

/**
 * Extracts and normalizes a single detected tile interior into a crisp, high-contrast
 * dark-glyph-on-pure-white grayscale PixelBuffer with white quiet-zone padding,
 * ideal for Tesseract.js PSM 10 (SINGLE_CHAR) recognition.
 */
export function prepareTileBitmapForOCR(
  src: PixelBuffer,
  tile: Pick<DetectedHexTile, 'bbox'>,
  options: {
    insetRatio?: number;
    targetGlyphSize?: number;
    padding?: number;
    binarize?: boolean;
    clearBorderBlobs?: boolean;
    tightCenter?: boolean;
  } = {}
): PixelBuffer {
  const insetRatio = options.insetRatio ?? 0.2;
  const targetSize = options.targetGlyphSize ?? 112;
  const padding = options.padding ?? 28;
  const binarize = options.binarize ?? false;
  const clearBorderBlobs = options.clearBorderBlobs ?? true;
  const tightCenter = options.tightCenter ?? true;

  const { x, y, width, height } = tile.bbox;
  const insetX = Math.round(width * insetRatio);
  const insetY = Math.round(height * insetRatio);
  const sx = Math.max(0, Math.min(src.width - 2, x + insetX));
  const sy = Math.max(0, Math.min(src.height - 2, y + insetY));
  const sw = Math.max(4, Math.min(src.width - sx, width - insetX * 2));
  const sh = Math.max(4, Math.min(src.height - sy, height - insetY * 2));

  // Sample inner ring pixels (tile face background) vs center pixels (glyph + background)
  const ringLumas: number[] = [];
  const allLumas = new Uint8Array(sw * sh);
  let histSum = 0;

  for (let ry = 0; ry < sh; ry++) {
    for (let rx = 0; rx < sw; rx++) {
      const si = ((sy + ry) * src.width + (sx + rx)) * 4;
      const val = Math.round(luma(src.data[si], src.data[si + 1], src.data[si + 2]));
      allLumas[ry * sw + rx] = val;
      histSum += val;
      const onRing = rx < 3 || rx >= sw - 3 || ry < 3 || ry >= sh - 3;
      if (onRing) ringLumas.push(val);
    }
  }

  const faceBg = ringLumas.length > 0 ? median(ringLumas) : histSum / Math.max(1, sw * sh);

  // Detect glyph polarity: compare how many strong deviations are darker vs lighter than faceBg
  let darkerDiff = 0;
  let lighterDiff = 0;
  const cMinX = Math.floor(sw * 0.15);
  const cMaxX = Math.ceil(sw * 0.85);
  const cMinY = Math.floor(sh * 0.12);
  const cMaxY = Math.ceil(sh * 0.88);
  let maxContrast = 0;

  for (let ry = cMinY; ry < cMaxY; ry++) {
    for (let rx = cMinX; rx < cMaxX; rx++) {
      const v = allLumas[ry * sw + rx];
      const delta = v - faceBg;
      const absD = Math.abs(delta);
      if (absD > maxContrast) maxContrast = absD;
      if (delta < -22) darkerDiff += absD;
      else if (delta > 22) lighterDiff += absD;
    }
  }

  // If glyph is lighter than tile face (e.g., white letter on colored tile), invert so output is dark-on-white
  const invert = lighterDiff > darkerDiff;

  // Map luminance so faceBg becomes pure white (255) and glyph ink becomes dark (0)
  const norm = new Uint8Array(sw * sh);
  const dynamicSpan = Math.max(36, maxContrast * 0.78);
  for (let i = 0; i < sw * sh; i++) {
    const delta = invert ? allLumas[i] - faceBg : faceBg - allLumas[i];
    const ink = Math.max(0, Math.min(1, (delta - 12) / dynamicSpan));
    norm[i] = Math.round(255 * (1 - ink));
  }

  const otsuT = Math.min(205, Math.max(96, computeOtsuThreshold(norm)));
  const binMask = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    binMask[i] = norm[i] < otsuT ? 0 : 255;
  }

  let workingNorm = norm;
  let cropX0 = 0;
  let cropY0 = 0;
  let cropW = sw;
  let cropH = sh;

  if (clearBorderBlobs) {
    const { cleaned, bbox } = cleanTileInkMask(binMask, sw, sh, true);
    if (binarize) {
      workingNorm = cleaned;
    } else {
      // Preserve smooth anti-aliased grayscale strokes for kept glyph, erase removed border/icon blobs
      workingNorm = norm.slice();
      for (let i = 0; i < workingNorm.length; i++) {
        if (cleaned[i] === 255 && binMask[i] === 0) {
          workingNorm[i] = 255;
        }
      }
    }

    if (tightCenter && bbox) {
      const pad = 2;
      cropX0 = Math.max(0, bbox.minX - pad);
      cropY0 = Math.max(0, bbox.minY - pad);
      const cropX1 = Math.min(sw - 1, bbox.maxX + pad);
      const cropY1 = Math.min(sh - 1, bbox.maxY + pad);
      cropW = Math.max(4, cropX1 - cropX0 + 1);
      cropH = Math.max(4, cropY1 - cropY0 + 1);
    }
  } else if (binarize) {
    workingNorm = binMask;
  }

  // Scale into target box with generous pure-white quiet-zone padding
  const scale = targetSize / Math.max(cropW, cropH);
  const drawW = Math.max(1, Math.round(cropW * scale));
  const drawH = Math.max(1, Math.round(cropH * scale));
  const outW = drawW + padding * 2;
  const outH = drawH + padding * 2;
  const out = new Uint8ClampedArray(outW * outH * 4);
  out.fill(255); // Pure white background & padding

  for (let dy = 0; dy < drawH; dy++) {
    const fy = cropY0 + (dy + 0.5) * (cropH / drawH) - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));

    for (let dx = 0; dx < drawW; dx++) {
      const fx = cropX0 + (dx + 0.5) * (cropW / drawW) - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));

      const top = workingNorm[y0 * sw + x0] * (1 - tx) + workingNorm[y0 * sw + x1] * tx;
      const bot = workingNorm[y1 * sw + x0] * (1 - tx) + workingNorm[y1 * sw + x1] * tx;
      const v = Math.round(top * (1 - ty) + bot * ty);

      const oi = ((dy + padding) * outW + (dx + padding)) * 4;
      out[oi] = v;
      out[oi + 1] = v;
      out[oi + 2] = v;
      out[oi + 3] = 255;
    }
  }

  return { width: outW, height: outH, data: out };
}

/**
 * Reconstructs a normalized, adjacency-verified HexBoardData from detected tile
 * positions and individually recognized single letters.
 * - Unrecognized tiles become editable '?' tiles with low confidence (never dropped or replaced with sample data).
 */
export function buildHexBoardFromDetections(
  detectedTiles: DetectedHexTile[],
  recognized: Array<{ letter: string; confidence: number }>,
  options: { targetWordLength?: number | null } = {}
): { board: HexBoardData; uncertainTileIds: string[] } {
  if (detectedTiles.length === 0) {
    return {
      board: {
        tiles: [],
        layout: 'flat-top',
        radius: HEX_DEFAULT_RADIUS,
        targetWordLength: options.targetWordLength ?? null,
      },
      uncertainTileIds: [],
    };
  }

  const rawDist = estimateNeighborDistance(
    detectedTiles.map((t) => ({ x: t.cx, y: t.cy })),
    100
  );
  const targetSpacing = HEX_DEFAULT_RADIUS * SQRT3;
  const scale = rawDist > 1e-3 ? targetSpacing / rawDist : 1;

  const minX = Math.min(...detectedTiles.map((t) => t.cx));
  const minY = Math.min(...detectedTiles.map((t) => t.cy));
  const pad = HEX_DEFAULT_RADIUS + 26;

  const uncertainTileIds: string[] = [];

  const positioned: Array<Omit<HexTile, 'neighbors'>> = detectedTiles.map((tile, idx) => {
    const rec = recognized[idx];
    const clean = (rec?.letter ?? '').toUpperCase().replace(/[^A-Z]/g, '');
    const validSingle = clean.length === 1 ? clean : '?';
    const conf =
      validSingle === '?'
        ? 0.2
        : typeof rec?.confidence === 'number' && Number.isFinite(rec.confidence)
          ? Math.max(0, Math.min(1, rec.confidence))
          : 0.5;

    if (validSingle === '?' || conf < 0.65) {
      uncertainTileIds.push(tile.id);
    }

    return {
      id: tile.id,
      letter: validSingle,
      x: Math.round((pad + (tile.cx - minX) * scale) * 10) / 10,
      y: Math.round((pad + (tile.cy - minY) * scale) * 10) / 10,
      col: tile.col,
      row: tile.row,
      confidence: conf,
    };
  });

  return {
    board: {
      tiles: computeHexNeighbors(positioned, targetSpacing),
      layout: 'flat-top',
      radius: HEX_DEFAULT_RADIUS,
      targetWordLength: options.targetWordLength ?? null,
      detectedSlotCount: options.targetWordLength ?? null,
    },
    uncertainTileIds,
  };
}

/**
 * Browser helper: loads a data URL onto an offscreen canvas and extracts its RGBA PixelBuffer.
 */
export async function loadImagePixels(dataUrl: string): Promise<PixelBuffer> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      resolve({
        width: imageData.width,
        height: imageData.height,
        data: imageData.data,
      });
    };
    img.onerror = () => reject(new Error('Could not decode image data for tile detection.'));
    img.src = dataUrl;
  });
}

/**
 * Browser helper: converts a PixelBuffer into a PNG data URL for Tesseract worker consumption.
 */
export function pixelBufferToDataUrl(buf: PixelBuffer): string {
  const canvas = document.createElement('canvas');
  canvas.width = buf.width;
  canvas.height = buf.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable.');
  const clamped =
    buf.data instanceof Uint8ClampedArray ? buf.data : new Uint8ClampedArray(buf.data);
  const imgData = new ImageData(clamped as Uint8ClampedArray<ArrayBuffer>, buf.width, buf.height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}
