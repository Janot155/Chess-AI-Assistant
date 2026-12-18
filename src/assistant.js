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

export function explainPosition(game,best,lines) {
  if(!best)return 'Stockfish has not returned a complete principal variation yet.';
  const move=uciToMove(best), piece=move?game.get(move.from):null;
  const legal=move?game.moves({square:move.from,verbose:true}).find(m=>m.to===move.to&&(!move.promotion||m.promotion===move.promotion)):null;
  if(!legal)return 'Stockfish recommends '+best+', but it could not be matched to the current legal moves. Run analysis again after the position changes.';
  const reasons=[];
  if(legal.captured)reasons.push('captures a '+PIECE_NAMES[legal.captured]+' and wins material immediately.');
  if(legal.flags?.includes('e'))reasons.push('uses en passant to remove the adjacent pawn.');
  if(legal.flags?.includes('k')||legal.flags?.includes('q'))reasons.push('castles, bringing the king toward safety and activating a rook.');
  if(legal.promotion)reasons.push('promotes the pawn to a '+PIECE_NAMES[legal.promotion]+'.');
  if(legal.san?.includes('#'))reasons.push('is checkmate: the opponent has no legal reply.');
  else if(legal.san?.includes('+'))reasons.push('gives check and forces the opponent to respond to the king threat.');
  if(piece?.type==='n')reasons.push('moves the knight to a new outpost; compare that square with the opponent’s pawn and piece control.');
  if(piece?.type==='b')reasons.push('improves the bishop’s diagonal activity and may increase pressure on the centre or king.');
  if(piece?.type==='r')reasons.push('improves rook activity, often by contesting a file or supporting a passed pawn.');
  if(piece?.type==='p')reasons.push('changes the pawn structure; check which squares become weaker and which lines open.');
  if(piece?.type==='q')reasons.push('uses the queen to create threats; verify that it cannot be chased or trapped.');
  if(!reasons.length)reasons.push('is Stockfish’s top move after the current search, balancing tactics and the resulting position.');
  const next=new Chess(game.fen());
  try{next.move({from:move.from,to:move.to,promotion:move.promotion||'q'});}catch{}
  const replies=next.moves({verbose:true});
  const checks=replies.filter(reply=>reply.san?.includes('+')||reply.san?.includes('#'));
  const material={p:1,n:3,b:3,r:5,q:9},totals={w:0,b:0};
  game.board().flat().filter(Boolean).forEach(item=>{totals[item.color]+=material[item.type]||0;});
  const balance=totals.w-totals.b;
  const materialText=Math.abs(balance)<1?'Material is currently level.':(balance>0?'White':'Black')+' is ahead by about '+Math.abs(balance)+' material points.';
  const alternatives=lines.slice(1,3).map(line=>pvToSan(game,line.pv)).filter(Boolean);
  return 'Stockfish prefers '+legal.san+': '+reasons.join(' ')+' '+materialText+
    (alternatives.length?' Other candidate lines: '+alternatives.join(' · ')+'.':'')+
    ' After this move, the opponent has '+replies.length+' legal replies'+(checks.length?(', including '+checks.length+' checking option'+(checks.length===1?'':'s')):'')+'. Principal variations are calculated examples, not guarantees; verify the opponent’s strongest reply.';
}

export function detectOpening(history) {
  const san = history.map(move => move.san).join(' ');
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
  const matched = openings
    .filter(item => san === item.line || san.startsWith(item.line + ' '))
    .sort((a, b) => b.line.length - a.line.length)[0];
  return matched?.name || (history.length < 2 ? 'Opening not identified yet' : 'Opening not in the small fallback list');
}

export function scoreFromWhitePerspective(line, sideToMove = 'w') {
  if (!line) return 0;
  const score = line.type === 'mate'
    ? Math.sign(line.score || 0) * 100000
    : Number(line.score) || 0;
  return sideToMove === 'w' ? score : -score;
}

export function moveEvaluationLoss(beforeLine, beforeTurn, afterLine, afterTurn, moverColor) {
  const beforeWhite = scoreFromWhitePerspective(beforeLine, beforeTurn);
  const afterWhite = scoreFromWhitePerspective(afterLine, afterTurn);
  const loss = moverColor === 'w'
    ? beforeWhite - afterWhite
    : afterWhite - beforeWhite;
  return Math.max(0, loss);
}

export function classifyMove(lossCp) {
  if (lossCp <= 15) return 'Best / excellent';
  if (lossCp <= 45) return 'Good';
  if (lossCp <= 90) return 'Inaccuracy';
  if (lossCp <= 180) return 'Mistake';
  return 'Blunder';
}