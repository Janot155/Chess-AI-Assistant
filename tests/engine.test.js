import test from 'node:test';
import assert from 'node:assert/strict';
import { ChessEngine } from '../src/engine.js';

class FakeWorker {
  constructor() {
    this.onmessage = null;
    this.onerror = null;
    this.onmessageerror = null;
    this.commands = [];
    this.activeSearch = 0;
    this.searchSequence = 0;
    this.terminated = false;
  }

  emit(data) {
    this.onmessage?.({ data });
  }

  postMessage(command) {
    if (this.terminated) throw new Error('Worker already terminated');
    this.commands.push(command);

    if (command === 'uci') {
      queueMicrotask(() => this.emit('uciok'));
      return;
    }
    if (command === 'isready') {
      queueMicrotask(() => this.emit('readyok'));
      return;
    }
    if (command === 'stop') {
      const stoppedId = this.activeSearch;
      if (!stoppedId) return;
      this.activeSearch = 0;
      setTimeout(() => this.emit('bestmove (none)'), 2);
      return;
    }
    if (command.startsWith('go ')) {
      const id = ++this.searchSequence;
      this.activeSearch = id;
      setTimeout(() => {
        if (this.activeSearch !== id) return;
        this.emit('info depth 8 multipv 1 score cp 42 pv e2e4 e7e5');
        this.activeSearch = 0;
        this.emit('bestmove e2e4');
      }, 30);
    }
  }

  terminate() {
    this.terminated = true;
    this.activeSearch = 0;
  }
}

test('Stockfish searches are serialized and a cancelled result cannot resolve the next request', async () => {
  const worker = new FakeWorker();
  const engine = new ChessEngine({ workerFactory: () => worker });
  const first = engine.analyse('start-position-fen', { depth: 12, multiPV: 1 });
  await new Promise(resolve => setTimeout(resolve, 5));
  const second = engine.analyse('start-position-fen', { depth: 10, multiPV: 1 });

  await assert.rejects(first, error => error.name === 'AbortError');
  const result = await second;

  assert.equal(result.bestmove, 'e2e4');
  assert.equal(result.lines[0]?.score, 42);
  const stopIndex = worker.commands.indexOf('stop');
  const nextPositionIndex = worker.commands.findIndex((command, index) => index > stopIndex && command.startsWith('position fen'));
  assert.ok(stopIndex >= 0, 'the first search should be stopped');
  assert.ok(nextPositionIndex > stopIndex, 'the second search should start after the stop handshake');
  assert.ok(worker.commands.includes('setoption name Skill Level value 20'), 'analysis mode should reset the engine to full skill');
  engine.terminate();
});

test('Stockfish clamps unsafe search settings before sending UCI commands', async () => {
  const worker = new FakeWorker();
  const engine = new ChessEngine({ workerFactory: () => worker });
  await engine.analyse('start-position-fen', { depth: 99, multiPV: 99, skill: -8, moveTime: 999999 });
  assert.ok(worker.commands.includes('setoption name MultiPV value 5'));
  assert.ok(worker.commands.includes('setoption name Skill Level value 0'));
  assert.ok(worker.commands.includes('go movetime 300000'));
  engine.terminate();
});
