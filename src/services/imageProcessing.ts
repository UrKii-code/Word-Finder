export const SUPPORTED_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/heic',
  'image/heif',
  'image/avif',
];

const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;

export interface NormalizedCropRect {
  /** Normalized 0..1 coordinates relative to image dimensions */
  x: number;
  y: number;
  width: number;
  height: number;
}

export function validateImageFile(file: File): string | null {
  const mime = (file.type || '').toLowerCase();
  const isImageMime = mime.startsWith('image/') && !mime.includes('svg');
  const isKnownExt = SUPPORTED_EXT_RE.test(file.name || '');

  if (!isImageMime && !isKnownExt) {
    return 'Unsupported file type. Please choose a photo or screenshot (JPG, PNG, WebP, or camera image).';
  }
  if (file.size > 20 * 1024 * 1024) {
    return 'Image file is larger than 20 MB. Please choose a smaller screenshot or photo.';
  }
  return null;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to load image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image data.'));
    img.src = dataUrl;
  });
}

export async function normalizeAndResizeImage(
  dataUrl: string,
  maxDimension = 1600,
  quality = 0.88
): Promise<{ dataUrl: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  const img = await loadImageElement(dataUrl);
  const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering context unavailable.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const outUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl: outUrl, mimeType: 'image/jpeg' };
}

export async function rotateImageDataUrl(dataUrl: string, degrees = 90): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const radians = (degrees * Math.PI) / 180;
  const swap = Math.abs(degrees % 180) === 90;

  const canvas = document.createElement('canvas');
  canvas.width = swap ? img.height : img.width;
  canvas.height = swap ? img.width : img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering context unavailable.');

  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);

  return canvas.toDataURL('image/jpeg', 0.9);
}

export function computePixelCropBounds(
  imageWidth: number,
  imageHeight: number,
  rect: NormalizedCropRect
): { sx: number; sy: number; sw: number; sh: number } {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));
  const x = Math.max(0, Math.min(1, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.max(0, Math.min(1, Number.isFinite(rect.y) ? rect.y : 0));
  const w = Math.max(0.01, Math.min(1 - x, Number.isFinite(rect.width) ? rect.width : 1));
  const h = Math.max(0.01, Math.min(1 - y, Number.isFinite(rect.height) ? rect.height : 1));

  const sx = Math.max(0, Math.min(safeW - 1, Math.round(x * safeW)));
  const sy = Math.max(0, Math.min(safeH - 1, Math.round(y * safeH)));
  const sw = Math.max(1, Math.min(safeW - sx, Math.round(w * safeW)));
  const sh = Math.max(1, Math.min(safeH - sy, Math.round(h * safeH)));
  return { sx, sy, sw, sh };
}

export async function cropImageDataUrl(
  dataUrl: string,
  rect: NormalizedCropRect
): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const { sx, sy, sw, sh } = computePixelCropBounds(
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
    rect
  );

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering context unavailable.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvas.toDataURL('image/png');
}

export async function createThumbnailDataUrl(dataUrl: string, maxEdge = 240): Promise<string> {
  try {
    const resized = await normalizeAndResizeImage(dataUrl, maxEdge, 0.72);
    return resized.dataUrl;
  } catch {
    return '';
  }
}

export async function preprocessForLocalOCR(dataUrl: string): Promise<string> {
  const img = await loadImageElement(dataUrl);
  const scale = Math.min(2, Math.max(1, 1200 / Math.max(img.width, img.height)));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const d = imageData.data;

  // Convert to grayscale and boost contrast slightly for crisper OCR
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const contrast = Math.min(255, Math.max(0, (gray - 128) * 1.35 + 128));
    d[i] = contrast;
    d[i + 1] = contrast;
    d[i + 2] = contrast;
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}
