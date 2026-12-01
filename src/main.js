import './style.css';
import {
  createDefaultEditState,
  loadImageFromBlob,
  renderEditedCanvas,
  canvasToGrayscale8Bit,
  grayscaleToPreviewDataUrl,
  hasCustomCrop,
  releaseCanvas
} from './lib/imageProcessor.js';
import { InlineImageEditor } from './lib/inlineEditor.js';
import { buildCkycMergedJpeg } from './lib/ckycExporter.js';
import {
  buildDmsMultiPageTiff,
  verifyAndDecodeTiffWithUtif
} from './lib/tiffEncoder.js';
import {
  isNativePlatform,
  captureImageBlobs,
  saveBlobFile,
  canShareFiles,
  shareBlobFile
} from './lib/platform.js';

const appState = {
  custId: '',
  activeMode: 'ckyc', // 'ckyc' | 'dms'
  ckycLayout: 'vertical', // 'vertical' | 'horizontal'
  ckycSlots: [null, null],
  ckycResult: null,
  ckycPreviewUrl: null,
  ckycSavedUri: null,
  dmsPages: [],
  dmsCodec: 'lzw',
  dmsResult: null,
  dmsVerifiedIfds: [],
  dmsSavedUri: null
};

const els = {
  platformBadge: document.getElementById('platform-badge'),
  custIdInput: document.getElementById('cust-id-input'),
  btnClearCustId: document.getElementById('btn-clear-custid'),
  custIdError: document.getElementById('cust-id-error'),
  tabCkyc: document.getElementById('tab-ckyc'),
  tabDms: document.getElementById('tab-dms'),
  panelCkyc: document.getElementById('panel-ckyc'),
  panelDms: document.getElementById('panel-dms'),

  layoutVertical: document.getElementById('layout-vertical'),
  layoutHorizontal: document.getElementById('layout-horizontal'),
  ckycSlots: [
    {
      empty: document.getElementById('ckyc-slot0-empty'),
      previewWrap: document.getElementById('ckyc-slot0-preview-wrap'),
      thumb: document.getElementById('ckyc-slot0-thumb'),
      badges: document.getElementById('ckyc-slot0-badges'),
      cam: document.getElementById('ckyc-slot0-cam'),
      gal: document.getElementById('ckyc-slot0-gal'),
      edit: document.getElementById('ckyc-slot0-edit'),
      clear: document.getElementById('ckyc-slot0-clear'),
      title: 'Edit Photo & Signature'
    },
    {
      empty: document.getElementById('ckyc-slot1-empty'),
      previewWrap: document.getElementById('ckyc-slot1-preview-wrap'),
      thumb: document.getElementById('ckyc-slot1-thumb'),
      badges: document.getElementById('ckyc-slot1-badges'),
      cam: document.getElementById('ckyc-slot1-cam'),
      gal: document.getElementById('ckyc-slot1-gal'),
      edit: document.getElementById('ckyc-slot1-edit'),
      clear: document.getElementById('ckyc-slot1-clear'),
      title: 'Edit ID Proof / OVD'
    }
  ],
  ckycFilenameLabel: document.getElementById('ckyc-filename-label'),
  ckycStatusBadge: document.getElementById('ckyc-status-badge'),
  ckycOutputEmpty: document.getElementById('ckyc-output-empty'),
  ckycOutputBody: document.getElementById('ckyc-output-body'),
  ckycMergedImg: document.getElementById('ckyc-merged-img'),
  ckycDimsVal: document.getElementById('ckyc-dims-val'),
  ckycSizeVal: document.getElementById('ckyc-size-val'),
  ckycCompVal: document.getElementById('ckyc-comp-val'),
  ckycSaveBtn: document.getElementById('ckyc-save-btn'),
  ckycShareBtn: document.getElementById('ckyc-share-btn'),
  ckycResetBtn: document.getElementById('ckyc-reset-btn'),

  dmsAddCam: document.getElementById('dms-add-cam'),
  dmsAddGal: document.getElementById('dms-add-gal'),
  dmsCodecSelect: document.getElementById('dms-codec-select'),
  dmsAllGrayBtn: document.getElementById('dms-all-gray-btn'),
  dmsAllBwBtn: document.getElementById('dms-all-bw-btn'),
  dmsPagesEmpty: document.getElementById('dms-pages-empty'),
  dmsPagesList: document.getElementById('dms-pages-list'),
  dmsFilenameLabel: document.getElementById('dms-filename-label'),
  dmsStatusBadge: document.getElementById('dms-status-badge'),
  dmsNoticeBanner: document.getElementById('dms-notice-banner'),
  dmsOutputEmpty: document.getElementById('dms-output-empty'),
  dmsOutputBody: document.getElementById('dms-output-body'),
  dmsPagesVal: document.getElementById('dms-pages-val'),
  dmsDpiVal: document.getElementById('dms-dpi-val'),
  dmsSizeVal: document.getElementById('dms-size-val'),
  dmsFormatVal: document.getElementById('dms-format-val'),
  dmsIfdList: document.getElementById('dms-ifd-list'),
  dmsSaveBtn: document.getElementById('dms-save-btn'),
  dmsShareBtn: document.getElementById('dms-share-btn'),
  dmsResetBtn: document.getElementById('dms-reset-btn'),

  saveToast: document.getElementById('save-toast'),
  toastTitle: document.getElementById('toast-title'),
  toastMsg: document.getElementById('toast-msg'),
  toastNextCustomer: document.getElementById('toast-next-customer'),
  toastDismiss: document.getElementById('toast-dismiss')
};

