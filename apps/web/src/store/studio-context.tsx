import type { ManualEditorCommand, ProjectBrief, ProjectStatus } from '@kora/shared';
import * as React from 'react';
import { koraApi, type KoraApiClient } from '@/lib/api';
import { ProjectWsClient } from '@/lib/ws';
import { initialStudioState, studioReducer, type StudioState } from './studio-reducer';

export interface StudioContextValue {
  state: StudioState;
  api: KoraApiClient;
  refreshProjects: (params?: { status?: ProjectStatus; q?: string }) => Promise<void>;
  openProject: (projectId: string) => Promise<void>;
  closeProject: () => void;
  createProject: (input?: {
    title?: string;
    brand?: string;
    brief?: Partial<ProjectBrief>;
  }) => Promise<string>;
  deleteProject: (projectId: string) => Promise<void>;
  dispatchCommand: (command: ManualEditorCommand) => Promise<void>;
  undoDocument: () => Promise<void>;
  redoDocument: () => Promise<void>;
  sendChat: (message: string, attachmentIds?: string[]) => Promise<void>;
  undoChatTurn: (turnId: string) => Promise<void>;
  clearError: () => void;
}

const StudioContext = React.createContext<StudioContextValue | null>(null);

export interface StudioProviderProps {
  api?: KoraApiClient;
  children: React.ReactNode;
}

export function StudioProvider({ api = koraApi, children }: StudioProviderProps) {
  const [state, dispatch] = React.useReducer(studioReducer, initialStudioState);

  React.useEffect(() => {
    if (!state.activeProjectId) {
      dispatch({ type: 'ws/status', status: 'closed' });
      return;
    }

    const client = new ProjectWsClient({
      projectId: state.activeProjectId,
      onEvent: (event) => dispatch({ type: 'ws/event', event }),
      onStatusChange: (status) => dispatch({ type: 'ws/status', status }),
    });
    client.connect();

    return () => {
      client.close();
    };
  }, [state.activeProjectId]);

  const refreshProjects = React.useCallback(
    async (params?: { status?: ProjectStatus; q?: string }) => {
      dispatch({ type: 'projects/loading' });
      try {
        const res = await api.listProjects(params);
        dispatch({ type: 'projects/loaded', projects: res.projects });
      } catch (err) {
        dispatch({
          type: 'error/set',
          message: err instanceof Error ? err.message : 'No se pudieron cargar los proyectos',
        });
      }
    },
    [api],
  );

  const openProject = React.useCallback(
    async (projectId: string) => {
      dispatch({ type: 'project/loading', projectId });
      try {
        const detail = await api.getProject(projectId);
        dispatch({ type: 'project/loaded', detail });
      } catch (err) {
        dispatch({
          type: 'error/set',
          message: err instanceof Error ? err.message : 'No se pudo abrir el proyecto',
        });
      }
    },
    [api],
  );

  const closeProject = React.useCallback(() => {
    dispatch({ type: 'project/cleared' });
  }, []);

  const createProject = React.useCallback(
    async (input?: { title?: string; brand?: string; brief?: Partial<ProjectBrief> }) => {
      const res = await api.createProject(input);
      dispatch({ type: 'projects/added', summary: res.summary });
      return res.summary.id;
    },
    [api],
  );

  const deleteProject = React.useCallback(
    async (projectId: string) => {
      await api.deleteProject(projectId);
      dispatch({ type: 'projects/removed', projectId });
    },
    [api],
  );

  const dispatchCommand = React.useCallback(
    async (command: ManualEditorCommand) => {
      if (!state.activeProjectId) return;
      const res = await api.dispatchCommand(state.activeProjectId, command);
      dispatch({
        type: 'document/updated',
        document: res.document,
        canUndo: res.canUndo,
        canRedo: res.canRedo,
      });
    },
    [api, state.activeProjectId],
  );

  const undoDocument = React.useCallback(async () => {
    if (!state.activeProjectId) return;
    const res = await api.undoDocument(state.activeProjectId);
    dispatch({
      type: 'document/updated',
      document: res.document,
      canUndo: res.canUndo,
      canRedo: res.canRedo,
    });
  }, [api, state.activeProjectId]);

  const redoDocument = React.useCallback(async () => {
    if (!state.activeProjectId) return;
    const res = await api.redoDocument(state.activeProjectId);
    dispatch({
      type: 'document/updated',
      document: res.document,
      canUndo: res.canUndo,
      canRedo: res.canRedo,
    });
  }, [api, state.activeProjectId]);

  const sendChat = React.useCallback(
    async (message: string, attachmentIds?: string[]) => {
      if (!state.activeProjectId) return;
      const optimisticId = `local_${Date.now()}`;
      dispatch({
        type: 'chat/append',
        turn: {
          turnId: optimisticId,
          role: 'user',
          message,
          attachmentIds,
          createdAt: new Date().toISOString(),
        },
      });
      const res = await api.sendChat(state.activeProjectId, message, attachmentIds);
      dispatch({
        type: 'chat/append',
        turn: {
          turnId: res.turnId,
          role: 'assistant',
          message: res.reply,
          undoGroupId: res.undoGroupId,
          createdAt: new Date().toISOString(),
        },
      });
    },
    [api, state.activeProjectId],
  );

  const undoChatTurn = React.useCallback(
    async (turnId: string) => {
      if (!state.activeProjectId) return;
      const res = await api.undoChatTurn(state.activeProjectId, turnId);
      dispatch({
        type: 'document/updated',
        document: res.document,
        canUndo: res.canUndo,
        canRedo: res.canRedo,
      });
    },
    [api, state.activeProjectId],
  );

  const clearError = React.useCallback(() => {
    dispatch({ type: 'error/set', message: null });
  }, []);

  const value = React.useMemo<StudioContextValue>(
    () => ({
      state,
      api,
      refreshProjects,
      openProject,
      closeProject,
      createProject,
      deleteProject,
      dispatchCommand,
      undoDocument,
      redoDocument,
      sendChat,
      undoChatTurn,
      clearError,
    }),
    [
      state,
      api,
      refreshProjects,
      openProject,
      closeProject,
      createProject,
      deleteProject,
      dispatchCommand,
      undoDocument,
      redoDocument,
      sendChat,
      undoChatTurn,
      clearError,
    ],
  );

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

export function useStudio(): StudioContextValue {
  const ctx = React.useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used inside <StudioProvider>');
  }
  return ctx;
}
