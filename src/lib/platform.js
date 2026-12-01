import { Capacitor } from '@capacitor/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export function isNativePlatform() {
  return Capacitor.isNativePlatform();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to encode file as base64.'));
        return;
      }
      resolve(dataUrl.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64, mimeType = 'image/jpeg') {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const binStr = atob(clean);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

async function photoToBlob(photo) {
  if (photo.webPath) {
    try {
      const res = await fetch(photo.webPath);
      if (res.ok) {
        return await res.blob();
      }
    } catch {
      // Fall back to Filesystem read below
    }
  }
  if (photo.path) {
    const read = await Filesystem.readFile({ path: photo.path });
    const mime = photo.format ? `image/${photo.format}` : 'image/jpeg';
    return base64ToBlob(String(read.data), mime);
  }
  throw new Error('Captured photo did not include a readable path.');
}

function pickWebFiles({ capture = false, multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (capture) {
      input.setAttribute('capture', 'environment');
    }
    if (multiple) {
      input.multiple = true;
    }
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';
    document.body.appendChild(input);

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('focus', onWindowFocus);
      setTimeout(() => {
        if (input.parentNode) input.parentNode.removeChild(input);
      }, 300);
    };

    const finish = (files) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(files);
    };

    const onWindowFocus = () => {
      // Allow change event to fire before resolving empty on cancel
      setTimeout(() => {
        if (!settled) {
          finish(Array.from(input.files || []));
        }
      }, 450);
    };

    input.addEventListener('change', () => {
      finish(Array.from(input.files || []));
    });

    input.addEventListener('cancel', () => {
      finish([]);
    });

    window.addEventListener('focus', onWindowFocus, { once: true });
    input.click();
  });
}

/**
 * Dual-platform photo capture / gallery pick.
 * Native APK uses @capacitor/camera (CameraResultType.Uri, correctOrientation: true).
 * Web falls back to <input type="file">.
 */
export async function captureImageBlobs(sourceMode, { multiple = false } = {}) {
  if (isNativePlatform()) {
    try {
      const photo = await Camera.getPhoto({
        source: sourceMode === 'camera' ? CameraSource.Camera : CameraSource.Photos,
        resultType: CameraResultType.Uri,
        correctOrientation: true,
        quality: 95
      });
      const blob = await photoToBlob(photo);
      return [blob];
    } catch (err) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('cancel') || msg.includes('user cancelled')) {
        return [];
      }
      throw err;
    }
  }

  const files = await pickWebFiles({
    capture: sourceMode === 'camera',
    multiple: sourceMode === 'gallery' && multiple
  });
  return files;
}

function splitFilename(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return { stem: filename, ext: '' };
  return {
    stem: filename.slice(0, dot),
    ext: filename.slice(dot)
  };
}

async function resolveNonCollidingNativePath(folder, desiredFilename) {
  const { stem, ext } = splitFilename(desiredFilename);
  let existingNames = new Set();

  try {
    await Filesystem.mkdir({
      path: folder,
      directory: Directory.Documents,
      recursive: true
    });
  } catch {
    // Folder may already exist
  }

  try {
    const dir = await Filesystem.readdir({
      path: folder,
      directory: Directory.Documents
    });
    for (const entry of dir.files || []) {
      const name = typeof entry === 'string' ? entry : entry.name;
      if (name) existingNames.add(name);
    }
  } catch {
    // Will probe via stat below
  }

  let candidate = desiredFilename;
  let counter = 2;
  while (true) {
    if (existingNames.size > 0) {
      if (!existingNames.has(candidate)) {
        return candidate;
      }
    } else {
      try {
        await Filesystem.stat({
          path: `${folder}/${candidate}`,
          directory: Directory.Documents
        });
        // Exists -> increment
      } catch {
        return candidate;
      }
    }
    candidate = `${stem}_${counter}${ext}`;
    counter++;
  }
}

/**
 * Dual-platform file save.
 * Native APK writes to Directory.Documents/CKYC/ with _2, _3 duplicate avoidance.
 * Web triggers standard browser download from Blob.
 */
export async function saveBlobFile(blob, desiredFilename) {
  if (isNativePlatform()) {
    const folder = 'CKYC';
    const finalName = await resolveNonCollidingNativePath(folder, desiredFilename);
    const fullPath = `${folder}/${finalName}`;
    const base64Data = await blobToBase64(blob);

    const writeResult = await Filesystem.writeFile({
      path: fullPath,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true
    });

    let uri = writeResult.uri || null;
    if (!uri) {
      try {
        const uriRes = await Filesystem.getUri({
          path: fullPath,
          directory: Directory.Documents
        });
        uri = uriRes.uri;
      } catch {
        uri = null;
      }
    }

    return {
      filename: finalName,
      locationText: `Documents/${fullPath}`,
      nativeUri: uri
    };
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = desiredFilename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);

  return {
    filename: desiredFilename,
    locationText: desiredFilename,
    nativeUri: null
  };
}

/**
 * Checks whether native or browser file sharing is available.
 * Desktop browsers without Web Share file support hide the Share button cleanly.
 */
export function canShareFiles(mimeType = 'image/jpeg') {
  if (isNativePlatform()) return true;
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File([new Uint8Array([1])], `probe.${mimeType === 'image/tiff' ? 'tif' : 'jpg'}`, {
      type: mimeType
    });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Dual-platform file share.
 * Native APK uses @capacitor/share with a local file:// URI.
 * Web uses navigator.share({ files }).
 */
export async function shareBlobFile(blob, filename, mimeType, existingNativeUri = null) {
  if (isNativePlatform()) {
    let fileUri = existingNativeUri;
    if (!fileUri) {
      const base64Data = await blobToBase64(blob);
      const cachePath = `share/${filename}`;
      const res = await Filesystem.writeFile({
        path: cachePath,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true
      });
      fileUri = res.uri;
    }

    await Share.share({
      title: filename,
      text: `Sharing ${filename}`,
      files: [fileUri],
      dialogTitle: `Share ${filename}`
    });
    return;
  }

  const file = new File([blob], filename, { type: mimeType });
  if (!navigator.canShare || !navigator.canShare({ files: [file] })) {
    throw new Error('File sharing is not supported by this browser.');
  }
  await navigator.share({
    title: filename,
    files: [file]
  });
}
