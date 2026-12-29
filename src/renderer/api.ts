import type { ApiChannel, NexusApi, PushEvent } from '../shared/types';

declare global {
  interface Window {
    nexus: { platform: string; invoke(channel: string, ...args: unknown[]): Promise<any>; on(event: string, cb: (payload: any) => void): () => void };
  }
}
const clean = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Typed call into the main process. Errors arrive as plain messages that are safe to show. */
export async function call<K extends ApiChannel>(channel: K, ...args: Parameters<NexusApi[K]>): Promise<ReturnType<NexusApi[K]>> {
  try { return await window.nexus.invoke(channel, ...args); } catch (e) { throw new Error(clean(e)); }
}
export const onEvent = (event: PushEvent, cb: (payload: any) => void) => window.nexus.on(event, cb);
