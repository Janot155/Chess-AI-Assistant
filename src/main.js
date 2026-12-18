import { Chess } from 'chess.js';
import { ChessEngine } from './engine.js';
import { uciToMove, pvToSan, formatScore, positionLabel, explainPosition, detectOpening, classifyMove, moveEvaluationLoss, scoreFromWhitePerspective } from './assistant.js';
import { lookupOpening, searchOpenings, getOpeningCount } from './opening-book.js';
import { fetchMasterStudySet, fetchMasterGamePgn } from './master-explorer.js';
import './style.css';
import { getState, saveState, recordGame, saveGame, recordMistake, deleteSavedGame, recordMove, recordPuzzle } from './storage.js';

const $ = id => document.getElementById(id);
const game = new Chess();
const engine = new ChessEngine();
let mode = 'analysis';
let playerColor = getState().playerColor || 'w';
let orientation = getState().orientation || (playerColor === 'w' ? 'white' : 'black');
let showArrows = getState().showArrows !== false;
let showAltArrows = Boolean(getState().showAltArrows);
let selectedLineIndex = 0;
let selected = null;
let legalTargets = [];
let lastMove = null;
let redoStack = [];
let engineLines = [];
let engineBest = null;
let engineBusy = false;
let analysisRequestId = 0;
let engineGame = false;
let cameraStream = null;
let dialogAction = null;
let puzzleActive = false;
let initialFen = game.fen();
let masterStudyData = null;
let masterSaveBusy = false;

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

function squarePoint(square) {
  const fileIndex = files.indexOf(square[0]);
  const rank = Number(square[1]);
  const col = orientation === 'white' ? fileIndex : 7 - fileIndex;
  const row = orientation === 'white' ? 8 - rank : rank - 1;
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

function updateMoveArrows() {
  const boardEl = $('board');
  if (!boardEl) return;
  boardEl.querySelector('.move-arrows')?.remove();
  if (!showArrows || !engineLines.length) return;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 800 800');
  svg.setAttribute('class', 'move-arrows');
  svg.setAttribute('aria-hidden', 'true');
  const defs = document.createElementNS(svgNS, 'defs');
  for (const [id, fill, width] of [['arrow-head-best','#a8ef78','5'],['arrow-head-alt','#f3c66b','4.5']]) {
    const marker = document.createElementNS(svgNS, 'marker');
    marker.setAttribute('id', id); marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '8'); marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', width); marker.setAttribute('markerHeight', width);
    marker.setAttribute('orient', 'auto-start-reverse');
    const head = document.createElementNS(svgNS, 'path');
    head.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    head.setAttribute('fill', fill); marker.append(head); defs.append(marker);
  }
  svg.append(defs);
  const chosen = engineLines[selectedLineIndex] || engineLines[0];
  const lines = [chosen];
  if (showAltArrows) engineLines.forEach((line,index)=>{ if(line!==chosen && index!==selectedLineIndex) lines.push(line); });
  const drawn = new Set();
  lines.forEach((line,index)=>{
    const move = uciToMove(line?.pv?.[0]);
    if(!move || drawn.has(move.from+move.to)) return;
    drawn.add(move.from+move.to);
    const from=squarePoint(move.from), to=squarePoint(move.to), alt=index>0;
    const lineEl=document.createElementNS(svgNS,'line');
    lineEl.setAttribute('x1',String(from.x)); lineEl.setAttribute('y1',String(from.y));
    lineEl.setAttribute('x2',String(to.x)); lineEl.setAttribute('y2',String(to.y));
    lineEl.setAttribute('class','move-arrow'+(alt?' alternative':' best'));
    lineEl.setAttribute('marker-end',alt?'url(#arrow-head-alt)':'url(#arrow-head-best)');
    const dot=document.createElementNS(svgNS,'circle');
    dot.setAttribute('cx',String(from.x)); dot.setAttribute('cy',String(from.y));
    dot.setAttribute('r',alt?'17':'21'); dot.setAttribute('class','arrow-start'+(alt?' alternative':' best'));
    svg.append(lineEl,dot);
  });
  boardEl.append(svg);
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
  updateMoveArrows();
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

function attemptMove(from,to) {
  if(mode==='fair' && engineGame) return;
  if(engineGame && game.turn()!==playerColor) {
    $('best-move-detail').textContent='Wait for Stockfish to finish its move.';
    return;
  }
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
    if (engineGame && game.turn() !== playerColor && !game.isGameOver()) setTimeout(playEngineMove, 150);
    else if (mode !== 'fair' && !game.isGameOver()) analysePosition();
    if (game.isGameOver()) finishGame();
  } catch (error) {
    $('best-move-detail').textContent = 'Illegal move: ' + error.message;
  }
}

