import type {
  DictionaryId,
  HexBoardData,
  PuzzleInput,
  SolveOptions,
  SolveOutput,
  WordResult,
} from '../types.ts';

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

class SolverClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();

  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/solverWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent) => {
        const data = event.data;
        const entry = this.pending.get(data.id);
        if (!entry) return;
        this.pending.delete(data.id);
        if (!data.ok) {
          entry.reject(new Error(data.error || 'Solver error'));
        } else {
          entry.resolve(data);
        }
      };
      this.worker.onerror = (err) => {
        const message = err.message || 'Solver background thread encountered an error.';
        for (const [, entry] of this.pending) {
          entry.reject(new Error(message));
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  private request<T>(payload: Record<string, unknown>): Promise<T> {
    const worker = this.getWorker();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ ...payload, id });
    });
  }

  public async preload(dictionary: DictionaryId): Promise<number> {
    const res = await this.request<{ wordCount: number }>({
      type: 'load',
      dictionary,
    });
    return res.wordCount;
  }

  public async solve(puzzle: PuzzleInput, options: SolveOptions): Promise<SolveOutput> {
    const res = await this.request<{ payload: SolveOutput }>({
      type: 'solve',
      puzzle,
      options,
    });
    return res.payload;
  }

  public async findWord(
    grid: string[][],
    word: string,
    allowDiagonal: boolean,
    dictionary: DictionaryId
  ): Promise<{ matches: WordResult[]; inDictionary: boolean }> {
    const res = await this.request<{ matches: WordResult[]; inDictionary: boolean }>({
      type: 'findWord',
      grid,
      word,
      allowDiagonal,
      dictionary,
    });
    return { matches: res.matches, inDictionary: res.inDictionary };
  }

  public async findHexWord(
    hexBoard: HexBoardData,
    word: string,
    dictionary: DictionaryId
  ): Promise<{ matches: WordResult[]; inDictionary: boolean }> {
    const res = await this.request<{ matches: WordResult[]; inDictionary: boolean }>({
      type: 'findHexWord',
      hexBoard,
      word,
      dictionary,
    });
    return { matches: res.matches, inDictionary: res.inDictionary };
  }
}

export const solverClient = new SolverClient();
