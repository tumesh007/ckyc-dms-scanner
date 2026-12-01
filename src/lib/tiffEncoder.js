import UTIF from 'utif';
import pako from 'pako';
import {
  renderEditedCanvas,
  canvasToGrayscale8Bit,
  releaseCanvas
} from './imageProcessor.js';

export const DPI_200_MAX_EDGE = 2339;
export const DPI_150_MAX_EDGE = 1754;
export const MAX_DMS_TIFF_BYTES = 4.8 * 1000 * 1000; // 4.8 MB safe cap

export const TIFF_COMPRESSION = {
  lzw: 5,
  deflate: 8,
  packbits: 32773
};

// Register extra TIFF tags with UTIF if inspecting via UTIF
UTIF.ttypes[254] = 4; // NewSubfileType (LONG)

/**
 * Pure-JS TIFF 6.0 LZW compressor (MSB-first, variable 9..12-bit codes,
 * early-change=1 compatible with libtiff, UTIF, Pillow, and legacy DMS viewers).
 */
export function compressLZW(input) {
  const CLEAR = 256;
  const EOI = 257;
  const out = [];
  let bitBuf = 0;
  let bitLen = 0;

  function writeBits(code, width) {
    bitBuf = (bitBuf << width) | code;
    bitLen += width;
    while (bitLen >= 8) {
      bitLen -= 8;
      out.push((bitBuf >>> bitLen) & 0xff);
      bitBuf &= (1 << bitLen) - 1;
    }
  }

  const TABLE_SIZE = 16384;
  const keys = new Int32Array(TABLE_SIZE);
  const vals = new Int16Array(TABLE_SIZE);
  let nextCode = 258;
  let codeBits = 9;

  function resetTable() {
    keys.fill(-1);
    nextCode = 258;
    codeBits = 9;
  }

  writeBits(CLEAR, 9);
  resetTable();

  if (input.length === 0) {
    writeBits(EOI, 9);
    if (bitLen > 0) out.push((bitBuf << (8 - bitLen)) & 0xff);
    return new Uint8Array(out);
  }

  let prefix = input[0];
  for (let i = 1; i < input.length; i++) {
    const ch = input[i];
    const key = (prefix << 8) | ch;
    let idx = ((prefix << 4) ^ ch) & (TABLE_SIZE - 1);
    let found = -1;
    while (keys[idx] !== -1) {
      if (keys[idx] === key) {
        found = vals[idx];
        break;
      }
      idx = (idx + 1) & (TABLE_SIZE - 1);
    }

    if (found !== -1) {
      prefix = found;
    } else {
      writeBits(prefix, codeBits);
      if (nextCode < 4094) {
        keys[idx] = key;
        vals[idx] = nextCode++;
        if (nextCode === 512) codeBits = 10;
        else if (nextCode === 1024) codeBits = 11;
        else if (nextCode === 2048) codeBits = 12;
      } else {
        writeBits(CLEAR, codeBits);
        resetTable();
      }
      prefix = ch;
    }
  }

  writeBits(prefix, codeBits);
  writeBits(EOI, codeBits);
  if (bitLen > 0) out.push((bitBuf << (8 - bitLen)) & 0xff);
  return new Uint8Array(out);
}

/**
 * Pure-JS TIFF 6.0 PackBits RLE compressor (Compression = 32773).
 */
export function compressPackBits(input) {
  const out = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    // Check for run of >= 3 identical bytes
    let run = 1;
    while (i + run < len && run < 128 && input[i + run] === input[i]) {
      run++;
    }
    if (run >= 3) {
      out.push((257 - run) & 0xff);
      out.push(input[i]);
      i += run;
    } else {
      // Literal run up to 128 bytes
      const start = i;
      let lit = 0;
      while (i < len && lit < 128) {
        if (
          i + 2 < len &&
          input[i] === input[i + 1] &&
          input[i] === input[i + 2]
        ) {
          break;
        }
        i++;
        lit++;
      }
      if (lit === 0) {
        lit = 1;
        i++;
      }
      out.push(lit - 1);
      for (let k = 0; k < lit; k++) {
        out.push(input[start + k]);
      }
    }
  }

  return new Uint8Array(out);
}

function compressStrip(stripBytes, codec) {
  if (codec === 'deflate') {
    return pako.deflate(stripBytes, { level: 6 });
  }
  if (codec === 'packbits') {
    return compressPackBits(stripBytes);
  }
  return compressLZW(stripBytes);
}

/**
 * Assembles a standard Big-Endian Multi-Page 8-bit Grayscale TIFF binary buffer.
 * Each page is written as its own separate IFD with sorted tags and strip payloads.
 */
