# SEIFRO — Explore Beyond.

SEIFRO is an independent desktop-browser project. This repository contains the first runnable application foundation, built with Electron and Chromium.

## Current foundation
- Native desktop window and Chromium-powered web contents (Electron).
- Tab creation, switching and closing.
- Combined address/search bar.
- Back, forward, reload and home controls.
- Bookmarks stored locally in the browser profile.
- Dark glass-inspired interface with responsive layout.
- External links and basic navigation error handling.

## Requirements
- Node.js 16+ (for this pinned Electron 22 foundation).
- npm.
- Windows 7 compatibility is a target for this initial Electron 22 line, but must be verified on the actual target machine. Newer Electron releases may drop older Windows versions.

## Run
```bash
npm install
npm start
```

## Build Windows installers
```bash
npm run dist
```
Output is written to `dist/`.

## Project structure
- `src/main.js` — desktop window and Electron security configuration.
- `src/preload.js` — minimal, isolated bridge.
- `src/index.html` — browser interface.
- `src/styles.css` — SEIFRO visual system.
- `src/renderer.js` — tabs, navigation, bookmarks and UI behavior.

## Important
This is the initial foundation, not a finished production browser. Password manager, sync, extension management, private browsing isolation, download manager, phishing protection and update delivery still need dedicated implementation and testing. Do not use this early build as a security-hardened daily browser.

Brand: **SEIFRO** · **Explore Beyond.**