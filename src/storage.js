const KEY = 'chesslab-v1';
const defaults = {
  depth: 16,
  multiPV: 3,
  difficulty: 8,
  orientation: 'white',
  playerColor: 'w',
  showArrows: true,
  showAltArrows: false,
  games: 0,
  moves: 0,
  puzzlesSolved: 0,
  recentMistakes: [],
  savedGames: []
};

export function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      ...defaults,
      ...saved,
      recentMistakes: Array.isArray(saved.recentMistakes) ? saved.recentMistakes : [],
      savedGames: Array.isArray(saved.savedGames) ? saved.savedGames : []
    };
  } catch {
    return { ...defaults };
  }
}

let state = loadState();

export function getState() { return state; }

export function saveState(patch) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (error) { console.warn('Local storage unavailable', error); }
  return state;
}

export function recordMove() {
  saveState({ moves: state.moves + 1 });
}

export function recordPuzzle() {
  saveState({ puzzlesSolved: state.puzzlesSolved + 1 });
}

export function saveGame(entry) {
  if (!entry?.pgn) return null;
  const item = {
    id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
    savedAt: new Date().toISOString(),
    pgn: String(entry.pgn),
    result: String(entry.result || 'Saved game'),
    opening: String(entry.opening || 'Opening not identified'),
    startFen: String(entry.startFen || '')
  };
  const existing = state.savedGames.filter(game =>
    game.pgn !== item.pgn || game.startFen !== item.startFen
  );
  saveState({ savedGames: [item, ...existing].slice(0, 60) });
  return item;
}

export function recordGame(entry) {
  const saved = saveGame(entry);
  saveState({ games: state.games + 1 });
  return saved;
}

export function deleteSavedGame(id) {
  saveState({ savedGames: state.savedGames.filter(game => game.id !== id) });
}

export function recordMistake(item) {
  const recentMistakes = [item, ...state.recentMistakes].slice(0, 30);
  saveState({ recentMistakes });
}
