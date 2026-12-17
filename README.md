# Chess AI Assistant

A responsive, local-first chess training and analysis workspace built with Vite, chess.js and Stockfish 19 WebAssembly.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. For a production build:

```bash
npm run build
npm run preview
```

The `predev` and `prebuild` scripts copy the Stockfish 19 lite single-threaded JavaScript and WASM assets from the installed npm package into `public/engine`. Keep the matching JS and WASM files together. The first install requires internet access; after assets and app files are cached/served locally, engine calculations are performed on-device.

## Deploy to Vercel

Import this repository into Vercel and use the default Vite settings:
- Build command: `npm run build`
- Output directory: `dist`
- Install command: `npm install`

## Features

- Legal chess moves, SAN history, castling, en passant, promotion, check and checkmate via chess.js.
- Click-to-move and drag-and-drop board controls; board flip, undo, redo and new game.
- Choose whether you play White or Black; the board view, player labels and Stockfish opponent adapt to your side.
- On-board arrows show the selected engine move, with optional arrows for alternative candidate moves; click a candidate line to preview it and apply it to the board.
- Engine explanations combine the actual legal recommended move, tactical details, current material balance and candidate continuations.
- FEN and PGN import/export.
- Stockfish 19 lite single-threaded WASM in a Web Worker; depth and MultiPV controls.
- Engine candidate lines, centipawn/mate score display and principal variation.
- Per-move post-game review with before/after engine evaluations and approximate move labels.
- Captured-piece tracking and a tactical mate-in-one practice position.
- Training preset with adjustable Stockfish Skill Level. The “~1500” preset is a practice approximation, not an independently measured Elo rating.
- Fair-play mode hides live engine recommendations and permits review after the game is finished.
- Camera preview is optional. This release does not claim automatic physical-piece recognition; use manual move entry or FEN/PGN when recording a real board.
- Settings and basic practice counters saved in localStorage.
- A service worker caches the app shell and Stockfish assets after the first successful online load.

## Engine note

The lite NNUE build is chosen for a practical browser download size. It is still a genuine Stockfish engine, but it is not the full network build. Analysis strength and speed vary with the device and selected depth. The application never invents an engine score: displayed scores come from UCI `info score` messages.

## Licensing

Stockfish is GPL-3.0. chess.js is BSD-2-Clause. Review the licenses of dependencies before distributing a combined binary or modified engine package. This application source is provided separately from the Stockfish engine.

## Known limitations in this first release

- Automatic webcam board/piece recognition is not implemented. Camera preview is provided only; uncertain moves are never silently applied.
- Move review uses a relatively shallow depth-9 pass for speed; classifications are approximate and can change with deeper analysis.
- Opening names are identified from a small set of common SAN move prefixes; this is not a full ECO opening book.
- Tactical/positional explanations are concise heuristics built around the engine's actual best line, not a separate trained language model.

## Tests

Run the chess rules tests with `npm test`. They cover castling, en passant, promotion, checkmate, FEN and PGN round-tripping.

## Fair play

Use Analysis/Training mode only where engine assistance is permitted. Live Fair-Play mode suppresses move recommendations during an ongoing competitive game.
