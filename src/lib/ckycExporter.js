import { renderEditedCanvas, releaseCanvas } from './imageProcessor.js';

// Keep strictly below 490 KB (decimal 490,000 bytes) so both decimal KB and binary KiB
// stay comfortably beneath the 500 KB CKYC portal hard ceiling.
const TARGET_MAX_BYTES = 490 * 1000;
const QUALITY_MIN = 0.4;
const QUALITY_MAX = 0.92;
const INITIAL_MAX_WIDTH = 1800;
const INITIAL_MAX_HEIGHT = 1600;
const MIN_DIMENSION_PX = 240;

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode JPEG image on canvas.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function mergeCanvases(canvasA, canvasB, layout = 'vertical') {
  const gap = 16;
  const out = document.createElement('canvas');

  if (layout === 'horizontal') {
    const targetH = Math.min(
      INITIAL_MAX_HEIGHT,
      Math.max(canvasA.height, canvasB.height)
    );
    const wA = Math.max(1, Math.round((canvasA.width * targetH) / canvasA.height));
    const wB = Math.max(1, Math.round((canvasB.width * targetH) / canvasB.height));
    out.width = wA + gap + wB;
    out.height = targetH;

    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvasA, 0, 0, wA, targetH);
    ctx.drawImage(canvasB, wA + gap, 0, wB, targetH);
    return out;
  }

  // Default: Vertical stack, normalizing both widths while preserving aspect ratios
  const targetW = Math.min(
    INITIAL_MAX_WIDTH,
    Math.max(canvasA.width, canvasB.width)
  );
  const hA = Math.max(1, Math.round((canvasA.height * targetW) / canvasA.width));
  const hB = Math.max(1, Math.round((canvasB.height * targetW) / canvasB.width));
  out.width = targetW;
  out.height = hA + gap + hB;

  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvasA, 0, 0, targetW, hA);
  ctx.drawImage(canvasB, 0, hA + gap, targetW, hB);
  return out;
}

function downscaleCanvas(srcCanvas, factor) {
  const nextW = Math.max(MIN_DIMENSION_PX, Math.round(srcCanvas.width * factor));
  const nextH = Math.max(MIN_DIMENSION_PX, Math.round(srcCanvas.height * factor));
  const out = document.createElement('canvas');
  out.width = nextW;
  out.height = nextH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, nextW, nextH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, nextW, nextH);
  return out;
}

async function binarySearchJpegQuality(canvas) {
  // Fast check at max quality first
  const maxBlob = await canvasToJpegBlob(canvas, QUALITY_MAX);
  if (maxBlob.size <= TARGET_MAX_BYTES) {
    return { blob: maxBlob, quality: QUALITY_MAX };
  }

  // Verify whether minimum quality (0.40) fits under target
  const minBlob = await canvasToJpegBlob(canvas, QUALITY_MIN);
  if (minBlob.size > TARGET_MAX_BYTES) {
    return null;
  }

  let low = QUALITY_MIN;
  let high = QUALITY_MAX;
  let bestBlob = minBlob;
  let bestQuality = QUALITY_MIN;

  for (let iter = 0; iter < 8; iter++) {
    const mid = (low + high) / 2;
    const probe = await canvasToJpegBlob(canvas, mid);
    if (probe.size <= TARGET_MAX_BYTES) {
      bestBlob = probe;
      bestQuality = mid;
      low = mid;
    } else {
      high = mid;
    }
    if (high - low < 0.005) break;
  }

  return { blob: bestBlob, quality: bestQuality };
}

/**
 * Merges Photo/Signature + ID Proof/OVD onto a white canvas and compresses
 * via quality binary search (0.92..0.40) plus 10% step downscaling until < 490 KB.
 * Never draws any Cust ID text onto the image.
 */
export async function buildCkycMergedJpeg(slot1Item, slot2Item, layout = 'vertical') {
  const c1 = renderEditedCanvas(slot1Item, { maxLongestEdge: 2000 });
  const c2 = renderEditedCanvas(slot2Item, { maxLongestEdge: 2000 });

  let workingCanvas = mergeCanvases(c1, c2, layout);
  releaseCanvas(c1);
  releaseCanvas(c2);

  let scalePercent = 100;
  let result = await binarySearchJpegQuality(workingCanvas);

  // If even quality 0.40 exceeds 490 KB, downscale by 10% increments until < 490 KB
  let step = 0;
  while (!result && step < 8) {
    step++;
    scalePercent = Math.max(20, 100 - step * 10);
    const prev = workingCanvas;
    const factor = scalePercent / (100 - (step - 1) * 10);
    workingCanvas = downscaleCanvas(prev, factor);
    releaseCanvas(prev);

    result = await binarySearchJpegQuality(workingCanvas);
    if (
      workingCanvas.width <= MIN_DIMENSION_PX &&
      workingCanvas.height <= MIN_DIMENSION_PX
    ) {
      break;
    }
  }

  // Final safety fallback if extreme image somehow stayed above target at min bounds
  if (!result) {
    const fallbackBlob = await canvasToJpegBlob(workingCanvas, QUALITY_MIN);
    result = { blob: fallbackBlob, quality: QUALITY_MIN };
  }

  const width = workingCanvas.width;
  const height = workingCanvas.height;
  releaseCanvas(workingCanvas);

  return {
    blob: result.blob,
    width,
    height,
    sizeBytes: result.blob.size,
    quality: Math.round(result.quality * 100),
    scalePercent
  };
}
