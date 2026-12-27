<p align="center">
  <img src="icons/icon-128.png" alt="Firelink Companion app icon" width="128" height="128" />
</p>

# Firelink Companion

> Browser integration for the Firelink desktop download manager.

[![Latest release](https://img.shields.io/github/v/release/nimbold/Firelink-Extension?style=flat-square)](https://github.com/nimbold/Firelink-Extension/releases/latest)
[![Firefox](https://img.shields.io/badge/Firefox-140%2B-FF7139?style=flat-square&logo=firefox-browser&logoColor=white)](#installation)
[![Chromium](https://img.shields.io/badge/Chromium-Manual%20install-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](#manual-chromium-installation)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?style=flat-square)](manifest.json)
[![License](https://img.shields.io/github/license/nimbold/Firelink-Extension?style=flat-square)](LICENSE)

## What it does

Firelink Companion connects your browser to the native [Firelink](https://github.com/nimbold/Firelink) app—capturing downloads, selected links, media streams, torrents, magnets, and `.nzb` files while showing live transfers in the popup.

Captured links open Firelink's Add window first (or start automatically when enabled in Firelink).

## Status

Firelink Companion `2.2.11` is paired with [Firelink `1.6.5`](https://github.com/nimbold/Firelink/releases/tag/v1.6.5).

Use the [latest Companion release](https://github.com/nimbold/Firelink-Extension/releases/latest) with the [latest Firelink release](https://github.com/nimbold/Firelink/releases/latest).

Store updates follow their own review schedule. Check the installed version in your browser’s extension manager.

## Installation

<p>
  <a href="https://microsoftedge.microsoft.com/addons/detail/firelink-companion/kflenjkpdoamjkalhfcllhflgahledbc"><img src="https://img.shields.io/badge/Install%20from-Microsoft%20Edge%20Add--ons-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white" alt="Install from Microsoft Edge Add-ons" height="24" /></a>&nbsp;&nbsp;
  <a href="https://addons.mozilla.org/en-US/firefox/addon/firelink-companion/"><img src="https://img.shields.io/badge/Install%20from-Firefox%20Add--ons-FF7139?style=for-the-badge&logo=firefox-browser&logoColor=white" alt="Install from Firefox Add-ons" height="24" /></a>&nbsp;&nbsp;
  <a href="https://github.com/nimbold/Firelink-Extension#manual-chromium-installation"><img src="https://img.shields.io/badge/Manual%20install-Chromium-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manual install for Chromium browsers" height="24" /></a>&nbsp;&nbsp;
  <a href="https://github.com/nimbold/Firelink-Extension#safari-installation-macos-preview"><img src="https://img.shields.io/badge/Preview%20install-Safari-006CFF?style=for-the-badge&logo=safari&logoColor=white" alt="Preview install for Safari" height="24" /></a>
</p>

- **Microsoft Edge:** Install Firelink Companion from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/firelink-companion/kflenjkpdoamjkalhfcllhflgahledbc).
- **Firefox 140+:** Install from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/firelink-companion/).
- **Other Chromium browsers:** Download `firelink-chromium.zip` from [the latest release](https://github.com/nimbold/Firelink-Extension/releases/latest).
  Follow the [manual installation guide](#manual-chromium-installation).
- **Safari (macOS preview):** Follow the [Safari installation guide](#safari-installation-macos-preview).

After installation:

1. Open Firelink.
2. Go to **Settings -> Integrations**.
3. Copy the pairing token.
4. Open the Firelink Companion popup.
5. Paste the token and save.

## Features

- ⬇️ **Download capture** — Send new browser downloads to Firelink automatically; the browser keeps the original file until Firelink confirms receipt.
- 🎯 **Capture & exclusion rules** — Include or exclude automatic captures by minimum file size, file extensions, or domains, with JSON export and import in Options.
- 📊 **Live transfers & quick controls** — View active downloads, live speed, and a toolbar count badge in the popup, with **Pause all**, **Resume all**, **Open app**, and speed limit toggles.
- 🎬 **Fetch media & stream picker** — Discover HLS, DASH, and Smooth Streaming manifests (including embedded iframes), pick detected streams from the popup, or send direct links.
- 🧲 **BitTorrent & Usenet handoff** — Send magnet links, `.torrent` files, browser-local torrents, and `.nzb` files while keeping pending captures paused until confirmed.
- 🔗 **Batch links** — Grab selected links from a page and optionally group them in a folder named after the page.
- ⌨️ **Keyboard shortcuts** — Press `Alt+Shift+M` to fetch media or `Alt+Shift+C` to toggle automatic capture (customizable in your browser's shortcut settings).
- 🔒 **Signed local pairing** — Signs requests with HMAC bound to your active desktop session before handing off a download.
- 🎨 **Themes & languages** — System, Light, Dark, Dracula, and Nord themes across 6 languages with RTL support for Hebrew and Persian.
- 🧩 **Manifest V3** — Supports Firefox, Edge, Chromium browsers, and a macOS Safari preview.

**Fetch media** sends the page right away and, where supported, watches that tab for up to eight seconds to find matching streams (including embedded frames). Direct media links go straight to Firelink.

## Handoff and privacy

- **Cookies & headers:** Ordinary captures may forward browser cookies when a signed-in session is required. Explicit media fetches never send a raw `Cookie` header—discovery forwards only `Accept`, `Accept-Language`, `Origin`, `User-Agent`, and a validated `Referer`. Firelink handles media authentication through its own configured cookie source.
- **Session-only stream list:** Detected streams shown in the popup (up to 12 per tab) stay in temporary browser memory, clear on tab navigation or close, and are never persisted to disk.
- **Safe handoffs:** Original browser downloads stay intact until Firelink confirms receipt. Torrent captures remain paused on ambiguous delivery to avoid duplicates, and all traffic stays strictly on `127.0.0.1`.
- **Protocol compatibility:** Companion `2.2.11` uses Firelink protocol v8 (with route-bound session signing) for live status, quick controls, and `.nzb` handoffs, while falling back cleanly for older paired desktop builds without risking duplicate deliveries.

### Browser permissions

- **Host access (`<all_urls>`):** Needed for automatic download capture and session cookies on authenticated ordinary downloads.
- **Browser APIs:** Uses `downloads`, `contextMenus`, `storage`, `alarms`, `scripting`, `notifications`, `cookies`, and non-blocking `webRequest`.
- **Scoped discovery:** The `webRequest` listener stays idle until you trigger a page-based **Fetch media** action, observing only the active tab for at most eight seconds. All handoff data stays on localhost.

### Media capability boundary

Firelink's bundled yt-dlp, FFmpeg, and QuickJS-ng engines handle media downloads, including subtitle and audio-track selection in Firelink `1.6.5+`.

Clear media and non-DRM encrypted HLS (such as AES-128) are supported when legitimately accessible; DRM/CDM, license-server, and protected-key workflows are intentionally unsupported.

For the Edge store listing, see the [privacy policy](PRIVACY.md) and the [submission kit](store/edge/listing.md).

## Manual Chromium installation

Chrome and other Chromium browsers use the load-unpacked package described below. Microsoft Edge users should install the extension from the [Edge Add-ons listing](https://microsoftedge.microsoft.com/addons/detail/firelink-companion/kflenjkpdoamjkalhfcllhflgahledbc) instead.

1. Download `firelink-chromium.zip` from the [latest release](https://github.com/nimbold/Firelink-Extension/releases/latest).
2. Extract the ZIP to a stable folder.
3. Open your browser's extension manager:

   | Browser | Extension manager |
   | --- | --- |
   | Chrome / Chromium | `chrome://extensions` |
   | Edge | `edge://extensions` |
   | Brave | `brave://extensions` |
   | Vivaldi | `vivaldi://extensions` |
   | Opera | `opera:extensions` |

4. Enable **Developer mode**.
5. Select **Load unpacked**.
6. Choose the extracted folder containing `manifest.json`.
7. Pair the extension from Firelink **Settings -> Integrations**.

Manual Chromium installs do not auto-update. Extract the new ZIP and click **Reload** after an update. Managed browsers may disable Developer mode.

## Temporary Firefox installation

Use this flow for local testing or add-on review:

1. Clone this repository.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Select **Load Temporary Add-on...** and choose `manifest.json`.
4. Pair the extension from Firelink **Settings -> Integrations**.

Temporary Firefox add-ons are removed when Firefox restarts.

## Development

```sh
npm test
npm run check
npm run build
```

The build writes load-unpacked packages to `dist/firefox/` and `dist/chromium/`.

## Safari installation (macOS preview)

1. Download `firelink-safari-preview.zip` from [the latest release](https://github.com/nimbold/Firelink-Extension/releases/latest) (keep it as a `.zip` file).
2. In Safari, open **Safari → Settings → Advanced** and turn on **Show features for web developers**.
3. From the top menu bar, click **Developer → Add Temporary Extension…**, pick `firelink-safari-preview.zip`, and approve it if macOS asks.
4. Make sure **Firelink Companion** is checked in **Safari → Settings → Extensions**.
5. Pair with Firelink: copy the pairing token from **Firelink → Settings → Integrations**, click the **Firelink Companion** icon in Safari's toolbar, paste the token, and click **Save**.

**How to use it in Safari:**
- **Download links or torrents:** Right-click any download link, `magnet:` link, or `.torrent` link → **Download with Firelink**.
- **Fetch media:** Click **Fetch media** in the toolbar popup, or right-click a page or video → **Fetch media with Firelink**.
- **Batch links:** Highlight links on a page, then right-click → **Download selected links with Firelink**.

<details>
<summary><strong>Safari preview notes &amp; persistent local build (Xcode)</strong></summary>

- **No automatic download capture:** Apple Safari does not support the `browser.downloads` API, so use the right-click menu or **Fetch media** button instead.
- **Temporary expiry:** Temporary Safari extensions unload when Safari quits or after 24 hours. Just load `firelink-safari-preview.zip` again via **Developer → Add Temporary Extension…**, or build a persistent local app with Xcode below.
- **No Safari cookie forwarding:** The preview uses minimal permissions without `<all_urls>` or `cookies`, so links that require Safari login cookies won't forward them.

**Build a persistent local Safari app (optional, requires Xcode):**

```sh
npm ci
node scripts/package-extension.js --safari-prototype
safari_project_dir=$(mktemp -d)
xcrun safari-web-extension-packager --macos-only --swift --no-open --no-prompt \
  --copy-resources --project-location "$safari_project_dir" \
  --app-name 'Firelink Safari Prototype' \
  --bundle-identifier com.firelink.companion.safari.Firelink-Safari-Prototype dist/safari
open "$safari_project_dir/Firelink Safari Prototype/Firelink Safari Prototype.xcodeproj"
```

Run the app from Xcode, enable the extension in Safari Settings, and pair it with Firelink. You can also build the temporary ZIP locally with `npm run build:safari` (outputs `dist/firelink-safari-preview.zip`).

</details>

Release packages are `firelink-firefox.zip`, `firelink-chromium.zip`, and `firelink-safari-preview.zip`. `firelink.zip` remains a Firefox-package compatibility alias.

## Credits

The extension uses standard [WebExtensions APIs](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions).
It integrates with [Firelink](https://github.com/nimbold/Firelink).

Thanks to users who report browser compatibility issues, test releases, and review the integration.

## License

Firelink Companion is available under the [MIT License](LICENSE).
