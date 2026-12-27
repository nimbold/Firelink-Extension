# Changelog

All notable changes to Firelink Companion will be documented in this file.

## [2.2.11] - 2026-12-27

This release adds live transfer controls and a detected media stream picker in the popup, exclusion rules with JSON backup in Options, keyboard shortcuts, and Usenet `.nzb` handoff, along with smarter media discovery.

### New features

- **Live transfers, quick controls & toolbar badge**
  - View active Firelink downloads and live transfer speed directly inside the extension popup, plus an active-download count badge on the toolbar icon.
  - Control Firelink from your browser with **Pause all**, **Resume all**, **Open app**, and a quick **Speed limit** toggle.
- **Detected media stream picker** (advancing [Firelink#40](https://github.com/nimbold/Firelink/issues/40))
  - See video and audio streams detected on the active tab listed right inside the popup (held only in temporary session memory and cleared when you leave or close the tab).
  - Send any detected stream directly to Firelink's Add window with one click.
- **Capture exclusion rules & JSON backup**
  - Skip automatic capture for small files under a size threshold, specific file extensions (such as `pdf`, `svg`, or `webp`), or excluded domains and subdomains while keeping **Capture all downloads** enabled.
  - Export and import your capture rules and exclusions as JSON from the Options page.
- **Keyboard shortcuts**
  - Press `Alt+Shift+M` to fetch media from the active tab or `Alt+Shift+C` to toggle automatic download capture on or off, with desktop notifications confirming the change.
  - Customize both shortcuts anytime in your browser's extension shortcut settings.
- **Usenet `.nzb` handoff**
  - Automatically detect `.nzb` downloads and links and forward them to Firelink's Add window while keeping the original browser download safe if handoff does not succeed.

### Improvements

- **Smarter media stream discovery** (advancing [Firelink#40](https://github.com/nimbold/Firelink/issues/40)): Prefer master HLS and DASH playlists over child variants, prioritize main video streams above subtitles, audio-only feeds, and ad/teaser clips, and discover streams inside embedded iframes more reliably.
- **Cleaner popup and Options feedback**: Wrap long controls neatly inside the popup and show theme-aware confirmation feedback in Options.

### Fixes

- **Context-menu and tab focus reliability**: Prevent accidental duplicate handoffs when triggering a context-menu action rapidly, and avoid jumping back to an earlier tab while media discovery is active on another tab.
- **Pairing token edits and site toggles**: Keep unsaved edits in the pairing token field from interrupting live connection checks, and surface an error if saving a per-site toggle fails.

### Compatibility

- Pair Companion `2.2.11` with [Firelink `1.6.5`](https://github.com/nimbold/Firelink/releases/tag/v1.6.5) from the [Firelink repository](https://github.com/nimbold/Firelink).

## [2.2.10] - 2026-12-22

This patch release adds opt-in download capture rules with a dedicated Options page, clearer desktop connection statuses in the popup, and stronger magnet validation and Safari handoffs.

### New features

- **Opt-in download capture rules and Options page** (addressing [#4](https://github.com/nimbold/Firelink-Extension/issues/4))
  - Filter automatic browser download capture by minimum file size, file extensions, and source domains (including subdomains) using OR matching, or keep capturing all downloads.
  - Manage capture rules and per-site exclusions from a dedicated Options page with all 5 themes, 6 languages, and RTL support, reachable directly from the popup.
  - Evaluate rules across download creation, filename/size settling, and Torrent or magnet link capture while keeping per-site exclusions and manual right-click handoffs working as expected.

### Improvements

- **Clearer popup status indicators:** Distinguish when Firelink is still starting up (`HTTP 503`) or needs an update (`HTTP 426`) instead of showing a generic offline message.

### Fixes

- **Stricter magnet link validation:** Validate Base32 BitTorrent info-hashes and reject trailing URL fragments to match Firelink desktop rules.
- **More reliable Safari discovery and browser handoffs:** Stabilize Safari MV3 media discovery and magnet click fallbacks, isolate private and regular cookie stores per tab, and open protocol launch tabs reliably inside valid browser windows.

### Compatibility

- Pair Companion `2.2.10` with [Firelink `1.6.3`](https://github.com/nimbold/Firelink/releases/tag/v1.6.3) from the [Firelink repository](https://github.com/nimbold/Firelink).

## [2.2.9] - 2026-12-20

This patch release strengthens media discovery across embedded frames and shadow DOM pages, keeps private browsing cookies isolated to the initiating tab, and clarifies startup retry notices.

### Improvements

- Detect media streams inside open shadow DOM trees, rank discovered streams more consistently, and preserve balanced punctuation (such as parentheses) in selected URLs.
- Show a clearer, localized retry notice when Firelink is still starting up instead of treating a slow launch as a failure.

### Fixes

- Keep late embedded-frame media discovery tied to the originating tab and frame, and drop sensitive headers before buffering observations.
- Recheck the active tab, document identity, and private browsing cookie store before handing off downloads or media so private and normal sessions stay isolated.

### Compatibility

- Pair Companion `2.2.9` with [Firelink `1.6.2`](https://github.com/nimbold/Firelink/releases/tag/v1.6.2) from the [Firelink repository](https://github.com/nimbold/Firelink).

## [2.2.8] - 2026-12-15

This patch release adds a macOS Safari preview requested by the Reddit community, improves Google Drive download handoffs, and keeps media and frame handoffs reliably tied to their source tab.

### New features

- **Safari preview for macOS** (from Reddit community requests)
  - Load `firelink-safari-preview.zip` directly in Safari as a temporary extension or build a persistent local app with Xcode.
  - Send direct download links, `magnet:` links, `.torrent` URLs, and browser-local Torrent links from the right-click menu.
  - Fetch media from the toolbar popup or context menu, and batch selected links from a page.
  - Show only Safari-supported controls in the popup and menus while keeping local pairing signed.

### Improvements

- Forward Google Drive cookies across HTTPS Drive download origins when capturing authenticated Drive downloads (from Reddit community requests).

### Fixes

- Keep **Fetch media** and embedded-player discovery tied to the active tab and selected frame, including top-frame pages and tabs that navigate while the popup is open.
- Recover reliably when a frame listener is unavailable for browser-local `.torrent` links.

### Compatibility

- Pair Companion 2.2.8 with [Firelink 1.6.1](https://github.com/nimbold/Firelink/releases/tag/v1.6.1) from the [Firelink repository](https://github.com/nimbold/Firelink).

## [2.2.7] - 2026-12-07

This patch release improves media discovery, context-menu downloads, and browser-local Torrent handoffs.

### Improvements

- Forward browser cookies when downloading normal links from the context menu while keeping magnet-only handoffs clean of extra headers and referers.
- Improve media discovery across Firefox 140–152, embedded child frames, and cold-start launches while Firelink is still starting up.
- Support browser-local `blob:` and `data:` `.torrent` links directly from the browser context menu.

### Fixes

- Fix context-menu registration and pass active tab and window context reliably when triggering **Fetch media** from the popup.

### Compatibility

- Pair Companion 2.2.7 with [Firelink 1.6.0](https://github.com/nimbold/Firelink/releases/tag/v1.6.0) from the [Firelink repository](https://github.com/nimbold/Firelink).

## [2.2.6] - 2026-12-05

This patch makes browser capture, embedded media, and handoffs more reliable.

### Improvements

- Tie signed requests to the current Firelink session while keeping compatibility with older paired desktop builds.
- Use the embedded frame as the source for context-menu handoffs when available, keep link selections available for 30 seconds, and show feedback when a link type is unsupported.
- Fall back sooner to the page or frame on browsers that cannot identify the current document. Direct media links still go straight to Firelink.

### Fixes

- Skip old downloads replayed when the browser starts, including paused or completed Torrent entries. Fresh eligible downloads are still captured.
- Keep later browser captures queued if the first handoff fails while Firelink is starting.
- Keep context-menu actions alive while handoffs finish and update translated labels without rebuilding menus on browser wake.
- Let you use **Fetch media** again after the initial handoff and restore focus to the original tab when the temporary launcher closes.
- Reject incomplete magnet links and network URLs without a host before sending them to Firelink.

### Compatibility

- Pair Companion 2.2.6 with [Firelink 1.5.3](https://github.com/nimbold/Firelink/releases/tag/v1.5.3).

## [2.2.5] - 2026-11-24

This patch release pairs with [Firelink 1.5.2](https://github.com/nimbold/Firelink/releases/tag/v1.5.2) and updates documentation and compatibility metadata with no functional extension changes since 2.2.4.

### Compatibility

- Use [Firelink 1.5.2](https://github.com/nimbold/Firelink/releases/tag/v1.5.2) with Companion 2.2.5.

## [2.2.4] - 2026-11-23

This patch release pairs with [Firelink 1.5.1](https://github.com/nimbold/Firelink/releases/tag/v1.5.1) and improves browser media discovery and handoff reliability while Firelink is starting up.

### Improvements

- Keep toolbar **Fetch media** availability aligned with what the background handler supports on the active tab.
- Fall back to page-level media discovery when a clicked video or audio element uses an unsupported source such as `blob:`.

### Fixes

- Keep active-tab media discovery alive when Firelink launches a temporary handoff tab, and only restore tabs for the affected handoff session.
- Preserve compatibility fallback for media handoffs when Firelink is still starting up.

### Compatibility

- Use [Firelink 1.5.1](https://github.com/nimbold/Firelink/releases/tag/v1.5.1) with Companion 2.2.4.

## [2.2.3] - 2026-10-20

This release pairs with [Firelink 1.5.0](https://github.com/nimbold/Firelink/releases/tag/v1.5.0). It adds browser video discovery for supported pages and improves handoff reliability.

### New features

- **Discover supported video streams from browser pages**
  - Find HLS, DASH, and Smooth Streaming playlists used by a page's player, including embedded players.
  - Send the original page to Firelink's Add window so you can review it and choose an available format.
  - Keep discovery tied to the current tab and the most recently observed player stream.

### Improvements

- Make automatic browser-download handoffs more reliable in Firefox.

### Fixes

- Prevent repeated media handoffs when the browser does not receive a timely response from Firelink.
- Preserve the selected video or audio link when sending it from the browser context menu.

### Compatibility

- Use [Firelink 1.5.0](https://github.com/nimbold/Firelink/releases/tag/v1.5.0) with Companion 2.2.3.

## [2.2.2] - 2026-09-08

This release pairs with [Firelink 1.4.2](https://github.com/nimbold/Firelink/releases/tag/v1.4.2). It brings the published Microsoft Edge Add-ons listing together with important Torrent handoff fixes from the 2.2.1 release candidate.

### New features

- **Microsoft Edge Add-ons listing**
  - Publish the shared Chromium package with localized store metadata for English, Simplified Chinese, Hebrew, Persian, Ukrainian, and Russian.
  - Provide localized listing descriptions, permission explanations, certification notes, privacy policy guidance, and branded store artwork, completing the public listing work requested in [Firelink #39](https://github.com/nimbold/Firelink/issues/39).
- **Browser-local Torrent attachments**
  - Send `blob:` and `data:` Torrent files from the browser to Firelink's Add window through the supported binary handoff.

### Improvements

- Preserve final filenames, redirect details, MIME information, and browser-download ownership while automatic captures settle or recover across service-worker restarts.
- Keep browser cookies limited to the ordinary captured-download path while local Torrent attachments use their dedicated handoff data.

### Fixes

- Capture direct `.torrent` links before the browser reports the download complete.
- Preserve completed Torrent captures when completion races pausing, filename settling, or background recovery.
- Prevent automatic captures from being duplicated, resumed too early, or cleaned up as the wrong browser download during these races.

### Compatibility

- Use [Firelink `1.4.2`](https://github.com/nimbold/Firelink/releases/tag/v1.4.2). Install the extension from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/firelink-companion/kflenjkpdoamjkalhfcllhflgahledbc); Chrome and other Chromium users can use the [manual installation](README.md#manual-chromium-installation).

## [2.2.0] - 2026-08-27

This release adds Torrent and magnet handoff and makes automatic browser captures more reliable across restarts, paused downloads, and changing filenames. It pairs with [Firelink 1.4.0](https://github.com/nimbold/Firelink/releases/tag/v1.4.0).

### New features

- **Torrent and magnet handoff**
  - Send magnet links from Firefox and Chromium link and selection context menus.
  - Automatically recognize `.torrent` downloads and send them to Firelink's Add window after the browser settles the filename, including remote URLs with opaque paths.
  - Keep Torrent captures paused until Firelink confirms receipt, so an ambiguous handoff does not create a duplicate download.
  - Require the Torrent handoff protocol so older Firelink versions cannot mistake Torrent captures for ordinary downloads.

### Improvements

- Preserve media-aware link context and capture metadata across service-worker restarts.
- Recheck browser download ownership and the settled filename before handing off an automatic capture.
- Improve handoff behavior across browser API variations, popup settings changes, malformed input, and Firelink startup or shutdown.

### Fixes

- Treat interrupted and paused Firefox downloads as recoverable captures instead of acting on stale browser state.
- Prevent automatic captures from being duplicated, resumed too early, or cleaned up as the wrong browser download during pause, filename, and recovery races.

## [2.1.0] - 2026-07-29

This release pairs with [Firelink 1.3.0](https://github.com/nimbold/Firelink/releases/tag/v1.3.0) and makes the browser companion easier to understand and safer during automatic captures.

### New features

- **Localized browser menus and popup text** for Firelink's supported languages, including right-to-left layouts for Hebrew and Persian.
- Clearer popup states for setup, connection, capture, and update situations.

### Improvements

- Keep automatic captures from being interrupted when a site is disabled or capture settings change while a handoff is in progress, addressing [Firelink #28](https://github.com/nimbold/Firelink/issues/28).
- Make service-worker restarts and changing popup settings less likely to leave a browser download paused or in an unclear state.
- Improve menu, popup, and handoff feedback so failed actions explain what happened instead of failing silently.

### Fixes

- Avoid pausing disabled Firefox downloads before the extension has confirmed that it should handle them.
- Keep automatic-capture state tied to the correct browser download while settings, popup state, or worker lifecycle changes.

## [2.0.6] - 2026-07-22

This patch release makes browser captures safer during startup, restarts, and multiple simultaneous handoffs.

### New features

- **Batch selected links** from the context menu, passing the page title to Firelink so related files can be grouped in an optional folder. This completes the browser side of [Firelink #27](https://github.com/nimbold/Firelink/issues/27).

### Improvements

- Pause automatic browser captures while their filename settles, then forward the final useful filename to Firelink.
- Remember in-progress automatic captures across service-worker restarts and retry only the handoffs that are safe to retry.
- Queue concurrent launch handoffs and wait for old launch tabs to close before starting a new session.
- Keep ambiguous handoffs paused with a clear notification instead of risking a duplicate browser download.
- Continue the authenticated browser-capture reliability work from [Firelink #21](https://github.com/nimbold/Firelink/issues/21) by preserving the original download when a handoff may already have reached Firelink.
- Keep selected-link batch names safe for long and Unicode page titles, and report context-menu handoff failures instead of leaving them silent.

### Fixes

- Prevent automatic captures from being lost, duplicated, or resumed too early when Firelink is starting, unavailable, or responds ambiguously.
- Recover captures when browser cookie APIs are unavailable without forwarding an invalid cookie header.
- Keep cleanup, filename updates, and worker-restart recovery from acting on the wrong browser download.

## [2.0.4] - 2026-07-15

### Improved
- Make browser-to-Firelink handoffs more reliable when Firelink is still starting or several requests arrive together. Each request now keeps its own startup deadline.

### Fixed
- Show invalid pairing tokens as authentication errors and avoid mistaking unrelated local `403` responses for the Firelink desktop app.

## [2.0.3] - 2026-07-12

### Fixed
- Keep explicit media fetches on Firelink's configured yt-dlp cookie source instead of forwarding a potentially oversized raw browser cookie header.
- Keep ordinary captured downloads able to use their browser session while preventing explicit media requests from carrying stale or oversized cookies into metadata fetching.

## [2.0.2] - 2026-07-08

### New
- Add Fetch media actions in the popup and page/video/audio context menus.

### Improved
- Compact the popup layout so pairing, capture, per-site controls, and media fetch fit without long guidance text.
- Require Firelink local protocol v4 for explicit Fetch media handoffs so older desktop builds do not silently treat them as normal downloads.
- Forward container-aware cookies only for automatic single-download captures; explicit media uses Firelink's configured yt-dlp cookie source.

### Fixed
- Fall back to selected-text URL parsing when the browser cannot expose a tab for the selected-link context menu.

## [2.0.1] - 2026-07-06

### New
- Add a Chromium load-unpacked package for Chrome, Edge, Brave, Vivaldi, Opera, and other Manifest V3 Chromium browsers.
- Add a Chromium Manifest V3 service-worker bootstrap that reuses the existing Firelink protocol and background handoff logic.
- Add a packaging script that generates separate `dist/firefox` and `dist/chromium` browser builds.

### Improved
- Publish separate Firefox and Chromium release ZIP artifacts.
- Keep the existing `firelink.zip` release asset as a Firefox-package compatibility alias.
- Clean up the README installation flow and document manual Chromium installation limits while the extension is not yet available from a browser store.
- Use browser-neutral Firelink launch notification copy for cross-browser installs.

## [2.0.0] - 2026-07-04

### Breaking
- Require the Firelink 1.0 desktop app and its local protocol v3 for automatic download capture.
- Older desktop builds are rejected before the extension can cancel an automatic browser download.

### New
- Add stronger desktop-server identity checks before trusting localhost responses.
- Add dynamic port discovery across Firelink's `127.0.0.1:6412-6422` listener range.
- Add safer explicit launch behavior through `firelink://launch` when the app is closed.
- Add clearer offline, invalid-token, and update-required behavior for browser handoff failures.

### Improved
- Route automatic captures through Firelink's Add window while preserving the browser download unless Firelink confirms acceptance.
- Keep manual context-menu downloads free of browser cookies by default.
- Forward browser cookies only for automatic single-download captures that need the browser session.
- Avoid sharing one site's cookies across multi-link batches.
- Keep the extension package self-contained for Mozilla review by removing remote font loading.
- Update Firefox compatibility metadata and data-collection declarations for the current add-on store requirements.

### Fixed
- Fix event-page startup races so capture settings are respected after the background worker wakes up.
- Fix unsupported Firefox notification-button usage that could prevent capture listeners from registering.
- Fix protocol fallback paths that could open unnecessary tabs or lose the original browser download.
- Fix host permissions and local API port metadata so the extension matches the Firelink 1.0 desktop listener.

## [1.0.15] - 2026-06-24

### Compliance

- Remove remote Google Fonts import so the extension package is fully self-contained at runtime.
- Correct Mozilla data-collection declaration for the required local handoff of download URLs, referrers, cookies, and request metadata to the Firelink app.
- Require Firefox 140+ on desktop and Firefox for Android 142+ so Mozilla's built-in data-collection consent prompt is available.
- Drop unused `activeTab` permission; existing host access covers the current content-script and cookie handoff flows.
- Require the desktop app's protocol v2 contract before automatic browser captures can cancel the browser download.

## [1.0.14] - 2026-06-22

### Fixes
- Remove the unsupported Firefox notification-button API that prevented background capture listeners from registering.
- Verify the Firelink server identity before treating localhost responses as authoritative or sending download URLs.
- Use the registered `firelink://` protocol directly when an explicit "Download with Firelink" action finds the app offline.
- Stop intercepting normal page clicks so offline fallback preserves the browser and website's original download behavior.
- Never attach one site's cookies to a multi-URL handoff.
- Restore the automatic-capture `silent` payload contract and resume browser downloads without offline notification spam.
- Refresh the packaged extension so its host permissions and API port range match the desktop app's `127.0.0.1:6412-6422` listener.
- Never open a protocol tab after a successful direct handoff.
- Resume browser downloads whenever Firelink does not confirm acceptance.

## [1.0.13] - 2026-06-13

### Integration
- Connect to the rewritten Firelink desktop app through the fixed `127.0.0.1:23522` endpoint instead of scanning legacy ports.
- Share one signed-request implementation between the background worker and popup.
- Add request timeouts and explicit server detection for clearer offline and invalid-token states.

### Reliability
- Wait for persisted settings before handling context menu and browser download events.
- Pause intercepted browser downloads during handoff, resume them if Firelink is unavailable or rejects the request, and cancel them only after Firelink confirms acceptance.
- Disable deep-link fallback for automatic captures so browser downloads are never discarded without an API acknowledgement.

## [1.0.12] - 2026-06-11

### Security Fixes
- Upgraded the Firelink app connection protocol to use HMAC-SHA256 signatures, preventing unauthenticated access to the local extension server.
- The extension now correctly signs the payload and a timestamp using the pairing token instead of passing it as a simple HTTP header.

### Fixes
- Prevented the extension from falling back to deep linking if the pairing token hasn't been set, fully closing a token bypass vulnerability.
- Added a `silent` flag to the payload when capturing background downloads to explicitly differentiate auto-captures from manual context-menu clicks, restoring the intended "Add Downloads" bypass behavior.
- Updated the connection status check in the popup to correctly sign the `/ping` request, resolving an issue where it incorrectly displayed "App is closed".

## [1.0.11] - 2026-06-10

### Fixes
- Fix Manifest V3 service worker/event page state race condition to ensure user settings (like disabling global capture) are strictly respected upon wakeup.
- Pause browser downloads while pinging the Firelink app to reliably prevent duplicate files from being downloaded.
- Remove inline `onerror` attribute in the popup to ensure 100% compliance with Firefox's strict Manifest V3 Content Security Policy (CSP).

## [1.0.10] - 2026-06-09

### Improvements
- Polish the pairing-token popup UI by moving inline styles into the extension stylesheet and masking the token input by default.
- Document that Firelink app updates now use GitHub Releases while the browser extension remains a separate add-on release.

### Changes
- Remove stale references to the old static `firelink-extension-v1` token from the background script.

## [1.0.9] - 2026-06-09

### Improvements
- Update connection check to correctly handle empty pairing tokens by displaying a "Setup Required" state.

### Fixes
- Fix notification spam by suppressing the "Firelink Setup Required" alert on automatic background downloads when the token is missing.

## [1.0.8] - 2026-06-08

### New Features
- Add pairing-token setup in the extension popup for Firelink's dynamic local API authorization.

### Improvements
- Keep manual "Download with Firelink" actions resilient by preserving the custom protocol fallback when the local Firelink API is unavailable.
- Check the native app through `/ping` and show clearer connected, offline, setup-required, and invalid-token states.

### Changes
- Use the changelog entry for GitHub release page descriptions so published release notes match the source tree.
- Remove reliance on the old static `firelink-extension-v1` token.

### Fixes
- Prevent global download capture from canceling or erasing the browser download unless the native Firelink app confirms the local API handoff.
