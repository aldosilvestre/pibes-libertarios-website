/**
 * Build worker of the 3D world: runs the jobs of `./jobs` (terrain grid, lion panel, procedural maps) off the main
 * thread, one message at a time, and moves the resulting typed arrays back. Started by `./client`.
 */
import { buffersOf, runJob, type JobKind } from './jobs';

interface Request {
  id: number;
  kind: JobKind;
  args: unknown;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

const noPause = () => {};

scope.onmessage = async ({ data: { id, kind, args } }) => {
  try {
    const result = await runJob(kind, args as never, noPause);
    scope.postMessage({ id, result }, buffersOf(result));
  } catch (error) {
    scope.postMessage({ id, error: String(error) }, []);
  }
};
