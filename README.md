# SEIFRO — Explore Beyond

SEIFRO is a Chromium-powered desktop browser project with an online interface preview.

## Editions
- **SEIFRO Desktop:** Electron + Chromium, real website navigation, tabs and Google search.
- **SEIFRO Online Preview:** a browser-interface preview hosted from the `docs/` folder. A normal website cannot embed every site or provide a standalone Chromium engine; links open in the user's regular browser.

## Integrated SEIF services
- SEIF Messages: https://seifjaballah77-eng.github.io/wasel-social/
- SEIF Translator: https://seifjaballah77-eng.github.io/seif-translation/
- SEIFRO AI: interface placeholder; a secure server-side AI connection is still required.

## Windows compatibility
The project pins Electron 22.3.27, the legacy Chromium/Electron line intended for Windows 7 SP1, Windows 8/8.1, Windows 10 and Windows 11. Windows 9 was never released. Compatibility must be tested on real machines, especially Windows 7/8. Electron 22 is old and should not be treated as a security-hardened daily browser.

## Run locally
Install Node.js 16+ and npm:
```bash
npm install
npm start
```

## Build Windows installer and portable edition
```bash
npm run dist
```
Artifacts are written to `dist/`.

## Online preview
Open `docs/index.html` locally or enable GitHub Pages with the GitHub Actions workflow. The preview is a UI demonstration, not a full browser engine.

## Current features
- Multi-tab browsing and Google search/address bar.
- Back, forward, reload and home controls.
- Local bookmarks.
- SEIF Messages and SEIF Translator launch cards.
- SEIFRO AI panel shell (not connected to an AI provider yet).

Brand: **SEIFRO** · **Explore Beyond.**