const KEY = 'chesslab-v1';
const defaults = { depth: 16, multiPV: 3, difficulty: 8, orientation: 'white', playerColor: 'w', showArrows: true, showAltArrows: false, games: 0, moves: 0, puzzlesSolved: 0, recentMistakes: [] };

export function loadState() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return { ...defaults }; }
}
let state = loadState();
export function getState() { return state; }
export function saveState(patch) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { console.warn('Local storage unavailable', error); }
  return state;
}
export function recordGame() { saveState({ games: state.games + 1 }); }
export function recordMove() { saveState({ moves: state.moves + 1 }); }
export function recordPuzzle() { saveState({ puzzlesSolved: state.puzzlesSolved + 1 }); }
export function recordMistake(item) {
  const recentMistakes = [item, ...state.recentMistakes].slice(0, 20);
  saveState({ recentMistakes });
}