# CKYC & DMS Scanner

A **100% offline, zero-backend, dual-platform** document capture and formatting utility built with **Vite + Vanilla JavaScript** and **Capacitor 6** (Android APK + Offline Web PWA).

All image editing, merging, binary-search JPEG compression, and multi-page 8-bit grayscale TIFF encoding execute strictly on-device via HTML5 Canvas and client-side JavaScript.

## Features

- **Shared Top Bar**:
  - Mandatory alphanumeric **Customer ID / CIF** input (auto-trimmed, spaces stripped). Export/Save/Share stay disabled until entered. Customer ID is strictly used for output filenames and is **never** drawn onto any image or TIFF page.
  - Segmented Mode Switcher preserving Customer ID across tabs.
- **Shared Inline Image Editor**:
  - Rotate 90° Left / Right
  - Drag-to-Crop bounding box (8 handles + interior drag)
  - Document Clarity toggle (auto-contrast & local shadow reduction)
  - Aadhaar Masking tool (zoomed drag-to-draw solid `#000000` rectangles over the first 8 digits + Undo)
- **Mode 1: CKYC Portal (`<CUST_ID>_CKYC.jpg`)**:
  - Two-card capture (**Photo & Signature** + **ID Proof / OVD**) via native Camera/Gallery or Web file inputs.
  - Vertical stack (default) or Side-by-Side merge on a white canvas.
  - Automated binary-search JPEG compression (`0.92`–`0.40`, with 10% dimension step-down fallback) keeping output strictly under **490 KB** (hard ceiling 500 KB).
- **Mode 2: DMS Portal (`<CUST_ID>_DMS.tif`)**:
  - 1 to N page capture with reorder (`Move Up` / `Move Down`), Edit, Delete, and per-page **8-Bit Grayscale** / **High-Contrast B&W** toggle.
  - True Multi-Page TIFF (separate IFD per page) using pure-JS **LZW**, **Deflate**, or **PackBits** compression, verified via bundled `UTIF`.
  - A4-proportional **200 DPI** (`2339px` max edge) normalization with automatic **150 DPI** (`1754px` max edge) re-encoding if output exceeds **4.8 MB**.
- **Memory Hygiene**:
  - One-tap **Next Customer (Clear All)** prompt after save clears Customer ID and wipes all canvases, blobs, and object URLs from memory.

## Quick Commands

```bash
npm install
npm run build        # Build offline Web/PWA bundle to dist/
npx cap sync android # Sync dist/ and plugins to Capacitor Android
```

See [BUILD_APK.md](./BUILD_APK.md) for Android APK compilation steps (`./gradlew assembleDebug`).