const editor = new InlineImageEditor({
  modal: document.getElementById('editor-modal'),
  title: document.getElementById('editor-title'),
  stage: document.getElementById('editor-stage'),
  canvas: document.getElementById('editor-canvas'),
  hintText: document.getElementById('editor-hint-text'),
  btnClose: document.getElementById('editor-close-x'),
  btnCancel: document.getElementById('editor-cancel-btn'),
  btnApply: document.getElementById('editor-apply-btn'),
  btnRotateLeft: document.getElementById('ed-rotate-left'),
  btnRotateRight: document.getElementById('ed-rotate-right'),
  btnToolCrop: document.getElementById('ed-tool-crop'),
  btnToolMask: document.getElementById('ed-tool-mask'),
  btnUndoMask: document.getElementById('ed-undo-mask'),
  btnClarity: document.getElementById('ed-clarity-btn'),
  btnResetCrop: document.getElementById('ed-reset-crop'),
  maskCountBadge: document.getElementById('ed-mask-badge')
});

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${Math.round(bytes / 1024)} KB)`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function createItemFromDecoded({ canvas, width, height }) {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sourceCanvas: canvas,
    origWidth: width,
    origHeight: height,
    thumbUrl: null,
    highContrastBW: false,
    ...createDefaultEditState()
  };
}

function disposeItemMemory(item) {
  if (!item) return;
  releaseCanvas(item.sourceCanvas);
  item.sourceCanvas = null;
  item.thumbUrl = null;
}

function renderEditBadges(container, item, includeGrayTone = false) {
  container.innerHTML = '';
  if (!item) return;
  if (item.rotation) {
    const b = document.createElement('span');
    b.className = 'tag-badge';
    b.textContent = `${item.rotation}°`;
    container.appendChild(b);
  }
  if (hasCustomCrop(item.crop)) {
    const b = document.createElement('span');
    b.className = 'tag-badge';
    b.textContent = 'Cropped';
    container.appendChild(b);
  }
  if (item.clarity) {
    const b = document.createElement('span');
    b.className = 'tag-badge';
    b.textContent = 'Clarity';
    container.appendChild(b);
  }
  if (item.masks && item.masks.length > 0) {
    const b = document.createElement('span');
    b.className = 'tag-badge mask';
    b.textContent = `Masked ×${item.masks.length}`;
    container.appendChild(b);
  }
  if (includeGrayTone && item.highContrastBW) {
    const b = document.createElement('span');
    b.className = 'tag-badge bw';
    b.textContent = 'B&W';
    container.appendChild(b);
  }
}

function generateSlotThumb(item) {
  const edited = renderEditedCanvas(item, { maxLongestEdge: 420 });
  const dataUrl = edited.toDataURL('image/jpeg', 0.85);
  releaseCanvas(edited);
  item.thumbUrl = dataUrl;
}

function generateDmsGrayThumb(item) {
  const edited = renderEditedCanvas(item, { maxLongestEdge: 480 });
  const gray = canvasToGrayscale8Bit(edited, {
    highContrastBW: Boolean(item.highContrastBW),
    enhanceGray: !item.highContrastBW
  });
  const dataUrl = grayscaleToPreviewDataUrl(gray, edited.width, edited.height, 360);
  releaseCanvas(edited);
  item.thumbUrl = dataUrl;
}

function syncCustIdUi() {
  const valid = appState.custId.length > 0;
  els.custIdInput.classList.toggle('invalid', !valid);
  els.custIdError.hidden = valid;
  els.btnClearCustId.hidden = !valid;

  const prefix = valid ? appState.custId : '<CUST_ID>';
  els.ckycFilenameLabel.textContent = `${prefix}_CKYC.jpg`;
  els.dmsFilenameLabel.textContent = `${prefix}_DMS.tif`;

  syncActionButtons();
}

function syncActionButtons() {
  const hasCust = appState.custId.length > 0;
  const ckycReady = Boolean(appState.ckycResult && appState.ckycResult.blob);
  const dmsReady = Boolean(appState.dmsResult && appState.dmsResult.blob);

  els.ckycSaveBtn.disabled = !(hasCust && ckycReady);
  els.ckycShareBtn.disabled = !(hasCust && ckycReady);
  els.ckycShareBtn.hidden = !canShareFiles('image/jpeg');

  els.dmsSaveBtn.disabled = !(hasCust && dmsReady);
  els.dmsShareBtn.disabled = !(hasCust && dmsReady);
  els.dmsShareBtn.hidden = !canShareFiles('image/tiff');
}

function switchMode(mode) {
  appState.activeMode = mode;
  const isCkyc = mode === 'ckyc';
  els.tabCkyc.classList.toggle('active', isCkyc);
  els.tabCkyc.setAttribute('aria-selected', String(isCkyc));
  els.tabDms.classList.toggle('active', !isCkyc);
  els.tabDms.setAttribute('aria-selected', String(!isCkyc));
  els.panelCkyc.hidden = !isCkyc;
  els.panelDms.hidden = isCkyc;
}

function renderCkycSlotsUi() {
  appState.ckycSlots.forEach((item, idx) => {
    const slotUi = els.ckycSlots[idx];
    if (!item) {
      slotUi.empty.hidden = false;
      slotUi.previewWrap.hidden = true;
      slotUi.thumb.removeAttribute('src');
      slotUi.badges.innerHTML = '';
      slotUi.edit.hidden = true;
      slotUi.clear.hidden = true;
      return;
    }
    slotUi.empty.hidden = true;
    slotUi.previewWrap.hidden = false;
    slotUi.thumb.src = item.thumbUrl || '';
    slotUi.edit.hidden = false;
    slotUi.clear.hidden = false;
    renderEditBadges(slotUi.badges, item, false);
  });
}

let ckycBuildTicket = 0;
async function rebuildCkycOutput() {
  const ticket = ++ckycBuildTicket;
  appState.ckycSavedUri = null;

  if (appState.ckycPreviewUrl) {
    URL.revokeObjectURL(appState.ckycPreviewUrl);
    appState.ckycPreviewUrl = null;
  }

  const [item1, item2] = appState.ckycSlots;
  if (!item1 || !item2) {
    appState.ckycResult = null;
    els.ckycOutputEmpty.hidden = false;
    els.ckycOutputBody.hidden = true;
    els.ckycStatusBadge.className = 'status-pill neutral';
    els.ckycStatusBadge.textContent =
      item1 || item2 ? 'Capture 2nd image to merge' : 'Waiting for both images';
    syncActionButtons();
    return;
  }

  els.ckycStatusBadge.className = 'status-pill neutral';
  els.ckycStatusBadge.textContent = 'Compressing < 500 KB...';

  try {
    const res = await buildCkycMergedJpeg(item1, item2, appState.ckycLayout);
    if (ticket !== ckycBuildTicket) return;

    appState.ckycResult = res;
    appState.ckycPreviewUrl = URL.createObjectURL(res.blob);
    els.ckycMergedImg.src = appState.ckycPreviewUrl;
    els.ckycDimsVal.textContent = `${res.width} × ${res.height} px`;

    const kb = res.sizeBytes / 1000;
    const underCap = res.sizeBytes <= 500 * 1000;
    els.ckycSizeVal.textContent = `${(res.sizeBytes / 1024).toFixed(1)} KB (${kb.toFixed(0)} KB)`;
    els.ckycCompVal.textContent = `Q${res.quality}% • ${res.scalePercent}% scale`;

    els.ckycStatusBadge.className = `status-pill ${underCap ? 'good' : 'warn'}`;
    els.ckycStatusBadge.textContent = underCap ? 'Ready • < 500 KB' : 'Above 500 KB';

    els.ckycOutputEmpty.hidden = true;
    els.ckycOutputBody.hidden = false;
  } catch (err) {
    if (ticket !== ckycBuildTicket) return;
    els.ckycStatusBadge.className = 'status-pill warn';
    els.ckycStatusBadge.textContent = err.message || 'Merge failed';
  } finally {
    syncActionButtons();
  }
}

async function handleCkycCapture(slotIndex, sourceMode) {
  try {
    const blobs = await captureImageBlobs(sourceMode, { multiple: false });
    if (!blobs || blobs.length === 0) return;
    const decoded = await loadImageFromBlob(blobs[0]);
    const newItem = createItemFromDecoded(decoded);

    const openSlot = () => {
      editor.open(newItem, els.ckycSlots[slotIndex].title, {
        onApply: (editedItem) => {
          disposeItemMemory(appState.ckycSlots[slotIndex]);
          appState.ckycSlots[slotIndex] = editedItem;
          generateSlotThumb(editedItem);
          renderCkycSlotsUi();
          rebuildCkycOutput();
        },
        onCancel: () => {
          disposeItemMemory(newItem);
        }
      });
    };
    openSlot();
  } catch (err) {
    alert(`Capture failed: ${err.message || err}`);
  }
}

function renderDmsPagesList() {
  const pages = appState.dmsPages;
  const hasPages = pages.length > 0;
  els.dmsPagesEmpty.hidden = hasPages;
  els.dmsPagesList.hidden = !hasPages;
  els.dmsAllGrayBtn.hidden = !hasPages;
  els.dmsAllBwBtn.hidden = !hasPages;
  els.dmsPagesList.innerHTML = '';

  pages.forEach((page, idx) => {
    const card = document.createElement('article');
    card.className = 'dms-page-card';

    const top = document.createElement('div');
    top.className = 'dms-page-top';

    const numBadge = document.createElement('span');
    numBadge.className = 'page-num-badge';
    numBadge.textContent = `Page ${idx + 1}`;
    top.appendChild(numBadge);

    const badges = document.createElement('div');
    badges.className = 'mini-badges';
    renderEditBadges(badges, page, true);
    top.appendChild(badges);
    card.appendChild(top);

    const thumbBox = document.createElement('div');
    thumbBox.className = 'dms-thumb-box';
    const img = document.createElement('img');
    img.alt = `DMS Page ${idx + 1} grayscale preview`;
    img.src = page.thumbUrl || '';
    thumbBox.appendChild(img);
    card.appendChild(thumbBox);

    const toneBtn = document.createElement('button');
    toneBtn.type = 'button';
    toneBtn.className = `btn-tone-toggle ${page.highContrastBW ? 'bw-active' : ''}`;
    toneBtn.textContent = page.highContrastBW ? 'Mode: High-Contrast B&W' : 'Mode: 8-Bit Grayscale';
    toneBtn.addEventListener('click', () => {
      page.highContrastBW = !page.highContrastBW;
      generateDmsGrayThumb(page);
      renderDmsPagesList();
      rebuildDmsOutput();
    });
    card.appendChild(toneBtn);

    const controls = document.createElement('div');
    controls.className = 'dms-page-controls';

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'btn-xs';
    btnUp.textContent = '↑ Up';
    btnUp.disabled = idx === 0;
    btnUp.addEventListener('click', () => {
      [pages[idx - 1], pages[idx]] = [pages[idx], pages[idx - 1]];
      renderDmsPagesList();
      rebuildDmsOutput();
    });

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'btn-xs';
    btnDown.textContent = '↓ Dn';
    btnDown.disabled = idx === pages.length - 1;
    btnDown.addEventListener('click', () => {
      [pages[idx], pages[idx + 1]] = [pages[idx + 1], pages[idx]];
      renderDmsPagesList();
      rebuildDmsOutput();
    });

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'btn-xs';
    btnEdit.textContent = 'Edit';
    btnEdit.addEventListener('click', () => {
      editor.open(page, `Edit Page ${idx + 1}`, {
        onApply: () => {
          generateDmsGrayThumb(page);
          renderDmsPagesList();
          rebuildDmsOutput();
        }
      });
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn-xs danger';
    btnDel.textContent = 'Del';
    btnDel.addEventListener('click', () => {
      const [removed] = pages.splice(idx, 1);
      disposeItemMemory(removed);
      renderDmsPagesList();
      rebuildDmsOutput();
    });

    controls.append(btnUp, btnDown, btnEdit, btnDel);
    card.appendChild(controls);
    els.dmsPagesList.appendChild(card);
  });
}

let dmsBuildTicket = 0;
async function rebuildDmsOutput() {
  const ticket = ++dmsBuildTicket;
  appState.dmsSavedUri = null;
  els.dmsNoticeBanner.hidden = true;
  els.dmsNoticeBanner.textContent = '';

  if (appState.dmsPages.length === 0) {
    appState.dmsResult = null;
    appState.dmsVerifiedIfds = [];
    els.dmsOutputEmpty.hidden = false;
    els.dmsOutputBody.hidden = true;
    els.dmsStatusBadge.className = 'status-pill neutral';
    els.dmsStatusBadge.textContent = 'No pages yet';
    syncActionButtons();
    return;
  }

  els.dmsStatusBadge.className = 'status-pill neutral';
  els.dmsStatusBadge.textContent = `Encoding ${appState.dmsPages.length} page(s)...`;

  // Yield briefly so UI renders status before CPU compression
  await new Promise((r) => setTimeout(r, 15));
  if (ticket !== dmsBuildTicket) return;

  try {
    const res = await buildDmsMultiPageTiff(appState.dmsPages, {
      codec: appState.dmsCodec
    });
    if (ticket !== dmsBuildTicket) return;

    const ab = res.tiffBytes.buffer.slice(
      res.tiffBytes.byteOffset,
      res.tiffBytes.byteOffset + res.tiffBytes.byteLength
    );
    const verifiedIfds = verifyAndDecodeTiffWithUtif(ab);

    appState.dmsResult = res;
    appState.dmsVerifiedIfds = verifiedIfds;

    els.dmsPagesVal.textContent = `${res.pageCount} Page${res.pageCount > 1 ? 's' : ''} (${verifiedIfds.length} IFDs)`;
    els.dmsDpiVal.textContent = res.downscaledTo150Dpi ? '150 DPI (Auto-Scaled)' : '200 DPI (A4 Std)';
    els.dmsSizeVal.textContent = formatBytes(res.sizeBytes);
    els.dmsFormatVal.textContent = `8-bit Grayscale • ${res.codec.toUpperCase()}`;

    if (res.downscaledTo150Dpi) {
      els.dmsNoticeBanner.hidden = false;
      els.dmsNoticeBanner.textContent = res.exceedsCap
        ? '200 DPI output exceeded 4.8 MB, so pages were automatically re-encoded at 150 DPI (1754px max). File still exceeds 4.8 MB — switch TIFF Compression to Deflate or enable High-Contrast B&W on text pages.'
        : '200 DPI output exceeded 4.8 MB and was automatically re-encoded at 150 DPI (1754px max edge) to stay safely within bank DMS limits.';
    }

    els.dmsStatusBadge.className = `status-pill ${res.exceedsCap ? 'warn' : 'good'}`;
    els.dmsStatusBadge.textContent = res.exceedsCap
      ? `Warning • > 4.8 MB`
      : `Ready • ${verifiedIfds.length} IFD${verifiedIfds.length > 1 ? 's' : ''}`;

    els.dmsIfdList.innerHTML = '';
    for (const ifd of verifiedIfds) {
      const chip = document.createElement('span');
      chip.className = 'ifd-chip';
      chip.textContent = `IFD #${ifd.pageNumber}: ${ifd.width}×${ifd.height} • ${ifd.bitsPerSample}-bit • ${ifd.dpi} DPI`;
      els.dmsIfdList.appendChild(chip);
    }

    els.dmsOutputEmpty.hidden = true;
    els.dmsOutputBody.hidden = false;
  } catch (err) {
    if (ticket !== dmsBuildTicket) return;
    els.dmsStatusBadge.className = 'status-pill warn';
    els.dmsStatusBadge.textContent = err.message || 'TIFF encoding error';
  } finally {
    syncActionButtons();
  }
}

