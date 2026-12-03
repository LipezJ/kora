import type {
  AttachmentRole,
  Brand,
  ConvertIdeaToProjectInput,
  CreateIdeaInput,
  Idea,
  IdeaKind,
  ManualEditorCommand,
  ProjectAttachment,
  ProjectBrief,
  ProjectStatus,
  Scene,
  UpdateIdeaInput,
} from '@kora/shared';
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
    brandId?: string;
    brand?: string;
    brief?: Partial<ProjectBrief>;
  }) => Promise<string>;
  renameProject: (title: string, projectIdOverride?: string) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  refreshBrands: (q?: string) => Promise<void>;
  createBrand: (
    input: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>> & { name: string },
  ) => Promise<Brand>;
  updateBrand: (
    brandId: string,
    patch: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>>,
  ) => Promise<Brand>;
  deleteBrand: (brandId: string) => Promise<void>;
  uploadBrandLogo: (brandId: string, file: File) => Promise<Brand>;
  uploadBrandAsset: (
    brandId: string,
    file: File,
    opts?: { role?: AttachmentRole; label?: string },
  ) => Promise<Brand>;
  deleteBrandAsset: (brandId: string, assetId: string) => Promise<void>;
  refreshIdeas: (params?: { kind?: IdeaKind; brandId?: string; q?: string }) => Promise<void>;
  createIdea: (input: CreateIdeaInput) => Promise<Idea>;
  uploadIdeaReference: (
    file: File,
    opts?: { title?: string; brandId?: string; notes?: string },
  ) => Promise<Idea>;
  updateIdea: (ideaId: string, patch: UpdateIdeaInput) => Promise<Idea>;
  deleteIdea: (ideaId: string) => Promise<void>;
  addIdeaLinkItem: (
    ideaId: string,
    input: { url: string; label?: string; role?: AttachmentRole; notes?: string },
  ) => Promise<Idea>;
  uploadIdeaItem: (
    ideaId: string,
    file: File,
    opts?: { label?: string; role?: AttachmentRole },
  ) => Promise<Idea>;
  deleteIdeaItem: (ideaId: string, itemId: string) => Promise<Idea>;
  convertIdeaToProject: (
    ideaId: string,
    input?: ConvertIdeaToProjectInput,
  ) => Promise<{ projectId: string; title: string; startStep: 1 | 2 }>;
  applyIdeaToProject: (ideaId: string, projectIdOverride?: string) => Promise<void>;
  updateBrief: (patch: Partial<ProjectBrief>, projectIdOverride?: string) => Promise<void>;
  uploadAttachment: (
    file: File,
    opts?: { role?: AttachmentRole; label?: string; projectIdOverride?: string },
  ) => Promise<ProjectAttachment | undefined>;
  addLinkAttachment: (
    input: { url: string; label?: string; role?: AttachmentRole },
    projectIdOverride?: string,
  ) => Promise<void>;
  deleteAttachment: (attachmentId: string, projectIdOverride?: string) => Promise<void>;
  generateScript: (regenerate?: boolean, projectIdOverride?: string) => Promise<Scene[]>;
  adjustScript: (instruction: string, projectIdOverride?: string) => Promise<string>;
  resumeScriptJob: (projectIdOverride?: string) => Promise<'resumed' | 'idle'>;
  undoScript: (projectIdOverride?: string) => Promise<void>;
  createScene: (input: Partial<Scene>, projectIdOverride?: string) => Promise<Scene | null>;
  updateScene: (sceneId: string, patch: Partial<Scene>, projectIdOverride?: string) => Promise<void>;
  reorderScenes: (orderedIds: string[]) => Promise<void>;
  uploadTake: (sceneId: string, file: File) => Promise<void>;
  selectTake: (sceneId: string, takeId: string) => Promise<void>;
  deleteTake: (sceneId: string, takeId: string) => Promise<void>;
  generateHookVariants: (
    sceneId: string,
    opts?: { currentText?: string; styleId?: string },
  ) => Promise<string[]>;
  buildDraft: (opts?: { removeSilences?: boolean; silenceThresholdSec?: number }) => Promise<void>;
  generateAiDraft: (projectIdOverride?: string) => Promise<void>;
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

  // After a real drop (background tab, RAM pressure), the socket reconnects
  // having missed document events: resync once so the editor never shows a
  // stale timeline. Initial connects are covered by openProject already.
  const prevWsStatus = React.useRef(state.wsStatus);
  React.useEffect(() => {
    const prev = prevWsStatus.current;
    prevWsStatus.current = state.wsStatus;
    if (prev === 'reconnecting' && state.wsStatus === 'connected' && state.activeProjectId) {
      const pid = state.activeProjectId;
      void api
        .getProject(pid)
        .then((detail) => {
          if (!detail.document) return;
          dispatch({
            type: 'document/updated',
            document: detail.document,
            canUndo: detail.canUndoDoc,
            canRedo: detail.canRedoDoc,
          });
        })
        .catch(() => undefined);
    }
  }, [state.wsStatus, state.activeProjectId, api]);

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
    async (input?: {
      title?: string;
      brandId?: string;
      brand?: string;
      brief?: Partial<ProjectBrief>;
    }) => {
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

  const renameProject = React.useCallback(
    async (title: string, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      await api.updateProject(targetId, { title });
      const detail = await api.getProject(targetId);
      dispatch({ type: 'project/loaded', detail });
    },
    [api, state.activeProjectId],
  );

  const refreshBrands = React.useCallback(
    async (q?: string) => {
      dispatch({ type: 'brands/loading' });
      try {
        const res = await api.listBrands(q);
        dispatch({ type: 'brands/loaded', brands: res.brands });
      } catch (err) {
        dispatch({
          type: 'error/set',
          message: err instanceof Error ? err.message : 'No se pudieron cargar las marcas',
        });
      }
    },
    [api],
  );

  const createBrand = React.useCallback(
    async (input: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>> & { name: string }) => {
      const res = await api.createBrand(input);
      await refreshBrands();
      return res.brand;
    },
    [api, refreshBrands],
  );

  const updateBrand = React.useCallback(
    async (brandId: string, patch: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>>) => {
      const res = await api.updateBrand(brandId, patch);
      await refreshBrands();
      return res.brand;
    },
    [api, refreshBrands],
  );

  const deleteBrand = React.useCallback(
    async (brandId: string) => {
      await api.deleteBrand(brandId);
      dispatch({ type: 'brands/removed', brandId });
    },
    [api],
  );

  const uploadBrandLogo = React.useCallback(
    async (brandId: string, file: File) => {
      const res = await api.uploadBrandLogo(brandId, file);
      await refreshBrands();
      return res.brand;
    },
    [api, refreshBrands],
  );

  const uploadBrandAsset = React.useCallback(
    async (brandId: string, file: File, opts?: { role?: AttachmentRole; label?: string }) => {
      const res = await api.uploadBrandAsset(brandId, file, opts);
      await refreshBrands();
      return res.brand;
    },
    [api, refreshBrands],
  );

  const deleteBrandAsset = React.useCallback(
    async (brandId: string, assetId: string) => {
      await api.deleteBrandAsset(brandId, assetId);
      await refreshBrands();
    },
    [api, refreshBrands],
  );

  const refreshIdeas = React.useCallback(
    async (params?: { kind?: IdeaKind; brandId?: string; q?: string }) => {
      dispatch({ type: 'ideas/loading' });
      try {
        const res = await api.listIdeas(params);
        dispatch({ type: 'ideas/loaded', ideas: res.ideas });
      } catch (err) {
        dispatch({
          type: 'error/set',
          message: err instanceof Error ? err.message : 'No se pudieron cargar las ideas',
        });
      }
    },
    [api],
  );

  const createIdea = React.useCallback(
    async (input: CreateIdeaInput) => {
      const res = await api.createIdea(input);
      dispatch({ type: 'ideas/upserted', idea: res.idea });
      return res.idea;
    },
    [api],
  );

  const uploadIdeaReference = React.useCallback(
    async (file: File, opts?: { title?: string; brandId?: string; notes?: string }) => {
      const res = await api.uploadIdeaReference(file, opts);
      dispatch({ type: 'ideas/upserted', idea: res.idea });
      return res.idea;
    },
    [api],
  );

  const updateIdea = React.useCallback(
    async (ideaId: string, patch: UpdateIdeaInput) => {
      const res = await api.updateIdea(ideaId, patch);
      dispatch({ type: 'ideas/upserted', idea: res.idea });
      return res.idea;
    },
    [api],
  );

  const deleteIdea = React.useCallback(
    async (ideaId: string) => {
      await api.deleteIdea(ideaId);
      dispatch({ type: 'ideas/removed', ideaId });
    },
    [api],
  );

  const addIdeaLinkItem = React.useCallback(
    async (
      ideaId: string,
      input: { url: string; label?: string; role?: AttachmentRole; notes?: string },
    ) => {
      const res = await api.addIdeaLinkItem(ideaId, input);
      dispatch({ type: 'ideas/upserted', idea: res.idea });
      return res.idea;
    },
    [api],
  );

  const uploadIdeaItem = React.useCallback(
    async (ideaId: string, file: File, opts?: { label?: string; role?: AttachmentRole }) => {
      const res = await api.uploadIdeaItem(ideaId, file, opts);
      dispatch({ type: 'ideas/upserted', idea: res.idea });
      return res.idea;
    },
    [api],
  );

  const deleteIdeaItem = React.useCallback(
    async (ideaId: string, itemId: string) => {
      const res = await api.deleteIdeaItem(ideaId, itemId);
      dispatch({ type: 'ideas/upserted', idea: res.idea });
      return res.idea;
    },
    [api],
  );

  const convertIdeaToProject = React.useCallback(
    async (ideaId: string, input?: ConvertIdeaToProjectInput) => {
      const res = await api.convertIdeaToProject(ideaId, input);
      dispatch({ type: 'projects/added', summary: res.project });
      await openProject(res.project.id);
      return {
        projectId: res.project.id,
        title: res.project.title,
        startStep: res.startStep,
      };
    },
    [api, openProject],
  );

  const applyIdeaToProject = React.useCallback(
    async (ideaId: string, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      const res = await api.applyIdeaToProject(targetId, ideaId);
      if (res.brief) {
        dispatch({ type: 'brief/updated', brief: res.brief });
      }
      if (res.scenes) {
        dispatch({
          type: 'scenes/updated',
          scenes: res.scenes,
          canUndoScript: res.canUndoScript,
        });
      }
    },
    [api, state.activeProjectId],
  );

  const updateBrief = React.useCallback(
    async (patch: Partial<ProjectBrief>, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      const res = await api.updateBrief(targetId, patch);
      dispatch({ type: 'brief/updated', brief: res.brief, summary: res.summary });
    },
    [api, state.activeProjectId],
  );

  const uploadAttachment = React.useCallback(
    async (
      file: File,
      opts?: { role?: AttachmentRole; label?: string; projectIdOverride?: string },
    ) => {
      const targetId = opts?.projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      const res = await api.uploadAttachment(targetId, file, {
        role: opts?.role,
        label: opts?.label,
      });
      dispatch({ type: 'attachment/added', attachment: res.attachment });
      return res.attachment;
    },
    [api, state.activeProjectId],
  );

  const addLinkAttachment = React.useCallback(
    async (
      input: { url: string; label?: string; role?: AttachmentRole },
      projectIdOverride?: string,
    ) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      const res = await api.addLinkAttachment(targetId, input);
      dispatch({ type: 'attachment/added', attachment: res.attachment });
    },
    [api, state.activeProjectId],
  );

  const deleteAttachment = React.useCallback(
    async (attachmentId: string, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      await api.deleteAttachment(targetId, attachmentId);
      dispatch({ type: 'attachment/removed', attachmentId });
    },
    [api, state.activeProjectId],
  );

  // Espera a que el job de guion termine sondeando el backend. Si la pestaña
  // se recargó a mitad del turno, el job sigue corriendo en el servidor y
  // aquí solo se reanuda la espera: no se lanza otro turno.
  const waitForScriptJob = React.useCallback(
    async (targetId: string) => {
      const started = Date.now();
      for (;;) {
        // Un sondeo roto (reinicio del servidor, red) no aborta la espera:
        // el job sigue en el backend y el siguiente sondeo lo retoma.
        const res = await api
          .getScriptJob(targetId)
          .catch(() => null);
        if (!res) {
          if (Date.now() - started > 13 * 60 * 1000) {
            throw new Error('Tardó demasiado, vuelve a entrar al proyecto para ver el resultado');
          }
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        const job = res.job;
        if (!job) return { scenes: res.scenes, canUndoScript: res.canUndoScript, reply: '' };
        if (job.status === 'done') {
          return { scenes: res.scenes, canUndoScript: res.canUndoScript, reply: job.reply ?? '' };
        }
        if (job.status === 'interrupted') {
          throw new Error('El servidor se reinició a mitad del turno, inténtalo de nuevo');
        }
        if (job.status === 'error') {
          throw new Error(job.error || 'Falló la generación del guión');
        }
        if (Date.now() - started > 13 * 60 * 1000) {
          throw new Error('Tardó demasiado, vuelve a entrar al proyecto para ver el resultado');
        }
        await new Promise((r) => setTimeout(r, 2500));
      }
    },
    [api],
  );

  const generateScript = React.useCallback(
    async (regenerate?: boolean, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return [];
      await api.generateScript(targetId, regenerate);
      const done = await waitForScriptJob(targetId);
      dispatch({
        type: 'scenes/updated',
        scenes: done.scenes,
        canUndoScript: done.canUndoScript,
      });
      return done.scenes;
    },
    [api, state.activeProjectId, waitForScriptJob],
  );

  const adjustScript = React.useCallback(
    async (instruction: string, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return '';
      await api.adjustScript(targetId, instruction);
      const done = await waitForScriptJob(targetId);
      dispatch({
        type: 'scenes/updated',
        scenes: done.scenes,
        canUndoScript: done.canUndoScript,
      });
      return done.reply;
    },
    [api, state.activeProjectId, waitForScriptJob],
  );

  // Reanuda un job que quedó corriendo (recarga a mitad del turno) o aplica
  // escenas que ya están en disco pero el estado local no tiene.
  const resumeScriptJob = React.useCallback(
    async (projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return 'idle' as const;
      const res = await api.getScriptJob(targetId).catch(() => null);
      if (!res) return 'idle' as const;
      if (res.job && res.job.status === 'running') {
        const done = await waitForScriptJob(targetId);
        dispatch({
          type: 'scenes/updated',
          scenes: done.scenes,
          canUndoScript: done.canUndoScript,
        });
        return 'resumed' as const;
      }
      if (state.scenes.length === 0 && res.scenes.length > 0) {
        dispatch({
          type: 'scenes/updated',
          scenes: res.scenes,
          canUndoScript: res.canUndoScript,
        });
        return 'resumed' as const;
      }
      return 'idle' as const;
    },
    [api, state.activeProjectId, state.scenes.length, waitForScriptJob],
  );

  const undoScript = React.useCallback(
    async (projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      const res = await api.undoScript(targetId);
      dispatch({
        type: 'scenes/updated',
        scenes: res.scenes,
        canUndoScript: res.canUndoScript,
      });
    },
    [api, state.activeProjectId],
  );

  const createScene = React.useCallback(
    async (input: Partial<Scene>, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return null;
      const res = await api.createScene(targetId, input);
      const nextScenes = res.scenes ?? [...state.scenes, res.scene];
      dispatch({ type: 'scenes/updated', scenes: nextScenes });
      return res.scene;
    },
    [api, state.activeProjectId, state.scenes],
  );

  const updateScene = React.useCallback(
    async (sceneId: string, patch: Partial<Scene>, projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      const res = await api.updateScene(targetId, sceneId, patch);
      dispatch({ type: 'scene/patched', scene: res.scene });
    },
    [api, state.activeProjectId],
  );

  const reorderScenes = React.useCallback(
    async (orderedIds: string[]) => {
      if (!state.activeProjectId) return;
      const res = await api.reorderScenes(state.activeProjectId, orderedIds);
      dispatch({ type: 'scenes/updated', scenes: res.scenes });
    },
    [api, state.activeProjectId],
  );

  const uploadTake = React.useCallback(
    async (sceneId: string, file: File) => {
      if (!state.activeProjectId) return;
      await api.uploadTake(state.activeProjectId, sceneId, file);
      const refreshed = await api.getProject(state.activeProjectId);
      dispatch({ type: 'project/loaded', detail: refreshed });
    },
    [api, state.activeProjectId],
  );

  const selectTake = React.useCallback(
    async (sceneId: string, takeId: string) => {
      if (!state.activeProjectId) return;
      await api.updateTake(state.activeProjectId, sceneId, takeId, { selected: true });
      const refreshed = await api.getProject(state.activeProjectId);
      dispatch({ type: 'project/loaded', detail: refreshed });
    },
    [api, state.activeProjectId],
  );

  const deleteTake = React.useCallback(
    async (sceneId: string, takeId: string) => {
      if (!state.activeProjectId) return;
      await api.deleteTake(state.activeProjectId, sceneId, takeId);
      const refreshed = await api.getProject(state.activeProjectId);
      dispatch({ type: 'project/loaded', detail: refreshed });
    },
    [api, state.activeProjectId],
  );

  const generateHookVariants = React.useCallback(
    async (sceneId: string, opts?: { currentText?: string; styleId?: string }) => {
      if (!state.activeProjectId) return [];
      const res = await api.generateHookVariants(state.activeProjectId, sceneId, opts);
      return res.variants;
    },
    [api, state.activeProjectId],
  );

  const buildDraft = React.useCallback(
    async (opts?: { removeSilences?: boolean; silenceThresholdSec?: number }) => {
      if (!state.activeProjectId) return;
      const res = await api.buildDraft(state.activeProjectId, opts);
      dispatch({
        type: 'document/updated',
        document: res.document,
        canUndo: true,
        canRedo: false,
      });
    },
    [api, state.activeProjectId],
  );

  // Borrador con IA: el turno arma la base y aplica la edición UGC. El
  // documento llega por ws (document:updated); aquí solo se espera el fin.
  const generateAiDraft = React.useCallback(
    async (projectIdOverride?: string) => {
      const targetId = projectIdOverride ?? state.activeProjectId;
      if (!targetId) return;
      await api.generateAiDraft(targetId);
      await waitForScriptJob(targetId);
    },
    [api, state.activeProjectId, waitForScriptJob],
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
      // The turn may have rebuilt the timeline while ws events were missed
      // (background tab, dropped socket): reload the document so the editor
      // never shows a stale version. Chat turns are appended locally already.
      try {
        const detail = await api.getProject(state.activeProjectId);
        if (detail.document) {
          dispatch({
            type: 'document/updated',
            document: detail.document,
            canUndo: detail.canUndoDoc,
            canRedo: detail.canRedoDoc,
          });
        }
      } catch {
        /* ws events already cover the connected case */
      }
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
      renameProject,
      refreshBrands,
      createBrand,
      updateBrand,
      deleteBrand,
      uploadBrandLogo,
      uploadBrandAsset,
      deleteBrandAsset,
      refreshIdeas,
      createIdea,
      uploadIdeaReference,
      updateIdea,
      deleteIdea,
      addIdeaLinkItem,
      uploadIdeaItem,
      deleteIdeaItem,
      convertIdeaToProject,
      applyIdeaToProject,
      updateBrief,
      uploadAttachment,
      addLinkAttachment,
      deleteAttachment,
      generateScript,
      adjustScript,
      resumeScriptJob,
      undoScript,
      createScene,
      updateScene,
      reorderScenes,
      uploadTake,
      selectTake,
      deleteTake,
      generateHookVariants,
      buildDraft,
      generateAiDraft,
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
      renameProject,
      refreshBrands,
      createBrand,
      updateBrand,
      deleteBrand,
      uploadBrandLogo,
      uploadBrandAsset,
      deleteBrandAsset,
      refreshIdeas,
      createIdea,
      uploadIdeaReference,
      updateIdea,
      deleteIdea,
      addIdeaLinkItem,
      uploadIdeaItem,
      deleteIdeaItem,
      convertIdeaToProject,
      applyIdeaToProject,
      updateBrief,
      uploadAttachment,
      addLinkAttachment,
      deleteAttachment,
      generateScript,
      adjustScript,
      resumeScriptJob,
      undoScript,
      createScene,
      updateScene,
      reorderScenes,
      uploadTake,
      selectTake,
      deleteTake,
      generateHookVariants,
      buildDraft,
      generateAiDraft,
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
