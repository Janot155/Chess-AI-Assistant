import test from 'node:test';
import assert from 'node:assert/strict';
import {
  moveEvaluationLoss,
  scoreFromWhitePerspective,
  classifyMove
} from '../src/assistant.js';
import { Chess } from 'chess.js';
import {
  getOpeningCount,
  searchOpenings,
  lookupOpening
} from '../src/opening-book.js';

test('engine scores are converted consistently to White perspective', () => {
  assert.equal(scoreFromWhitePerspective({ type: 'cp', score: 42 }, 'w'), 42);
  assert.equal(scoreFromWhitePerspective({ type: 'cp', score: -42 }, 'b'), 42);
});

test('same evaluation before and after a legal move is not a mistake', () => {
  const beforeWhite = { type: 'cp', score: 35 };
  const afterBlack = { type: 'cp', score: -35 };
  assert.equal(moveEvaluationLoss(beforeWhite, 'w', afterBlack, 'b', 'w'), 0);

  const beforeBlack = { type: 'cp', score: 35 };
  const afterWhite = { type: 'cp', score: -35 };
  assert.equal(moveEvaluationLoss(beforeBlack, 'b', afterWhite, 'w', 'b'), 0);
});

test('move loss compares evaluations from the same side perspective', () => {
  const before = { type: 'cp', score: 100 };
  const after = { type: 'cp', score: 50 };
  assert.equal(moveEvaluationLoss(before, 'w', after, 'b', 'w'), 150);
  assert.equal(classifyMove(150), 'Mistake');
});

test('mate scores keep their sign when converted to White perspective', () => {
  assert.equal(scoreFromWhitePerspective({ type: 'mate', score: 3 }, 'w'), 100000);
  assert.equal(scoreFromWhitePerspective({ type: 'mate', score: 3 }, 'b'), -100000);
});

test('opening library contains thousands of curated opening lines', () => {
  assert.ok(getOpeningCount() >= 3000);
  assert.ok(searchOpenings('Sicilian Defense', 5).length > 0);
  assert.ok(searchOpenings('B90', 5).some(item => item.eco === 'B90'));
});

test('opening lookup recognizes the final position and its transposition key', () => {
  const entry = searchOpenings('Ruy Lopez', 1)[0];
  assert.ok(entry, 'expected a Ruy Lopez opening entry');

  const board = new Chess();
  board.loadPgn(entry.pgn);
  const matched = lookupOpening(board.fen());

  assert.equal(matched?.name, entry.name);
  assert.equal(matched?.eco, entry.eco);
});
