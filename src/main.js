import { Chess } from 'chess.js';
import { ChessEngine } from './engine.js';
import { uciToMove, pvToSan, formatScore, positionLabel, explainPosition, detectOpening, classifyMove } from './assistant.js';
import './style.css';
import { getState, saveState, recordGame, recordMove, recordPuzzle } from './storage.js';

const $ = id => document.getElementById(id);
const game = new Chess();
const engine = new ChessEngine();
let mode = 'analysis';
let orientation = getState().orientation || 'white';
let selected = null;
let legalTargets = [];
let lastMove = null;
let redoStack = [];
let engineLines = [];
let engineBest = null;
let engineBusy = false;
let engineGame = false;
let cameraStream = null;
let dialogAction = null;
let puzzleActive = false;
let initialFen = game.fen();

const pieceGlyph = {
  wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
  bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟'
};
const files = ['a','b','c','d','e','f','g','h'];

function setEngineStatus(state, detail) {
  const el = $('engine-status');
  el.className = 'engine-indicator ' + state;
  el.innerHTML = '<i></i> ' + (state === 'ready' ? 'Stockfish ready' : state === 'error' ? 'Engine unavailable' : 'Engine loading');
  if (detail) el.title = detail;
}

engine.onStatus(setEngineStatus);

function squareOrder() {
  const ranks = orientation === 'white' ? [8,7,6,5,4,3,2,1] : [1,2,3,4,5,6,7,8];
  const cols = orientation === 'white' ? files : [...files].reverse();
  return { ranks, cols };
}

function renderCoordinates() {
  const { ranks, cols } = squareOrder();
  $('files-top').innerHTML = cols.map(f => '<span>' + f + '</span>').join('');
  $('files-bottom').innerHTML = cols.map(f => '<span>' + f + '</span>').join('');
  $('ranks-left').innerHTML = ranks.map(r => '<span>' + r + '</span>').join('');
  $('ranks-right').innerHTML = ranks.map(r => '<span>' + r + '</span>').join('');
}

function renderBoard() {
  const boardEl = $('board');
  const { ranks, cols } = squareOrder();
  const board = game.board();
  const squareMap = new Map();
  board.forEach((row, ri) => row.forEach((piece, ci) => {
    const square = files[ci] + (8 - ri);
    squareMap.set(square, piece);
  }));
  const history = game.history({ verbose: true });
  const last = history.at(-1);
  lastMove = last ? { from: last.from, to: last.to } : null;
  const frag = document.createDocumentFragment();

  for (const rank of ranks) {
    for (const file of cols) {
      const square = file + rank;
      const piece = squareMap.get(square);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'square ' + ((files.indexOf(file) + rank) % 2 === 0 ? 'dark' : 'light');
      cell.dataset.square = square;
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', square + (piece ? ' ' + (piece.color === 'w' ? 'white ' : 'black ') + piece.type : ' empty'));
      if (lastMove?.from === square || lastMove?.to === square) cell.classList.add('last-move');
      if (selected === square) cell.classList.add('selected');
      if (legalTargets.includes(square)) {
        const targetPiece = squareMap.get(square);
        cell.classList.add(targetPiece ? 'capture-target' : 'move-target');
      }
      if (game.isCheck() && piece?.type === 'k' && piece.color === game.turn()) cell.classList.add('in-check');
      if (piece) {
        const span = document.createElement('span');
        span.className = 'piece ' + (piece.color === 'w' ? 'white-piece' : 'black-piece');
        span.textContent = pieceGlyph[piece.color + piece.type];
        span.draggable = true;
        span.dataset.from = square;
        cell.append(span);
      }
      cell.addEventListener('click', () => onSquareClick(square));
      cell.addEventListener('dragover', event => { if (selected) event.preventDefault(); });
      cell.addEventListener('drop', event => {
        event.preventDefault();
        const from = event.dataTransfer.getData('text/plain') || selected;
        if (from) attemptMove(from, square);
      });
      const pieceSpan = cell.querySelector('.piece');
      if (pieceSpan) pieceSpan.addEventListener('dragstart', event => {
        event.dataTransfer.setData('text/plain', square);
        selected = square;
        legalTargets = game.moves({ square, verbose: true }).map(m => m.to);
      });
      frag.append(cell);
    }
  }
  boardEl.replaceChildren(frag);
  renderCoordinates();
  updateGameInfo();
}