function updateGameInfo() {
  const turn = game.turn();
  $('side-to-move').textContent = turn === 'w' ? 'White' : 'Black';
  const topColor = orientation === 'white' ? 'b' : 'w';
  const bottomColor = topColor === 'w' ? 'b' : 'w';
  const playerName = color => color === playerColor ? (color === 'w' ? 'You · White' : 'You · Black') : (color === 'w' ? 'White' : 'Black');
  const playerSubtitle = color => engineGame && color !== playerColor ? 'Stockfish opponent' : color === playerColor ? 'Your side' : 'Opponent side';
  const paintPlayerCard = (prefix,color) => {
    const isWhite=color==='w';
    $(prefix+'-avatar').textContent=isWhite?'♔':'♚';
    $(prefix+'-label').textContent=playerName(color);
    $(prefix+'-subtitle').textContent=playerSubtitle(color);
    $(prefix+'-turn').classList.toggle('active',turn===color);
  };
  paintPlayerCard('top-player',topColor);
  paintPlayerCard('bottom-player',bottomColor);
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
  renderSavedGames();
}

function renderAll() {
  analysisRequestId += 1;
  engine.stop('The board position changed.');
  engineLines=[]; engineBest=null; selectedLineIndex=0;
  renderBoard();
  updateMoveArrows();
  $('apply-best-move').disabled=true;
  updateGameInfo();
  $('position-explanation').textContent = 'Position changed. Run analysis for fresh engine lines.';
  $('best-move').textContent = 'Analysing…';
  $('best-move-detail').textContent = 'Stockfish is calculating the current position.';
  $('candidate-list').innerHTML = '<p class="muted">Waiting for engine…</p>';
  $('depth-label').textContent = 'Depth —';
}

function clearAnalysis() {
  engineLines=[]; engineBest=null; selectedLineIndex=0;
  $('eval-value').textContent='—';
  $('eval-fill').style.width='50%';
  $('candidate-list').innerHTML='<p class="muted">Engine lines will appear here.</p>';
  $('apply-best-move').disabled=true;
  updateMoveArrows();
}

function firstMoveSan(line) {
  const move=uciToMove(line?.pv?.[0]);
  if(!move) return line?.pv?.[0]||'—';
  const copy=new Chess(game.fen());
  try{return copy.move(move).san;}catch{return line.pv[0];}
}

function renderCandidates(lines,fenTurn=game.turn()) {
  selectedLineIndex=Math.max(0,Math.min(selectedLineIndex,lines.length-1));
  $('candidate-list').innerHTML=lines.map((line,index)=>{
    const scoreText=formatScore(line,fenTurn), pv=pvToSan(game,line.pv);
    return '<button type="button" class="candidate-row" data-line-index="'+index+'" aria-pressed="'+(index===selectedLineIndex)+'"><span class="candidate-index">'+(index+1)+'</span><strong>'+firstMoveSan(line)+'</strong><span class="candidate-score">'+scoreText+'</span><small>'+(pv||'No principal variation')+'</small></button>';
  }).join('');
  $('candidate-list').querySelectorAll('[data-line-index]').forEach(row=>{
    row.addEventListener('click',()=>{
      selectedLineIndex=Number(row.dataset.lineIndex);
      $('candidate-list').querySelectorAll('[data-line-index]').forEach(item=>item.setAttribute('aria-pressed',String(item===row)));
      updateMoveArrows();
      const chosen=engineLines[selectedLineIndex];
      $('best-move-detail').textContent='Selected line '+(selectedLineIndex+1)+': '+(pvToSan(game,chosen?.pv)||'No continuation')+'. The green arrow shows its first move.';
    });
  });
  updateMoveArrows();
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
  $('best-move-detail').textContent = 'Engine score ' + score + ' · depth ' + (top.depth || '—') + ' · ' + (top.type === 'mate' ? 'mate search' : 'centipawn evaluation') + '. Green arrow = selected engine move; gold arrows = alternatives.';
  $('apply-best-move').disabled=!move;
  $('depth-label').textContent = 'Depth ' + (top.depth || '—');
  selectedLineIndex=0;
  renderCandidates(engineLines,fenTurn);
  $('apply-best-move').disabled=!move;
  $('position-status').textContent = positionLabel(top, fenTurn);
  const opening = lookupOpening(game.fen());
  const fallbackOpening = detectOpening(game.history({ verbose: true }));
  $('opening-name').textContent = opening?.name || fallbackOpening;
  $('opening-meta').textContent = opening
    ? opening.eco + ' · ' + opening.plies + ' plies · matched by board position'
    : 'No exact named-position match yet · ' + getOpeningCount().toLocaleString() + ' lines searchable';
  $('position-explanation').textContent = explainPosition(game, result.bestmove, engineLines) +
    ' Opening: ' + (opening ? opening.name + ' (' + opening.eco + ')' : fallbackOpening) + '.';
}

