import { execFile } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { resolveFfmpegBin } from '../providers/ffmpeg-bin';
import type { LocalFsStore } from '../storage/fs-store';

const execFileAsync = promisify(execFile);

interface StockSound {
  id: string;
  name: string;
  tags: string[];
  durationSec: number;
  /** lavfi input spec producing the sound. */
  input: string[];
  /** filter chain applied to the input. */
  filter: string;
}

/**
 * Synthesized starters for the creator to audition in the library.
 * New entries remain pending until the creator approves them.
 */
const STOCK_SOUNDS: StockSound[] = [
  {
    id: 'sfx_pop',
    name: 'Pop sintético',
    tags: ['pop', 'sfx', 'accent', 'sticker'],
    durationSec: 0.12,
    input: ['-f', 'lavfi', '-i', 'sine=frequency=660:duration=0.12'],
    filter: 'afade=t=out:st=0:d=0.12,volume=0.9',
  },
  {
    id: 'sfx_click',
    name: 'Click sintético',
    tags: ['click', 'sfx', 'mouse', 'tap'],
    durationSec: 0.06,
    input: ['-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=0.06'],
    filter: 'highpass=f=3000,afade=t=out:st=0:d=0.06,volume=0.8',
  },
  {
    id: 'sfx_shutter',
    name: 'Shutter sintético',
    tags: ['shutter', 'sfx', 'camera', 'photo'],
    durationSec: 0.12,
    input: [
      '-f', 'lavfi', '-i', 'sine=frequency=1800:duration=0.03',
      '-f', 'lavfi', '-i', 'sine=frequency=1200:duration=0.03',
    ],
    filter: '[1:a]adelay=60|60[d];[0:a][d]amix=inputs=2:normalize=0,volume=0.9',
  },
  {
    id: 'sfx_whoosh',
    name: 'Whoosh sintético',
    tags: ['whoosh', 'sfx', 'transition', 'swipe'],
    durationSec: 0.8,
    input: ['-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=0.8'],
    filter: 'bandpass=f=1200:w=1.2,afade=t=in:st=0:d=0.3,afade=t=out:st=0.5:d=0.3,volume=0.5',
  },
  {
    id: 'sfx_riser',
    name: 'Riser sintético',
    tags: ['riser', 'sfx', 'build', 'drop'],
    durationSec: 0.8,
    input: ['-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.8'],
    filter: 'afade=t=in:st=0:d=0.8,volume=0.4',
  },
];

const RECORDED_SOUNDS = [
  { id: 'sfx_foley_bottle_tap', name: 'Choque de dos botellas', durationSec: 0.26, tags: ['bottle', 'glass', 'tap', 'click', 'impact'] },
  { id: 'sfx_foley_glass_clink', name: 'Choque ligero de vidrio', durationSec: 0.25, tags: ['glass', 'clink', 'pop', 'impact'] },
];

export async function ensureStockSounds(store: LocalFsStore): Promise<string[]> {
  const added: string[] = [];
  for (const s of STOCK_SOUNDS) {
    try {
      const filename = `${s.id}.wav`;
      const absPath = join(store.libraryAssetsDir, filename);
      if (!existsSync(absPath)) {
        await execFileAsync(
          resolveFfmpegBin(),
          [...s.input, '-filter_complex', `${s.filter},loudnorm=I=-14:TP=-1.5:LRA=11`, '-t', String(s.durationSec), '-y', absPath],
          { timeout: 60000 },
        );
      }
      const existing = await store.listLibrary({ category: 'sound' });
      if (!existing.items.some((i) => i.id === s.id)) {
        await store.createLibraryItem({
          id: s.id,
          name: s.name,
          category: 'sound',
          style: 'Synth',
          tags: s.tags,
          source: 'ai',
          durationSec: s.durationSec,
          filePath: `library/assets/${filename}`,
        });
        added.push(s.id);
      }
    } catch (err) {
      console.warn(`[kora-server] stock sound ${s.id} skipped:`, err instanceof Error ? err.message : err);
    }
  }
  for (const sound of RECORDED_SOUNDS) {
    const filename = `${sound.id}.wav`;
    try {
      const destination = join(store.libraryAssetsDir, filename);
      if (!existsSync(destination)) {
        await copyFile(fileURLToPath(new URL(`./recorded-sfx/${filename}`, import.meta.url)), destination);
      }
      const existing = await store.listLibrary({ category: 'sound' });
      const previous = existing.items.find((item) => item.id === sound.id);
      const filePath = `library/assets/${filename}`;
      if (previous) {
        if (previous.filePath !== filePath || previous.durationSec !== sound.durationSec) {
          await store.updateLibraryItem(sound.id, { filePath, durationSec: sound.durationSec });
        }
        continue;
      }
      await store.createLibraryItem({
        ...sound, category: 'sound', source: 'user', style: 'Foley grabado',
        tags: [...sound.tags, 'foley', 'recorded', 'cc0', 'sfx'],
        filePath,
      });
      added.push(sound.id);
    } catch (err) {
      console.warn(`[kora-server] recorded sound ${sound.id} skipped:`, err instanceof Error ? err.message : err);
    }
  }
  return added;
}
