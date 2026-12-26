---
sidebar_position: 6
---

# Planned Features

This document outlines upcoming features, enhancements, and roadmap items planned for **Scriptmonkey**.
- **Greasemonkey / Tampermonkey `GM_*` APIs**:
  - Expand `@grant` runtime support with `GM_xmlhttpRequest`, `GM_openInTab`, `GM_notification`, `GM_registerMenuCommand`, and `@resource` (`GM_getResourceText` / `GM_getResourceURL`).
- **Search for scripts**:
  - Let the user search for scripts that customize the currently open website from different sources (e.g. Greasy Fork, OpenUserJS).
  - Let the user install scripts directly from the search results or provide install instructions.
  - Might require some kind of a database.
- **Better tutorial**:
  - Introduce what user scripts are, how they work, and how to create them.
  - Provide examples of common use cases.
- **Import / Export**:
  - Add an import / export functionality for scripts (ZIP file).
- **Sync with cloud providers** (Google Drive, OneDrive, Dropbox)
  - Add an option to sync scripts with cloud providers (Google Drive, OneDrive, Dropbox).
  **Improve icon and style**:
  - The current extension icon appears to have artifacts. 
  - Improve the overall style of the extension UI.
- **Editor enhancements**:
  - Add an auto-save configuration option to CodeMirror.
  - Implement script version history and change log tracking.
- **Permissions & settings**:
  - Provide granular controls over script permissions (e.g., restricting network requests per script).