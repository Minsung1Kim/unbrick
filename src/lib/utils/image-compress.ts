export interface CompressedImagePayload {
  base64: string;
  mimeType: 'image/webp' | 'image/jpeg';
  byteLength: number;
  dataUrl: string;
  width: number;
  height: number;
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

async function loadImageElement(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to decode selected image.'));
    el.src = objectUrl;
  });

  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

/**
 * Compresses an uploaded/captured image in-browser onto a canvas (`<= maxDimension`
 * preserving aspect ratio, automatically stripping EXIF metadata) and iteratively
 * steps quality down until size <= `maxBytes`.
 */
export async function compressImageInBrowser(
  file: File,
  options?: {
    maxDimension?: number;
    maxBytes?: number;
    initialQuality?: number;
  },
): Promise<CompressedImagePayload> {
  const maxDimension = options?.maxDimension ?? 768;
  const maxBytes = options?.maxBytes ?? 150 * 1024;
  const initialQuality = options?.initialQuality ?? 0.84;

  const decoded = await loadImageElement(file);
  try {
    const scale = Math.min(
      1,
      maxDimension / Math.max(decoded.width, decoded.height, 1),
    );
    const targetWidth = Math.max(1, Math.round(decoded.width * scale));
    const targetHeight = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable for image compression.');
    }
    ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

    const qualities = [initialQuality, 0.72, 0.6, 0.48, 0.36];
    let bestDataUrl = '';
    let bestMime: 'image/webp' | 'image/jpeg' = 'image/webp';

    for (const quality of qualities) {
      const webpUrl = canvas.toDataURL('image/webp', quality);
      const mime: 'image/webp' | 'image/jpeg' = webpUrl.startsWith(
        'data:image/webp',
      )
        ? 'image/webp'
        : 'image/jpeg';
      const dataUrl =
        mime === 'image/webp' ? webpUrl : canvas.toDataURL('image/jpeg', quality);

      bestDataUrl = dataUrl;
      bestMime = mime;

      const base64 = dataUrl.split(',')[1] ?? '';
      if (estimateBase64Bytes(base64) <= maxBytes) {
        break;
      }
    }

    const base64 = bestDataUrl.split(',')[1] ?? '';
    return {
      base64,
      mimeType: bestMime,
      byteLength: estimateBase64Bytes(base64),
      dataUrl: bestDataUrl,
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    decoded.cleanup();
  }
}