function onSquareClick(square) {
  if (game.isGameOver()) return;
  const piece = game.get(square);
  if (selected && legalTargets.includes(square)) {
    attemptMove(selected, square);
    return;
  }
  if (piece && piece.color === game.turn()) {
    selected = square;
    legalTargets = game.moves({ square, verbose: true }).map(m => m.to);
  } else {
    selected = null;
    legalTargets = [];
  }
  renderBoard();
}

function attemptMove(from, to) {
  if (mode === 'fair' && engineGame) return;
  const piece = game.get(from);
  if (!piece || piece.color !== game.turn()) {
    selected = null; legalTargets = []; renderBoard(); return;
  }
  try {
    let move = game.move({ from, to, promotion: 'q' });
    if (!move) return;
    if (move.flags.includes('p')) {
      const choice = prompt('Promote pawn to q (queen), r (rook), b (bishop), or n (knight):', 'q');
      const promotion = ['q','r','b','n'].includes((choice || 'q').toLowerCase()) ? (choice || 'q').toLowerCase() : 'q';
      game.undo();
      move = game.move({ from, to, promotion });
    }
    redoStack = [];
    selected = null; legalTargets = [];
    recordMove();
    renderAll();
    if (puzzleActive) {
      if (game.isCheckmate()) {
        recordPuzzle();
        $('best-move-detail').textContent = 'Correct! You found the checkmate.';
        puzzleActive = false;
      } else {
        $('best-move-detail').textContent = 'Not quite. Try another move.';
      }
    }
    if (engineGame && game.turn() === 'b' && !game.isGameOver()) setTimeout(playEngineMove, 150);
    else if (mode !== 'fair' && !game.isGameOver()) analysePosition();
    if (game.isGameOver()) finishGame();
  } catch (error) {
    $('best-move-detail').textContent = 'Illegal move: ' + error.message;
  }
}

function updateGameInfo() {
  const turn = game.turn();
  $('side-to-move').textContent = turn === 'w' ? 'White' : 'Black';
  $('white-turn').classList.toggle('active', turn === 'w');
  $('black-turn').classList.toggle('active', turn === 'b');
  $('move-count').textContent = game.history().length + ' plies';
  $('undo').disabled = game.history().length === 0;
  $('redo').disabled = redoStack.length === 0;
  const history = game.history({ verbose: true });
  const moveRows = [];
  for (let i = 0; i < history.length; i += 2) {
    moveRows.push('<div class="move-row"><span class="move-number">' + (i / 2 + 1) + '.</span><span>' + history[i].san + '</span><span>' + (history[i + 1]?.san || '') + '</span></div>');
  }
  $('move-list').innerHTML = moveRows.length ? moveRows.join('') : '<p class="empty-state">Your moves will appear here.</p>';
  $('move-list').scrollTop = $('move-list').scrollHeight;
  const takenByWhite = history.filter(m => m.color === 'w' && m.captured).map(m => pieceGlyph['b' + m.captured]);
  const takenByBlack = history.filter(m => m.color === 'b' && m.captured).map(m => pieceGlyph['w' + m.captured]);
  $('captured-white').textContent = takenByWhite.join(' ') || '—';
  $('captured-black').textContent = takenByBlack.join(' ') || '—';
  $('position-status').textContent = game.isCheckmate() ? 'Checkmate' : game.isDraw() ? 'Draw' : game.isCheck() ? 'Check' : 'In play';
  $('white-subtitle').textContent = orientation === 'white' ? 'You' : 'Black side';
  $('black-subtitle').textContent = orientation === 'white' ? (engineGame ? 'Stockfish opponent' : 'Opponent') : 'You';
}

function renderAll() {
  renderBoard();
  updateGameInfo();
  $('position-explanation').textContent = 'Position changed. Run analysis for fresh engine lines.';
  $('best-move').textContent = 'Analysing…';
  $('best-move-detail').textContent = 'Stockfish is calculating the current position.';
  $('candidate-list').innerHTML = '<p class="muted">Waiting for engine…</p>';
  $('depth-label').textContent = 'Depth —';
}

function clearAnalysis() {
  engineLines = []; engineBest = null;
  $('eval-value').textContent = '—';
  $('eval-fill').style.height = '50%';
  $('candidate-list').innerHTML = '<p class="muted">Engine lines will appear here.</p>';
}

