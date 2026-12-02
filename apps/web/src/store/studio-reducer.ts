import type {
  BrandSummary,
  CopilotChangeCard,
  Idea,
  ProjectBrief,
  ProjectSummary,
  Scene,
  WsEvent,
} from '@kora/shared';
import type {
  ChatTurnRecord,
  JobProgressState,
  ProjectDetailResponse,
} from '@/lib/api-types';
import type { WsConnectionStatus } from '@/lib/ws';

export interface StreamingTurnState {
  turnId: string;
  text: string;
  cards: CopilotChangeCard[];
}

export interface StudioState {
  projects: ProjectSummary[];
  projectsLoading: boolean;
  brands: BrandSummary[];
  brandsLoading: boolean;
  ideas: Idea[];
  ideasLoading: boolean;
  activeProjectId: string | null;
  activeProjectLoading: boolean;
  summary: ProjectSummary | null;
  brief: ProjectBrief | null;
  scenes: Scene[];
  canUndoScript: boolean;
  document: Record<string, unknown> | null;
  canUndoDoc: boolean;
  canRedoDoc: boolean;
  chat: ChatTurnRecord[];
  streamingTurn: StreamingTurnState | null;
  jobs: Record<string, JobProgressState>;
  wsStatus: WsConnectionStatus;
  error: string | null;
}

export const initialStudioState: StudioState = {
  projects: [],
  projectsLoading: false,
  brands: [],
  brandsLoading: false,
  ideas: [],
  ideasLoading: false,
  activeProjectId: null,
  activeProjectLoading: false,
  summary: null,
  brief: null,
  scenes: [],
  canUndoScript: false,
  document: null,
  canUndoDoc: false,
  canRedoDoc: false,
  chat: [],
  streamingTurn: null,
  jobs: {},
  wsStatus: 'closed',
  error: null,
};

export type StudioAction =
  | { type: 'projects/loading' }
  | { type: 'projects/loaded'; projects: ProjectSummary[] }
  | { type: 'projects/added'; summary: ProjectSummary }
  | { type: 'projects/removed'; projectId: string }
  | { type: 'brands/loading' }
  | { type: 'brands/loaded'; brands: BrandSummary[] }
  | { type: 'brands/removed'; brandId: string }
  | { type: 'ideas/loading' }
  | { type: 'ideas/loaded'; ideas: Idea[] }
  | { type: 'ideas/upserted'; idea: Idea }
  | { type: 'ideas/removed'; ideaId: string }
  | { type: 'project/loading'; projectId: string }
  | { type: 'project/loaded'; detail: ProjectDetailResponse }
  | { type: 'project/cleared' }
  | { type: 'brief/updated'; brief: ProjectBrief; summary?: ProjectSummary }
  | { type: 'attachment/added'; attachment: ProjectBrief['attachments'][number] }
  | { type: 'attachment/removed'; attachmentId: string }
  | { type: 'scenes/updated'; scenes: Scene[]; canUndoScript?: boolean }
  | { type: 'scene/patched'; scene: Scene }
  | {
      type: 'document/updated';
      document: Record<string, unknown>;
      canUndo: boolean;
      canRedo: boolean;
    }
  | { type: 'chat/append'; turn: ChatTurnRecord }
  | { type: 'ws/status'; status: WsConnectionStatus }
  | { type: 'ws/event'; event: WsEvent }
  | { type: 'error/set'; message: string | null };

