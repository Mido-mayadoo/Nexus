import { contextBridge, ipcRenderer } from 'electron';

// The popup can only receive its list and report what the person did with it.
contextBridge.exposeInMainWorld('popup', {
  onUpdate: (cb: (payload: unknown) => void) => ipcRenderer.on('popup:update', (_e, p) => cb(p)),
  act: (action: 'dismiss' | 'snooze' | 'open' | 'expire' | 'close', id: string) => ipcRenderer.send('popup:action', action, id),
  resize: (height: number) => ipcRenderer.send('popup:resize', Math.round(height)),
});
