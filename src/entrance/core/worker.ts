import { bankBuffers, renderBank } from '../audio/synth.ts';
import { forge } from '../logo/forge.ts';
import type { ForgeInput } from '../logo/forge.ts';

export type Job = { id: number; kind: 'forge'; input: ForgeInput } | { id: number; kind: 'sound' };

interface WorkerScope {
  onmessage: ((e: MessageEvent<Job>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = (e: MessageEvent<Job>) => {
  const job = e.data;
  if (job.kind === 'forge') {
    const r = forge(job.input);
    scope.postMessage({ id: job.id, result: r }, [r.height, r.flow, r.sdf, r.mass, r.solidPosition, r.solidIndex, r.shards.position, r.shards.face, r.shards.piece].map((a) => a.buffer as ArrayBuffer));
  } else {
    const b = renderBank();
    scope.postMessage({ id: job.id, result: b }, bankBuffers(b));
  }
};
