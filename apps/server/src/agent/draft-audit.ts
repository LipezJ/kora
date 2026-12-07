import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nanoid } from 'nanoid';

export const DRAFT_EVIDENCE_TOOLS = new Set([
  'inspect_reference', 'inspect_reference_video', 'extract_frame_grid',
  'render_motion_clip', 'place_or_update_overlay', 'get_timeline_state',
]);

export function isDraftAuditId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

export function draftAuditDir(projectDir: string, jobId: string): string {
  if (!isDraftAuditId(jobId)) throw new Error('Invalid audit ID');
  return join(projectDir, 'draft-audits', jobId);
}

export async function recordDraftEvidence(
  projectDir: string,
  jobId: string,
  event: Record<string, unknown>,
  image?: { data: string; mimeType: string },
): Promise<void> {
  try {
    const dir = draftAuditDir(projectDir, jobId);
    await mkdir(dir, { recursive: true });
    const id = `${Date.now()}_${nanoid(8)}`;
    const extension = image?.mimeType === 'image/jpeg' ? 'jpg'
      : image?.mimeType === 'image/png' ? 'png' : undefined;
    const imageFile = extension && image && image.data.length <= 16_000_000 ? `${id}.${extension}` : undefined;
    if (imageFile && image) await writeFile(join(dir, imageFile), Buffer.from(image.data, 'base64'));
    await writeFile(join(dir, `${id}.json`), JSON.stringify({
      at: new Date().toISOString(), ...event, imageFile,
    }));
  } catch (error) {
    console.warn('[draft-audit] Could not persist evidence:', error);
  }
}

export async function readDraftEvidence(projectDir: string, jobId: string): Promise<unknown[]> {
  const dir = draftAuditDir(projectDir, jobId);
  const files = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  const events = await Promise.all(files.map(async (name) => {
    try {
      return JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown;
    } catch {
      return null;
    }
  }));
  return events.filter((event) => event !== null);
}
