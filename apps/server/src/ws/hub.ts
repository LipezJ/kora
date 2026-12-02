import type { WebSocket } from 'ws';
import type { WsEvent } from '@kora/shared';

export class ProjectWsHub {
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly listeners = new Map<string, Set<(event: WsEvent) => void>>();

  join(projectId: string, socket: WebSocket): void {
    let set = this.rooms.get(projectId);
    if (!set) {
      set = new Set();
      this.rooms.set(projectId, set);
    }
    set.add(socket);
    socket.on('close', () => {
      set?.delete(socket);
      if (set && set.size === 0) this.rooms.delete(projectId);
    });
  }

  subscribe(projectId: string, listener: (event: WsEvent) => void): () => void {
    let set = this.listeners.get(projectId);
    if (!set) {
      set = new Set();
      this.listeners.set(projectId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.listeners.delete(projectId);
    };
  }

  emit(projectId: string, event: WsEvent): void {
    const payload = JSON.stringify(event);
    const sockets = this.rooms.get(projectId);
    if (sockets) {
      for (const ws of sockets) {
        if (ws.readyState === 1) ws.send(payload);
      }
    }
    const listeners = this.listeners.get(projectId);
    if (listeners) {
      for (const fn of listeners) fn(event);
    }
  }
}
