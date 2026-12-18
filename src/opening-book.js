import { Chess } from 'chess.js';
import openingRows from './data/openings.json' with { type: 'json' };

const normalizePosition = fen => String(fen || '').trim().split(/\s+/).slice(0, 4).join(' ');
let positionIndex = null;
let validOpeningCount = 0;

function getPositionIndex() {
  if (positionIndex) return positionIndex;
  const index = new Map();
  let valid = 0;

  for (const row of openingRows) {
    try {
      const board = new Chess();
      board.loadPgn(row.pgn);
      const key = normalizePosition(board.fen());
      if (!key) continue;

      const item = {
        eco: row.eco,
        name: row.name,
        pgn: row.pgn,
        plies: board.history().length
      };
      const matches = index.get(key) || [];
      if (!matches.some(match => match.name === item.name && match.pgn === item.pgn)) {
        matches.push(item);
        index.set(key, matches);
      }
      valid += 1;
    } catch {
      // Ignore a malformed source row instead of breaking the full library.
    }
  }

  for (const matches of index.values()) {
    matches.sort((a, b) => b.plies - a.plies || a.name.localeCompare(b.name));
  }
  validOpeningCount = valid;
  positionIndex = index;
  return positionIndex;
}

export function getOpeningCount() {
  return openingRows.length;
}

export function getValidOpeningCount() {
  getPositionIndex();
  return validOpeningCount;
}

export function lookupOpening(fen) {
  const key = normalizePosition(fen);
  if (!key) return null;
  const matches = getPositionIndex().get(key);
  return matches?.[0] || null;
}

export function searchOpenings(query, limit = 10) {
  const q = String(query || '').trim().toLowerCase();
  const max = Math.max(1, Math.min(30, Number(limit) || 10));

  if (!q) {
    const featured = [
      'Sicilian Defense',
      'Ruy Lopez',
      'Italian Game',
      "Queen's Gambit",
      'French Defense',
      'Caro-Kann Defense',
      'London System',
      'English Opening'
    ];
    const picks = [];
    for (const term of featured) {
      const hit = openingRows.find(row => row.name.toLowerCase() === term.toLowerCase())
        || openingRows.find(row => row.name.toLowerCase().startsWith(term.toLowerCase()));
      if (hit && !picks.some(item => item.name === hit.name)) picks.push(hit);
    }
    return picks.slice(0, max);
  }

  const ranked = [];
  for (const row of openingRows) {
    const name = row.name.toLowerCase();
    const eco = row.eco.toLowerCase();
    const pgn = row.pgn.toLowerCase();
    let score = Infinity;
    if (eco === q) score = 0;
    else if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.includes(q)) score = 2;
    else if (pgn.includes(q)) score = 3;
    if (Number.isFinite(score)) ranked.push({ row, score });
  }

  ranked.sort((a, b) => a.score - b.score || a.row.name.localeCompare(b.row.name));
  return ranked.slice(0, max).map(({ row }) => row);
}
