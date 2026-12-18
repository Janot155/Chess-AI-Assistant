const ENGINE_URL = '/engine/stockfish-19-lite-single.js';
const SEARCH_TIMEOUT_MS = 90000;
const STOP_GRACE_MS = 5000;

function abortError(message = 'Analysis was cancelled because the position changed.') {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

export class ChessEngine {
  constructor({ workerFactory = url => new Worker(url), engineUrl = ENGINE_URL } = {}) {
    this.workerFactory = workerFactory;
    this.engineUrl = engineUrl;
    this.worker = null;
    this.ready = false;
    this.failed = false;
    this.initPromise = null;
    this.handshake = null;
    this.pending = null;
    this.listeners = new Set();
    this.queue = Promise.resolve();
    this.requestId = 0;
    this.depth = 16;
    this.multiPV = 3;
  }

  onStatus(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  status(state, detail = '') {
    for (const listener of this.listeners) {
      try { listener(state, detail); } catch (error) { console.warn('Engine status listener failed', error); }
    }
  }

  async init() {
    if (this.ready) return true;
    if (this.failed) return false;
    if (this.initPromise) return this.initPromise;

    this.status('loading', 'Loading Stockfish WebAssembly engine…');
    this.initPromise = new Promise(resolve => {
      let settled = false;
      const finish = ok => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.handshake = null;
        if (!ok) {
          this.failed = true;
          this.ready = false;
        }
        resolve(ok);
      };

      const timer = setTimeout(() => {
        this.status('error', 'Stockfish did not finish its UCI handshake.');
        finish(false);
      }, 20000);

      this.handshake = { finish };

      try {
        this.worker = this.workerFactory(this.engineUrl);
        this.worker.onmessage = event => this.handleMessage(String(event?.data ?? ''));
        this.worker.onerror = event => {
          const message = event?.message || 'Stockfish worker failed to load.';
          this.fail(message);
        };
        this.worker.onmessageerror = () => this.fail('Stockfish returned an unreadable worker message.');
        this.worker.postMessage('uci');
      } catch (error) {
        this.status('error', error.message || 'Could not create Stockfish worker.');
        finish(false);
      }
    });

    return this.initPromise;
  }

  fail(message) {
    this.failed = true;
    this.ready = false;
    this.status('error', message);
    if (this.handshake) this.handshake.finish(false);
    const pending = this.pending;
    if (pending) {
      this.pending = null;
      clearTimeout(pending.timer);
      clearTimeout(pending.stopTimer);
      pending.reject(new Error(message));
      pending.resolveStopped?.(false);
    }
  }

  handleMessage(line) {
    if (line === 'uciok') {
      this.worker?.postMessage('setoption name Threads value 1');
      this.worker?.postMessage('setoption name Hash value 64');
      this.worker?.postMessage('setoption name MultiPV value 3');
      this.worker?.postMessage('isready');
      return;
    }

    if (line === 'readyok') {
      this.ready = true;
      this.failed = false;
      this.status('ready', 'Stockfish 19 lite ready');
      this.handshake?.finish(true);
      return;
    }

    if (line.startsWith('info ')) {
      const info = this.parseInfo(line);
      const pending = this.pending;
      if (info && pending && !pending.cancelled) {
        pending.lines.set(info.multipv, info);
        try {
          pending.onInfo?.(info, [...pending.lines.values()].sort((a, b) => a.multipv - b.multipv));
        } catch (error) {
          console.warn('Engine info callback failed', error);
        }
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      const pending = this.pending;
      if (!pending) return;

      this.pending = null;
      clearTimeout(pending.timer);
      clearTimeout(pending.stopTimer);
      const bestmove = line.split(/\s+/)[1] || '(none)';
      if (pending.cancelled) {
        pending.reject(abortError(pending.cancelReason));
      } else {
        pending.resolve({
          bestmove,
          lines: [...pending.lines.values()].sort((a, b) => a.multipv - b.multipv)
        });
      }
      pending.resolveStopped?.(true);
    }
  }

  parseInfo(line) {
    const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
    const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
    const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
    const pv = line.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/) || [];
    if (!scoreMatch || !pv.length) return null;
    return {
      depth,
      multipv,
      type: scoreMatch[1],
      score: Number(scoreMatch[2]),
      pv
    };
  }

  cancelPending(reason = 'Analysis superseded by a newer request.') {
    const pending = this.pending;
    if (!pending) return Promise.resolve(false);
    if (pending.stopPromise) return pending.stopPromise;

    pending.cancelled = true;
    pending.cancelReason = reason;
    pending.stopPromise = new Promise(resolve => {
      pending.resolveStopped = resolve;
      pending.stopTimer = setTimeout(() => {
        if (this.pending === pending) {
          this.pending = null;
          clearTimeout(pending.timer);
          pending.reject(abortError(reason));
        }
        resolve(false);
      }, STOP_GRACE_MS);
      try {
        this.worker?.postMessage('stop');
      } catch {
        if (this.pending === pending) this.pending = null;
        clearTimeout(pending.timer);
        pending.reject(abortError(reason));
        resolve(false);
      }
    });
    return pending.stopPromise;
  }

  analyse(fen, {
    depth = this.depth,
    multiPV = this.multiPV,
    skill = null,
    onInfo = null,
    moveTime = null
  } = {}) {
    const requestId = ++this.requestId;
    if (this.pending) this.cancelPending();

    const run = this.queue.catch(() => {}).then(async () => {
      if (requestId !== this.requestId) throw abortError();
      const ok = await this.init();
      if (!ok) throw new Error('Stockfish is unavailable. Refresh the page and check the engine files.');
      if (requestId !== this.requestId) throw abortError();

      if (this.pending) await this.cancelPending();
      if (requestId !== this.requestId) throw abortError();

      return this.runSearch(fen, {
        depth, multiPV, skill, onInfo, moveTime
      });
    });

    this.queue = run.catch(() => {});
    return run;
  }

  runSearch(fen, { depth, multiPV, skill, onInfo, moveTime }) {
    return new Promise((resolve, reject) => {
      const safeDepth = Math.max(1, Math.min(30, Math.round(Number(depth) || this.depth)));
      const safeLines = Math.max(1, Math.min(5, Math.round(Number(multiPV) || this.multiPV)));
      const safeSkill = skill === null
        ? 20
        : Math.max(0, Math.min(20, Math.round(Number(skill) || 0)));
      const safeMoveTime = moveTime === null
        ? null
        : Math.max(50, Math.min(300000, Math.round(Number(moveTime) || 50)));

      const pending = {
        resolve, reject, lines: new Map(), onInfo,
        cancelled: false, cancelReason: '', timer: null, stopTimer: null
      };
      this.pending = pending;

      pending.timer = setTimeout(() => {
        if (this.pending !== pending) return;
        pending.cancelled = true;
        pending.cancelReason = 'Stockfish search timed out.';
        try { this.worker.postMessage('stop'); } catch {}
        pending.stopTimer = setTimeout(() => {
          if (this.pending !== pending) return;
          this.pending = null;
          reject(new Error('Stockfish analysis timed out. Try a lower depth.'));
        }, STOP_GRACE_MS);
      }, SEARCH_TIMEOUT_MS);

      try {
        this.worker.postMessage('setoption name MultiPV value ' + safeLines);
        this.worker.postMessage('setoption name Skill Level value ' + safeSkill);
        this.worker.postMessage('position fen ' + fen);
        this.worker.postMessage(safeMoveTime ? 'go movetime ' + safeMoveTime : 'go depth ' + safeDepth);
      } catch (error) {
        this.pending = null;
        clearTimeout(pending.timer);
        reject(error);
      }
    });
  }

  stop(reason = 'Analysis stopped.') {
    this.requestId += 1;
    return this.cancelPending(reason);
  }

  terminate() {
    this.stop('Engine terminated.');
    const pending = this.pending;
    if (pending) {
      this.pending = null;
      clearTimeout(pending.timer);
      clearTimeout(pending.stopTimer);
      pending.reject(abortError('Engine terminated.'));
    }
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.failed = false;
    this.initPromise = null;
    this.handshake = null;
  }
}
