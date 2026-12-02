import { WsEventSchema, type WsEvent } from '@kora/shared';

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface ProjectWsClientOptions {
  projectId: string;
  url?: string;
  onEvent: (event: WsEvent) => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
  WebSocketImpl?: typeof WebSocket;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export function resolveWsUrl(projectId: string): string {
  if (typeof window === 'undefined') {
    return `ws://localhost:3001/ws?projectId=${encodeURIComponent(projectId)}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?projectId=${encodeURIComponent(projectId)}`;
}

export class ProjectWsClient {
  private readonly url: string;
  private readonly onEvent: (event: WsEvent) => void;
  private readonly onStatusChange?: (status: WsConnectionStatus) => void;
  private readonly WebSocketImpl: typeof WebSocket;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;

  private socket: WebSocket | null = null;
  private closedByUser = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(opts: ProjectWsClientOptions) {
    this.url = opts.url ?? resolveWsUrl(opts.projectId);
    this.onEvent = opts.onEvent;
    this.onStatusChange = opts.onStatusChange;
    this.WebSocketImpl = opts.WebSocketImpl ?? globalThis.WebSocket;
    this.baseDelayMs = opts.baseDelayMs ?? 500;
    this.maxDelayMs = opts.maxDelayMs ?? 8000;
  }

  connect(): void {
    this.closedByUser = false;
    this.openSocket(this.attempt === 0 ? 'connecting' : 'reconnecting');
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onerror = null;
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
    this.onStatusChange?.('closed');
  }

  private openSocket(initialStatus: WsConnectionStatus): void {
    this.onStatusChange?.(initialStatus);
    const ws = new this.WebSocketImpl(this.url);
    this.socket = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.onStatusChange?.('connected');
    };

    ws.onmessage = (msg) => {
      if (typeof msg.data !== 'string') return;
      try {
        const raw = JSON.parse(msg.data);
        const parsed = WsEventSchema.safeParse(raw);
        if (parsed.success) {
          this.onEvent(parsed.data);
        }
      } catch {
        // Ignore malformed frames so a bad message never breaks the studio session
      }
    };

    ws.onerror = () => {
      // Close handler schedules reconnection
    };

    ws.onclose = () => {
      if (this.closedByUser) return;
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    const delay = Math.min(this.baseDelayMs * 2 ** this.attempt, this.maxDelayMs);
    this.attempt += 1;
    this.onStatusChange?.('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) {
        this.openSocket('reconnecting');
      }
    }, delay);
  }
}
