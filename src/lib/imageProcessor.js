/**
 * Client-side HTML5 Canvas image processing pipeline.
 * Runs 100% locally in memory with zero external network transmission.
 */

const MAX_IMPORT_EDGE = 3200;

export function createDefaultEditState() {
  return {
    rotation: 0,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    masks: [],
    clarity: false
  };
}

export function cloneEditState(state) {
  return {
    rotation: state.rotation || 0,
    crop: { ...state.crop },
    masks: (state.masks || []).map((m) => ({ ...m })),
    clarity: Boolean(state.clarity)
  };
}

export function hasCustomCrop(crop) {
  if (!crop) return false;
  return (
    crop.x > 0.004 ||
    crop.y > 0.004 ||
    crop.w < 0.992 ||
    crop.h < 0.992
  );
}

/**
 * Rotates a normalized [0..1] rectangle by +90 (CW) or -90 (CCW) degrees.
 */
export function rotateNormalizedRect(rect, deltaDeg) {
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  if (deltaDeg === 90) {
    return {
      x: clamp01(1 - (rect.y + rect.h)),
      y: clamp01(rect.x),
      w: clamp01(rect.h),
      h: clamp01(rect.w)
    };
  }
  if (deltaDeg === -90) {
    return {
      x: clamp01(rect.y),
      y: clamp01(1 - (rect.x + rect.w)),
      w: clamp01(rect.h),
      h: clamp01(rect.w)
    };
  }
  return { ...rect };
}

/**
 * Decodes an image Blob/File with EXIF orientation respected and caps
 * extreme mega-pixel camera buffers to prevent mobile WebView OOM.
 */
export async function loadImageFromBlob(blob, maxEdge = MAX_IMPORT_EDGE) {
  let bitmap = null;
  let objectUrl = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch {
        bitmap = await createImageBitmap(blob);
      }
      const srcW = bitmap.width;
      const srcH = bitmap.height;
      const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, dstW, dstH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, dstW, dstH);
      return { canvas, width: dstW, height: dstH };
    }
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    objectUrl = URL.createObjectURL(blob);
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
        const dstW = Math.max(1, Math.round(srcW * scale));
        const dstH = Math.max(1, Math.round(srcH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = dstW;
        canvas.height = dstH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, dstW, dstH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, dstW, dstH);
        resolve({ canvas, width: dstW, height: dstH });
      } catch (err) {
        reject(err);
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode selected image.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Releases an HTMLCanvasElement's GPU/pixel backing memory explicitly.
 */
export function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Rotates a canvas by 0, 90, 180, or 270 degrees.
 */
export function renderRotatedCanvas(sourceCanvas, rotationDeg) {
  const rot = ((rotationDeg % 360) + 360) % 360;
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const swap = rot === 90 || rot === 270;

  const out = document.createElement('canvas');
  out.width = swap ? srcH : srcW;
  out.height = swap ? srcW : srcH;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);

  ctx.save();
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(sourceCanvas, -srcW / 2, -srcH / 2);
  ctx.restore();

  return out;
}

/**
 * Computes a smooth local bright-background map on a coarse grid
 * to reduce uneven desk/phone shadows on documents without harming faces or stamps.
 */
function buildLocalBackgroundGrid(lum, w, h, gw, gh) {
  const raw = new Float32Array(gw * gh);
  const blockW = w / gw;
  const blockH = h / gh;

  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.floor(gy * blockH);
    const y1 = Math.min(h, Math.max(y0 + 1, Math.floor((gy + 1) * blockH)));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.floor(gx * blockW);
      const x1 = Math.min(w, Math.max(x0 + 1, Math.floor((gx + 1) * blockW)));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 6));
      const stepY = Math.max(1, Math.floor((y1 - y0) / 6));
      let maxVal = 0;
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y += stepY) {
        const row = y * w;
        for (let x = x0; x < x1; x += stepX) {
          const v = lum[row + x];
          if (v > maxVal) maxVal = v;
          sum += v;
          count++;
        }
      }
      const mean = count > 0 ? sum / count : 220;
      raw[gy * gw + gx] = maxVal * 0.7 + mean * 0.3;
    }
  }

  // Smooth 3x3 pass so local background transitions without blocking artifacts
  const smooth = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let acc = 0;
      let wt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.max(0, Math.min(gh - 1, gy + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(0, Math.min(gw - 1, gx + dx));
          const k = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          acc += raw[ny * gw + nx] * k;
          wt += k;
        }
      }
      smooth[gy * gw + gx] = acc / wt;
    }
  }
  return smooth;
}

