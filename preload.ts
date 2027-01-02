import { contextBridge, ipcRenderer } from 'electron';
import { API_CHANNELS, PUSH_EVENTS } from '../shared/types';

// The renderer gets exactly two capabilities: call a known channel, or listen for a known event.
contextBridge.exposeInMainWorld('nexus', {
  platform: process.platform,
  invoke: (channel: string, ...args: unknown[]) => {
    if (!(API_CHANNELS as string[]).includes(channel)) throw new Error(`Unknown channel: ${channel}`);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (event: string, cb: (payload: unknown) => void) => {
    if (!(PUSH_EVENTS as string[]).includes(event)) throw new Error(`Unknown event: ${event}`);
    const handler = (_: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
});
