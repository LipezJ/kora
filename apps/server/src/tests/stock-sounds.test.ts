import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureStockSounds } from '../library/stock-sounds';
import { probeMediaFile } from '../providers/media-probe';
import { LocalFsStore } from '../storage/fs-store';

describe('Stock SFX seeding', () => {
  let tmpDir: string;
  let store: LocalFsStore;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'kora-stock-test-'));
    store = new LocalFsStore(tmpDir);
    await store.init();
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('seeds usable recorded Foley alongside older synthetic sounds', async () => {
    const added = await ensureStockSounds(store);
    expect(added).toHaveLength(7);
    const { items } = await store.listLibrary({ category: 'sound' });
    expect(items).toHaveLength(7);
    for (const item of items) {
      expect(item.filePath).toMatch(/^library\/assets\/sfx_/);
      expect(existsSync(join(tmpDir, item.filePath!))).toBe(true);
    }
    const foley = items.filter((item) => item.tags.includes('foley'));
    expect(foley).toHaveLength(2);
    for (const item of foley) {
      const media = await probeMediaFile(join(tmpDir, item.filePath!));
      expect(media.hasAudio).toBe(true);
      expect(media.durationSec).toBeGreaterThan(0.1);
    }
    // Idempotent: second run adds nothing.
    expect(await ensureStockSounds(store)).toHaveLength(0);
  });
});