async function handleDmsAdd(sourceMode) {
  try {
    const blobs = await captureImageBlobs(sourceMode, { multiple: sourceMode === 'gallery' });
    if (!blobs || blobs.length === 0) return;

    if (blobs.length === 1) {
      const decoded = await loadImageFromBlob(blobs[0]);
      const newPage = createItemFromDecoded(decoded);
      const pageNum = appState.dmsPages.length + 1;
      editor.open(newPage, `Edit Page ${pageNum}`, {
        onApply: (edited) => {
          generateDmsGrayThumb(edited);
          appState.dmsPages.push(edited);
          renderDmsPagesList();
          rebuildDmsOutput();
        },
        onCancel: () => {
          disposeItemMemory(newPage);
        }
      });
      return;
    }

    for (const blob of blobs) {
      const decoded = await loadImageFromBlob(blob);
      const newPage = createItemFromDecoded(decoded);
      generateDmsGrayThumb(newPage);
      appState.dmsPages.push(newPage);
    }
    renderDmsPagesList();
    rebuildDmsOutput();
  } catch (err) {
    alert(`Could not add page: ${err.message || err}`);
  }
}

function showSaveToast(savedInfo) {
  els.toastTitle.textContent = `Saved ${savedInfo.filename}`;
  els.toastMsg.textContent = isNativePlatform()
    ? `Location: ${savedInfo.locationText}`
    : `Downloaded as ${savedInfo.locationText}. Clear memory before scanning next customer?`;
  els.saveToast.hidden = false;
}

