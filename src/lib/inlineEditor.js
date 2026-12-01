import {
  cloneEditState,
  createDefaultEditState,
  rotateNormalizedRect,
  renderRotatedCanvas,
  applyDocumentClarity,
  releaseCanvas
} from './imageProcessor.js';

const MIN_CROP_FRAC = 0.08;
const HANDLE_HIT_RADIUS_PX = 22;

/**
 * Shared Inline Image Editor controller supporting:
 * - Rotate 90 deg Left / Right
 * - Drag-to-Crop bounding box (8 handles + interior drag)
 * - Document Clarity toggle (live preview)
 * - Aadhaar Masking Tool (drag solid black #000000 boxes + Undo)
 */
export class InlineImageEditor {
  constructor(elements) {
    this.els = elements;
    this.activeTool = 'crop'; // 'crop' | 'mask'
    this.item = null;
    this.draft = null;
    this.onApply = null;
    this.onCancel = null;

    this.displayCanvas = null; // Rotated (+ clarity) working preview canvas
    this.drawScale = 1;
    this.imgRect = { x: 0, y: 0, w: 0, h: 0 };

    // Interaction state
    this.dragState = null;

    this.bindEvents();
  }

  bindEvents() {
    const {
      canvas,
      btnClose,
      btnCancel,
      btnApply,
      btnRotateLeft,
      btnRotateRight,
      btnToolCrop,
      btnToolMask,
      btnUndoMask,
      btnClarity,
      btnResetCrop
    } = this.els;

    btnClose.addEventListener('click', () => this.close(false));
    btnCancel.addEventListener('click', () => this.close(false));
    btnApply.addEventListener('click', () => this.close(true));

    btnRotateLeft.addEventListener('click', () => this.rotate(-90));
    btnRotateRight.addEventListener('click', () => this.rotate(90));

    btnToolCrop.addEventListener('click', () => this.setTool('crop'));
    btnToolMask.addEventListener('click', () => this.setTool('mask'));

    btnUndoMask.addEventListener('click', () => {
      if (!this.draft || this.draft.masks.length === 0) return;
      this.draft.masks.pop();
      this.syncToolbarUi();
      this.render();
    });

    btnClarity.addEventListener('click', () => {
      if (!this.draft) return;
      this.draft.clarity = !this.draft.clarity;
      this.rebuildPreviewBuffer();
      this.syncToolbarUi();
      this.render();
    });

    btnResetCrop.addEventListener('click', () => {
      if (!this.draft) return;
      this.draft.crop = { x: 0, y: 0, w: 1, h: 1 };
      this.syncToolbarUi();
      this.render();
    });

    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onPointerUp(e));

