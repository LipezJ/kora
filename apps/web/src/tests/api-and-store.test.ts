import { describe, expect, it, vi } from 'vitest';
import { KoraApiClient } from '../lib/api';
import { ApiError } from '../lib/api-types';
import { ProjectWsClient, type WsConnectionStatus } from '../lib/ws';
import { initialStudioState, studioReducer } from '../store/studio-reducer';

describe('Fase 1: KoraApiClient', () => {
  it('serializes query params and parses JSON responses', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('http://localhost:3001/api/projects?status=editing&q=serum');
      return new Response(JSON.stringify({ projects: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const api = new KoraApiClient({ baseUrl: 'http://localhost:3001', fetchImpl: mockFetch });
    const res = await api.listProjects({ status: 'editing', q: 'serum' });
    expect(res.projects).toEqual([]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('throws ApiError with backend message on non-2xx responses', async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: 'Project not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const api = new KoraApiClient({ fetchImpl: mockFetch });
    await expect(api.getProject('missing-id')).rejects.toMatchObject({
      name: 'ApiError',
      status: 404,
      message: 'Project not found',
    });
    await expect(api.getProject('missing-id')).rejects.toBeInstanceOf(ApiError);
  });

  it('builds media and export download URLs safely', () => {
    const api = new KoraApiClient({ baseUrl: 'http://192.168.1.10:3001/' });
    expect(api.getMediaUrl('proj 1', 'take 1.mp4')).toBe(
      'http://192.168.1.10:3001/api/projects/proj%201/media/take%201.mp4',
    );
    expect(api.getExportDownloadUrl('proj_1', 'exp_abc')).toBe(
      'http://192.168.1.10:3001/api/projects/proj_1/exports/exp_abc',
    );
  });
});

describe('Fase 1: ProjectWsClient', () => {
  it('validates WsEvent frames, ignores malformed payloads, and reconnects on close', () => {
    vi.useFakeTimers();
    const instances: FakeSocket[] = [];

    class FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      closed = false;

      constructor(public readonly url: string) {
        instances.push(this);
      }

      close() {
        this.closed = true;
      }
    }

    const received: unknown[] = [];
    const statuses: WsConnectionStatus[] = [];

    const client = new ProjectWsClient({
      projectId: 'proj_123',
      url: 'ws://localhost:3001/ws?projectId=proj_123',
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
      onEvent: (ev) => received.push(ev),
      onStatusChange: (s) => statuses.push(s),
      baseDelayMs: 200,
    });

    client.connect();
    expect(instances).toHaveLength(1);
    expect(statuses).toEqual(['connecting']);

    instances[0].onopen?.();
    expect(statuses).toEqual(['connecting', 'connected']);

    // Malformed frame is ignored safely
    instances[0].onmessage?.({ data: '{not-valid-json' });
    instances[0].onmessage?.({ data: JSON.stringify({ event: 'unknown:event' }) });
    expect(received).toHaveLength(0);

    // Valid WsEvent is delivered
    instances[0].onmessage?.({
      data: JSON.stringify({
        event: 'job:progress',
        payload: { jobId: 'exp_1', kind: 'export', status: 'running', progressPct: 45 },
      }),
    });
    expect(received).toHaveLength(1);

    // Unexpected close triggers reconnect backoff
    instances[0].onclose?.();
    expect(statuses.at(-1)).toBe('reconnecting');

    vi.advanceTimersByTime(200);
    expect(instances).toHaveLength(2);

    client.close();
    expect(statuses.at(-1)).toBe('closed');
    vi.useRealTimers();
  });
});

describe('Fase 1: studioReducer', () => {
  it('applies document, script, job, and streaming agent WS events', () => {
    let state = studioReducer(initialStudioState, {
      type: 'ws/event',
      event: {
        event: 'document:updated',
        payload: {
          document: { version: 2, tracks: [] },
          canUndo: true,
          canRedo: false,
          source: 'agent',
        },
      },
    });
    expect(state.document).toEqual({ version: 2, tracks: [] });
    expect(state.canUndoDoc).toBe(true);
    expect(state.canRedoDoc).toBe(false);

    state = studioReducer(state, {
      type: 'ws/event',
      event: {
        event: 'job:progress',
        payload: { jobId: 'job_1', kind: 'cutout', status: 'running', progressPct: 60 },
      },
    });
    expect(state.jobs.job_1?.progressPct).toBe(60);

    state = studioReducer(state, {
      type: 'ws/event',
      event: {
        event: 'agent:turn_delta',
        payload: { turnId: 't_1', textDelta: 'Apliqué ' },
      },
    });
    state = studioReducer(state, {
      type: 'ws/event',
      event: {
        event: 'agent:turn_delta',
        payload: { turnId: 't_1', textDelta: 'punch-in zoom.' },
      },
    });
    state = studioReducer(state, {
      type: 'ws/event',
      event: {
        event: 'agent:change_card',
        payload: {
          turnId: 't_1',
          card: {
            id: 'c_1',
            icon: 'cut',
            title: 'Punch-in 112%',
            detail: 'Escena 1',
            jumpToSec: 1.5,
          },
        },
      },
    });
    expect(state.streamingTurn?.text).toBe('Apliqué punch-in zoom.');
    expect(state.streamingTurn?.cards).toHaveLength(1);

    state = studioReducer(state, {
      type: 'ws/event',
      event: {
        event: 'agent:turn_done',
        payload: { turnId: 't_1', undoGroupId: 'undo_t_1', totalChanges: 1 },
      },
    });
    expect(state.streamingTurn).toBeNull();
    expect(state.chat).toHaveLength(1);
    expect(state.chat[0].undoGroupId).toBe('undo_t_1');
    expect(state.chat[0].cards).toHaveLength(1);
  });
});