async function analysePosition() {
  if (mode === 'fair' && !game.isGameOver()) {
    $('best-move').textContent = 'Fair-play mode';
    $('best-move-detail').textContent = 'Engine recommendations are disabled until the game is over.';
    return;
  }

  const requestId = ++analysisRequestId;
  const analysedFen = game.fen();
  engineBusy = true;
  $('analyse-position').disabled = true;
  $('best-move').textContent = 'Thinking…';
  $('best-move-detail').textContent = 'Stockfish is evaluating the position.';

  try {
    const settings = getState();
    const result = await engine.analyse(analysedFen, {
      depth: settings.depth,
      multiPV: settings.multiPV,
      onInfo: (info, lines) => {
        if (requestId !== analysisRequestId || analysedFen !== game.fen()) return;
        if (mode === 'fair' && !game.isGameOver()) return;
        $('depth-label').textContent = 'Depth ' + info.depth;
        if (lines.length) {
          $('eval-value').textContent = formatScore(lines[0], game.turn());
          engineLines = lines;
          renderCandidates(lines, game.turn());
          $('apply-best-move').disabled = !uciToMove(lines[0]?.pv?.[0]);
        }
      }
    });

    if (requestId !== analysisRequestId || analysedFen !== game.fen()) return;
    if (mode === 'fair' && !game.isGameOver()) {
      clearAnalysis();
      $('best-move').textContent = 'Fair-play mode active';
      $('best-move-detail').textContent = 'Recommendations are hidden until the game ends.';
      return;
    }
    renderAnalysis(result);
  } catch (error) {
    if (requestId !== analysisRequestId || error.name === 'AbortError') return;
    $('best-move').textContent = 'Engine error';
    $('best-move-detail').textContent = error.message;
    setEngineStatus('error', error.message);
  } finally {
    if (requestId === analysisRequestId) {
      engineBusy = false;
      $('analyse-position').disabled = false;
    }
  }
}

