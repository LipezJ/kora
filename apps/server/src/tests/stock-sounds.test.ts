import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureStockSounds } from '../library/stock-sounds';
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

  it('seeds 5 synthesized SFX the agent can sync', async () => {
    const added = await ensureStockSounds(store);
    expect(added).toHaveLength(5);
    const { items } = await store.listLibrary({ category: 'sound' });
    expect(items).toHaveLength(5);
    for (const item of items) {
      expect(item.filePath).toMatch(/^library\/assets\/sfx_/);
      expect(existsSync(join(tmpDir, item.filePath!))).toBe(true);
    }
    // Idempotent: second run adds nothing.
    expect(await ensureStockSounds(store)).toHaveLength(0);
  });
});
