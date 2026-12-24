import { isHeavy, readFile, type FileContent } from './files.js';
import { isolate, IsolateError, type Limits } from './isolate.js';

/** Far more than a real document needs. */
const LIMITS: Limits = { timeoutMs: 20_000, memoryMb: 256 };

/** Compiled next to this file. Tests run the TypeScript sources, where there is no such file. */
const WORKER = new URL('./files-worker.js', import.meta.url);

/**
 * Read a file someone attached, which may have been made to hurt whoever opens it. Office files
 * and PDFs are read in a thread with limits; the rest is cheap to read whatever it holds.
 */
export async function readSafely(name: string, bytes: Uint8Array, type?: string): Promise<FileContent> {
  if (!isHeavy(name, bytes, type)) return readFile(name, bytes, type);
  try {
    return await isolate<FileContent>(WORKER, { name, bytes, type }, LIMITS);
  } catch (error) {
    if (!(error instanceof IsolateError)) throw error;
    // A deployment that left the thread's file out can still read documents, within the reader's own caps.
    if (error.why === 'missing') return readFile(name, bytes, type);
    return {
      kind: 'unreadable',
      reason:
        error.why === 'busy'
          ? 'The server is reading other files right now. Try again in a minute.'
          : error.why === 'failed'
            ? 'The file could not be read. Open it in Taiga instead.'
            : `Reading the file took more ${error.why === 'timeout' ? 'time' : 'memory'} than this server allows. Open it in Taiga instead.`,
    };
  }
}

/** Roughly how much memory the content takes: a small file can unpack to a large one. */
export function weigh(content: FileContent): number {
  const texts = (parts: readonly string[]) => parts.reduce((sum, part) => sum + 16 + part.length * 2, 0);
  switch (content.kind) {
    case 'image':
      return content.data.byteLength;
    case 'sheets':
      return content.sheets.reduce(
        (sum, sheet) => sum + sheet.rows.reduce((rows, row) => rows + 32 + texts(row.cells), 0),
        0,
      );
    case 'pages':
      return texts(content.pages);
    case 'lines':
      return texts(content.lines);
    case 'unreadable':
      return content.reason.length;
  }
}
