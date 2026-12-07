import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { nanoid } from 'nanoid';
import {
  BrandSchema,
  BrandSummarySchema,
  IdeaSchema,
  LibraryItemSchema,
  ProjectBriefSchema,
  ProjectSummarySchema,
  SceneSchema,
  type Brand,
  type BrandSummary,
  type Idea,
  type IdeaKind,
  type LibraryItem,
  type LibraryQuery,
  type ProjectAttachment,
  type ProjectBrief,
  type ProjectStatus,
  type ProjectSummary,
  type Scene,
  type SceneTake,
  type ScriptRevision,
  extractLibraryFacets,
  filterLibraryItems,
} from '@kora/shared';

export interface ProjectMetaFile {
  id: string;
  title: string;
  brandId?: string;
  brand?: string;
  status: ProjectStatus;
  brief: ProjectBrief;
  scenes: Scene[];
  scriptHistory: ScriptRevision[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatTurnRecord {
  turnId: string;
  role: 'user' | 'assistant';
  message: string;
  attachmentIds?: string[];
  undoGroupId?: string;
  createdAt: string;
}

export interface ProjectUndoStack {
  past: Array<{ id: string; label: string; patches: unknown[]; inversePatches: unknown[] }>;
  future: Array<{ id: string; label: string; patches: unknown[]; inversePatches: unknown[] }>;
}

async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await ensureDir(dirname(filePath));
  const tmpPath = `${filePath}.${nanoid(6)}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await rename(tmpPath, filePath);
}

async function readJsonOrNull<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export function buildProjectSummary(meta: ProjectMetaFile): ProjectSummary {
  const deliveredClips = meta.brief.attachments.filter(
    (a) => a.kind === 'video' && (a.role === 'delivered_clip' || a.role === 'screen_recording'),
  );
  const deliveredClipTotalSec = deliveredClips.reduce((acc, c) => acc + (c.durationSec ?? 0), 0);
  // Portada: primer thumb disponible (adjunto del brief o, si el video entró
  // como toma grabada, la primera toma con miniatura).
  const thumb =
    meta.brief.attachments.find((a) => a.thumbnailPath)?.thumbnailPath ??
    meta.scenes.flatMap((s) => s.takes).find((t) => t.thumbnailPath)?.thumbnailPath;

  return ProjectSummarySchema.parse({
    id: meta.id,
    title: meta.title,
    brandId: meta.brandId,
    brand: meta.brand,
    kind: meta.brief.kind,
    status: meta.status,
    sceneCount: meta.scenes.length,
    targetDurationSec: meta.brief.targetDurationSec,
    deliveredClipCount: deliveredClips.length,
    deliveredClipTotalSec: Number(deliveredClipTotalSec.toFixed(2)),
    thumbnailPath: thumb,
    createdAt: meta.createdAt || meta.updatedAt,
    updatedAt: meta.updatedAt,
  });
}

export class LocalFsStore {
  readonly rootDir: string;

  constructor(dataDir: string) {
    this.rootDir = resolve(dataDir);
  }

  private get indexPath(): string {
    return join(this.rootDir, 'index.json');
  }

  private get libraryDir(): string {
    return join(this.rootDir, 'library');
  }

  private get libraryIndexPath(): string {
    return join(this.libraryDir, 'index.json');
  }

  get libraryAssetsDir(): string {
    return join(this.libraryDir, 'assets');
  }

  private get brandsDir(): string {
    return join(this.rootDir, 'brands');
  }

  private get brandsIndexPath(): string {
    return join(this.brandsDir, 'index.json');
  }

  get brandsAssetsDir(): string {
    return join(this.brandsDir, 'assets');
  }

  private get ideasDir(): string {
    return join(this.rootDir, 'ideas');
  }

  private get ideasIndexPath(): string {
    return join(this.ideasDir, 'index.json');
  }

  get ideasAssetsDir(): string {
    return join(this.ideasDir, 'assets');
  }

  projectDir(projectId: string): string {
    return join(this.rootDir, 'projects', projectId);
  }

  projectMediaDir(projectId: string): string {
    return join(this.projectDir(projectId), 'media');
  }

  projectMattesDir(projectId: string): string {
    return join(this.projectDir(projectId), 'mattes');
  }

  projectExportsDir(projectId: string): string {
    return join(this.projectDir(projectId), 'exports');
  }

  private metaPath(projectId: string): string {
    return join(this.projectDir(projectId), 'meta.json');
  }

  private documentPath(projectId: string): string {
    return join(this.projectDir(projectId), 'document.json');
  }

  private undoPath(projectId: string): string {
    return join(this.projectDir(projectId), 'undo-stack.json');
  }

  private chatPath(projectId: string): string {
    return join(this.projectDir(projectId), 'chat.json');
  }

  async init(): Promise<void> {
    await ensureDir(this.rootDir);
    await ensureDir(join(this.rootDir, 'projects'));
    await ensureDir(this.libraryAssetsDir);
    await ensureDir(this.brandsAssetsDir);
    await ensureDir(this.ideasAssetsDir);
  }

  // ---------- Projects ----------

  async listProjects(filter?: { status?: ProjectStatus; q?: string }): Promise<ProjectSummary[]> {
    const list = (await readJsonOrNull<ProjectSummary[]>(this.indexPath)) ?? [];
    const needle = filter?.q?.trim().toLowerCase();
    const filtered = list
      .filter((p) => {
        if (filter?.status && p.status !== filter.status) return false;
        if (needle) {
          const hay = `${p.title} ${p.brand ?? ''}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    // Index entries written before creation dates were exposed still have the date in metadata.
    return Promise.all(filtered.map(async (project) => {
      if (project.createdAt) return project;
      const meta = await this.getProjectMeta(project.id);
      return { ...project, createdAt: meta?.createdAt || project.updatedAt };
    }));
  }

