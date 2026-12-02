import type {
  AttachmentRole,
  Brand,
  BrandSummary,
  CopilotChangeCard,
  ExportJob,
  ExportResolution,
  JobKind,
  LibraryFacets,
  LibraryItem,
  LibraryQuery,
  ManualEditorCommand,
  ProjectAttachment,
  ProjectBrief,
  ProjectStatus,
  ProjectSummary,
  Scene,
  SceneTake,
  WsEvent,
} from '@kora/shared';

export type {
  AttachmentRole,
  Brand,
  BrandSummary,
  CopilotChangeCard,
  ExportJob,
  ExportResolution,
  JobKind,
  LibraryFacets,
  LibraryItem,
  LibraryQuery,
  ManualEditorCommand,
  ProjectAttachment,
  ProjectBrief,
  ProjectStatus,
  ProjectSummary,
  Scene,
  SceneTake,
  WsEvent,
};

export interface ChatTurnRecord {
  turnId: string;
  role: 'user' | 'assistant';
  message: string;
  attachmentIds?: string[];
  undoGroupId?: string;
  cards?: CopilotChangeCard[];
  createdAt: string;
}

export interface ProjectDetailResponse {
  summary: ProjectSummary;
  brief: ProjectBrief;
  scenes: Scene[];
  canUndoScript: boolean;
  document: Record<string, unknown> | null;
  canUndoDoc: boolean;
  canRedoDoc: boolean;
  chat: ChatTurnRecord[];
}

export interface DocumentMutationResponse {
  document: Record<string, unknown>;
  canUndo: boolean;
  canRedo: boolean;
  card?: CopilotChangeCard;
}

export interface LibraryListResponse {
  items: LibraryItem[];
  facets: LibraryFacets;
}

export interface JobProgressState {
  jobId: string;
  kind: JobKind;
  status: 'queued' | 'running' | 'done' | 'error';
  progressPct: number;
  result?: unknown;
  error?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}