function renderAnalysis(result, fenTurn = game.turn()) {
  engineLines = result.lines || [];
  engineBest = result.bestmove;
  const top = engineLines[0];
  if (!top) {
    $('best-move').textContent = result.bestmove === '(none)' ? 'No legal moves' : 'No engine line';
    return;
  }
  const score = formatScore(top, fenTurn);
  $('eval-value').textContent = score;
  const cp = top.type === 'mate' ? (top.score > 0 ? 8 : -8) : top.score / 100;
  const whiteScore = fenTurn === 'w' ? cp : -cp;
  $('eval-fill').style.width = Math.max(4, Math.min(96, 50 + whiteScore * 8)) + '%';
  const move = uciToMove(result.bestmove);
  let san = result.bestmove;
  if (move) {
    const copy = new Chess(game.fen());
    try { san = copy.move(move).san; } catch {}
  }
  $('best-move').textContent = san;
  $('best-move-detail').textContent = 'Engine score ' + score + ' · depth ' + (top.depth || '—') + ' · ' + (top.type === 'mate' ? 'mate search' : 'centipawn evaluation');
  $('depth-label').textContent = 'Depth ' + (top.depth || '—');
  $('candidate-list').innerHTML = engineLines.map((line, index) => {
    const scoreText = formatScore(line, fenTurn);
    const pv = pvToSan(game, line.pv);
    return '<div class="candidate-row"><span class="candidate-index">' + (index + 1) + '</span><strong>' + (line.pv?.[0] || '—') + '</strong><span class="candidate-score">' + scoreText + '</span><small>' + (pv || 'No principal variation') + '</small></div>';
  }).join('');
  $('position-status').textContent = positionLabel(top, fenTurn);
  $('position-explanation').textContent = explainPosition(game, result.bestmove, engineLines) + ' Opening: ' + detectOpening(game.history({ verbose: true })) + '.';
}

async function analysePosition() {
  if (mode === 'fair' && !game.isGameOver()) {
    $('best-move').textContent = 'Fair-play mode';
    $('best-move-detail').textContent = 'Engine recommendations are disabled until the game is over.';
    return;
  }
  if (engineBusy) engine.stop();
  engineBusy = true;
  $('analyse-position').disabled = true;
  $('best-move').textContent = 'Thinking…';
  try {
    const settings = getState();
    const result = await engine.analyse(game.fen(), {
      depth: settings.depth,
      multiPV: settings.multiPV,
      onInfo: (info, lines) => {
        $('depth-label').textContent = 'Depth ' + info.depth;
        const sorted = lines;
        if (mode === 'fair' && !game.isGameOver()) return;
        if (sorted.length) {
          $('eval-value').textContent = formatScore(sorted[0], game.turn());
          $('candidate-list').innerHTML = sorted.map((line, i) => '<div class="candidate-row"><span class="candidate-index">' + (i + 1) + '</span><strong>' + (line.pv?.[0] || '—') + '</strong><span class="candidate-score">' + formatScore(line, game.turn()) + '</span><small>' + pvToSan(game, line.pv) + '</small></div>').join('');
        }
      }
    });
    if (mode === 'fair' && !game.isGameOver()) { clearAnalysis(); $('best-move').textContent = 'Fair-play mode active'; $('best-move-detail').textContent = 'Recommendations are hidden until the game ends.'; return; }
    renderAnalysis(result);
  } catch (error) {
    $('best-move').textContent = 'Engine error';
    $('best-move-detail').textContent = error.message;
    setEngineStatus('error', error.message);
  } finally {
    engineBusy = false;
    $('analyse-position').disabled = false;
  }
}

async function playEngineMove() {
  if (!engineGame || game.isGameOver()) return;
  try {
    const result = await engine.analyse(game.fen(), { depth: 12, multiPV: 1, skill: Number($('difficulty').value) });
    const move = uciToMove(result.bestmove);
    if (!move) return;
    game.move(move);
    recordMove();
    renderAll();
    if (game.isGameOver()) finishGame();
    else if (mode !== 'fair') analysePosition();
  } catch (error) {
    $('best-move-detail').textContent = 'Could not get an engine move: ' + error.message;
  }
}


