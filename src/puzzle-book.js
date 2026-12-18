import { Chess } from 'chess.js';
import puzzleRows from './data/puzzles.json' with { type: 'json' };

const THEME_LABELS = {
  mateIn1: 'Mat na jeden tah',
  mateIn2: 'Mat na dva tahy',
  mateIn3: 'Mat na tři tahy',
  fork: 'Vidlička',
  hangingPiece: 'Nechráněná figura',
  pin: 'Vazba',
  skewer: 'Štěp',
  backRankMate: 'Mat na poslední řadě',
  discoveredAttack: 'Odkrytý útok',
  sacrifice: 'Oběť',
  deflection: 'Odtažení obránce',
  promotion: 'Proměna pěšce',
  zugzwang: 'Zugzwang',
  doubleCheck: 'Dvojitý šach',
  capturingDefender: 'Odstranění obránce',
  quietMove: 'Tichý tah',
  endgame: 'Koncovka',
  attraction: 'Vylákání krále',
  exposedKing: 'Odkrytý král',
  crushing: 'Rozhodující výhoda',
  kingsideAttack: 'Útok na krále'
};

const THEME_ORDER = [
  'mateIn1','mateIn2','mateIn3','fork','hangingPiece','pin','skewer',
  'backRankMate','discoveredAttack','sacrifice','deflection','promotion',
  'zugzwang','doubleCheck','capturingDefender','quietMove','endgame'
];

const HINTS = {
  mateIn1: 'Hledej tah, který dává šach a současně pokrývá všechna úniková pole krále.',
  mateIn2: 'Začni vynuceným šachem nebo hrozbou. Po soupeřově nejlepší obraně musí přijít další rozhodující tah.',
  mateIn3: 'Počítej celou vynucenou variantu: šachy, braní a hrozby soupeře.',
  fork: 'Zkus jedním tahem napadnout dvě důležité figury zároveň, ideálně se šachem.',
  hangingPiece: 'Najdi figuru, která není dostatečně chráněná, a hledej taktické pořadí tahů.',
  pin: 'Všímej si figur na stejné diagonále, řadě nebo sloupci. Která figura se nemůže bezpečně pohnout?',
  skewer: 'Zaměř se na dvě figury v jedné linii. Útok na hodnotnější figuru může odkrýt tu za ní.',
  backRankMate: 'Prozkoumej poslední řadu kolem krále. Má král dost únikových polí?',
  discoveredAttack: 'Pohnutím jedné figury můžeš otevřít útok jiné figury za ní.',
  sacrifice: 'Někdy se vyplatí obětovat materiál, pokud tím získáš vynucený útok nebo mat.',
  deflection: 'Zkus odlákat figuru, která právě brání důležité pole nebo jinou figuru.',
  promotion: 'Spočítej závod pěšců a hledej možnost proměny nebo vynucení proměny.',
  zugzwang: 'Představ si, že soupeř musí táhnout. Můžeš ho dostat do pozice, kde každý tah zhorší jeho postavení?',
  doubleCheck: 'Najdi tah, který současně odkryje šach jedné figury a dá šach druhou.',
  capturingDefender: 'Zjisti, která figura drží obranu soupeře, a jestli ji můžeš odstranit.',
  quietMove: 'Nemusí jít o šach ani braní. Hledej tichou hrozbu, kterou soupeř nedokáže vyřešit.',
  endgame: 'Využij aktivitu krále, vzdáleného pěšce a přesné pořadí tahů v koncovce.'
};

const isUci = value => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(String(value || ''));

export function getPuzzlePack() {
  return puzzleRows;
}

export function getPuzzleCount() {
  return puzzleRows.length;
}

export function getPuzzleCategory(puzzle) {
  return THEME_ORDER.find(theme => puzzle.themes?.includes(theme))
    || puzzle.themes?.find(theme => THEME_LABELS[theme])
    || 'tactics';
}

export function getPuzzleCategoryLabel(puzzleOrTheme) {
  const theme = typeof puzzleOrTheme === 'string'
    ? puzzleOrTheme
    : getPuzzleCategory(puzzleOrTheme);
  return THEME_LABELS[theme] || 'Taktika';
}

export function getPuzzleHint(puzzle) {
  const theme = getPuzzleCategory(puzzle);
  return HINTS[theme] || 'Hledej vynucené tahy: šachy, braní, hrozby a nechráněné figury.';
}

export function getPuzzleDifficulty(rating) {
  if (rating < 1200) return 'Začátečník';
  if (rating < 1600) return 'Pokročilý';
  if (rating < 1900) return 'Těžký';
  return 'Expert';
}

export function getPuzzleThemes() {
  return THEME_ORDER.filter(theme => puzzleRows.some(puzzle => puzzle.themes?.includes(theme)))
    .map(theme => ({ id: theme, label: getPuzzleCategoryLabel(theme) }));
}

export function getAvailablePuzzles({ difficulty = 'all', theme = 'all' } = {}) {
  return puzzleRows.filter(puzzle => {
    const rating = Number(puzzle.rating) || 0;
    const matchesDifficulty =
      difficulty === 'all' ||
      (difficulty === 'easy' && rating < 1200) ||
      (difficulty === 'medium' && rating >= 1200 && rating < 1600) ||
      (difficulty === 'hard' && rating >= 1600 && rating < 1900) ||
      (difficulty === 'expert' && rating >= 1900);
    const matchesTheme = theme === 'all' || puzzle.themes?.includes(theme);
    return matchesDifficulty && matchesTheme;
  });
}

export function playUci(board, uci) {
  if (!isUci(uci)) throw new Error('Invalid puzzle move: ' + uci);
  const move = {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    ...(uci[4] ? { promotion: uci[4] } : {})
  };
  return board.move(move);
}

export function verifyPuzzle(puzzle) {
  if (!puzzle?.fen || !Array.isArray(puzzle.moves) || puzzle.moves.length < 2 || puzzle.moves.length % 2 !== 0) {
    throw new Error('Puzzle has an invalid position or solution sequence.');
  }
  const board = new Chess(puzzle.fen);
  const san = [];
  for (const uci of puzzle.moves) {
    if (board.isGameOver()) throw new Error('Puzzle sequence continues after the game is over.');
    const move = playUci(board, uci);
    if (!move) throw new Error('Illegal puzzle move: ' + uci);
    san.push(move.san);
  }
  return { san, solutionFen: board.fen(), sideToSolve: new Chess(puzzle.fen).turn() === 'w' ? 'b' : 'w' };
}