async function playEngineMove() {
  if (!engineGame || game.isGameOver() || game.turn()===playerColor) return;
  const engineFen=game.fen();
  try {
    const result = await engine.analyse(engineFen, { depth: 12, multiPV: 1, skill: Number($('difficulty').value) });
    if(!engineGame || game.fen()!==engineFen || game.turn()===playerColor) return;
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
  const reviewFen = game.fen();
  const reviewToken = ++analysisRequestId;
  const replay = new Chess(initialFen);
  const rows = [];
  button.disabled = true;
  $('candidate-list').innerHTML = '<p class="muted">Reviewing every move with Stockfish…</p>';

  try {
    let before = await engine.analyse(replay.fen(), { depth: 11, multiPV: 1 });
    for (let i = 0; i < moves.length; i++) {
      if (reviewToken !== analysisRequestId || game.fen() !== reviewFen) {
        throw new DOMException('The board changed during review.', 'AbortError');
      }

      const move = moves[i];
      const beforeTurn = replay.turn();
      replay.move({ from: move.from, to: move.to, promotion: move.promotion });
      const afterTurn = replay.turn();
      const after = await engine.analyse(replay.fen(), { depth: 11, multiPV: 1 });
      const beforeWhite = scoreFromWhitePerspective(before.lines[0], beforeTurn);
      const afterWhite = scoreFromWhitePerspective(after.lines[0], afterTurn);
      const loss = moveEvaluationLoss(before.lines[0], beforeTurn, after.lines[0], afterTurn, move.color);
      const grade = classifyMove(loss);

      rows.push({
        san: move.san,
        number: Math.floor(i / 2) + 1,
        color: move.color,
        grade,
        loss,
        before: beforeWhite,
        after: afterWhite
      });
      $('candidate-list').innerHTML = '<p class="muted">Reviewed ' + (i + 1) + ' / ' + moves.length + ' moves…</p>';
      before = after;
    }

    $('candidate-list').replaceChildren();
    rows.forEach(row => {
      const item = document.createElement('div');
      item.className = 'review-row';
      const moveText = document.createElement('span');
      moveText.textContent = row.number + (row.color === 'w' ? '.' : '…') + ' ' + row.san;
      const gradeText = document.createElement('strong');
      gradeText.textContent = row.grade;
      const scoreText = document.createElement('small');
      scoreText.textContent = 'White eval: ' + (row.before / 100).toFixed(2) + ' → ' + (row.after / 100).toFixed(2);
      item.append(moveText, gradeText, scoreText);
      $('candidate-list').append(item);
    });

    rows.filter(row => row.loss >= 45).slice(-20).forEach(row => {
      recordMistake({
        san: row.san,
        moveNumber: row.number,
        color: row.color,
        grade: row.grade,
        lossCp: Math.round(row.loss),
        savedAt: new Date().toISOString()
      });
    });

    const counts = rows.reduce((acc, row) => (acc[row.grade] = (acc[row.grade] || 0) + 1, acc), {});
    const mistakes = rows.filter(row => row.loss >= 45).length;
    $('position-explanation').textContent = 'Review completed at depth 11. ' +
      Object.entries(counts).map(([name, count]) => count + ' ' + name.toLowerCase()).join(', ') +
      '. ' + mistakes + ' notable mistakes were added to your local practice history. Scores are approximate and may change at deeper searches.';
  } catch (error) {
    if (error.name !== 'AbortError') $('position-explanation').textContent = 'Game review failed: ' + error.message;
  } finally {
    button.disabled = false;
  }
}
$('review-game').addEventListener('click', reviewGame);

function renderSavedGames() {
  const saved = Array.isArray(getState().savedGames) ? getState().savedGames : [];
  $('saved-game-count').textContent = saved.length + ' / 30';
  const list = $('saved-games-list');
  list.replaceChildren();
  if (!saved.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'Saved games will appear here.';
    list.append(empty);
    return;
  }

  saved.slice(0, 8).forEach(entry => {
    const row = document.createElement('div');
    row.className = 'saved-game-row';
    const copy = document.createElement('div');
    copy.className = 'saved-game-copy';
    const title = document.createElement('strong');
    title.textContent = entry.opening || 'Saved chess game';
    const date = document.createElement('small');
    const savedDate = entry.savedAt ? new Date(entry.savedAt) : null;
    date.textContent = (savedDate && !Number.isNaN(savedDate.valueOf()) ? savedDate.toLocaleDateString() : 'Saved') + ' · ' + (entry.result || 'Game');
    copy.append(title, date);

    const load = document.createElement('button');
    load.type = 'button';
    load.textContent = 'Load';
    load.addEventListener('click', () => loadSavedGame(entry));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = 'Delete saved game';
    remove.addEventListener('click', () => {
      deleteSavedGame(entry.id);
      renderSavedGames();
    });
    row.append(copy, load, remove);
    list.append(row);
  });
}

function loadSavedGame(entry) {
  try {
    game.load(entry.startFen || new Chess().fen());
    initialFen = game.fen();
    game.loadPgn(entry.pgn);
    engineGame = false;
    puzzleActive = false;
    redoStack = [];
    selected = null;
    legalTargets = [];
    clearAnalysis();
    renderAll();
    if (mode !== 'fair') analysePosition();
  } catch (error) {
    $('position-explanation').textContent = 'Could not load saved game: ' + error.message;
  }
}

function saveCurrentGame() {
  if (!game.history().length) {
    $('position-explanation').textContent = 'Play at least one move before saving this game.';
    return;
  }
  const opening = lookupOpening(game.fen());
  saveGame({
    pgn: game.pgn(),
    result: game.isGameOver() ? (game.isCheckmate() ? 'Checkmate' : 'Draw') : 'In progress',
    opening: opening?.name || detectOpening(game.history({ verbose: true })),
    startFen: initialFen
  });
  renderSavedGames();
  $('position-explanation').textContent = 'Game saved to your local library on this device.';
}

function loadOpeningLine(entry) {
  try {
    game.reset();
    initialFen = game.fen();
    game.loadPgn(entry.pgn);
    engineGame = false;
    puzzleActive = false;
    redoStack = [];
    selected = null;
    legalTargets = [];
    clearAnalysis();
    renderAll();
    if (mode !== 'fair') analysePosition();
  } catch (error) {
    $('position-explanation').textContent = 'Could not load opening line: ' + error.message;
  }
}

function renderOpeningSearch(query = '') {
  const results = searchOpenings(query, 8);
  const container = $('opening-results');
  container.replaceChildren();

  if (!results.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No opening found. Try a name, ECO code or move.';
    container.append(empty);
    return;
  }

  results.forEach(entry => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'opening-result';
    const eco = document.createElement('span');
    eco.className = 'opening-eco';
    eco.textContent = entry.eco;
    const copy = document.createElement('span');
    copy.className = 'opening-result-copy';
    const title = document.createElement('strong');
    title.textContent = entry.name;
    const line = document.createElement('small');
    line.textContent = entry.pgn;
    copy.append(title, line);
    const action = document.createElement('span');
    action.className = 'opening-eco';
    action.textContent = 'LOAD ↗';
    button.append(eco, copy, action);
    button.addEventListener('click', () => loadOpeningLine(entry));
    container.append(button);
  });
}