export function assembleMultiPageGrayscaleTiff(pages, { dpi = 200, codec = 'lzw' } = {}) {
  const compressionTag = TIFF_COMPRESSION[codec] || TIFF_COMPRESSION.lzw;
  const rowsPerStrip = 32;
  const softwareStr = 'CKYC & DMS Scanner\0';

  const preparedPages = pages.map((page) => {
    const { width, height, gray } = page;
    const compressedStrips = [];
    const stripByteCounts = [];
    for (let y = 0; y < height; y += rowsPerStrip) {
      const stripRows = Math.min(rowsPerStrip, height - y);
      const start = y * width;
      const end = start + stripRows * width;
      const comp = compressStrip(gray.subarray(start, end), codec);
      compressedStrips.push(comp);
      stripByteCounts.push(comp.length);
    }
    return {
      width,
      height,
      compressedStrips,
      stripByteCounts
    };
  });

  // Calculate exact buffer layout
  let offset = 8; // 8-byte TIFF header ("MM", 42, firstIFDOffset)
  const pageLayouts = [];

  for (const page of preparedPages) {
    // 15 sorted IFD entries per page
    const numTags = 15;
    const ifdStart = offset;
    const ifdSize = 2 + numTags * 12 + 4;
    let extraStart = ifdStart + ifdSize;

    const stripCount = page.compressedStrips.length;
    // Extra out-of-line data:
    // - StripOffsets (LONG[]) if stripCount > 1
    // - StripByteCounts (LONG[]) if stripCount > 1
    // - XResolution (RATIONAL = 8 bytes)
    // - YResolution (RATIONAL = 8 bytes)
    // - Software (ASCII padded to even)
    const stripOffsetsOffset = stripCount > 1 ? extraStart : 0;
    if (stripCount > 1) extraStart += stripCount * 4;

    const stripByteCountsOffset = stripCount > 1 ? extraStart : 0;
    if (stripCount > 1) extraStart += stripCount * 4;

    const xResOffset = extraStart;
    extraStart += 8;
    const yResOffset = extraStart;
    extraStart += 8;
    const softwareOffset = extraStart;
    const softwarePaddedLen = softwareStr.length + (softwareStr.length & 1);
    extraStart += softwarePaddedLen;

    // Align strip payloads on 2-byte boundary
    if (extraStart & 1) extraStart++;

    const stripOffsets = [];
    let stripCursor = extraStart;
    for (let s = 0; s < stripCount; s++) {
      stripOffsets.push(stripCursor);
      const len = page.stripByteCounts[s];
      stripCursor += len + (len & 1); // word-align each strip start
    }

    pageLayouts.push({
      ifdStart,
      numTags,
      stripOffsetsOffset,
      stripByteCountsOffset,
      xResOffset,
      yResOffset,
      softwareOffset,
      stripOffsets,
      nextIfdStart: stripCursor
    });

    offset = stripCursor;
  }

  const totalSize = offset;
  const buf = new Uint8Array(totalSize);
  const view = new DataView(buf.buffer);

  // TIFF Header: Big-Endian "MM", magic 42, first IFD at byte 8
  buf[0] = 0x4d;
  buf[1] = 0x4d;
  view.setUint16(2, 42, false);
  view.setUint32(4, pageLayouts.length > 0 ? pageLayouts[0].ifdStart : 0, false);

  for (let pi = 0; pi < preparedPages.length; pi++) {
    const page = preparedPages[pi];
    const layout = pageLayouts[pi];
    const isLast = pi === preparedPages.length - 1;
    const nextIfdOffset = isLast ? 0 : pageLayouts[pi + 1].ifdStart;

    let p = layout.ifdStart;
    view.setUint16(p, layout.numTags, false);
    p += 2;

    const writeTag = (tag, type, count, valueOrOffset, inlineShort = false) => {
      view.setUint16(p, tag, false);
      view.setUint16(p + 2, type, false);
      view.setUint32(p + 4, count, false);
      if (inlineShort) {
        view.setUint16(p + 8, valueOrOffset, false);
        view.setUint16(p + 10, 0, false);
      } else {
        view.setUint32(p + 8, valueOrOffset, false);
      }
      p += 12;
    };

    const stripCount = page.compressedStrips.length;

    // Tags MUST remain in strictly ascending numeric ID order per TIFF 6.0 spec:
    // 254 NewSubfileType (LONG)
    writeTag(254, 4, 1, 0);
    // 256 ImageWidth (LONG)
    writeTag(256, 4, 1, page.width);
    // 257 ImageLength (LONG)
    writeTag(257, 4, 1, page.height);
    // 258 BitsPerSample (SHORT: 8)
    writeTag(258, 3, 1, 8, true);
    // 259 Compression (SHORT: 5=LZW, 8=Deflate, 32773=PackBits)
    writeTag(259, 3, 1, compressionTag, true);
    // 262 PhotometricInterpretation (SHORT: 1=BlackIsZero)
    writeTag(262, 3, 1, 1, true);
    // 273 StripOffsets (LONG[])
    writeTag(
      273,
      4,
      stripCount,
      stripCount === 1 ? layout.stripOffsets[0] : layout.stripOffsetsOffset
    );
    // 277 SamplesPerPixel (SHORT: 1)
    writeTag(277, 3, 1, 1, true);
    // 278 RowsPerStrip (LONG)
    writeTag(278, 4, 1, rowsPerStrip);
    // 279 StripByteCounts (LONG[])
    writeTag(
      279,
      4,
      stripCount,
      stripCount === 1 ? page.stripByteCounts[0] : layout.stripByteCountsOffset
    );
    // 282 XResolution (RATIONAL)
    writeTag(282, 5, 1, layout.xResOffset);
    // 283 YResolution (RATIONAL)
    writeTag(283, 5, 1, layout.yResOffset);
    // 284 PlanarConfiguration (SHORT: 1=Chunky)
    writeTag(284, 3, 1, 1, true);
    // 296 ResolutionUnit (SHORT: 2=Inch)
    writeTag(296, 3, 1, 2, true);
    // 305 Software (ASCII)
    writeTag(305, 2, softwareStr.length, layout.softwareOffset);

    // Next IFD offset
    view.setUint32(p, nextIfdOffset, false);

    // Write out-of-line tag values
    if (stripCount > 1) {
      for (let s = 0; s < stripCount; s++) {
        view.setUint32(layout.stripOffsetsOffset + s * 4, layout.stripOffsets[s], false);
        view.setUint32(layout.stripByteCountsOffset + s * 4, page.stripByteCounts[s], false);
      }
    }

    // XResolution & YResolution (dpi / 1)
    view.setUint32(layout.xResOffset, dpi, false);
    view.setUint32(layout.xResOffset + 4, 1, false);
    view.setUint32(layout.yResOffset, dpi, false);
    view.setUint32(layout.yResOffset + 4, 1, false);

    // Software ASCII string
    for (let c = 0; c < softwareStr.length; c++) {
      buf[layout.softwareOffset + c] = softwareStr.charCodeAt(c);
    }

    // Write compressed strip payloads
    for (let s = 0; s < stripCount; s++) {
      buf.set(page.compressedStrips[s], layout.stripOffsets[s]);
    }
  }

  return buf;
}