  private async upsertProjectIndex(meta: ProjectMetaFile): Promise<ProjectSummary> {
    const summary = buildProjectSummary(meta);
    const list = (await readJsonOrNull<ProjectSummary[]>(this.indexPath)) ?? [];
    const next = list.filter((p) => p.id !== summary.id);
    next.unshift(summary);
    await writeJsonAtomic(this.indexPath, next);
    return summary;
  }

  async createProject(input?: {
    title?: string;
    brandId?: string;
    brand?: string;
    brief?: Partial<ProjectBrief>;
  }): Promise<ProjectMetaFile> {
    const id = nanoid(10);
    const now = new Date().toISOString();
    const brief = ProjectBriefSchema.parse(input?.brief ?? {});
    let resolvedBrandName = input?.brand?.trim() || undefined;
    if (input?.brandId && !resolvedBrandName) {
      const brandRecord = await this.getBrand(input.brandId);
      if (brandRecord) resolvedBrandName = brandRecord.name;
    }
    const meta: ProjectMetaFile = {
      id,
      title: input?.title?.trim() || 'Nuevo proyecto',
      brandId: input?.brandId || undefined,
      brand: resolvedBrandName,
      status: 'brief',
      brief,
      scenes: [],
      scriptHistory: [],
      createdAt: now,
      updatedAt: now,
    };

    await ensureDir(this.projectMediaDir(id));
    await ensureDir(this.projectMattesDir(id));
    await ensureDir(this.projectExportsDir(id));
    await writeJsonAtomic(this.metaPath(id), meta);
    await writeJsonAtomic(this.undoPath(id), { past: [], future: [] } satisfies ProjectUndoStack);
    await writeJsonAtomic(this.chatPath(id), []);
    await this.upsertProjectIndex(meta);
    return meta;
  }

  async getProjectMeta(projectId: string): Promise<ProjectMetaFile | null> {
    return readJsonOrNull<ProjectMetaFile>(this.metaPath(projectId));
  }