function makeMasterGameCard(meta, index) {
  const card = document.createElement('article');
  card.className = 'master-game-card';

  const top = document.createElement('div');
  top.className = 'master-game-top';
  const position = document.createElement('span');
  position.className = 'master-game-index';
  position.textContent = String(index + 1).padStart(2, '0');
  const matchup = document.createElement('strong');
  matchup.textContent = meta.white.name + ' vs ' + meta.black.name;
  top.append(position, matchup);

  const ratings = document.createElement('div');
  ratings.className = 'master-game-ratings';
  ratings.textContent = 'White ' + (meta.white.rating || '—') + ' · Black ' + (meta.black.rating || '—');
  const metadata = document.createElement('small');
  metadata.className = 'master-game-meta';
  metadata.textContent = [meta.year || '', meta.month || '', meta.branch || 'Master position'].filter(Boolean).join(' · ');
  const result = document.createElement('small');
  result.className = 'master-game-result';
  result.textContent = meta.winner === 'white' ? 'White won' : meta.winner === 'black' ? 'Black won' : 'Draw';

  const actions = document.createElement('div');
  actions.className = 'master-game-actions';
  const replay = document.createElement('button');
  replay.type = 'button';
  replay.textContent = 'Replay game';
  replay.addEventListener('click', () => openMasterGame(meta));
  const save = document.createElement('button');
  save.type = 'button';
  save.textContent = 'Save';
  save.addEventListener('click', () => saveMasterGame(meta, save));
  actions.append(replay, save);
  card.append(top, ratings, metadata, result, actions);
  return card;
}

function renderMasterExplorer(data, sideToMove, searchedFen) {
  const container = $('master-explorer-results');
  container.replaceChildren();
  const number = value => new Intl.NumberFormat().format(value);
  const total = data.white + data.draws + data.black;
  const summary = document.createElement('p');
  summary.className = 'master-summary';
  summary.textContent = game.fen() === searchedFen
    ? number(total) + ' master games found in the current position · White ' + number(data.white) + ' wins · ' + number(data.draws) + ' draws · Black ' + number(data.black) + ' wins.'
    : 'These results belong to the previous board position.';
  container.append(summary);

  const movesHeading = document.createElement('div');
  movesHeading.className = 'subheading';
  movesHeading.textContent = 'Most common master continuations';
  container.append(movesHeading);

  if (data.moves.length) {
    data.moves.slice(0, 5).forEach(move => {
      const played = move.white + move.draws + move.black;
      const sideWins = sideToMove === 'w' ? move.white : move.black;
      const scoreRate = played ? Math.round((sideWins + move.draws / 2) / played * 100) : 0;
      const row = document.createElement('div');
      row.className = 'master-move-row';
      const san = document.createElement('strong');
      san.textContent = move.san;
      const details = document.createElement('small');
      details.textContent = number(played) + ' games' + (move.averageRating ? ' · avg ' + Math.round(move.averageRating) : '');
      const percentage = document.createElement('span');
      percentage.textContent = scoreRate + '% score';
      row.append(san, details, percentage);
      container.append(row);
    });
  } else {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No recorded master moves were found for this position.';
    container.append(empty);
  }

  const gameHeading = document.createElement('div');
  gameHeading.className = 'master-games-heading';
  const gameTitle = document.createElement('strong');
  gameTitle.textContent = 'Games played by masters';
  const gameCount = document.createElement('span');
  gameCount.textContent = data.games.length + ' / 20 games';
  gameHeading.append(gameTitle, gameCount);
  container.append(gameHeading);

  const note = document.createElement('p');
  note.className = 'master-summary';
  note.textContent = 'Searched ' + data.searchedPositions + ' related positions. Games are ranked by player rating and can be replayed or saved locally.';
  container.append(note);

  const saveAll = document.createElement('button');
  saveAll.type = 'button';
  saveAll.className = 'secondary-button master-save-all';
  saveAll.textContent = 'Save all ' + data.games.length + ' games to my library';
  saveAll.disabled = !data.games.length;
  saveAll.addEventListener('click', () => saveAllMasterGames(saveAll));
  container.append(saveAll);

  const gameList = document.createElement('div');
  gameList.className = 'master-games-list';
  if (!data.games.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No complete master games were returned. Try another opening or position.';
    gameList.append(empty);
  } else {
    data.games.forEach((meta, index) => gameList.append(makeMasterGameCard(meta, index)));
  }
  container.append(gameList);

  if (data.branchErrors?.length) {
    const warning = document.createElement('p');
    warning.className = 'fine-print';
    warning.textContent = 'Some related positions could not be loaded: ' + data.branchErrors.join(' · ');
    container.append(warning);
  }
}