function hideSaveToast() {
  els.saveToast.hidden = true;
}

function resetAllCustomerData({ clearCustId = true } = {}) {
  hideSaveToast();

  if (clearCustId) {
    appState.custId = '';
    els.custIdInput.value = '';
  }

  // Wipe CKYC canvases & blobs
  appState.ckycSlots.forEach((item, i) => {
    disposeItemMemory(item);
    appState.ckycSlots[i] = null;
  });
  if (appState.ckycPreviewUrl) {
    URL.revokeObjectURL(appState.ckycPreviewUrl);
    appState.ckycPreviewUrl = null;
  }
  appState.ckycResult = null;
  appState.ckycSavedUri = null;
  els.ckycMergedImg.removeAttribute('src');

  // Wipe DMS canvases & blobs
  appState.dmsPages.forEach((p) => disposeItemMemory(p));
  appState.dmsPages = [];
  appState.dmsResult = null;
  appState.dmsVerifiedIfds = [];
  appState.dmsSavedUri = null;

  syncCustIdUi();
  renderCkycSlotsUi();
  rebuildCkycOutput();
  renderDmsPagesList();
  rebuildDmsOutput();
}

function wireEvents() {
  els.platformBadge.textContent = isNativePlatform() ? 'Android APK' : 'Web PWA';

  els.custIdInput.addEventListener('input', () => {
    const cleaned = els.custIdInput.value.replace(/[^a-zA-Z0-9]/g, '');
    if (cleaned !== els.custIdInput.value) {
      els.custIdInput.value = cleaned;
    }
    appState.custId = cleaned;
    syncCustIdUi();
  });

  els.btnClearCustId.addEventListener('click', () => {
    appState.custId = '';
    els.custIdInput.value = '';
    syncCustIdUi();
    els.custIdInput.focus();
  });

  els.tabCkyc.addEventListener('click', () => switchMode('ckyc'));
  els.tabDms.addEventListener('click', () => switchMode('dms'));

  // CKYC Layout Toggle
  const setLayout = (layout) => {
    appState.ckycLayout = layout;
    els.layoutVertical.classList.toggle('active', layout === 'vertical');
    els.layoutHorizontal.classList.toggle('active', layout === 'horizontal');
    rebuildCkycOutput();
  };
  els.layoutVertical.addEventListener('click', () => setLayout('vertical'));
  els.layoutHorizontal.addEventListener('click', () => setLayout('horizontal'));

  // CKYC Slot Controls
  els.ckycSlots.forEach((slotUi, idx) => {
    slotUi.cam.addEventListener('click', () => handleCkycCapture(idx, 'camera'));
    slotUi.gal.addEventListener('click', () => handleCkycCapture(idx, 'gallery'));
    slotUi.edit.addEventListener('click', () => {
      const item = appState.ckycSlots[idx];
      if (!item) return;
      editor.open(item, slotUi.title, {
        onApply: () => {
          generateSlotThumb(item);
          renderCkycSlotsUi();
          rebuildCkycOutput();
        }
      });
    });
    slotUi.clear.addEventListener('click', () => {
      disposeItemMemory(appState.ckycSlots[idx]);
      appState.ckycSlots[idx] = null;
      renderCkycSlotsUi();
      rebuildCkycOutput();
    });
  });

  // CKYC Export Actions
  els.ckycSaveBtn.addEventListener('click', async () => {
    if (!appState.custId || !appState.ckycResult?.blob) return;
    try {
      els.ckycSaveBtn.disabled = true;
      const filename = `${appState.custId}_CKYC.jpg`;
      const saved = await saveBlobFile(appState.ckycResult.blob, filename);
      appState.ckycSavedUri = saved.nativeUri;
      showSaveToast(saved);
    } catch (err) {
      alert(`Save failed: ${err.message || err}`);
    } finally {
      syncActionButtons();
    }
  });

  els.ckycShareBtn.addEventListener('click', async () => {
    if (!appState.custId || !appState.ckycResult?.blob) return;
    try {
      const filename = `${appState.custId}_CKYC.jpg`;
      await shareBlobFile(
        appState.ckycResult.blob,
        filename,
        'image/jpeg',
        appState.ckycSavedUri
      );
    } catch (err) {
      if (String(err?.name || '') !== 'AbortError') {
        alert(`Share failed: ${err.message || err}`);
      }
    }
  });

  els.ckycResetBtn.addEventListener('click', () => {
    resetAllCustomerData({ clearCustId: true });
    els.custIdInput.focus();
  });

  // DMS Controls
  els.dmsAddCam.addEventListener('click', () => handleDmsAdd('camera'));
  els.dmsAddGal.addEventListener('click', () => handleDmsAdd('gallery'));

  els.dmsCodecSelect.addEventListener('change', () => {
    appState.dmsCodec = els.dmsCodecSelect.value;
    rebuildDmsOutput();
  });

  els.dmsAllGrayBtn.addEventListener('click', () => {
    appState.dmsPages.forEach((p) => {
      if (p.highContrastBW) {
        p.highContrastBW = false;
        generateDmsGrayThumb(p);
      }
    });
    renderDmsPagesList();
    rebuildDmsOutput();
  });

  els.dmsAllBwBtn.addEventListener('click', () => {
    appState.dmsPages.forEach((p) => {
      if (!p.highContrastBW) {
        p.highContrastBW = true;
        generateDmsGrayThumb(p);
      }
    });
    renderDmsPagesList();
    rebuildDmsOutput();
  });

  // DMS Export Actions
  els.dmsSaveBtn.addEventListener('click', async () => {
    if (!appState.custId || !appState.dmsResult?.blob) return;
    try {
      els.dmsSaveBtn.disabled = true;
      const filename = `${appState.custId}_DMS.tif`;
      const saved = await saveBlobFile(appState.dmsResult.blob, filename);
      appState.dmsSavedUri = saved.nativeUri;
      showSaveToast(saved);
    } catch (err) {
      alert(`Save failed: ${err.message || err}`);
    } finally {
      syncActionButtons();
    }
  });

  els.dmsShareBtn.addEventListener('click', async () => {
    if (!appState.custId || !appState.dmsResult?.blob) return;
    try {
      const filename = `${appState.custId}_DMS.tif`;
      await shareBlobFile(
        appState.dmsResult.blob,
        filename,
        'image/tiff',
        appState.dmsSavedUri
      );
    } catch (err) {
      if (String(err?.name || '') !== 'AbortError') {
        alert(`Share failed: ${err.message || err}`);
      }
    }
  });

  els.dmsResetBtn.addEventListener('click', () => {
    resetAllCustomerData({ clearCustId: true });
    els.custIdInput.focus();
  });

  // Toast Memory Hygiene
  els.toastNextCustomer.addEventListener('click', () => {
    resetAllCustomerData({ clearCustId: true });
    els.custIdInput.focus();
  });

  els.toastDismiss.addEventListener('click', hideSaveToast);
}

// Register relative-path Service Worker for offline PWA (Web only)
if ('serviceWorker' in navigator && !isNativePlatform()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Ignore SW registration failures on non-HTTPS local test environments
    });
  });
}

wireEvents();
syncCustIdUi();
renderCkycSlotsUi();
renderDmsPagesList();
