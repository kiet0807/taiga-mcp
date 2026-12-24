import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from './files.js';

/** Runs in a thread of its own: reads the one file it is given and posts what is in it. */
const { name, bytes, type } = workerData as { name: string; bytes: Uint8Array; type: string | undefined };
parentPort?.postMessage(await readFile(name, bytes, type));
