import { describe, expect, it } from 'vitest';
import { isolate } from '../src/taiga/isolate.js';

/** A module written here, so that the test needs no compiled file. */
const module = (code: string) =>
  new URL(
    `data:text/javascript,${encodeURIComponent(`import { parentPort, workerData } from 'node:worker_threads';${code}`)}`,
  );
const LIMITS = { timeoutMs: 5_000, memoryMb: 32 };

describe('work in a thread of its own', () => {
  it('hands back what the thread posts, and gives it nothing from the environment', async () => {
    process.env['TAIGA_PASSWORD_FOR_TEST'] = 'secret';
    const code = 'parentPort.postMessage([workerData, Object.keys(process.env)]);';
    expect(await isolate(module(code), 'data', LIMITS)).toEqual(['data', []]);
    delete process.env['TAIGA_PASSWORD_FOR_TEST'];
  });

  it('stops work that never ends', async () => {
    await expect(isolate(module('for (;;);'), null, { ...LIMITS, timeoutMs: 200 })).rejects.toMatchObject({
      why: 'timeout',
    });
  });

  it('survives work that takes all the memory it is allowed', async () => {
    const code = 'const all = []; for (;;) all.push(new Array(1e5).fill(all.length));';
    await expect(isolate(module(code), null, LIMITS)).rejects.toMatchObject({ why: 'memory' });
  });

  it('says so when the work fails or its module is not there', async () => {
    await expect(isolate(module('throw new Error("no");'), null, LIMITS)).rejects.toMatchObject({
      why: 'failed',
    });
    await expect(isolate(new URL('./not-there.js', import.meta.url), null, LIMITS)).rejects.toMatchObject({
      why: 'missing',
    });
  });

  it('runs two at a time, lets a few wait, and turns the rest away', async () => {
    const slow = module('setTimeout(() => parentPort.postMessage("done"), 50);');
    const all = await Promise.allSettled(Array.from({ length: 20 }, () => isolate(slow, null, LIMITS)));
    expect(all.filter((one) => one.status === 'fulfilled')).toHaveLength(18);
    expect(all.filter((one) => one.status === 'rejected').map((one) => one.reason)).toMatchObject([
      { why: 'busy' },
      { why: 'busy' },
    ]);
    // The places are free again.
    expect(await isolate(slow, null, LIMITS)).toBe('done');
  });
});