  async saveProjectMeta(meta: ProjectMetaFile): Promise<ProjectMetaFile> {
    meta.updatedAt = new Date().toISOString();
    await writeJsonAtomic(this.metaPath(meta.id), meta);
    await this.upsertProjectIndex(meta);
    return meta;
  }

  async deleteProject(projectId: string): Promise<boolean> {
    const existing = await this.getProjectMeta(projectId);
    if (!existing) return false;
    await rm(this.projectDir(projectId), { recursive: true, force: true });
    const list = (await readJsonOrNull<ProjectSummary[]>(this.indexPath)) ?? [];
    await writeJsonAtomic(
      this.indexPath,
      list.filter((p) => p.id !== projectId),
    );
    return true;
  }

  // ---------- Brief & Attachments ----------

  async updateBrief(projectId: string, patch: Partial<ProjectBrief>): Promise<ProjectMetaFile | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    meta.brief = ProjectBriefSchema.parse({ ...meta.brief, ...patch });
    return this.saveProjectMeta(meta);
  }

  async addAttachment(projectId: string, attachment: ProjectAttachment): Promise<ProjectMetaFile | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    meta.brief.attachments.push(attachment);
    return this.saveProjectMeta(meta);
  }

  async updateAttachment(
    projectId: string,
    attachmentId: string,
    patch: { label?: string; role?: ProjectAttachment['role'] },
  ): Promise<ProjectAttachment | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const target = meta.brief.attachments.find((a) => a.id === attachmentId);
    if (!target) return null;
    if (patch.label !== undefined) target.label = patch.label;
    if (patch.role !== undefined) target.role = patch.role;
    await this.saveProjectMeta(meta);
    return target;
  }

  async deleteAttachment(projectId: string, attachmentId: string): Promise<boolean> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return false;
    const before = meta.brief.attachments.length;
    meta.brief.attachments = meta.brief.attachments.filter((a) => a.id !== attachmentId);
    if (meta.brief.attachments.length === before) return false;
    for (const scene of meta.scenes) {
      scene.deliveredClipIds = scene.deliveredClipIds.filter((id) => id !== attachmentId);
    }
    await this.saveProjectMeta(meta);
    return true;
  }

  // ---------- Script & Scenes ----------

  async replaceScenesWithRevision(
    projectId: string,
    scenes: Scene[],
    reason: string,
  ): Promise<ProjectMetaFile | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    if (meta.scenes.length > 0) {
      meta.scriptHistory.push({
        id: nanoid(8),
        createdAt: new Date().toISOString(),
        reason,
        scenes: structuredClone(meta.scenes),
      });
      if (meta.scriptHistory.length > 20) meta.scriptHistory.shift();
    }
    meta.scenes = scenes.map((s, idx) => SceneSchema.parse({ ...s, order: idx }));
    if (meta.status === 'brief') meta.status = 'script';
    return this.saveProjectMeta(meta);
  }

  async undoScriptRevision(projectId: string): Promise<ProjectMetaFile | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const prev = meta.scriptHistory.pop();
    if (!prev) return meta;
    meta.scenes = prev.scenes;
    return this.saveProjectMeta(meta);
  }

  async addScene(projectId: string, input: Partial<Scene>): Promise<Scene | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const scene = SceneSchema.parse({
      id: input.id ?? nanoid(8),
      order: meta.scenes.length,
      title: input.title ?? `Escena ${meta.scenes.length + 1}`,
      targetDurationSec: input.targetDurationSec ?? 5,
      requiresRecording: input.requiresRecording ?? true,
      spokenText: input.spokenText ?? '',
      recordingHint: input.recordingHint ?? '',
      layout: input.layout ?? 'fullscreen',
      cutoutEnabled: input.cutoutEnabled ?? false,
      captionsEnabled: input.captionsEnabled ?? true,
      deliveredClipIds: input.deliveredClipIds ?? [],
      voiceover: input.voiceover ?? false,
      graphicCard: input.graphicCard ?? false,
      takes: input.takes ?? [],
      hook: input.hook,
    });
    meta.scenes.push(scene);
    await this.saveProjectMeta(meta);
    return scene;
  }

  async updateScene(projectId: string, sceneId: string, patch: Partial<Scene>): Promise<Scene | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const idx = meta.scenes.findIndex((s) => s.id === sceneId);
    if (idx === -1) return null;
    const updated = SceneSchema.parse({ ...meta.scenes[idx], ...patch, id: sceneId });
    meta.scenes[idx] = updated;
    await this.saveProjectMeta(meta);
    return updated;
  }

  async reorderScenes(projectId: string, sceneIds: string[]): Promise<Scene[] | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const byId = new Map(meta.scenes.map((s) => [s.id, s]));
    const reordered: Scene[] = [];
    for (const id of sceneIds) {
      const s = byId.get(id);
      if (s) {
        reordered.push({ ...s, order: reordered.length });
        byId.delete(id);
      }
    }
    for (const leftover of byId.values()) {
      reordered.push({ ...leftover, order: reordered.length });
    }
    meta.scenes = reordered;
    await this.saveProjectMeta(meta);
    return reordered;
  }

  async deleteScene(projectId: string, sceneId: string): Promise<boolean> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return false;
    const before = meta.scenes.length;
    meta.scenes = meta.scenes
      .filter((s) => s.id !== sceneId)
      .map((s, idx) => ({ ...s, order: idx }));
    if (meta.scenes.length === before) return false;
    await this.saveProjectMeta(meta);
    return true;
  }

  async addTake(projectId: string, sceneId: string, take: SceneTake): Promise<SceneTake | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const scene = meta.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    if (take.selected) {
      for (const existing of scene.takes) existing.selected = false;
    }
    scene.takes.push(take);
    await this.saveProjectMeta(meta);
    return take;
  }

  async selectTake(projectId: string, sceneId: string, takeId: string): Promise<Scene | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const scene = meta.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const found = scene.takes.some((t) => t.id === takeId);
    if (!found) return null;
    for (const t of scene.takes) t.selected = t.id === takeId;
    await this.saveProjectMeta(meta);
    return scene;
  }

  async updateTake(
    projectId: string,
    sceneId: string,
    takeId: string,
    patch: Partial<SceneTake>,
  ): Promise<SceneTake | null> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return null;
    const scene = meta.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const take = scene.takes.find((t) => t.id === takeId);
    if (!take) return null;
    Object.assign(take, patch);
    await this.saveProjectMeta(meta);
    return take;
  }

  async deleteTake(projectId: string, sceneId: string, takeId: string): Promise<boolean> {
    const meta = await this.getProjectMeta(projectId);
    if (!meta) return false;
    const scene = meta.scenes.find((s) => s.id === sceneId);
    if (!scene) return false;
    const before = scene.takes.length;
    scene.takes = scene.takes.filter((t) => t.id !== takeId);
    if (scene.takes.length === before) return false;
    if (scene.takes.length > 0 && !scene.takes.some((t) => t.selected)) {
      scene.takes[0]!.selected = true;
    }
    await this.saveProjectMeta(meta);
    return true;
  }

  // ---------- Document, Undo & Chat ----------

  async getDocument<T = unknown>(projectId: string): Promise<T | null> {
    return readJsonOrNull<T>(this.documentPath(projectId));
  }

  async saveDocument(projectId: string, doc: unknown): Promise<void> {
    await writeJsonAtomic(this.documentPath(projectId), doc);
  }

  async getUndoStack(projectId: string): Promise<ProjectUndoStack> {
    return (await readJsonOrNull<ProjectUndoStack>(this.undoPath(projectId))) ?? { past: [], future: [] };
  }

  async saveUndoStack(projectId: string, stack: ProjectUndoStack): Promise<void> {
    await writeJsonAtomic(this.undoPath(projectId), stack);
  }

  async getChatHistory(projectId: string): Promise<ChatTurnRecord[]> {
    return (await readJsonOrNull<ChatTurnRecord[]>(this.chatPath(projectId))) ?? [];
  }

  async appendChatTurn(projectId: string, turn: ChatTurnRecord): Promise<void> {
    const list = await this.getChatHistory(projectId);
    list.push(turn);
    await writeJsonAtomic(this.chatPath(projectId), list);
  }

  // ---------- Library ----------

  async listLibrary(query: LibraryQuery = {}): Promise<{
    items: LibraryItem[];
    facets: { brands: string[]; styles: string[] };
  }> {
    const all = (await readJsonOrNull<LibraryItem[]>(this.libraryIndexPath)) ?? [];
    const items = filterLibraryItems(all, query).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const facets = extractLibraryFacets(all);
    return { items, facets };
  }

  async createLibraryItem(
    input: Omit<LibraryItem, 'id' | 'createdAt'> & { id?: string },
  ): Promise<LibraryItem> {
    const item = LibraryItemSchema.parse({
      ...input,
      id: input.id ?? nanoid(10),
      createdAt: new Date().toISOString(),
    });
    const all = (await readJsonOrNull<LibraryItem[]>(this.libraryIndexPath)) ?? [];
    all.unshift(item);
    await writeJsonAtomic(this.libraryIndexPath, all);
    return item;
  }

  async updateLibraryItem(
    itemId: string,
    patch: Partial<Omit<LibraryItem, 'id' | 'createdAt'>>,
  ): Promise<LibraryItem | null> {
    const all = (await readJsonOrNull<LibraryItem[]>(this.libraryIndexPath)) ?? [];
    const idx = all.findIndex((i) => i.id === itemId);
    if (idx === -1) return null;
    const updated = LibraryItemSchema.parse({ ...all[idx], ...patch, id: itemId });
    all[idx] = updated;
    await writeJsonAtomic(this.libraryIndexPath, all);
    return updated;
  }

  async deleteLibraryItem(itemId: string): Promise<boolean> {
    const all = (await readJsonOrNull<LibraryItem[]>(this.libraryIndexPath)) ?? [];
    const next = all.filter((i) => i.id !== itemId);
    if (next.length === all.length) return false;
    await writeJsonAtomic(this.libraryIndexPath, next);
    return true;
  }

  // ---------- Brands ----------

  async listBrands(q?: string): Promise<BrandSummary[]> {
    const [brands, projects] = await Promise.all([
      readJsonOrNull<Brand[]>(this.brandsIndexPath).then((list) => list ?? []),
      this.listProjects(),
    ]);
    const needle = q?.trim().toLowerCase();
    return brands
      .filter((b) => {
        if (!needle) return true;
        return `${b.name} ${b.category ?? ''} ${b.kind}`.toLowerCase().includes(needle);
      })
      .map((b) => {
        const projectCount = projects.filter(
          (p) => p.brandId === b.id || (!p.brandId && p.brand?.toLowerCase() === b.name.toLowerCase()),
        ).length;
        const clipCount = b.assets.filter((a) => a.kind === 'video' || a.kind === 'image').length;
        return BrandSummarySchema.parse({
          ...b,
          projectCount,
          clipCount,
        });
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getBrand(brandId: string): Promise<Brand | null> {
    const all = (await readJsonOrNull<Brand[]>(this.brandsIndexPath)) ?? [];
    return all.find((b) => b.id === brandId) ?? null;
  }

  async createBrand(
    input: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): Promise<Brand> {
    const now = new Date().toISOString();
    const brand = BrandSchema.parse({
      ...input,
      id: input.id ?? `brand_${nanoid(8)}`,
      createdAt: now,
      updatedAt: now,
    });
    const all = (await readJsonOrNull<Brand[]>(this.brandsIndexPath)) ?? [];
    all.unshift(brand);
    await writeJsonAtomic(this.brandsIndexPath, all);
    return brand;
  }

  async updateBrand(
    brandId: string,
    patch: Partial<Omit<Brand, 'id' | 'createdAt' | 'updatedAt'>>,
  ): Promise<Brand | null> {
    const all = (await readJsonOrNull<Brand[]>(this.brandsIndexPath)) ?? [];
    const idx = all.findIndex((b) => b.id === brandId);
    if (idx === -1) return null;
    const updated = BrandSchema.parse({
      ...all[idx],
      ...patch,
      id: brandId,
      updatedAt: new Date().toISOString(),
    });
    all[idx] = updated;
    await writeJsonAtomic(this.brandsIndexPath, all);
    return updated;
  }

  async deleteBrand(brandId: string): Promise<boolean> {
    const all = (await readJsonOrNull<Brand[]>(this.brandsIndexPath)) ?? [];
    const next = all.filter((b) => b.id !== brandId);
    if (next.length === all.length) return false;
    await writeJsonAtomic(this.brandsIndexPath, next);
    return true;
  }

  async addBrandAsset(brandId: string, asset: ProjectAttachment): Promise<Brand | null> {
    const brand = await this.getBrand(brandId);
    if (!brand) return null;
    return this.updateBrand(brandId, {
      assets: [...brand.assets, asset],
    });
  }

  async deleteBrandAsset(brandId: string, assetId: string): Promise<boolean> {
    const brand = await this.getBrand(brandId);
    if (!brand) return false;
    const next = brand.assets.filter((a) => a.id !== assetId);
    if (next.length === brand.assets.length) return false;
    await this.updateBrand(brandId, { assets: next });
    return true;
  }

  // ---------- Ideas ----------

  async listIdeas(filter?: {
    kind?: IdeaKind;
    brandId?: string;
    q?: string;
  }): Promise<Idea[]> {
    const all = (await readJsonOrNull<Idea[]>(this.ideasIndexPath)) ?? [];
    const needle = filter?.q?.trim().toLowerCase();
    return all
      .filter((item) => {
        if (filter?.kind && item.kind !== filter.kind) return false;
        if (filter?.brandId && item.brandId !== filter.brandId) return false;
        if (needle) {
          const hay = [
            item.title,
            item.text,
            item.notes,
            item.url ?? '',
            ...item.scenes.map((s) => `${s.title} ${s.spokenText} ${s.recordingHint}`),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getIdea(ideaId: string): Promise<Idea | null> {
    const all = (await readJsonOrNull<Idea[]>(this.ideasIndexPath)) ?? [];
    return all.find((i) => i.id === ideaId) ?? null;
  }

  async createIdea(
    input: Partial<Omit<Idea, 'createdAt' | 'updatedAt'>> & { kind: IdeaKind; title: string },
  ): Promise<Idea> {
    const now = new Date().toISOString();
    const idea = IdeaSchema.parse({
      ...input,
      id: input.id ?? `idea_${nanoid(8)}`,
      createdAt: now,
      updatedAt: now,
    });
    const all = (await readJsonOrNull<Idea[]>(this.ideasIndexPath)) ?? [];
    all.unshift(idea);
    await writeJsonAtomic(this.ideasIndexPath, all);
    return idea;
  }

  async updateIdea(
    ideaId: string,
    patch: Partial<Omit<Idea, 'id' | 'createdAt' | 'updatedAt'>>,
  ): Promise<Idea | null> {
    const all = (await readJsonOrNull<Idea[]>(this.ideasIndexPath)) ?? [];
    const idx = all.findIndex((i) => i.id === ideaId);
    if (idx === -1) return null;
    const updated = IdeaSchema.parse({
      ...all[idx],
      ...patch,
      id: ideaId,
      updatedAt: new Date().toISOString(),
    });
    all[idx] = updated;
    await writeJsonAtomic(this.ideasIndexPath, all);
    return updated;
  }

  async deleteIdea(ideaId: string): Promise<boolean> {
    const all = (await readJsonOrNull<Idea[]>(this.ideasIndexPath)) ?? [];
    const next = all.filter((i) => i.id !== ideaId);
    if (next.length === all.length) return false;
    await writeJsonAtomic(this.ideasIndexPath, next);
    return true;
  }
}
