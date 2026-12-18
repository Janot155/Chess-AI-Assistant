const ENDPOINT = 'https://explorer.lichess.ovh/masters';
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map();

export async function fetchMasterExplorer(fen) {
  const cleanFen = String(fen || '').trim();
  if (!cleanFen) throw new Error('The board position is empty.');

  const cached = cache.get(cleanFen);
  if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) return cached.data;

  const params = new URLSearchParams({
    variant: 'standard',
    fen: cleanFen,
    moves: '10',
    topGames: '0',
    recentGames: '0'
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(ENDPOINT + '?' + params.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!response.ok) {
      if (response.status === 429) throw new Error('The master-game database is busy. Try again in a moment.');
      throw new Error('The master-game database returned HTTP ' + response.status + '.');
    }

    const raw = await response.json();
    const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
    const data = {
      white: number(raw.white),
      draws: number(raw.draws),
      black: number(raw.black),
      moves: Array.isArray(raw.moves) ? raw.moves.slice(0, 10).map(move => ({
        uci: String(move.uci || ''),
        san: String(move.san || move.uci || ''),
        white: number(move.white),
        draws: number(move.draws),
        black: number(move.black),
        averageRating: move.averageRating == null ? null : number(move.averageRating),
        opening: move.opening && typeof move.opening === 'object'
          ? { eco: String(move.opening.eco || ''), name: String(move.opening.name || '') }
          : null
      })).filter(move => move.uci && move.san) : []
    };

    cache.set(cleanFen, { savedAt: Date.now(), data });
    if (cache.size > 80) cache.delete(cache.keys().next().value);
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The master-game lookup timed out. Check your connection and try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