function encodePagesAtDpi(pageItems, dpi, maxEdge, codec) {
  const encodedPages = [];
  for (const item of pageItems) {
    const canvas = renderEditedCanvas(item, { maxLongestEdge: maxEdge });
    const gray = canvasToGrayscale8Bit(canvas, {
      highContrastBW: Boolean(item.highContrastBW),
      enhanceGray: !item.highContrastBW
    });
    encodedPages.push({
      width: canvas.width,
      height: canvas.height,
      gray
    });
    releaseCanvas(canvas);
  }
  const tiffBytes = assembleMultiPageGrayscaleTiff(encodedPages, { dpi, codec });
  return {
    tiffBytes,
    pageDims: encodedPages.map((p) => ({ width: p.width, height: p.height }))
  };
}

/**
 * Encodes 1..N edited pages as a true Multi-Page 8-bit Grayscale TIFF (.tif).
 * Defaults to 200 DPI (max edge 2339px). If output exceeds 4.8 MB, automatically
 * re-encodes at 150 DPI (max edge 1754px) to stay safely within DMS limits.
 */
export async function buildDmsMultiPageTiff(pageItems, { codec = 'lzw' } = {}) {
  if (!pageItems || pageItems.length === 0) {
    throw new Error('Add at least one document page to generate a TIFF.');
  }

  let dpi = 200;
  let downscaledTo150Dpi = false;
  let result = encodePagesAtDpi(pageItems, 200, DPI_200_MAX_EDGE, codec);

  if (result.tiffBytes.length > MAX_DMS_TIFF_BYTES) {
    dpi = 150;
    downscaledTo150Dpi = true;
    result = encodePagesAtDpi(pageItems, 150, DPI_150_MAX_EDGE, codec);
  }

  const blob = new Blob([result.tiffBytes], { type: 'image/tiff' });

  return {
    blob,
    tiffBytes: result.tiffBytes,
    sizeBytes: blob.size,
    pageCount: pageItems.length,
    dpi,
    codec,
    downscaledTo150Dpi,
    exceedsCap: blob.size > MAX_DMS_TIFF_BYTES,
    pageDims: result.pageDims
  };
}

/**
 * Decodes a generated Multi-Page TIFF using bundled UTIF.js so the user can
 * inspect actual IFD page counts, dimensions, and thumbnails directly from the .tif bytes.
 */
export function verifyAndDecodeTiffWithUtif(arrayBuffer) {
  const ifds = UTIF.decode(arrayBuffer);
  const pages = [];
  for (let i = 0; i < ifds.length; i++) {
    const ifd = ifds[i];
    UTIF.decodeImage(arrayBuffer, ifd, ifds);
    pages.push({
      pageNumber: i + 1,
      width: ifd.width,
      height: ifd.height,
      bitsPerSample: ifd.t258 ? ifd.t258[0] : 8,
      compression: ifd.t259 ? ifd.t259[0] : 1,
      dpi: ifd.t282 ? Math.round(ifd.t282[0]) : 200
    });
  }
  return pages;
}