async function reviewGame() {
  if (mode === 'fair' && !game.isGameOver()) {
    $('position-explanation').textContent = 'Game review is available after the competitive game has ended.';
    return;
  }
  const moves = game.history({ verbose: true });
  if (!moves.length) {
    $('position-explanation').textContent = 'Play or import a game before requesting a move review.';
    return;
  }
  const button = $('review-game');
  button.disabled = true;
  $('candidate-list').innerHTML = '<p class="muted">Reviewing every move with Stockfish…</p>';
  const replay = new Chess(initialFen);
  const rows = [];
  const whiteScore = (line, turn) => {
    if (!line) return 0;
    const value = line.type === 'mate' ? Math.sign(line.score) * 100000 : line.score;
    return turn === 'w' ? value : -value;
  };
  try {
    let before = await engine.analyse(replay.fen(), { depth: 9, multiPV: 1 });
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      replay.move({ from: move.from, to: move.to, promotion: move.promotion });
      const after = await engine.analyse(replay.fen(), { depth: 9, multiPV: 1 });
      const beforeCp = whiteScore(before.lines[0], move.color);
      const afterCp = whiteScore(after.lines[0], replay.turn());
      const loss = Math.max(0, move.color === 'w' ? beforeCp - afterCp : afterCp - beforeCp);
      const grade = classifyMove(loss);
      rows.push({ san: move.san, number: Math.floor(i / 2) + 1, color: move.color, grade, loss, before: beforeCp, after: afterCp });
      $('candidate-list').innerHTML = '<p class="muted">Reviewed ' + (i + 1) + ' / ' + moves.length + ' moves…</p>';
      before = after;
    }
    $('candidate-list').innerHTML = rows.map(row => '<div class="review-row"><span>' + row.number + (row.color === 'w' ? '.' : '…') + ' ' + row.san + '</span><strong>' + row.grade + '</strong><small>' + (row.before / 100).toFixed(2) + ' → ' + (row.after / 100).toFixed(2) + '</small></div>').join('');
    const counts = rows.reduce((acc, row) => (acc[row.grade] = (acc[row.grade] || 0) + 1, acc), {});
    $('position-explanation').textContent = 'Engine review completed at depth 9. ' + Object.entries(counts).map(([name, count]) => count + ' ' + name.toLowerCase()).join(', ') + '. Scores are approximate shallow-search comparisons and may change at greater depth.';
  } catch (error) {
    $('position-explanation').textContent = 'Game review failed: ' + error.message;
  } finally {
    button.disabled = false;
  }
}
$('review-game').addEventListener('click', reviewGame);

function finishGame() {
  engineGame = false;
  recordGame();
  const result = game.isCheckmate() ? (game.turn() === 'w' ? 'Black wins by checkmate.' : 'White wins by checkmate.') : 'The game is drawn.';
  $('best-move').textContent = result;
  $('best-move-detail').textContent = 'Game finished. You can now review the position with the engine.';
  if (mode === 'fair') analysePosition();
}

function resetGame() {
  game.reset();
  initialFen = game.fen();
  redoStack = [];
  selected = null; legalTargets = [];
  engineGame = false; puzzleActive = false;
  clearAnalysis();
  renderAll();
  if (mode !== 'fair') analysePosition();
}

function openTextDialog(title, placeholder, action) {
  $('dialog-title').textContent = title;
  $('dialog-input').value = '';
  $('dialog-input').placeholder = placeholder;
  dialogAction = action;
  $('text-dialog').showModal();
}
$('dialog-confirm').addEventListener('click', event => {
  event.preventDefault();
  const value = $('dialog-input').value.trim();
  if (!value) return;
  try {
    if (dialogAction === 'fen') { game.load(value); initialFen = game.fen(); }
    else if (dialogAction === 'pgn') { game.reset(); initialFen = game.fen(); game.loadPgn(value); }
    redoStack = []; selected = null; legalTargets = [];
    $('text-dialog').close();
    clearAnalysis(); renderAll();
    if (mode !== 'fair') analysePosition();
  } catch (error) {
    $('dialog-input').setCustomValidity('Could not import: ' + error.message);
    $('dialog-input').reportValidity();
    $('dialog-input').setCustomValidity('');
  }
});

$('undo').addEventListener('click', () => {
  const move = game.undo();
  if (move) { redoStack.push(move); selected = null; legalTargets = []; renderAll(); if (mode !== 'fair') analysePosition(); }
});
$('redo').addEventListener('click', () => {
  const move = redoStack.pop();
  if (move) { game.move({ from: move.from, to: move.to, promotion: move.promotion }); renderAll(); if (mode !== 'fair') analysePosition(); }
});
$('new-game').addEventListener('click', resetGame);
$('flip-board').addEventListener('click', () => { orientation = orientation === 'white' ? 'black' : 'white'; saveState({ orientation }); renderBoard(); });
$('copy-fen').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(game.fen()); $('copy-fen').textContent = '✓ Copied'; setTimeout(() => $('copy-fen').innerHTML = '▣ <span>Copy FEN</span>', 1200); }
  catch { openTextDialog('Current FEN', 'Copy the FEN below', null); $('dialog-input').value = game.fen(); }
});
$('import-fen').addEventListener('click', () => openTextDialog('Import FEN', 'Paste a valid FEN position…', 'fen'));
$('import-pgn').addEventListener('click', () => openTextDialog('Import PGN', 'Paste a PGN game…', 'pgn'));
$('export-pgn').addEventListener('click', () => downloadFile('chess-game.pgn', game.pgn(), 'application/x-chess-pgn'));
$('pgn-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]; if (!file) return;
  openTextDialog('Import PGN file', 'Review or edit the imported PGN…', 'pgn');
  $('dialog-input').value = await file.text();
  event.target.value = '';
});
function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  URL.revokeObjectURL(url);
}

