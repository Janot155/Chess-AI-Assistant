const ENGINE_URL = '/engine/stockfish-19-lite-single.js';

export class ChessEngine {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.failed = false;
    this.pending = null;
    this.listeners = new Set();
    this.depth = 16;
    this.multiPV = 3;
  }

  onStatus(callback) { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  status(state, detail = '') { this.listeners.forEach(fn => fn(state, detail)); }

  async init() {
    if (this.ready) return true;
    if (this.failed) return false;
    try {
      this.status('loading', 'Loading Stockfish WASM…');
      this.worker = new Worker(ENGINE_URL);
      this.worker.onmessage = event => this.handleMessage(String(event.data ?? ''));
      this.worker.onerror = error => {
        this.failed = true;
        this.status('error', error.message || 'Engine worker failed to load');
        if (this.pending) { this.pending.reject(new Error('Stockfish worker failed')); this.pending = null; }
      };
      this.worker.postMessage('uci');
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          this.failed = true;
          reject(new Error('Stockfish did not answer the UCI handshake in time.'));
        }, 20000);
        const off = this.onStatus(state => {
          if (state === 'ready') { clearTimeout(timeout); off(); resolve(true); }
          if (state === 'error') { clearTimeout(timeout); off(); reject(new Error('Stockfish failed to initialize')); }
        });
      });
    } catch (error) {
      this.failed = true;
      this.status('error', error.message);
      return false;
    }
  }

  handleMessage(line) {
    if (line === 'uciok') {
      this.worker.postMessage('setoption name Threads value 1');
      this.worker.postMessage('setoption name Hash value 64');
      this.worker.postMessage('isready');
    } else if (line === 'readyok') {
      this.ready = true;
      this.status('ready', 'Stockfish 19 ready');
    } else if (line.startsWith('info ')) {
      const info = this.parseInfo(line);
      if (info && this.pending) {
        this.pending.lines.set(info.multipv, info);
        this.pending.onInfo?.(info, [...this.pending.lines.values()].sort((a,b) => a.multipv-b.multipv));
      }
    } else if (line.startsWith('bestmove')) {
      if (this.pending) {
        const pending = this.pending;
        this.pending = null;
        pending.resolve({ bestmove: line.split(/\s+/)[1] || '(none)', lines: [...pending.lines.values()].sort((a,b) => a.multipv-b.multipv) });
      }
    }
  }

  parseInfo(line) {
    const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
    const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
    const scoreMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
    const pv = line.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/) || [];
    if (!scoreMatch) return null;
    return { depth, multipv, type: scoreMatch[1], score: Number(scoreMatch[2]), pv };
  }

  async analyse(fen, { depth = this.depth, multiPV = this.multiPV, skill = null, onInfo = null, moveTime = null } = {}) {
    const ok = await this.init();
    if (!ok) throw new Error('Stockfish is unavailable. Check that the engine files were installed.');
    if (this.pending) {
      this.worker.postMessage('stop');
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject, lines: new Map(), onInfo };
      this.worker.postMessage('setoption name MultiPV value ' + Math.max(1, Math.min(5, multiPV)));
      if (skill !== null) this.worker.postMessage('setoption name Skill Level value ' + Math.max(0, Math.min(20, skill)));
      this.worker.postMessage('position fen ' + fen);
      this.worker.postMessage(moveTime ? 'go movetime ' + moveTime : 'go depth ' + depth);
    });
  }

  stop() { if (this.worker && this.pending) this.worker.postMessage('stop'); }
  terminate() { this.stop(); this.worker?.terminate(); this.worker = null; this.ready = false; }
}