import type {
  AttachmentRole,
  Brand,
  BrandSummary,
  ConvertIdeaToProjectInput,
  CreateIdeaInput,
  ExportJob,
  ExportResolution,
  Idea,
  IdeaKind,
  LibraryItem,
  LibraryQuery,
  ManualEditorCommand,
  ProjectAttachment,
  ProjectBrief,
  ProjectStatus,
  ProjectSummary,
  Scene,
  SceneTake,
  UpdateIdeaInput,
} from '@kora/shared';
import {
  ApiError,
  type DocumentMutationResponse,
  type LibraryListResponse,
  type ProjectDetailResponse,
} from './api-types';

export interface KoraApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

function buildQuery(params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, v);
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export class KoraApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: KoraApiClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? '').replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    const contentType = res.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const body = isJson ? await res.json().catch(() => null) : await res.text().catch(() => null);

    if (!res.ok) {
      const message =
        (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
          ? body.error
          : null) ?? `HTTP ${res.status}`;
      throw new ApiError(message, res.status, body);
    }
    return body as T;
  }

  private jsonRequest<T>(path: string, method: string, payload?: unknown): Promise<T> {
    return this.request<T>(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
  }

  // ---------- Health ----------

  health(): Promise<{ ok: boolean; service: string }> {
    return this.request('/api/health');
  }

  // ---------- Projects ----------

  listProjects(params?: { status?: ProjectStatus; q?: string }): Promise<{
    projects: ProjectSummary[];
  }> {
    const qs = buildQuery({ status: params?.status, q: params?.q });
    return this.request(`/api/projects${qs}`);
  }

  createProject(input?: {
    title?: string;
    brandId?: string;
    brand?: string;
    brief?: Partial<ProjectBrief>;
  }): Promise<{ project: Record<string, unknown>; summary: ProjectSummary }> {
    return this.jsonRequest('/api/projects', 'POST', input ?? {});
  }

  getProject(id: string): Promise<ProjectDetailResponse> {
    return this.request(`/api/projects/${encodeURIComponent(id)}`);
  }

  updateProject(
    id: string,
    patch: { title?: string; brandId?: string | null; brand?: string; status?: ProjectStatus },
  ): Promise<{ summary: ProjectSummary }> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(id)}`, 'PATCH', patch);
  }

  deleteProject(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  // ---------- Brief & Attachments ----------

  updateBrief(
    projectId: string,
    patch: Partial<ProjectBrief>,
  ): Promise<{ brief: ProjectBrief; summary: ProjectSummary }> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/brief`, 'PATCH', patch);
  }

  uploadAttachment(
    projectId: string,
    file: File,
    opts?: { role?: AttachmentRole; label?: string },
  ): Promise<{ attachment: ProjectAttachment }> {
    const form = new FormData();
    form.set('file', file);
    if (opts?.role) form.set('role', opts.role);
    if (opts?.label) form.set('label', opts.label);
    return this.request(`/api/projects/${encodeURIComponent(projectId)}/attachments`, {
      method: 'POST',
      body: form,
    });
  }

  addLinkAttachment(
    projectId: string,
    input: { url: string; label?: string; role?: AttachmentRole },
  ): Promise<{ attachment: ProjectAttachment }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/attachments`,
      'POST',
      {
        kind: 'link',
        url: input.url,
        label: input.label?.trim() || input.url,
        role: input.role ?? 'reference',
      },
    );
  }

  updateAttachment(
    projectId: string,
    attachmentId: string,
    patch: { role?: AttachmentRole; label?: string },
  ): Promise<{ attachment: ProjectAttachment }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(attachmentId)}`,
      'PATCH',
      patch,
    );
  }

  deleteAttachment(projectId: string, attachmentId: string): Promise<{ ok: boolean }> {
    return this.request(
      `/api/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(attachmentId)}`,
      { method: 'DELETE' },
    );
  }

  // ---------- Script & Scenes ----------
  //
  // La generación corre en segundo plano (202 + job): el POST responde al
  // instante y el frontend sondea GET .../script/job hasta done/error. Así
  // una recarga a mitad del turno no mata nada ni duplica trabajo.

  getScriptJob(projectId: string): Promise<{
    job: {
      jobId: string;
      turnId: string;
      mode: 'script_generate' | 'script_adjust' | 'draft_edit';
      status: 'running' | 'done' | 'error' | 'interrupted';
      progressPct?: number;
      stage?: string;
      reply?: string;
      error?: string;
    } | null;
    scenes: Scene[];
    canUndoScript: boolean;
  }> {
    return this.request(`/api/projects/${encodeURIComponent(projectId)}/script/job`);
  }

  generateScript(
    projectId: string,
    regenerate?: boolean,
  ): Promise<{
    jobId: string;
    turnId: string;
    status: 'running';
    scenes: Scene[];
    canUndoScript: boolean;
  }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/script/generate`,
      'POST',
      { regenerate },
    );
  }

  adjustScript(
    projectId: string,
    instruction: string,
  ): Promise<{
    jobId: string;
    turnId: string;
    status: 'running';
    reply: string;
    scenes: Scene[];
    canUndoScript: boolean;
  }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/script/adjust`,
      'POST',
      { instruction },
    );
  }

  undoScript(projectId: string): Promise<{ scenes: Scene[]; canUndoScript: boolean }> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/script/undo`, 'POST');
  }

  createScene(projectId: string, input: Partial<Scene>): Promise<{ scene: Scene; scenes: Scene[] }> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/scenes`, 'POST', input);
  }

  updateScene(
    projectId: string,
    sceneId: string,
    patch: Partial<Scene>,
  ): Promise<{ scene: Scene }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`,
      'PATCH',
      patch,
    );
  }

  deleteScene(projectId: string, sceneId: string): Promise<{ ok: boolean; scenes: Scene[] }> {
    return this.request(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}`,
      { method: 'DELETE' },
    );
  }

  reorderScenes(projectId: string, orderedIds: string[]): Promise<{ scenes: Scene[] }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/reorder`,
      'PATCH',
      { orderedIds },
    );
  }

  // ---------- Takes & Hook Variants ----------

  uploadTake(
    projectId: string,
    sceneId: string,
    file: File,
  ): Promise<{ take: SceneTake }> {
    const form = new FormData();
    form.set('file', file);
    return this.request(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/takes`,
      { method: 'POST', body: form },
    );
  }

  updateTake(
    projectId: string,
    sceneId: string,
    takeId: string,
    patch: { selected?: boolean },
  ): Promise<{ take: SceneTake }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/takes/${encodeURIComponent(takeId)}`,
      'PATCH',
      patch,
    );
  }

  deleteTake(projectId: string, sceneId: string, takeId: string): Promise<{ ok: boolean }> {
    return this.request(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/takes/${encodeURIComponent(takeId)}`,
      { method: 'DELETE' },
    );
  }

  generateHookVariants(
    projectId: string,
    sceneId: string,
    opts?: { currentText?: string; styleId?: string },
  ): Promise<{ variants: string[] }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/scenes/${encodeURIComponent(sceneId)}/hook/variants`,
      'POST',
      opts ?? {},
    );
  }

  // ---------- Draft, Document Commands, Chat & Voiceover ----------

  buildDraft(
    projectId: string,
    opts?: { removeSilences?: boolean; silenceThresholdSec?: number },
  ): Promise<{ document: Record<string, unknown>; sceneClipCount: number; undoId: string }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/draft/build`,
      'POST',
      opts ?? {},
    );
  }

  // Borrador con IA: corre en segundo plano (202 + job), igual que el guion.
  generateAiDraft(projectId: string): Promise<{
    jobId: string;
    turnId: string;
    status: 'running';
    scenes: Scene[];
    canUndoScript: boolean;
  }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/draft/generate`,
      'POST',
      {},
    );
  }

  dispatchCommand(
    projectId: string,
    command: ManualEditorCommand,
  ): Promise<DocumentMutationResponse> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/document/command`,
      'POST',
      command,
    );
  }

  undoDocument(projectId: string): Promise<DocumentMutationResponse> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/document/undo`, 'POST');
  }

  redoDocument(projectId: string): Promise<DocumentMutationResponse> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/document/redo`, 'POST');
  }

  sendChat(
    projectId: string,
    message: string,
    attachmentIds?: string[],
  ): Promise<{ turnId: string; undoGroupId?: string; reply: string; totalChanges: number }> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/chat`, 'POST', {
      message,
      attachmentIds,
    });
  }

  undoChatTurn(
    projectId: string,
    turnId: string,
  ): Promise<DocumentMutationResponse & { undoneTurnId: string }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/chat/undo/${encodeURIComponent(turnId)}`,
      'POST',
    );
  }

  uploadVoiceover(
    projectId: string,
    file: File,
    startSec = 0,
  ): Promise<DocumentMutationResponse> {
    const form = new FormData();
    form.set('file', file);
    form.set('startSec', String(startSec));
    return this.request(`/api/projects/${encodeURIComponent(projectId)}/voiceover`, {
      method: 'POST',
      body: form,
    });
  }

  // ---------- Media Jobs & Exports ----------

  runCutout(
    projectId: string,
    input: { clipId?: string; filePath?: string },
  ): Promise<{ jobId: string; mattePath: string; cached: boolean }> {
    return this.jsonRequest(`/api/projects/${encodeURIComponent(projectId)}/cutout`, 'POST', input);
  }

  runDenoise(
    projectId: string,
    input: { clipId?: string; filePath?: string },
  ): Promise<{ jobId: string; outputPath: string }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/audio/denoise`,
      'POST',
      input,
    );
  }

  listExports(projectId: string): Promise<{ exports: ExportJob[] }> {
    return this.request(`/api/projects/${encodeURIComponent(projectId)}/exports`);
  }

  startExport(
    projectId: string,
    opts?: { resolution?: ExportResolution; fps?: 30 | 60 },
  ): Promise<{ job: ExportJob; sizeBytes: number }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/export`,
      'POST',
      opts ?? {},
    );
  }

  getMediaPeaks(projectId: string, filename: string): Promise<{ peaks: number[] }> {
    return this.request(
      `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(filename)}/peaks`,
    );
  }

  getMediaUrl(projectId: string, filename: string): string {
    return `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(filename)}`;
  }

  getExportDownloadUrl(projectId: string, exportId: string): string {
    return `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/exports/${encodeURIComponent(exportId)}`;
  }

  // ---------- Library ----------

  listLibrary(query?: LibraryQuery): Promise<LibraryListResponse> {
    const qs = buildQuery({
      q: query?.q,
      category: query?.category,
      brand: query?.brand,
      style: query?.style,
      source: query?.source,
      approvedOnly: query?.approvedOnly ? 'true' : undefined,
    });
    return this.request(`/api/library${qs}`);
  }

  uploadLibraryAsset(formData: FormData): Promise<{ item: LibraryItem }> {
    return this.request('/api/library', { method: 'POST', body: formData });
  }

  createLibraryItem(
    item: Omit<LibraryItem, 'id' | 'createdAt'>,
  ): Promise<{ item: LibraryItem }> {
    return this.jsonRequest('/api/library', 'POST', item);
  }

  updateLibraryItem(
    itemId: string,
    patch: Partial<Omit<LibraryItem, 'id' | 'createdAt'>>,
  ): Promise<{ item: LibraryItem }> {
    return this.jsonRequest(`/api/library/${encodeURIComponent(itemId)}`, 'PATCH', patch);
  }

  deleteLibraryItem(itemId: string): Promise<{ ok: boolean }> {
    return this.request(`/api/library/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
  }

  createHookFromReference(
    input: { url: string; name?: string; brand?: string; style?: string } | FormData,
  ): Promise<{ turnId: string; reply: string }> {
    if (input instanceof FormData) {
      return this.request('/api/library/hooks/from-reference', { method: 'POST', body: input });
    }
    return this.jsonRequest('/api/library/hooks/from-reference', 'POST', input);
  }

  getLibraryAssetUrl(filename: string): string {
    return `${this.baseUrl}/api/library/assets/${encodeURIComponent(filename)}`;
  }

  // ---------- Brands ----------

  listBrands(q?: string): Promise<{ brands: BrandSummary[] }> {
    const qs = buildQuery({ q });
    return this.request(`/api/brands${qs}`);
  }

  createBrand(
    input: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>> & { name: string },
  ): Promise<{ brand: Brand }> {
    return this.jsonRequest('/api/brands', 'POST', input);
  }

  getBrand(brandId: string): Promise<{ brand: Brand }> {
    return this.request(`/api/brands/${encodeURIComponent(brandId)}`);
  }

  updateBrand(
    brandId: string,
    patch: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>>,
  ): Promise<{ brand: Brand }> {
    return this.jsonRequest(`/api/brands/${encodeURIComponent(brandId)}`, 'PATCH', patch);
  }

  deleteBrand(brandId: string): Promise<{ ok: boolean }> {
    return this.request(`/api/brands/${encodeURIComponent(brandId)}`, { method: 'DELETE' });
  }

  uploadBrandLogo(brandId: string, file: File): Promise<{ brand: Brand }> {
    const form = new FormData();
    form.set('file', file);
    return this.request(`/api/brands/${encodeURIComponent(brandId)}/logo`, {
      method: 'POST',
      body: form,
    });
  }

  uploadBrandAsset(
    brandId: string,
    file: File,
    opts?: { role?: AttachmentRole; label?: string },
  ): Promise<{ asset: ProjectAttachment; brand: Brand }> {
    const form = new FormData();
    form.set('file', file);
    if (opts?.role) form.set('role', opts.role);
    if (opts?.label) form.set('label', opts.label);
    return this.request(`/api/brands/${encodeURIComponent(brandId)}/assets`, {
      method: 'POST',
      body: form,
    });
  }

  addBrandLinkAsset(
    brandId: string,
    input: { url: string; label?: string; role?: AttachmentRole },
  ): Promise<{ asset: ProjectAttachment; brand: Brand }> {
    return this.jsonRequest(`/api/brands/${encodeURIComponent(brandId)}/assets`, 'POST', {
      kind: 'link',
      url: input.url,
      label: input.label?.trim() || input.url,
      role: input.role ?? 'reference',
    });
  }

  deleteBrandAsset(brandId: string, assetId: string): Promise<{ ok: boolean }> {
    return this.request(
      `/api/brands/${encodeURIComponent(brandId)}/assets/${encodeURIComponent(assetId)}`,
      { method: 'DELETE' },
    );
  }

  getBrandAssetUrl(filename: string): string {
    return `${this.baseUrl}/api/brands/assets/${encodeURIComponent(filename)}`;
  }

  // ---------- Ideas ----------

  listIdeas(params?: {
    kind?: IdeaKind;
    brandId?: string;
    q?: string;
  }): Promise<{ ideas: Idea[] }> {
    const qs = buildQuery({ kind: params?.kind, brandId: params?.brandId, q: params?.q });
    return this.request(`/api/ideas${qs}`);
  }

  createIdea(input: CreateIdeaInput): Promise<{ idea: Idea }> {
    return this.jsonRequest('/api/ideas', 'POST', input);
  }

  uploadIdeaReference(
    file: File,
    opts?: { title?: string; brandId?: string; notes?: string },
  ): Promise<{ idea: Idea }> {
    const form = new FormData();
    form.set('file', file);
    if (opts?.title) form.set('title', opts.title);
    if (opts?.brandId) form.set('brandId', opts.brandId);
    if (opts?.notes) form.set('notes', opts.notes);
    return this.request('/api/ideas/upload', { method: 'POST', body: form });
  }

  updateIdea(ideaId: string, patch: UpdateIdeaInput): Promise<{ idea: Idea }> {
    return this.jsonRequest(`/api/ideas/${encodeURIComponent(ideaId)}`, 'PATCH', patch);
  }

  deleteIdea(ideaId: string): Promise<{ ok: boolean }> {
    return this.request(`/api/ideas/${encodeURIComponent(ideaId)}`, { method: 'DELETE' });
  }

  addIdeaLinkItem(
    ideaId: string,
    input: { url: string; label?: string; role?: AttachmentRole; notes?: string },
  ): Promise<{ item: ProjectAttachment; idea: Idea }> {
    return this.jsonRequest(`/api/ideas/${encodeURIComponent(ideaId)}/items`, 'POST', input);
  }

  uploadIdeaItem(
    ideaId: string,
    file: File,
    opts?: { label?: string; role?: AttachmentRole },
  ): Promise<{ item: ProjectAttachment; idea: Idea }> {
    const form = new FormData();
    form.set('file', file);
    if (opts?.label) form.set('label', opts.label);
    if (opts?.role) form.set('role', opts.role);
    return this.request(`/api/ideas/${encodeURIComponent(ideaId)}/items`, {
      method: 'POST',
      body: form,
    });
  }

  deleteIdeaItem(ideaId: string, itemId: string): Promise<{ ok: boolean; idea: Idea }> {
    return this.request(
      `/api/ideas/${encodeURIComponent(ideaId)}/items/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' },
    );
  }

  convertIdeaToProject(
    ideaId: string,
    input?: ConvertIdeaToProjectInput,
  ): Promise<{ project: ProjectSummary; scenes?: Scene[]; startStep: 1 | 2 }> {
    return this.jsonRequest(
      `/api/ideas/${encodeURIComponent(ideaId)}/to-project`,
      'POST',
      input ?? {},
    );
  }

  applyIdeaToProject(
    projectId: string,
    ideaId: string,
  ): Promise<{
    kind: IdeaKind;
    brief?: ProjectBrief;
    scenes?: Scene[];
    canUndoScript?: boolean;
    attachment?: ProjectAttachment;
  }> {
    return this.jsonRequest(
      `/api/projects/${encodeURIComponent(projectId)}/apply-idea/${encodeURIComponent(ideaId)}`,
      'POST',
      {},
    );
  }

  getIdeaAssetUrl(filename: string): string {
    return `${this.baseUrl}/api/ideas/assets/${encodeURIComponent(filename)}`;
  }
}

export const koraApi = new KoraApiClient();