document.querySelectorAll('.mode-tab').forEach(button => button.addEventListener('click', () => {
  mode = button.dataset.mode;
  document.querySelectorAll('.mode-tab').forEach(b => b.classList.toggle('active', b === button));
  $('training-panel').hidden = mode === 'fair';
  $('fair-note').hidden = mode !== 'fair';
  if (mode === 'fair' && !game.isGameOver()) engine.stop();
  $('analyse-position').textContent = mode === 'fair' ? 'Review finished game' : 'Analyse position →';
  if (mode === 'fair' && !game.isGameOver()) {
    $('best-move').textContent = 'Fair-play mode active';
    $('best-move-detail').textContent = 'No engine recommendations during a live competitive game.';
    $('candidate-list').innerHTML = '<p class="muted">Analysis is locked until the game ends.</p>';
    $('position-explanation').textContent = 'Record the moves and review the game afterwards.';
    clearAnalysis();
  } else analysePosition();
}));
$('analyse-position').addEventListener('click', analysePosition);
$('difficulty').value = String(getState().difficulty);
$('difficulty').addEventListener('change', () => saveState({ difficulty: Number($('difficulty').value) }));
$('play-engine').addEventListener('click', () => {
  if (mode === 'fair') return;
  if (game.history().length) {
    if (!confirm('Start a new game against Stockfish? Current game will be reset.')) return;
    resetGame();
  }
  engineGame = true;
  $('black-subtitle').textContent = 'Stockfish opponent';
  if (game.turn() === 'b') playEngineMove();
});
$('settings-open').addEventListener('click', () => $('settings-dialog').showModal());
$('engine-depth').value = getState().depth;
$('depth-output').value = getState().depth;
$('engine-depth').addEventListener('input', () => $('depth-output').value = $('engine-depth').value);
$('engine-depth').addEventListener('change', () => saveState({ depth: Number($('engine-depth').value) }));
$('engine-lines').value = String(getState().multiPV);
$('engine-lines').addEventListener('change', () => saveState({ multiPV: Number($('engine-lines').value) }));
$('hint-button').addEventListener('click', async () => {
  if (mode === 'fair' && !game.isGameOver()) { $('position-explanation').textContent = 'Hints are disabled during live fair-play games.'; return; }
  await analysePosition();
  if (engineBest) $('best-move-detail').textContent = 'Hint: look at ' + $('best-move').textContent + '. Check whether it creates a threat, wins material, or improves a piece.';
});
$('puzzle-button').addEventListener('click', () => {
  if (mode === 'fair') return;
  game.load('7k/8/5KQ1/8/8/8/8/8 w - - 0 1');
  initialFen = game.fen();
  engineGame = false; puzzleActive = true; redoStack = [];
  clearAnalysis(); renderAll();
  $('best-move').textContent = 'White to move';
  $('best-move-detail').textContent = 'Puzzle: find the forced checkmate in one move.';
});
$('camera-button').addEventListener('click', async () => {
  const video = $('camera-preview'); const note = $('camera-note');
  if (cameraStream) {
    cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null; video.hidden = true; note.hidden = true;
    $('camera-button').innerHTML = '◎ <span>Camera preview</span>';
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = cameraStream; video.hidden = false; note.hidden = false;
    $('camera-button').innerHTML = '× <span>Stop camera</span>';
  } catch (error) {
    note.hidden = false;
    note.textContent = 'Camera unavailable: ' + error.message + '. You can still enter moves manually or import FEN/PGN.';
  }
});

window.addEventListener('beforeunload', () => cameraStream?.getTracks().forEach(track => track.stop()));

renderAll();
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline cache unavailable', error));
engine.init().then(ok => { if (ok && mode !== 'fair') analysePosition(); });
