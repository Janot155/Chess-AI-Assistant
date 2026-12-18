import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  parseMasterExplorerResponse,
  fetchMasterStudySet,
  fetchMasterGamePgn
} from '../src/master-explorer.js';

function sampleTopGame(id, rating = 2800) {
  return {
    id,
    uci: 'e2e4',
    winner: 'white',
    white: { name: 'Carlsen, M.', rating },
    black: { name: 'Nakamura, Hi', rating: rating - 10 },
    year: 2025,
    month: '2025-10'
  };
}

test('master explorer parser keeps game IDs, player ratings and move statistics', () => {
  const parsed = parseMasterExplorerResponse({
    white: 100,
    draws: 200,
    black: 50,
    moves: [{
      uci: 'e2e4',
      san: 'e4',
      white: 60,
      draws: 100,
      black: 20,
      averageRating: 2400
    }],
    topGames: [sampleTopGame('Carlsen01')]
  });

  assert.equal(parsed.white, 100);
  assert.equal(parsed.moves[0].san, 'e4');
  assert.equal(parsed.games[0].white.name, 'Carlsen, M.');
  assert.equal(parsed.games[0].white.rating, 2800);
});

test('one master study searches five positions and returns up to 20 unique games', async () => {
  const board = new Chess();
  board.move('e4');
  board.move('c5');
  const rootFen = board.fen();
  const requestedFens = [];

  const fetchImpl = async input => {
    const url = new URL(String(input));
    const fen = url.searchParams.get('fen');
    requestedFens.push(fen);
    const position = new Chess(fen);
    const moves = position.moves({ verbose: true }).slice(0, 4);
    const callIndex = requestedFens.length - 1;
    return {
      ok: true,
      json: async () => ({
        white: 150,
        draws: 250,
        black: 100,
        moves: moves.map(move => ({
          uci: move.from + move.to + (move.promotion || ''),
          san: move.san,
          white: 50,
          draws: 80,
          black: 30,
          averageRating: 2450
        })),
        topGames: Array.from({ length: 4 }, (_, i) =>
          sampleTopGame('test' + callIndex + 'g' + i, 2800 - i)
        )
      })
    };
  };

  const result = await fetchMasterStudySet(rootFen, { fetchImpl });

  assert.equal(result.searchedPositions, 5);
  assert.equal(requestedFens.length, 5);
  assert.equal(requestedFens[0], rootFen);
  assert.equal(result.games.length, 20);
  assert.equal(new Set(result.games.map(game => game.id)).size, 20);
  assert.ok(result.games.some(game => game.branch === 'Current position'));
  assert.ok(result.games.some(game => game.branch.startsWith('After ')));
});

test('master PGN download validates and returns a complete chess game', async () => {
  const pgn = '[Event "Test Master Event"]\n[White "Carlsen, M."]\n[Black "Nakamura, Hi"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0';
  const fetchImpl = async () => ({
    ok: true,
    text: async () => pgn
  });

  const downloaded = await fetchMasterGamePgn('GameTest42', { fetchImpl });
  const replay = new Chess();
  replay.loadPgn(downloaded);
  assert.equal(replay.history().length, 4);
  assert.equal(replay.getHeaders().White, 'Carlsen, M.');
});

test('master PGN downloader rejects malformed game IDs', async () => {
  await assert.rejects(
    () => fetchMasterGamePgn('../invalid', { fetchImpl: async () => ({ ok: true, text: async () => '' }) }),
    /Invalid master game ID/
  );
});
