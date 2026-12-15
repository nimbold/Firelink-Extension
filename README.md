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

Firelink Companion sends browser downloads, selected links, media pages, magnet links, and torrent metadata to the native [Firelink](https://github.com/nimbold/Firelink) app.

Captured links open Firelink's Add window first. You can review them before starting or queuing a download.

## Status

Firelink Companion `2.2.7` is paired with [Firelink `1.6.0`](https://github.com/nimbold/Firelink/releases/tag/v1.6.0).

Use the [latest Companion release](https://github.com/nimbold/Firelink-Extension/releases/latest) with the [latest Firelink release](https://github.com/nimbold/Firelink/releases/latest).

Store updates follow their own review schedule. Check the installed version in your browser’s extension manager.

## Installation

<p>
  <a href="https://microsoftedge.microsoft.com/addons/detail/firelink-companion/kflenjkpdoamjkalhfcllhflgahledbc"><img src="https://img.shields.io/badge/Install%20from-Microsoft%20Edge%20Add--ons-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white" alt="Install from Microsoft Edge Add-ons" height="24" /></a>&nbsp;&nbsp;
  <a href="https://addons.mozilla.org/en-US/firefox/addon/firelink-companion/"><img src="https://img.shields.io/badge/Install%20from-Firefox%20Add--ons-FF7139?style=for-the-badge&logo=firefox-browser&logoColor=white" alt="Install from Firefox Add-ons" height="24" /></a>&nbsp;&nbsp;
  <a href="https://github.com/nimbold/Firelink-Extension#manual-chromium-installation"><img src="https://img.shields.io/badge/Manual%20install-Chromium-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Manual install for Chromium browsers" height="24" /></a>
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

- ⬇️ **Download capture** sends new browser downloads to Firelink for review. The browser keeps the download until Firelink confirms receipt.
- 🧲 **BitTorrent handoff** supports magnet links, remote `.torrent` files, and browser-local Torrent attachments. Pending Torrent captures stay paused while Firelink confirms receipt.
- 🔗 **Batch links** from a page selection and optionally group them in a folder named after the page.
- 🎬 **Fetch media** from the popup or context menu. Open a media page for review or send a direct HLS, DASH, or Smooth Streaming link.
- 🔒 **Local pairing** signs requests and verifies the desktop app before handing off a download.
- 🎨 **Popup themes** include System, Light, Dark, Dracula, and Nord. The popup and context menus follow the selected language, with RTL support for Hebrew and Persian.
- 🧩 **Manifest V3** supports Firefox and Chromium browsers.

**Fetch media** sends the page right away. On browsers that provide document identity, Companion can watch that tab for up to eight seconds and send one matching stream to the same Add window. Direct links go straight to Firelink.

For an embedded player, the context menu uses the frame as the source when a direct media URL is unavailable. On browsers without document identity, Firelink receives the page or frame URL. You can use **Fetch media** again after the initial handoff.

## Handoff and privacy

- Ordinary captures may use browser cookies when the browser session requires them.
- Page-based explicit media requests send the canonical page URL immediately
  and may send one discovered manifest update tied to the same handoff.
  Clicked-link Fetch actions send the selected link as the media source. Neither
  path sends a raw browser `Cookie` header.
- Discovery may include only `Accept`, `Accept-Language`, `Origin`, and
  `User-Agent`, plus a validated `Referer` field. Credentials, custom token
  headers, cookies, ranges, host headers, and hop-by-hop headers are removed.
- Firelink handles media authentication through its configured media cookie source.
- The bundled yt-dlp path can handle clear or non-DRM encrypted HLS such as
  AES-128 when the manifest and key are legitimately accessible. DRM/CDM,
  license-server, and other key workflows are unsupported; Firelink does not
  bypass them.
- The original browser download is kept unless Firelink confirms the handoff.
- Torrent downloads remain paused until Firelink confirms receipt; ambiguous handoffs stay paused to avoid duplicate delivery.
- Requests stay on the local machine. The extension does not send download data to a remote service.

Two-phase media handoffs use Firelink desktop protocol version 7 or newer. If
the desktop clearly rejects the initial request as a version mismatch before
it could have been delivered, Companion retries once with the legacy protocol
version 4 media payload. That older-desktop path sends the media page without
the discovery update and stops observing the tab. If delivery of the first
request is ambiguous, Companion does not retry, avoiding a duplicate handoff.
Ordinary captures keep their existing protocol compatibility.

Companion 2.2.7 and Firelink 1.6.0 bind signed requests to the current desktop session. Older paired desktop builds use the existing HMAC compatibility path.

### Browser permissions

The extension requests access to all web pages because automatic capture runs
at document start and browser cookies may be needed for authenticated ordinary
downloads. It also uses the browser downloads, context-menu, storage, alarm,
script-injection, notification, cookie, and non-blocking `webRequest` APIs
listed in `manifest.json`. The webRequest listener records nothing unless you
invoke a page-based Fetch media action that starts discovery, and then only
for the active tab for at most eight seconds. A clicked-link Fetch action does
not start request discovery.
Those permissions support the features above; the extension sends handoff data
only to the paired Firelink app on localhost.

### Media capability boundary

Firelink's existing bundled yt-dlp, FFmpeg, and Deno engines remain the only
media backend. Clear media and non-DRM encrypted HLS (for example, AES-128)
may work when yt-dlp can legitimately access the manifest and key. DRM/CDM,
license-server, and other protected-key workflows are intentionally unsupported
and are not bypassed. This phase does not add subtitle or multiple-audio-track
selection UI.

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

### Safari installation (macOS preview)

#### Step 1: Get `firelink-safari-preview.zip`

Download `firelink-safari-preview.zip` from [the latest release](https://github.com/nimbold/Firelink-Extension/releases/latest), or build it locally from this repository:

```sh
npm ci
npm run build:safari
```

That writes `dist/firelink-safari-preview.zip`.

#### Step 2: Load the extension in Safari

1. Open **Safari → Settings → Advanced** and check **Show features for web developers**.
2. In Safari's menu bar, open **Developer → Add Temporary Extension…** and select `firelink-safari-preview.zip`.
3. If macOS asks for confirmation for an unsigned temporary extension, approve it.
4. Confirm **Firelink Companion** is enabled in **Safari → Settings → Extensions**.

#### Step 3: Pair with Firelink

1. Open the **Firelink** desktop app and go to **Settings → Integrations**.
2. Click **Copy** next to the pairing token.
3. Click the **Firelink Companion** icon in Safari's toolbar, paste the token, and click **Save**.

#### What works in Safari

- **Normal downloads:** Right-click any public download link → **Download with Firelink**.
- **Media downloads:** Click **Fetch media** in the toolbar popup, or right-click a page, link, or video → **Fetch media with Firelink**.
- **Torrents:** Right-click any `magnet:` link, `.torrent` URL, or browser-local torrent link → **Download with Firelink**.
- **Selected links:** Highlight links on a page, right-click → **Download selected links with Firelink**.

> **Safari limitations:**
> - **Automatic download capture is not available in Safari** because Apple Safari does not implement the `browser.downloads` WebExtension API. Use the right-click menu or popup **Fetch media** button instead.
> - **Temporary extensions expire** when Safari quits or after 24 hours. Reload `firelink-safari-preview.zip` from **Developer → Add Temporary Extension…** to continue using it, or build a persistent local app with Xcode below.
> - **Authenticated normal links** (sites requiring Safari session cookies) do not forward Safari cookies in preview mode because the preview requests minimal permissions (`activeTab`, `scripting`, `contextMenus`, `storage`, `alarms`) without `<all_urls>` or `cookies`.

### Safari Xcode development (persistent local build)

Build the prototype from this repository and package it with Xcode:

```sh
node scripts/package-extension.js --safari-prototype
safari_project_dir=$(mktemp -d)
xcrun safari-web-extension-packager --macos-only --swift --no-open --no-prompt \
  --copy-resources --project-location "$safari_project_dir" \
  --app-name 'Firelink Safari Prototype' \
  --bundle-identifier com.firelink.companion.safari.Firelink-Safari-Prototype dist/safari
open "$safari_project_dir/Firelink Safari Prototype/Firelink Safari Prototype.xcodeproj"
```

Run the containing app from Xcode and enable the extension in Safari. Pair it
with a Firelink development build that accepts Safari extension origins. On a
page with a public file link, right-click the link and choose **Download with
Firelink**. Verify that the Firelink Add window opens for review. Also verify
the result with site access denied and with the app offline or unpaired.

This build is for testing manual link handoff. Automatic download interception,
media detection, and distribution or update through Safari require separate
verification.

Release packages are `firelink-firefox.zip` and `firelink-chromium.zip`. `firelink.zip` remains a Firefox-package compatibility alias.

## Credits

The extension uses standard [WebExtensions APIs](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions).
It integrates with [Firelink](https://github.com/nimbold/Firelink).

Thanks to users who report browser compatibility issues, test releases, and review the integration.

## License

Firelink Companion is available under the [MIT License](LICENSE).
