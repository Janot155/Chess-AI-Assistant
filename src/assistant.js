const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export function uciToMove(uci) {
  if (!uci || uci === '(none)' || uci.length < 4) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci[4] ? { promotion: uci[4] } : {}) };
}

export function pvToSan(game, pv = []) {
  const copy = game.clone();
  const result = [];
  for (const uci of pv.slice(0, 8)) {
    const move = uciToMove(uci);
    if (!move) break;
    try {
      const made = copy.move(move);
      result.push(made.san);
    } catch { break; }
  }
  return result.join(' ');
}

export function formatScore(line, turn = 'w') {
  if (!line) return '—';
  if (line.type === 'mate') {
    const mate = turn === 'w' ? line.score : -line.score;
    return mate > 0 ? 'M' + mate : '−M' + Math.abs(mate);
  }
  const pawns = (turn === 'w' ? line.score : -line.score) / 100;
  return (pawns > 0 ? '+' : '') + pawns.toFixed(2);
}

export function positionLabel(line, turn = 'w') {
  if (!line) return 'Unanalysed';
  if (line.type === 'mate') return (turn === 'w' ? line.score : -line.score) > 0 ? 'Forced mate' : 'Getting mated';
  const score = (turn === 'w' ? line.score : -line.score) / 100;
  if (score > 1.5) return 'White is better';
  if (score < -1.5) return 'Black is better';
  if (score > 0.35) return 'Small white edge';
  if (score < -0.35) return 'Small black edge';
  return 'Approximately equal';
}

export function explainPosition(game, best, lines) {
  if (!best) return 'The engine has not returned a principal variation yet.';
  const move = uciToMove(best);
  const piece = move ? game.get(move.from) : null;
  const legal = move ? game.moves({ square: move.from, verbose: true }).find(m => m.to === move.to) : null;
  const reasons = [];
  if (legal?.captured) reasons.push('wins material by capturing the ' + PIECE_NAMES[legal.captured] + '.');
  if (legal?.san?.includes('+')) reasons.push('gives check and makes the opponent respond to a direct threat.');
  if (legal?.san?.includes('#')) reasons.push('delivers checkmate.');
  if (piece?.type === 'n' || piece?.type === 'b') reasons.push('develops or repositions a minor piece toward more active squares.');
  if (piece?.type === 'r') reasons.push('improves rook activity and may contest an open or semi-open file.');
  if (piece?.type === 'p') reasons.push('changes the pawn structure and can gain space or open lines.');
  if (piece?.type === 'q') reasons.push('uses the queen to create pressure; check that it cannot be chased or trapped.');
  if (!reasons.length) reasons.push('is the engine’s top choice in this position after its current search.');
  const alternatives = lines.slice(1, 3).map(line => pvToSan(game, line.pv)).filter(Boolean);
  return 'Stockfish prefers ' + (legal?.san || best) + ': ' + reasons.join(' ') +
    (alternatives.length ? ' Other candidate continuations: ' + alternatives.join(' · ') + '.' : '') +
    ' The principal variation is a calculated line, not a guarantee that every reply will be played.';
}

export function detectOpening(history) {
  const san = history.slice(0, 8).map(m => m.san).join(' ');
  const openings = [
    { line: 'e4 e5 Nf3 Nc6 Bc4', name: 'Italian Game' },
    { line: 'e4 e5 Nf3 Nc6 Bb5', name: 'Ruy Lopez' },
    { line: 'e4 c5', name: 'Sicilian Defense' },
    { line: 'e4 e6', name: 'French Defense' },
    { line: 'e4 c6', name: 'Caro-Kann Defense' },
    { line: 'd4 d5 c4', name: "Queen's Gambit" },
    { line: 'd4 Nf6 c4 g6', name: "King's Indian Defense setup" },
    { line: 'd4 Nf6 Bf4', name: 'London System' },
    { line: 'c4', name: 'English Opening' }
  ];
  return openings.find(item => san.startsWith(item.line))?.name || (history.length < 2 ? 'Opening not identified yet' : 'Unclassified opening');
}

export function classifyMove(lossCp) {
  if (lossCp <= 15) return 'Best / excellent';
  if (lossCp <= 45) return 'Good';
  if (lossCp <= 90) return 'Inaccuracy';
  if (lossCp <= 180) return 'Mistake';
  return 'Blunder';
}