import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';

test('castling moves king and rook', () => {
  const chess = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const move = chess.move({ from: 'e1', to: 'g1' });
  assert.equal(move.san, 'O-O');
  assert.equal(chess.get('g1').type, 'k');
  assert.equal(chess.get('f1').type, 'r');
});

test('en passant captures the passed pawn', () => {
  const chess = new Chess('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3');
  const move = chess.move({ from: 'e5', to: 'd6' });
  assert.equal(move.flags.includes('e'), true);
  assert.equal(move.captured, 'p');
  assert.equal(chess.get('d5'), undefined);
});

test('promotion creates a queen when requested', () => {
  const chess = new Chess('8/P7/8/8/8/8/8/k6K w - - 0 1');
  chess.move({ from: 'a7', to: 'a8', promotion: 'q' });
  assert.equal(chess.get('a8').type, 'q');
});

test('Fool’s Mate is detected as checkmate', () => {
  const chess = new Chess();
  chess.move('f3'); chess.move('e5'); chess.move('g4'); chess.move('Qh4#');
  assert.equal(chess.isCheckmate(), true);
});

test('FEN and PGN can be exported and loaded', () => {
  const original = new Chess();
  original.move('e4'); original.move('c5'); original.move('Nf3');
  const fromFen = new Chess(original.fen());
  assert.equal(fromFen.fen(), original.fen());
  const fromPgn = new Chess();
  fromPgn.loadPgn(original.pgn());
  assert.deepEqual(fromPgn.history(), original.history());
});