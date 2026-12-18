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
- Offline opening database with 3,865 curated named lines, ECO codes, PGN loading and position-based opening recognition (Lichess CC0 dataset).
- Master-game study search checks the current position plus its four leading continuations and can find up to 20 real master games. Each PGN can be replayed on the board or saved locally; the game files are fetched only on demand.
- Local saved-game archive (up to 60 entries) and a review that compares both positions from the same White-perspective evaluation before grading a move.
- Tactical puzzle practice with 16 curated Lichess CC0 positions, difficulty/theme filters, hints, full solution reveal, legal reply playback, and locally saved solved count/streak.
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
- Move review uses a depth-11 pass for speed; classifications are approximate and can change with deeper analysis.
- Opening recognition uses a searchable local book; its named lines are references, while Stockfish remains the tactical evaluator.
- Tactical/positional explanations are concise heuristics built around the engine's actual best line, not a separate trained language model.

## Tests

Run the chess rules tests with `npm test`. They cover castling, en passant, promotion, checkmate, FEN and PGN round-tripping.

## Fair play

Use Analysis/Training mode only where engine assistance is permitted. Live Fair-Play mode suppresses move recommendations during an ongoing competitive game.


## Opening and master-game data

The offline opening library contains 3,865 curated ECO/name/PGN entries from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), released under CC0-1.0. The master-game library queries the Lichess Masters Opening Explorer only after the user requests it. It searches up to five related positions, displays up to 20 games, and fetches each complete PGN only when replaying or saving. This is a reference library, not a trained neural network and not a substitute for Stockfish analysis.


## Tactical puzzles

The bundled puzzle pack is a small curated subset of the Lichess open puzzle database (CC0-1.0). Each puzzle includes its FEN, complete UCI solution line, puzzle rating, themes, and source game ID. The initial forced opponent move is replayed automatically; the user then enters the remaining solution moves on the board. Puzzle ratings are source metadata, not the user's personal rating.