    window.addEventListener('resize', () => {
      if (this.item && !this.els.modal.hidden) {
        this.render();
      }
    });
  }

  open(item, title, { onApply, onCancel } = {}) {
    this.item = item;
    this.draft = cloneEditState(item);
    this.onApply = onApply || null;
    this.onCancel = onCancel || null;
    this.activeTool = 'crop';
    this.dragState = null;

    this.els.title.textContent = title || 'Edit Document';
    this.els.modal.hidden = false;
    document.body.classList.add('editor-open');

    this.rebuildPreviewBuffer();
    this.syncToolbarUi();
    requestAnimationFrame(() => this.render());
  }

  close(apply) {
    if (apply && this.item && this.draft) {
      this.item.rotation = this.draft.rotation;
      this.item.crop = { ...this.draft.crop };
      this.item.masks = this.draft.masks.map((m) => ({ ...m }));
      this.item.clarity = this.draft.clarity;
      if (this.onApply) this.onApply(this.item);
    } else if (!apply && this.onCancel) {
      this.onCancel();
    }

    releaseCanvas(this.displayCanvas);
    this.displayCanvas = null;
    this.item = null;
    this.draft = null;
    this.dragState = null;
    this.els.modal.hidden = true;
    document.body.classList.remove('editor-open');
  }

  setTool(tool) {
    this.activeTool = tool;
    this.dragState = null;
    this.syncToolbarUi();
    this.render();
  }

  rotate(deltaDeg) {
    if (!this.draft || !this.item) return;
    this.draft.rotation = (((this.draft.rotation + deltaDeg) % 360) + 360) % 360;
    this.draft.crop = rotateNormalizedRect(this.draft.crop, deltaDeg);
    this.draft.masks = this.draft.masks.map((m) => rotateNormalizedRect(m, deltaDeg));
    this.rebuildPreviewBuffer();
    this.syncToolbarUi();
    this.render();
  }

  rebuildPreviewBuffer() {
    if (!this.item || !this.draft) return;
    releaseCanvas(this.displayCanvas);

    // Downscale preview buffer cleanly to <= 1400px for crisp, responsive real-time editing
    const src = this.item.sourceCanvas;
    const maxPreview = 1400;
    const scale = Math.min(1, maxPreview / Math.max(src.width, src.height));
    let working = src;
    let tempScaled = null;

    if (scale < 1) {
      tempScaled = document.createElement('canvas');
      tempScaled.width = Math.max(1, Math.round(src.width * scale));
      tempScaled.height = Math.max(1, Math.round(src.height * scale));
      const tctx = tempScaled.getContext('2d');
      tctx.imageSmoothingEnabled = true;
      tctx.imageSmoothingQuality = 'high';
      tctx.drawImage(src, 0, 0, tempScaled.width, tempScaled.height);
      working = tempScaled;
    }

    const rotated = renderRotatedCanvas(working, this.draft.rotation);
    if (tempScaled) releaseCanvas(tempScaled);

    if (this.draft.clarity) {
      applyDocumentClarity(rotated);
    }

    this.displayCanvas = rotated;
  }

  syncToolbarUi() {
    if (!this.draft) return;
    const isCrop = this.activeTool === 'crop';
    this.els.btnToolCrop.classList.toggle('active', isCrop);
    this.els.btnToolMask.classList.toggle('active', !isCrop);
    this.els.btnClarity.classList.toggle('active', this.draft.clarity);
    this.els.btnClarity.setAttribute('aria-pressed', String(this.draft.clarity));

    const maskCount = this.draft.masks.length;
    this.els.btnUndoMask.disabled = maskCount === 0;
    this.els.maskCountBadge.textContent = String(maskCount);
    this.els.maskCountBadge.hidden = maskCount === 0;

    const c = this.draft.crop;
    const hasCrop = c.x > 0.004 || c.y > 0.004 || c.w < 0.992 || c.h < 0.992;
    this.els.btnResetCrop.disabled = !hasCrop;

    this.els.hintText.textContent = isCrop
      ? 'Drag corners or edges to crop out desk clutter. Use Mask Aadhaar to blackout first 8 digits.'
      : 'Drag directly over the first 8 digits of an Aadhaar number to draw a solid black mask.';
  }

  getCanvasCoords(e) {
    const rect = this.els.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }

  render() {
    const { canvas, stage } = this.els;
    if (!this.displayCanvas || !this.draft) return;

    const stageRect = stage.getBoundingClientRect();
    const cssW = Math.max(240, Math.floor(stageRect.width));
    const cssH = Math.max(220, Math.floor(stageRect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const pad = 20;
    const availW = Math.max(80, cssW - pad * 2);
    const availH = Math.max(80, cssH - pad * 2);

    const srcW = this.displayCanvas.width;
    const srcH = this.displayCanvas.height;

    if (this.activeTool === 'mask') {
      // Zoom cleanly into current crop region so Aadhaar masking is precise on phones
      const crop = this.draft.crop;
      const sx = crop.x * srcW;
      const sy = crop.y * srcH;
      const sw = Math.max(1, crop.w * srcW);
      const sh = Math.max(1, crop.h * srcH);

      const scale = Math.min(availW / sw, availH / sh);
      const drawW = sw * scale;
      const drawH = sh * scale;
      const drawX = (cssW - drawW) / 2;
      const drawY = (cssH - drawH) / 2;
      this.imgRect = { x: drawX, y: drawY, w: drawW, h: drawH, sx, sy, sw, sh };

      ctx.drawImage(this.displayCanvas, sx, sy, sw, sh, drawX, drawY, drawW, drawH);

      // Draw committed masks mapped into cropped viewport
      ctx.save();
      ctx.beginPath();
      ctx.rect(drawX, drawY, drawW, drawH);
      ctx.clip();

      ctx.fillStyle = '#000000';
      for (const m of this.draft.masks) {
        const mx = drawX + ((m.x * srcW - sx) / sw) * drawW;
        const my = drawY + ((m.y * srcH - sy) / sh) * drawH;
        const mw = ((m.w * srcW) / sw) * drawW;
        const mh = ((m.h * srcH) / sh) * drawH;
        ctx.fillRect(mx, my, mw, mh);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(mx, my, mw, mh);
      }

      // Draw active mask preview while dragging
      if (this.dragState && this.dragState.type === 'mask' && this.dragState.previewRect) {
        const pr = this.dragState.previewRect;
        ctx.fillStyle = '#000000';
        ctx.fillRect(pr.x, pr.y, pr.w, pr.h);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(pr.x, pr.y, pr.w, pr.h);
      }

      ctx.restore();
      return;
    }

    // Crop mode: render full rotated image + crop box + masks
    const scale = Math.min(availW / srcW, availH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const drawX = (cssW - drawW) / 2;
    const drawY = (cssH - drawH) / 2;
    this.imgRect = { x: drawX, y: drawY, w: drawW, h: drawH };

    ctx.drawImage(this.displayCanvas, drawX, drawY, drawW, drawH);

    // Draw Aadhaar masks on full image
    ctx.fillStyle = '#000000';
    for (const m of this.draft.masks) {
      ctx.fillRect(
        drawX + m.x * drawW,
        drawY + m.y * drawH,
        m.w * drawW,
        m.h * drawH
      );
    }

    const c = this.draft.crop;
    const cx = drawX + c.x * drawW;
    const cy = drawY + c.y * drawH;
    const cw = c.w * drawW;
    const ch = c.h * drawH;

    // Dim outside crop rectangle
    ctx.fillStyle = 'rgba(10, 15, 28, 0.58)';
    ctx.fillRect(drawX, drawY, drawW, Math.max(0, cy - drawY));
    ctx.fillRect(drawX, cy + ch, drawW, Math.max(0, drawY + drawH - (cy + ch)));
    ctx.fillRect(drawX, cy, Math.max(0, cx - drawX), ch);
    ctx.fillRect(cx + cw, cy, Math.max(0, drawX + drawW - (cx + cw)), ch);

    // Rule of thirds lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx + cw / 3, cy);
    ctx.lineTo(cx + cw / 3, cy + ch);
    ctx.moveTo(cx + (2 * cw) / 3, cy);
    ctx.lineTo(cx + (2 * cw) / 3, cy + ch);
    ctx.moveTo(cx, cy + ch / 3);
    ctx.lineTo(cx + cw, cy + ch / 3);
    ctx.moveTo(cx, cy + (2 * ch) / 3);
    ctx.lineTo(cx + cw, cy + (2 * ch) / 3);
    ctx.stroke();

    // Crop border
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx, cy, cw, ch);

    // 8 Drag handles
    const handles = this.getCropHandles(cx, cy, cw, ch);
    for (const h of handles) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.kind === 'corner' ? 8 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  getCropHandles(cx, cy, cw, ch) {
    return [
      { id: 'nw', x: cx, y: cy, kind: 'corner' },
      { id: 'n', x: cx + cw / 2, y: cy, kind: 'edge' },
      { id: 'ne', x: cx + cw, y: cy, kind: 'corner' },
      { id: 'e', x: cx + cw, y: cy + ch / 2, kind: 'edge' },
      { id: 'se', x: cx + cw, y: cy + ch, kind: 'corner' },
      { id: 's', x: cx + cw / 2, y: cy + ch, kind: 'edge' },
      { id: 'sw', x: cx, y: cy + ch, kind: 'corner' },
      { id: 'w', x: cx, y: cy + ch / 2, kind: 'edge' }
    ];
  }

  onPointerDown(e) {
    if (!this.draft || !this.displayCanvas) return;
    const pt = this.getCanvasCoords(e);
    const r = this.imgRect;
    if (r.w <= 0 || r.h <= 0) return;

    if (this.activeTool === 'mask') {
      const clampedX = Math.max(r.x, Math.min(r.x + r.w, pt.x));
      const clampedY = Math.max(r.y, Math.min(r.y + r.h, pt.y));
      this.els.canvas.setPointerCapture(e.pointerId);
      this.dragState = {
        type: 'mask',
        pointerId: e.pointerId,
        startX: clampedX,
        startY: clampedY,
        previewRect: { x: clampedX, y: clampedY, w: 0, h: 0 }
      };
      this.render();
      return;
    }

    // Crop hit-testing
    const c = this.draft.crop;
    const cx = r.x + c.x * r.w;
    const cy = r.y + c.y * r.h;
    const cw = c.w * r.w;
    const ch = c.h * r.h;
    const handles = this.getCropHandles(cx, cy, cw, ch);

    let hitHandle = null;
    let bestDist = HANDLE_HIT_RADIUS_PX;
    for (const h of handles) {
      const dist = Math.hypot(pt.x - h.x, pt.y - h.y);
      if (dist <= bestDist) {
        bestDist = dist;
        hitHandle = h.id;
      }
    }

    if (hitHandle) {
      this.els.canvas.setPointerCapture(e.pointerId);
      this.dragState = {
        type: 'crop-handle',
        handle: hitHandle,
        pointerId: e.pointerId,
        startPt: pt,
        origCrop: { ...c }
      };
      return;
    }

    if (pt.x >= cx && pt.x <= cx + cw && pt.y >= cy && pt.y <= cy + ch) {
      this.els.canvas.setPointerCapture(e.pointerId);
      this.dragState = {
        type: 'crop-move',
        pointerId: e.pointerId,
        startPt: pt,
        origCrop: { ...c }
      };
    }
  }

  onPointerMove(e) {
    if (!this.dragState || !this.draft) return;
    const pt = this.getCanvasCoords(e);
    const r = this.imgRect;

    if (this.dragState.type === 'mask') {
      const x1 = Math.max(r.x, Math.min(r.x + r.w, pt.x));
      const y1 = Math.max(r.y, Math.min(r.y + r.h, pt.y));
      const x = Math.min(this.dragState.startX, x1);
      const y = Math.min(this.dragState.startY, y1);
      const w = Math.abs(x1 - this.dragState.startX);
      const h = Math.abs(y1 - this.dragState.startY);
      this.dragState.previewRect = { x, y, w, h };
      this.render();
      return;
    }

    const dx = (pt.x - this.dragState.startPt.x) / r.w;
    const dy = (pt.y - this.dragState.startPt.y) / r.h;
    const o = this.dragState.origCrop;

    if (this.dragState.type === 'crop-move') {
      const nx = Math.max(0, Math.min(1 - o.w, o.x + dx));
      const ny = Math.max(0, Math.min(1 - o.h, o.y + dy));
      this.draft.crop = { x: nx, y: ny, w: o.w, h: o.h };
      this.render();
      return;
    }

    if (this.dragState.type === 'crop-handle') {
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;
      const hId = this.dragState.handle;

      if (hId.includes('w')) {
        left = Math.max(0, Math.min(right - MIN_CROP_FRAC, o.x + dx));
      }
      if (hId.includes('e')) {
        right = Math.min(1, Math.max(left + MIN_CROP_FRAC, o.x + o.w + dx));
      }
      if (hId.includes('n')) {
        top = Math.max(0, Math.min(bottom - MIN_CROP_FRAC, o.y + dy));
      }
      if (hId.includes('s')) {
        bottom = Math.min(1, Math.max(top + MIN_CROP_FRAC, o.y + o.h + dy));
      }

      this.draft.crop = {
        x: left,
        y: top,
        w: right - left,
        h: bottom - top
      };
      this.syncToolbarUi();
      this.render();
    }
  }

  onPointerUp(e) {
    if (!this.dragState) return;
    if (this.els.canvas.hasPointerCapture && this.els.canvas.hasPointerCapture(e.pointerId)) {
      this.els.canvas.releasePointerCapture(e.pointerId);
    }

    if (this.dragState.type === 'mask' && this.dragState.previewRect && this.displayCanvas) {
      const pr = this.dragState.previewRect;
      const r = this.imgRect;
      if (pr.w >= 8 && pr.h >= 8 && r.w > 0 && r.h > 0) {
        const srcW = this.displayCanvas.width;
        const srcH = this.displayCanvas.height;
        const nx = (r.sx + ((pr.x - r.x) / r.w) * r.sw) / srcW;
        const ny = (r.sy + ((pr.y - r.y) / r.h) * r.sh) / srcH;
        const nw = ((pr.w / r.w) * r.sw) / srcW;
        const nh = ((pr.h / r.h) * r.sh) / srcH;
        this.draft.masks.push({
          x: Math.max(0, Math.min(1, nx)),
          y: Math.max(0, Math.min(1, ny)),
          w: Math.max(0.005, Math.min(1, nw)),
          h: Math.max(0.005, Math.min(1, nh))
        });
      }
    }

    this.dragState = null;
    this.syncToolbarUi();
    this.render();
  }
}