function sampleGridBilinear(grid, gw, gh, nx, ny) {
  const fx = Math.max(0, Math.min(gw - 1.001, nx * (gw - 1)));
  const fy = Math.max(0, Math.min(gh - 1.001, ny * (gh - 1)));
  const x0 = fx | 0;
  const y0 = fy | 0;
  const x1 = Math.min(gw - 1, x0 + 1);
  const y1 = Math.min(gh - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const v00 = grid[y0 * gw + x0];
  const v10 = grid[y0 * gw + x1];
  const v01 = grid[y1 * gw + x0];
  const v11 = grid[y1 * gw + x1];
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

/**
 * Auto-contrast + shadow reduction filter that keeps small printed text legible
 * while preserving natural color balance for photos and stamps.
 */
export function applyDocumentClarity(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  if (w === 0 || h === 0) return canvas;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const total = w * h;

  const lum = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const y = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    lum[p] = y;
    hist[y]++;
  }

  let acc = 0;
  let low = 0;
  let high = 255;
  const lowCut = Math.floor(total * 0.02);
  const highCut = Math.floor(total * 0.96);

  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc <= lowCut) low = v;
    if (acc <= highCut) high = v;
  }
  if (high - low < 28) {
    low = Math.max(0, low - 14);
    high = Math.min(255, high + 14);
  }
  const span = Math.max(1, high - low);

  const gw = 48;
  const gh = 48;
  const bgGrid = buildLocalBackgroundGrid(lum, w, h, gw, gh);

  for (let y = 0; y < h; y++) {
    const ny = y / Math.max(1, h - 1);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = (row + x) * 4;
      const origY = lum[row + x];
      const localBg = Math.max(90, sampleGridBilinear(bgGrid, gw, gh, x / Math.max(1, w - 1), ny));

      // Shadow-normalized luminance + global contrast stretch
      const bgNorm = Math.min(255, (origY * 246) / localBg);
      const stretched = Math.max(0, Math.min(255, ((origY - low) * 255) / span));
      let targetY = bgNorm * 0.58 + stretched * 0.42;

      // Gentle ink sharpening curve without crushing midtones
      const norm = targetY / 255;
      targetY = Math.pow(norm, 0.92) * 255;
      if (targetY > 236) targetY = 255;

      const scale = origY > 4 ? targetY / origY : 1;
      const blend = 0.85;
      const effScale = 1 + (scale - 1) * blend;

      data[idx] = Math.max(0, Math.min(255, Math.round(data[idx] * effScale)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(data[idx + 1] * effScale)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(data[idx + 2] * effScale)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Renders the full non-destructive edit pipeline for an image item:
 * rotation -> crop -> optional clarity -> solid black Aadhaar masks.
 */
export function renderEditedCanvas(item, options = {}) {
  const { maxLongestEdge = 0 } = options;
  if (!item || !item.sourceCanvas) {
    throw new Error('Image source is not loaded.');
  }

  const rotated = renderRotatedCanvas(item.sourceCanvas, item.rotation || 0);
  const rw = rotated.width;
  const rh = rotated.height;

  const crop = item.crop || { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.max(0, Math.min(rw - 1, Math.round(crop.x * rw)));
  const sy = Math.max(0, Math.min(rh - 1, Math.round(crop.y * rh)));
  const sw = Math.max(1, Math.min(rw - sx, Math.round(crop.w * rw)));
  const sh = Math.max(1, Math.min(rh - sy, Math.round(crop.h * rh)));

  let outW = sw;
  let outH = sh;
  if (maxLongestEdge > 0 && Math.max(sw, sh) > maxLongestEdge) {
    const scale = maxLongestEdge / Math.max(sw, sh);
    outW = Math.max(1, Math.round(sw * scale));
    outH = Math.max(1, Math.round(sh * scale));
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rotated, sx, sy, sw, sh, 0, 0, outW, outH);
  releaseCanvas(rotated);

  if (item.clarity) {
    applyDocumentClarity(outCanvas);
  }

  // Draw solid #000000 Aadhaar masking boxes mapped from rotated coordinates to cropped canvas
  const masks = item.masks || [];
  if (masks.length > 0) {
    ctx.fillStyle = '#000000';
    for (const mask of masks) {
      const mx = ((mask.x * rw - sx) / sw) * outW;
      const my = ((mask.y * rh - sy) / sh) * outH;
      const mw = ((mask.w * rw) / sw) * outW;
      const mh = ((mask.h * rh) / sh) * outH;
      if (mw > 0 && mh > 0) {
        ctx.fillRect(Math.round(mx), Math.round(my), Math.ceil(mw), Math.ceil(mh));
      }
    }
  }

  return outCanvas;
}

/**
 * Converts an RGB/RGBA canvas to a pure 8-bit grayscale byte plane (Uint8Array)
 * with subtle tone preservation or adaptive High-Contrast B&W for text pages.
 * Note: Returns 8-bit values [0..255] for locked 8-bit Grayscale TIFF encoding.
 */
export function canvasToGrayscale8Bit(canvas, { highContrastBW = false, enhanceGray = true } = {}) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const total = w * h;
  const gray = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    // BT.601 luminance over opaque white background
    const a = rgba[i + 3];
    let r = rgba[i];
    let g = rgba[i + 1];
    let b = rgba[i + 2];
    if (a < 255) {
      const inv = 255 - a;
      r = (r * a + 255 * inv) >> 8;
      g = (g * a + 255 * inv) >> 8;
      b = (b * a + 255 * inv) >> 8;
    }
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    gray[p] = y;
    hist[y]++;
  }

  if (highContrastBW) {
    // Adaptive local thresholding rendered cleanly into 8-bit grayscale (0..255)
    const gw = 56;
    const gh = 56;
    const localBg = buildLocalBackgroundGrid(gray, w, h, gw, gh);

    for (let y = 0; y < h; y++) {
      const ny = y / Math.max(1, h - 1);
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        const val = gray[idx];
        // Pure black masks stay pure 0
        if (val <= 8) {
          gray[idx] = 0;
          continue;
        }
        const bg = sampleGridBilinear(localBg, gw, gh, x / Math.max(1, w - 1), ny);
        const rel = val / Math.max(60, bg);
        if (rel >= 0.87) {
          gray[idx] = 255;
        } else if (rel <= 0.62) {
          gray[idx] = 0;
        } else {
          const t = (rel - 0.62) / 0.25;
          // Smooth anti-aliased curve to keep small serif text crisp
          const smooth = t * t * (3 - 2 * t);
          gray[idx] = Math.round(smooth * 255);
        }
      }
    }
    return gray;
  }

  if (enhanceGray) {
    // Subtle contrast & paper white lift keeping faces, signatures & stamps legible
    let acc = 0;
    let pLow = 0;
    let pHigh = 255;
    const lowCut = Math.floor(total * 0.015);
    const highCut = Math.floor(total * 0.965);
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc <= lowCut) pLow = v;
      if (acc <= highCut) pHigh = v;
    }
    if (pHigh - pLow > 30) {
      const span = pHigh - pLow;
      const lut = new Uint8Array(256);
      for (let v = 0; v < 256; v++) {
        const stretched = Math.max(0, Math.min(255, ((v - pLow) * 255) / span));
        const blended = v * 0.4 + stretched * 0.6;
        lut[v] = blended >= 244 ? 255 : Math.round(blended);
      }
      // Keep absolute black (e.g. Aadhaar masks) pure black
      lut[0] = 0;
      for (let i = 0; i < total; i++) {
        gray[i] = lut[gray[i]];
      }
    }
  }

  return gray;
}

/**
 * Draws an 8-bit grayscale byte array back onto a thumbnail canvas for preview.
 */
export function grayscaleToPreviewDataUrl(gray, w, h, maxThumbEdge = 320) {
  const scale = Math.min(1, maxThumbEdge / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));

  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  const sctx = src.getContext('2d');
  const imgData = sctx.createImageData(w, h);
  const d = imgData.data;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const g = gray[i];
    d[p] = g;
    d[p + 1] = g;
    d[p + 2] = g;
    d[p + 3] = 255;
  }
  sctx.putImageData(imgData, 0, 0);

  if (tw === w && th === h) {
    const url = src.toDataURL('image/png');
    releaseCanvas(src);
    return url;
  }

  const dst = document.createElement('canvas');
  dst.width = tw;
  dst.height = th;
  const dctx = dst.getContext('2d');
  dctx.imageSmoothingEnabled = true;
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(src, 0, 0, tw, th);
  const url = dst.toDataURL('image/png');
  releaseCanvas(src);
  releaseCanvas(dst);
  return url;
}
