import { Worker } from 'node:worker_threads';

/** What one piece of work may use before it is stopped. */
export interface Limits {
  readonly timeoutMs: number;
  readonly memoryMb: number;
}

export class IsolateError extends Error {
  override readonly name = 'IsolateError';
  constructor(readonly why: 'timeout' | 'memory' | 'missing' | 'failed' | 'busy') {
    super(why);
  }
}

/** Threads at work at once, and how many more may wait for one. */
const RUNNING_MAX = 2;
const WAITING_MAX = 16;
let running = 0;
const waiting: (() => void)[] = [];

async function turn(): Promise<void> {
  if (running < RUNNING_MAX) {
    running++;
    return;
  }
  if (waiting.length >= WAITING_MAX) throw new IsolateError('busy');
  // Whoever finishes hands its place over, so `running` stays as it is.
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function done(): void {
  const next = waiting.shift();
  if (next === undefined) running--;
  else next();
}

/**
 * Run a module in a thread of its own and take the one message it posts as the answer. A file
 * that would use up the memory or never finish then costs that one request, not the server.
 */
export async function isolate<T>(module: URL, data: unknown, limits: Limits): Promise<T> {
  await turn();
  try {
    return await new Promise<T>((resolve, reject) => {
      const worker = new Worker(module, {
        workerData: data,
        // The thread needs nothing from the environment, which may hold a password.
        env: {},
        resourceLimits: { maxOldGenerationSizeMb: limits.memoryMb },
      });
      const timer = setTimeout(() => finish(() => reject(new IsolateError('timeout'))), limits.timeoutMs);
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        settle();
        void worker.terminate();
      };
      worker.once('message', (answer: T) => finish(() => resolve(answer)));
      worker.once('error', (error: NodeJS.ErrnoException) =>
        finish(() =>
          reject(
            new IsolateError(
              error.code === 'ERR_WORKER_OUT_OF_MEMORY'
                ? 'memory'
                : error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND'
                  ? 'missing'
                  : 'failed',
            ),
          ),
        ),
      );
      worker.once('exit', () => finish(() => reject(new IsolateError('failed'))));
    });
  } finally {
    done();
  }
}
