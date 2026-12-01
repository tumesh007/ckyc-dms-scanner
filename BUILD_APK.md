# Building the CKYC & DMS Scanner Android APK & Offline PWA

This project builds from a single Vite + Vanilla JavaScript codebase into:
1. **Offline Android APK** (`com.local.ckycdms` / `CKYC & DMS Scanner`) via Capacitor 6
2. **Offline Web App / PWA** (`dist/`) with relative `./` paths for GitHub Pages and local hosting

All image processing (rotation, crop, document clarity, Aadhaar masking, `< 490 KB` binary-search JPEG compression, and multi-page 8-bit grayscale TIFF encoding via UTIF + LZW/Deflate/PackBits) runs 100% locally on-device.

---

## Prerequisites

- **Node.js** 20+ (tested on Node v24.19.0) & **npm**
- **Java JDK** 17 or 21 (Gradle wrapper configured with Gradle 8.7 for JDK 17/21 compatibility)
- **Android SDK** (`ANDROID_HOME` configured with Platform 34 & Build-Tools 34.0.0+)

Check prerequisites:
```bash
node -v
java -version
echo "$ANDROID_HOME"
```

If `android/local.properties` does not exist, Gradle uses `ANDROID_HOME`, or you can set it explicitly:
```bash
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
```

---

## 1. Install Dependencies & Build Web/PWA Bundle

```bash
npm install
npm run build
```

This writes the production bundle (including `manifest.json`, icons, and precached `sw.js`) to `dist/`.

Preview locally:
```bash
npm run preview
```

---

## 2. Sync Web Assets & Plugins to Capacitor Android

Run whenever `index.html`, `src/`, or `public/` changes:

```bash
npx cap sync android
# or:
npm run cap:sync
```

---

## 3. Compile Debug APK (`./gradlew assembleDebug`)

```bash
cd android
./gradlew assembleDebug
```

Generated Debug APK location:
```text
android/app/build/outputs/apk/debug/app-debug.apk
```

Install onto a USB-connected Android device via ADB:
```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 4. Compile Signed Release APK (`./gradlew assembleRelease`)

### Step A: Generate signing keystore (one-time)
```bash
keytool -genkeypair -v \
  -keystore ckyc-dms-release.keystore \
  -alias ckyc-dms-key \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

### Step B: Build unsigned release APK
```bash
cd android
./gradlew assembleRelease
```

### Step C: Align & sign release APK
```bash
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"

"$BUILD_TOOLS/zipalign" -v -p 4 \
  android/app/build/outputs/apk/release/app-release-unsigned.apk \
  android/app/build/outputs/apk/release/app-release-aligned.apk

"$BUILD_TOOLS/apksigner" sign \
  --ks ckyc-dms-release.keystore \
  --ks-key-alias ckyc-dms-key \
  --out android/app/build/outputs/apk/release/CKYC-DMS-Scanner-release.apk \
  android/app/build/outputs/apk/release/app-release-aligned.apk
```

---

## Configured Android Permissions (`AndroidManifest.xml`)

- `android.permission.CAMERA` — 1-tap camera capture (`@capacitor/camera`)
- `android.permission.READ_MEDIA_IMAGES` & `android.permission.READ_MEDIA_VISUAL_USER_SELECTED` — Android 13–15 scoped photo picker permissions
- `android.permission.READ_EXTERNAL_STORAGE` (`maxSdkVersion="32"`) & `android.permission.WRITE_EXTERNAL_STORAGE` (`maxSdkVersion="29"`) + `requestLegacyExternalStorage="true"` — legacy Android compatibility for `Documents/CKYC/`
- `FileProvider` (`@xml/file_paths`) — native sharing via `@capacitor/share`
