---
sidebar_position: 3
---

# Metadata Support

This page details the user script header metadata tags parsed, displayed, and enforced by **Scriptmonkey**.

User scripts specify metadata headers inside a `// ==UserScript== ... // ==/UserScript==` block.

## Supported Metadata Keys

| Key | Description | Status / Handling |
| :--- | :--- | :--- |
| `@name` | Name of the user script | **Fully supported**. Used as primary title and for script identification. |
| `@namespace` | Script namespace identifier | **Fully supported**. Combined with `@name` to uniquely identify scripts and resolve updates/overwrites. |
| `@version` | Script version string | **Fully supported**. Parsed and compared numerically/lexicographical during update checks. |
| `@description` | Brief summary of the script | **Fully supported**. Displayed in popup lists, script cards, and sidebar metadata. |
| `@icon` | Script icon URL or data URI | **Fully supported**. Fetched once and cached locally upon install or metadata update. Falls back to the script name's first letter if missing or invalid. |
| `@match` | Chrome match pattern target | **Fully supported**. Registered with Chrome `userScripts` API and used for URL matching. |
| `@include` | Include rule or URL pattern | **Fully supported**. Supports match patterns, wildcards (`*`), regular expressions (`/.../`), and `.tld` aliases. |
| `@exclude` | Exclude rule or URL pattern | **Fully supported**. Overrides match and include patterns to prevent script execution on matching URLs. |
| `@run-at` | Timing of script execution | **Supported**. `document-start` maps to `document_start`; all other values default to `document_idle`. |
| `@grant` | Privileged `GM_*` / `GM.*` API grants | **Fully supported**. Multiple `@grant` lines are collected. Defaults to `none` if omitted, and `none` takes precedence if combined with other grants. Privileged grants run in a per-script isolated `USER_SCRIPT` world (`worldId`); `none` runs in `MAIN`. |
| `@resource` | Named external or `data:` resource (`@resource name url`) | **Fully supported**. Fetched and cached locally at install, save, or update for `GM_getResourceText` and `GM_getResourceURL` / `GM.getResourceUrl`. |
| `@updateURL` | URL to fetch version metadata | **Fully supported**. Used by update check runner to inspect remote headers. |
| `@downloadURL` | URL to download script source | **Fully supported**. Takes precedence over `@updateURL` for downloading updated source code. |

## Supported `GM_*` & `GM.*` APIs

Both legacy (`GM_*`) and Promise-based (`GM.*`) forms are supported when explicitly requested via `@grant`.
`GM_info`, `GM.info`, and `unsafeWindow` are always available without needing `@grant`.

- **Styles & Logging**: `GM_addStyle` / `GM.addStyle`, `GM_log` / `GM.log`.
- **Clipboard**: `GM_setClipboard` / `GM.setClipboard`.
- **Per-Script Storage**: `GM_getValue` / `GM.getValue`, `GM_setValue` / `GM.setValue`, `GM_deleteValue` / `GM.deleteValue`, `GM_listValues` / `GM.listValues`.
- **Cross-Origin Network**: `GM_xmlhttpRequest` / `GM.xmlHttpRequest`.
- **Tabs**: `GM_openInTab` / `GM.openInTab`.
- **Menu Commands**: `GM_registerMenuCommand` / `GM.registerMenuCommand`, `GM_unregisterMenuCommand` / `GM.unregisterMenuCommand` (rendered in the extension popup for the active tab).
- **Resources**: `GM_getResourceText` / `GM.getResourceText`, `GM_getResourceURL` / `GM.getResourceUrl`.
- **Notifications**: `GM_notification` / `GM.notification` (uses Chrome's optional `"notifications"` permission, requested when installing or enabling a script that grants it).

## Parsed & Displayed Keys (No Active Enforcement)

The following keys are parsed into the script's metadata object and rendered in the dashboard's collapsible metadata cards, but currently have no specific extension runtime enforcement:

| Key | Status / Behavior |
| :--- | :--- |
| `@author` | Parsed into metadata store and displayed in script details cards. |
| `@license` | Parsed into metadata store and displayed in script details cards. |
| Custom Keys (`@customKey`) | Any additional `@key value` pair is generic-parsed and displayed in the metadata inspector panel. |