export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case 'projects/loading':
      return { ...state, projectsLoading: true, error: null };

    case 'projects/loaded':
      return { ...state, projectsLoading: false, projects: action.projects };

    case 'projects/added':
      return {
        ...state,
        projects: [action.summary, ...state.projects.filter((p) => p.id !== action.summary.id)],
      };

    case 'projects/removed': {
      const nextProjects = state.projects.filter((p) => p.id !== action.projectId);
      if (state.activeProjectId === action.projectId) {
        return {
          ...initialStudioState,
          projects: nextProjects,
          brands: state.brands,
        };
      }
      return { ...state, projects: nextProjects };
    }

    case 'brands/loading':
      return { ...state, brandsLoading: true, error: null };

    case 'brands/loaded':
      return { ...state, brandsLoading: false, brands: action.brands };

    case 'brands/removed':
      return { ...state, brands: state.brands.filter((b) => b.id !== action.brandId) };

    case 'ideas/loading':
      return { ...state, ideasLoading: true };

    case 'ideas/loaded':
      return { ...state, ideas: action.ideas, ideasLoading: false };

    case 'ideas/upserted': {
      const rest = state.ideas.filter((i) => i.id !== action.idea.id);
      return { ...state, ideas: [action.idea, ...rest] };
    }

    case 'ideas/removed':
      return {
        ...state,
        ideas: state.ideas.filter((i) => i.id !== action.ideaId),
      };

    case 'project/loading':
      return {
        ...state,
        activeProjectId: action.projectId,
        activeProjectLoading: true,
        error: null,
      };

    case 'project/loaded':
      return {
        ...state,
        activeProjectId: action.detail.summary.id,
        activeProjectLoading: false,
        summary: action.detail.summary,
        brief: action.detail.brief,
        scenes: action.detail.scenes,
        canUndoScript: action.detail.canUndoScript,
        document: action.detail.document,
        canUndoDoc: action.detail.canUndoDoc,
        canRedoDoc: action.detail.canRedoDoc,
        chat: action.detail.chat,
        streamingTurn: null,
        error: null,
      };

    case 'project/cleared':
      return {
        ...initialStudioState,
        projects: state.projects,
        brands: state.brands,
        ideas: state.ideas,
      };

    case 'brief/updated':
      return {
        ...state,
        brief: action.brief,
        summary: action.summary ?? state.summary,
      };

    case 'attachment/added':
      if (!state.brief) return state;
      return {
        ...state,
        brief: {
          ...state.brief,
          attachments: [...state.brief.attachments, action.attachment],
        },
      };

    case 'attachment/removed':
      if (!state.brief) return state;
      return {
        ...state,
        brief: {
          ...state.brief,
          attachments: state.brief.attachments.filter((a) => a.id !== action.attachmentId),
        },
      };

    case 'scenes/updated':
      return {
        ...state,
        scenes: action.scenes,
        canUndoScript: action.canUndoScript ?? state.canUndoScript,
      };

    case 'scene/patched':
      return {
        ...state,
        scenes: state.scenes.map((s) => (s.id === action.scene.id ? action.scene : s)),
      };

    case 'document/updated':
      return {
        ...state,
        document: action.document,
        canUndoDoc: action.canUndo,
        canRedoDoc: action.canRedo,
      };

    case 'chat/append':
      return {
        ...state,
        chat: [...state.chat, action.turn],
      };

    case 'ws/status':
      return { ...state, wsStatus: action.status };

    case 'ws/event':
      return applyWsEvent(state, action.event);

    case 'error/set':
      return {
        ...state,
        projectsLoading: false,
        activeProjectLoading: false,
        error: action.message,
      };

    default:
      return state;
  }
}

function applyWsEvent(state: StudioState, event: WsEvent): StudioState {
  switch (event.event) {
    case 'document:updated': {
      const doc =
        event.payload.document && typeof event.payload.document === 'object'
          ? (event.payload.document as Record<string, unknown>)
          : state.document;
      return {
        ...state,
        document: doc,
        canUndoDoc: event.payload.canUndo,
        canRedoDoc: event.payload.canRedo,
      };
    }

    case 'script:updated':
      return {
        ...state,
        scenes: event.payload.scenes as Scene[],
        canUndoScript: event.payload.canUndoScript,
      };

    case 'job:progress':
      return {
        ...state,
        jobs: {
          ...state.jobs,
          [event.payload.jobId]: {
            jobId: event.payload.jobId,
            kind: event.payload.kind,
            status: event.payload.status,
            progressPct: event.payload.progressPct,
            result: event.payload.result,
            error: event.payload.error,
          },
        },
      };

    case 'agent:turn_delta': {
      const current =
        state.streamingTurn && state.streamingTurn.turnId === event.payload.turnId
          ? state.streamingTurn
          : { turnId: event.payload.turnId, text: '', cards: [] };
      return {
        ...state,
        streamingTurn: {
          ...current,
          text: current.text + event.payload.textDelta,
        },
      };
    }

    case 'agent:change_card': {
      const current =
        state.streamingTurn && state.streamingTurn.turnId === event.payload.turnId
          ? state.streamingTurn
          : { turnId: event.payload.turnId, text: '', cards: [] };
      return {
        ...state,
        streamingTurn: {
          ...current,
          cards: [...current.cards, event.payload.card],
        },
      };
    }

    case 'agent:turn_done': {
      const finished =
        state.streamingTurn && state.streamingTurn.turnId === event.payload.turnId
          ? state.streamingTurn
          : null;
      const alreadyRecorded = state.chat.some(
        (t) => t.role === 'assistant' && t.turnId === event.payload.turnId,
      );
      if (finished && !alreadyRecorded) {
        const assistantTurn: ChatTurnRecord = {
          turnId: finished.turnId,
          role: 'assistant',
          message: finished.text,
          undoGroupId: event.payload.undoGroupId,
          cards: finished.cards.length > 0 ? finished.cards : undefined,
          createdAt: new Date().toISOString(),
        };
        return {
          ...state,
          chat: [...state.chat, assistantTurn],
          streamingTurn: null,
        };
      }
      return {
        ...state,
        streamingTurn:
          state.streamingTurn?.turnId === event.payload.turnId ? null : state.streamingTurn,
      };
    }
  }
}
