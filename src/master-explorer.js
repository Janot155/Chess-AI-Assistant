import { Chess } from 'chess.js';

const ENDPOINT = 'https://explorer.lichess.ovh/masters';
const GAME_PGN_ENDPOINT = 'https://explorer.lichess.ovh/masters/pgn/';
const CACHE_TTL_MS = 15 * 60 * 1000;
const PGN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const positionCache = new Map();
const pgnCache = new Map();

const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;

export function parseMasterExplorerResponse(raw) {
  const games = Array.isArray(raw?.topGames) ? raw.topGames.slice(0, 4).map(item => ({
    id: String(item.id || ''),
    uci: String(item.uci || ''),
    winner: item.winner === 'white' || item.winner === 'black' ? item.winner : 'draw',
    white: {
      name: String(item.white?.name || 'White'),
      rating: number(item.white?.rating)
    },
    black: {
      name: String(item.black?.name || 'Black'),
      rating: number(item.black?.rating)
    },
    year: number(item.year),
    month: String(item.month || '')
  })).filter(item => /^[a-zA-Z0-9_-]{4,24}$/.test(item.id)) : [];

  const moves = Array.isArray(raw?.moves) ? raw.moves.slice(0, 10).map(move => ({
    uci: String(move.uci || ''),
    san: String(move.san || move.uci || ''),
    white: number(move.white),
    draws: number(move.draws),
    black: number(move.black),
    averageRating: move.averageRating == null ? null : number(move.averageRating),
    opening: move.opening && typeof move.opening === 'object'
      ? { eco: String(move.opening.eco || ''), name: String(move.opening.name || '') }
      : null
  })).filter(move => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move.uci) && move.san) : [];

  return {
    white: number(raw?.white),
    draws: number(raw?.draws),
    black: number(raw?.black),
    moves,
    games
  };
}

async function requestJson(url, fetchImpl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!response.ok) {
      if (response.status === 429) throw new Error('The master-game database is busy. Try again in a moment.');
      throw new Error('The master-game database returned HTTP ' + response.status + '.');
    }
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The master-game lookup timed out. Check your connection and try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchMasterExplorer(fen, {
  topGames = 4,
  moveCount = 8,
  fetchImpl = globalThis.fetch
} = {}) {
  const cleanFen = String(fen || '').trim();
  if (!cleanFen) throw new Error('The board position is empty.');
  if (typeof fetchImpl !== 'function') throw new Error('Network requests are not available in this browser.');

  const cacheKey = cleanFen + '|top:' + topGames + '|moves:' + moveCount;
  const cached = positionCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) return cached.data;

  const params = new URLSearchParams({
    variant: 'standard',
    fen: cleanFen,
    moves: String(Math.max(1, Math.min(10, moveCount))),
    topGames: String(Math.max(0, Math.min(4, topGames))),
    recentGames: '0'
  });

  const raw = await requestJson(ENDPOINT + '?' + params.toString(), fetchImpl);
  const data = parseMasterExplorerResponse(raw);
  positionCache.set(cacheKey, { savedAt: Date.now(), data });
  if (positionCache.size > 120) positionCache.delete(positionCache.keys().next().value);
  return data;
}

export function mergeMasterGames(games, sourceLabel, sourceFen) {
  return games.map(item => ({
    ...item,
    branch: sourceLabel,
    sourceFen
  }));
}

/**
 * Fetch games from the current position and the four most popular next-move
 * branches. Each position contributes up to four top games (20 total).
 */
export async function fetchMasterStudySet(fen, {
  maxPositions = 5,
  gamesPerPosition = 4,
  fetchImpl = globalThis.fetch,
  onProgress = null
} = {}) {
  const cleanFen = String(fen || '').trim();
  if (!cleanFen) throw new Error('The board position is empty.');
  const board = new Chess(cleanFen);
  const positionLimit = Math.max(1, Math.min(5, Math.round(maxPositions) || 5));
  const gameLimit = Math.max(1, Math.min(4, Math.round(gamesPerPosition) || 4));
  const root = await fetchMasterExplorer(cleanFen, {
    topGames: gameLimit,
    moveCount: 8,
    fetchImpl
  });
  const result = {
    ...root,
    games: mergeMasterGames(root.games, 'Current position', cleanFen),
    searchedPositions: 1
  };

  const seen = new Set(result.games.map(item => item.id));
  const branchMoves = root.moves.slice(0, Math.max(0, positionLimit - 1));

  for (let index = 0; index < branchMoves.length; index += 1) {
    const candidate = branchMoves[index];
    const branchBoard = new Chess(cleanFen);
    const uci = candidate.uci;
    let played;
    try {
      played = branchBoard.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
    } catch {
      continue;
    }
    if (!played) continue;

    const branchFen = branchBoard.fen();
    const label = 'After ' + played.san;
    try {
      const branchData = await fetchMasterExplorer(branchFen, {
        topGames: gameLimit,
        moveCount: 5,
        fetchImpl
      });
      result.searchedPositions += 1;
      for (const item of branchData.games) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.games.push({ ...item, branch: label, sourceFen: branchFen });
      }
    } catch (error) {
      // A single missing branch should not hide the master games already found.
      result.branchErrors = (result.branchErrors || []).concat(label + ': ' + error.message);
    }
    onProgress?.(result.searchedPositions, positionLimit, result.games.length);
  }

  result.games = result.games
    .sort((a, b) => Math.max(b.white.rating, b.black.rating) - Math.max(a.white.rating, a.black.rating))
    .slice(0, positionLimit * gameLimit);
  return result;
}

export async function fetchMasterGamePgn(gameId, {
  fetchImpl = globalThis.fetch
} = {}) {
  const id = String(gameId || '');
  if (!/^[a-zA-Z0-9_-]{4,24}$/.test(id)) throw new Error('Invalid master game ID.');
  const cached = pgnCache.get(id);
  if (cached && Date.now() - cached.savedAt < PGN_CACHE_TTL_MS) return cached.pgn;
  if (typeof fetchImpl !== 'function') throw new Error('Network requests are not available in this browser.');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetchImpl(GAME_PGN_ENDPOINT + encodeURIComponent(id), {
      method: 'GET',
      headers: { Accept: 'application/x-chess-pgn, text/plain' },
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!response.ok) {
      if (response.status === 429) throw new Error('The PGN server is busy. Try again shortly.');
      throw new Error('Could not download game ' + id + ' (HTTP ' + response.status + ').');
    }

    const pgn = await response.text();
    if (!pgn.includes('[White ') || !pgn.includes('[Black ')) {
      throw new Error('The server returned a file that is not a valid chess PGN.');
    }
    // Validate the move text before making it available to the board.
    const validation = new Chess();
    validation.loadPgn(pgn);
    pgnCache.set(id, { savedAt: Date.now(), pgn });
    if (pgnCache.size > 60) pgnCache.delete(pgnCache.keys().next().value);
    return pgn;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Downloading this master game timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
