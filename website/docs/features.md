---
sidebar_position: 2
---

# Features

This page details the technical features and capabilities supported by **Scriptmonkey**.

## Manifest V3 User Script Engine

- **Native Execution**: Leverages Chrome's official `chrome.userScripts` API (Chrome 133+) to register and run user scripts without content script workarounds.
- **Execution Worlds & `@grant` Isolation**: Runs `@grant none` scripts in the page's `MAIN` JavaScript world, and runs scripts requesting privileged `GM_*` / `GM.*` APIs in a per-script isolated `USER_SCRIPT` world (`worldId`) with least-privilege messaging.
- **Greasemonkey / Tampermonkey APIs**: Supports `@grant` enforcement along with `GM_info` / `GM.info`, `unsafeWindow`, `GM_addStyle` / `GM.addStyle`, `GM_log` / `GM.log`, `GM_setClipboard` / `GM.setClipboard`, per-script storage (`GM_getValue` / `GM_setValue` / `GM_deleteValue` / `GM_listValues`), cross-origin `GM_xmlhttpRequest`, `GM_openInTab`, `GM_registerMenuCommand` / `GM_unregisterMenuCommand`, `@resource` (`GM_getResourceText` / `GM_getResourceURL`), and `GM_notification` (via optional permission) in both `GM_*` and `GM.*` forms.
- **Execution Timing**: Supports `@run-at` configurations to run scripts at `document-start` (`document_start`) or `document-idle` (`document_idle`).

## Dashboard Editor

- **Editor Interface**: Full-screen management dashboard built with CodeMirror 6, including line numbers, bracket matching, and JavaScript syntax highlighting.
- **Syntax Validation**: Provides real-time syntax checking and inline error indicators as you type.
- **Metadata Inspector**: Automatically parses `==UserScript==` header blocks into collapsible inspection cards for General info, Match rules, Execution timing, and Custom keys.
- **Script Creation & Templates**: Create new user scripts directly in the dashboard using a pre-defined minimal template block via the "+ New Script" button.
- **File Import**: Supports importing local `.js` and `.user.js` files via file picker or drag-and-drop onto the editor. Rejects files not ending with `.js` or with missing `==UserScript==` header blocks.
- **Unsaved Changes Guard**: Prompts for confirmation before closing or navigating away with unsaved editor modifications (`Ctrl+S` shortcut supported).

## Toolbar Extension Popup

- **Badge Indicator**: Displays the number of active user scripts matching the current web page directly on the extension icon badge.
- **Contextual Categorization**: Evaluates the active tab URL to group scripts into active scripts on the current domain versus other installed scripts.
- **Quick Actions**: Toggle individual scripts on or off, trigger manual update checks, open the dashboard editor, or delete scripts from the popup.
- **Script Menu Commands**: Displays commands registered via `GM_registerMenuCommand` / `GM.registerMenuCommand` for the active tab and invokes their callbacks on click.

## Pattern & Rule Matching

- **Chrome Match Patterns**: Evaluates standard Chrome `@match` pattern strings (e.g. `https://*.example.com/*`).
- **Include & Exclude Directives**: Supports `@include` and `@exclude` patterns with wildcards (`*`), explicit regular expressions (`/.../`), and top-level domain (`.tld`) aliases.
- **Rule Precedence**: `@exclude` rules are evaluated first to override any matching `@match` or `@include` specifications.

## Script Updates & Version Management

- **Remote Header Inspection**: Fetches and parses remote `==UserScript==` header blocks from defined `@updateURL` or `@downloadURL` endpoints.
- **Version Comparison**: Compares installed versus remote version strings using semver and numerical version segment comparison.
- **Update Workflows**: Displays version diff indicators and supports updating individual scripts or running batch updates.

## Local Data Storage & Privacy

- **Local Storage API**: Stores all user script code, parsed metadata, and application state in `chrome.storage.local`.
- **Secure Icon Caching**: Script icons declared via `@icon` are fetched once at install or metadata change, validated against security threats (SSRF, oversized payloads), and cached locally as data URIs to prevent remote tracking on popup and dashboard open.
- **Ad-Free & Tracking-Free**: Contains zero advertisements, sponsored links, analytics tracking, or background telemetry.
- **No External Sync**: Runs entirely local to the browser with no external cloud synchronization.

## User Feedback

- **Feedback Dialog**: Send anonymous feedback via the feedback icon in the popup header or next to the dashboard title.
- **Optional Script Attachment**: Attach the source of an installed script to help reproduce issues.
- **Uninstall Survey**: Opens an optional feedback page upon extension removal to share reasons or improvement ideas.
- **Minimal Data**: Only the message, chosen attachments, extension version, and browser user agent are sent. Nothing is sent unless you submit the form.