function masterGameTitle(meta) {
  return meta.white.name + ' vs ' + meta.black.name;
}

async function openMasterGame(meta) {
  if (mode === 'fair' && !game.isGameOver()) {
    $('master-explorer-results').textContent = 'Do not load engine study material during a live fair-play game.';
    return;
  }
  try {
    const pgn = await fetchMasterGamePgn(meta.id);
    const preview = new Chess();
    preview.loadPgn(pgn);
    if (game.history().length && !game.isGameOver() && !confirm('Load this master game on the board? Your current position will be replaced.')) return;
    game.reset();
    initialFen = game.fen();
    game.loadPgn(pgn);
    engineGame = false;
    puzzleActive = false;
    redoStack = [];
    selected = null;
    legalTargets = [];
    clearAnalysis();
    renderAll();
    $('best-move-detail').textContent = 'Studying ' + masterGameTitle(meta) + ' · ' + (meta.year || '') + '. Use Undo/Redo to move through the game.';
    if (mode !== 'fair') analysePosition();
  } catch (error) {
    $('master-explorer-results').textContent = 'Could not open master game: ' + error.message;
  }
}

async function saveMasterGame(meta, button) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Saving…';
  try {
    const pgn = await fetchMasterGamePgn(meta.id);
    saveGame({
      pgn,
      result: 'Master game · ' + (meta.year || 'Archive'),
      opening: masterGameTitle(meta),
      startFen: new Chess().fen()
    });
    renderSavedGames();
    button.textContent = 'Saved ✓';
  } catch (error) {
    button.textContent = 'Retry';
    button.title = error.message;
  } finally {
    button.disabled = false;
    if (button.textContent === 'Saving…') button.textContent = original;
  }
}

async function saveAllMasterGames(button) {
  if (masterSaveBusy || !masterStudyData?.games?.length) return;
  masterSaveBusy = true;
  button.disabled = true;
  let saved = 0;
  let failed = 0;
  try {
    for (let index = 0; index < masterStudyData.games.length; index += 1) {
      const meta = masterStudyData.games[index];
      button.textContent = 'Saving ' + (index + 1) + ' / ' + masterStudyData.games.length + '…';
      try {
        const pgn = await fetchMasterGamePgn(meta.id);
        saveGame({
          pgn,
          result: 'Master game · ' + (meta.year || 'Archive'),
          opening: masterGameTitle(meta),
          startFen: new Chess().fen()
        });
        saved += 1;
      } catch {
        failed += 1;
      }
    }
    renderSavedGames();
    button.textContent = 'Saved ' + saved + ' games' + (failed ? ' · ' + failed + ' failed' : '');
  } finally {
    masterSaveBusy = false;
    button.disabled = false;
  }
}

