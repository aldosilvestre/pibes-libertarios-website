/**
 * Main-thread side of the build worker (`./build.worker`): a small pool of module workers that run the world's heavy
 * CPU jobs (`./jobs`) while the main thread keeps painting. Where workers are not available or fail (old browsers, a
 * blocked chunk), the same jobs run on the main thread in slices with a pause between them: slower, same result.
 */
import type { JobArgs, JobKind, JobResult } from './jobs';

interface Job {
  id: number;
  kind: JobKind;
  args: unknown;
  /** Needed later: queued behind every job that is not. */
  low: boolean;
  resolve(result: unknown): void;
  reject(error: unknown): void;
}

interface Slot {
  worker: Worker;
  job: Job | null;
}

/** Two workers where the device has the cores (the terrain and the lion build side by side), else one. */
const POOL = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1));

/** How many jobs can run at once off the main thread. */
export const workerSlots = (): number => (broken ? 0 : POOL);

let slots: Slot[] | null = null;
let broken = typeof Worker === 'undefined';
let draining = false;
let nextId = 1;
const queue: Job[] = [];

/**
 * Hands the main thread back for a moment (input, rendering) and resumes in a new task: `scheduler.yield()` where there
 * is one, else a message to itself (unlike nested timers, never clamped to 4 ms).
 */
export function nextTask(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/** Main-thread pause between slices of a job (fallback only). */
const pause = nextTask;

/** Starts the pool's workers into `list`, each as soon as it exists (a later one that cannot start leaves them there). */
function spawn(list: Slot[]): void {
  for (let i = 0; i < POOL; i++) {
    const worker = new Worker(new URL('./build.worker.ts', import.meta.url), { type: 'module', name: 'pl-world-build' });
    const slot: Slot = { worker, job: null };
    worker.onmessage = ({ data }: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const job = slot.job;
      slot.job = null;
      if (job && job.id === data.id) {
        if (data.error !== undefined) job.reject(new Error(data.error));
        else job.resolve(data.result);
      }
      dispatch();
    };
    worker.onerror = (event) => {
      event.preventDefault(); // handled: the jobs move to the main thread
      fail();
    };
    worker.onmessageerror = () => fail();
    list.push(slot);
  }
}

/** Workers are unusable: every job still waiting (or running in one) moves to the main thread. */
function fail(): void {
  if (broken) return;
  broken = true;
  const orphans = (slots ?? []).flatMap((slot) => (slot.job ? [slot.job] : []));
  slots?.forEach((slot) => slot.worker.terminate());
  slots = null;
  queue.unshift(...orphans);
  void drain();
}

function dispatch(): void {
  if (broken) {
    void drain();
    return;
  }
  if (!slots) {
    try {
      spawn((slots = []));
    } catch {
      fail(); // also ends the workers started before the one that failed
      return;
    }
  }
  for (const slot of slots) {
    if (slot.job || !queue.length) continue;
    const job = queue.shift()!;
    slot.job = job;
    // inputs are copied, not moved: if the worker fails, the main thread can still run the job
    slot.worker.postMessage({ id: job.id, kind: job.kind, args: job.args });
  }
}

/** Main-thread fallback: the queued jobs one after the other, each in slices. */
async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    const { runJob } = await import('./jobs');
    while (queue.length) {
      const job = queue.shift()!;
      try {
        job.resolve(await runJob(job.kind, job.args as never, pause));
      } catch (error) {
        job.reject(error);
      }
      await pause();
    }
  } catch (error) {
    // the jobs' own code could not be loaded either: nothing can build the world
    queue.splice(0).forEach((job) => job.reject(error));
  } finally {
    draining = false;
  }
}

/**
 * Runs a job off the main thread (or, failing that, on it in slices). Jobs start in the order they are asked for, the
 * `low` ones (needed later) after every other one that is waiting.
 */
export function runJob<K extends JobKind>(kind: K, args: JobArgs<K>, low = false): Promise<JobResult<K>> {
  return new Promise((resolve, reject) => {
    const job: Job = { id: nextId++, kind, args, low, resolve: resolve as (result: unknown) => void, reject };
    const at = low ? -1 : queue.findIndex((waiting) => waiting.low);
    if (at < 0) queue.push(job);
    else queue.splice(at, 0, job);
    dispatch();
  });
}

/** Ends the workers once nothing is waiting (they start again if another job comes). */
export function releaseWorkers(): void {
  if (!slots || queue.length || slots.some((slot) => slot.job)) return;
  slots.forEach((slot) => slot.worker.terminate());
  slots = null;
}