async function exploreMasterGames() {
  if (mode === 'fair' && !game.isGameOver()) {
    $('master-explorer-results').textContent = 'Master-game hints are disabled during a live fair-play game.';
    return;
  }
  const button = $('master-explorer-button');
  const searchedFen = game.fen();
  button.disabled = true;
  button.textContent = 'Searching five positions…';
  $('master-explorer-results').textContent = 'Searching the current position and its four most popular continuations…';
  masterStudyData = null;
  try {
    const data = await fetchMasterStudySet(searchedFen, {
      maxPositions: 5,
      gamesPerPosition: 4,
      onProgress: (done, total, found) => {
        if (game.fen() === searchedFen) {
          $('master-explorer-results').textContent = 'Searched ' + done + ' / ' + total + ' positions · found ' + found + ' games…';
        }
      }
    });
    masterStudyData = data;
    renderMasterExplorer(data, searchedFen.split(/\s+/)[1] || 'w', searchedFen);
  } catch (error) {
    $('master-explorer-results').textContent = error.message + ' The offline opening library is still available above.';
  } finally {
    button.disabled = false;
    button.textContent = 'Find up to 20 master games from this position';
  }
}
$('master-explorer-button').addEventListener('click', exploreMasterGames);
$('opening-search').addEventListener('input', () => renderOpeningSearch($('opening-search').value));
$('save-game').addEventListener('click', saveCurrentGame);
function finishGame() {
  engineGame = false;
  const result = game.isCheckmate() ? (game.turn() === 'w' ? 'Black wins by checkmate.' : 'White wins by checkmate.') : 'The game is drawn.';
  const opening = lookupOpening(game.fen());
  recordGame({
    pgn: game.pgn(),
    result,
    opening: opening?.name || detectOpening(game.history({ verbose: true })),
    startFen: initialFen
  });
  renderBoard();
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
$('flip-board').addEventListener('click',()=>{orientation=orientation==='white'?'black':'white';saveState({orientation});renderBoard();});
$('player-color').value=playerColor;
$('player-color').addEventListener('change',()=>{
  const nextColor=$('player-color').value==='b'?'b':'w';
  if(nextColor===playerColor)return;
  if(engineGame && game.history().length && !confirm('Changing your side will restart the game against Stockfish. Continue?')){
    $('player-color').value=playerColor;return;
  }
  playerColor=nextColor;
  orientation=playerColor==='w'?'white':'black';
  saveState({playerColor,orientation});
  if(engineGame){game.reset();initialFen=game.fen();redoStack=[];engineGame=false;}
  selected=null;legalTargets=[];
  renderAll();
  if(mode!=='fair')analysePosition();
});
$('show-arrows').checked=showArrows;
$('show-arrows').addEventListener('change',()=>{
  showArrows=$('show-arrows').checked;saveState({showArrows});updateMoveArrows();
});
$('show-alt-arrows').checked=showAltArrows;
$('show-alt-arrows').addEventListener('change',()=>{
  showAltArrows=$('show-alt-arrows').checked;saveState({showAltArrows});updateMoveArrows();
});
$('apply-best-move').addEventListener('click',()=>{
  const line=engineLines[selectedLineIndex]||engineLines[0];
  const move=uciToMove(line?.pv?.[0]||engineBest);
  if(move)attemptMove(move.from,move.to);
});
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
  $('master-explorer-button').disabled = mode === 'fair' && !game.isGameOver();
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
  engineGame=true;
  renderBoard();
  if(game.turn()!==playerColor)playEngineMove();
  else if(mode!=='fair')analysePosition();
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

$('opening-count').textContent = getOpeningCount().toLocaleString() + ' lines';
renderOpeningSearch('');
renderSavedGames();
renderAll();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  const refreshFlag = 'chesslab-sw-refresh';
  if (sessionStorage.getItem(refreshFlag) === '1') sessionStorage.removeItem(refreshFlag);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || sessionStorage.getItem(refreshFlag) === '1') return;
    sessionStorage.setItem(refreshFlag, '1');
    window.location.reload();
  });

  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .then(async registration => {
      try { await registration.update(); }
      catch (error) { console.warn('Service worker update check failed', error); }

      const activate = worker => worker?.postMessage({ type: 'SKIP_WAITING' });
      activate(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        installing?.addEventListener('statechange', () => {
          if (installing.state === 'installed') activate(installing);
        });
      });
    })
    .catch(error => console.warn('Offline cache unavailable', error));
}

engine.init().then(ok => { if (ok && mode !== 'fair') analysePosition(); });
