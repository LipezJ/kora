import { execFile } from 'node:child_process';
import { access, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface CutoutResult {
  mattePath: string;
  cached: boolean;
  provider: string;
}

export interface CutoutProvider {
  readonly name: string;
  readonly outputExt?: string;
  generateMatte(inputVideoPath: string, outputMattePath: string): Promise<void>;
}

/**
 * Serverless GPU video matting via fal.ai (`FAL_KEY`).
 * Recommended on ASUS VivoBook Windows (no dedicated GPU) — pennies per clip, fast.
 */
export class FalRvmCutoutProvider implements CutoutProvider {
  readonly name = 'fal-rvm';
  private readonly apiKey: string;
  private readonly endpoint: string;

  constructor(opts?: { apiKey?: string; endpoint?: string }) {
    this.apiKey = opts?.apiKey ?? process.env.FAL_KEY ?? '';
    this.endpoint = opts?.endpoint ?? 'https://fal.run/fal-ai/bria/video/background-removal';
  }

  async generateMatte(inputVideoPath: string, outputMattePath: string): Promise<void> {
    if (!this.apiKey) {
      throw new Error('FAL_KEY is not configured for serverless video cutout');
    }
    const bytes = await readFile(inputVideoPath);
    const dataUri = `data:video/mp4;base64,${bytes.toString('base64')}`;

    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Key ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        video_url: dataUri,
        output_container_and_codec: 'webm_vp9',
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`fal.ai cutout failed (${res.status}): ${body.slice(0, 200)}`);
    }

    const json = (await res.json()) as { video?: { url?: string } };
    const outUrl = json.video?.url;
    if (!outUrl) throw new Error('fal.ai cutout returned no output video URL');

    const dl = await fetch(outUrl);
    if (!dl.ok) throw new Error(`Failed to download matted video (${dl.status})`);
    await writeFile(outputMattePath, new Uint8Array(await dl.arrayBuffer()));
  }
}

/**
 * Local RVM / Python / ONNX command runner (`KORA_LOCAL_RVM_CMD`).
 * Recommended on MacBook Apple Silicon ($0 local processing).
 */
export class LocalCommandCutoutProvider implements CutoutProvider {
  readonly name = 'local-rvm';
  private readonly bin: string;

  constructor(bin?: string) {
    this.bin = bin ?? process.env.KORA_LOCAL_RVM_CMD ?? '';
  }

  async generateMatte(inputVideoPath: string, outputMattePath: string): Promise<void> {
    if (!this.bin) {
      throw new Error('KORA_LOCAL_RVM_CMD is not configured for local RVM');
    }
    await execFileAsync(this.bin, [inputVideoPath, outputMattePath]);
  }
}

/**
 * Native macOS Apple Vision person segmentation (`VNGeneratePersonSegmentationRequest`).
 * Runs 100% locally on Apple Neural Engine ($0, zero API keys), outputs H.264 grayscale matte MP4.
 */
export class MacVisionCutoutProvider implements CutoutProvider {
  readonly name = 'mac-vision';
  readonly outputExt = '.mp4';
  private compilePromise: Promise<string> | null = null;

  private async ensureBinary(): Promise<string> {
    const binPath = join(tmpdir(), 'kora-vision-cutout-v1');
    try {
      await access(binPath);
      return binPath;
    } catch {
      // Needs one-time compilation
    }

    if (!this.compilePromise) {
      const swiftSrc = join(dirname(fileURLToPath(import.meta.url)), 'mac-vision-cutout.swift');
      this.compilePromise = execFileAsync('swiftc', ['-O', swiftSrc, '-o', binPath], {
        timeout: 60_000,
      }).then(() => binPath);
    }
    return this.compilePromise;
  }

  async generateMatte(inputVideoPath: string, outputMattePath: string): Promise<void> {
    const binPath = await this.ensureBinary();
    await execFileAsync(binPath, [inputVideoPath, outputMattePath], {
      timeout: 180_000,
    });
  }
}

export class CutoutService {
  constructor(private readonly provider: CutoutProvider) {}

  async getOrCreateMatte(
    mattesDir: string,
    assetId: string,
    inputVideoPath: string,
  ): Promise<CutoutResult> {
    const ext = this.provider.outputExt ?? '.webm';
    const outputMattePath = join(mattesDir, `${assetId}${ext}`);
    try {
      const info = await stat(outputMattePath);
      if (info.size > 0) {
        return { mattePath: outputMattePath, cached: true, provider: this.provider.name };
      }
    } catch {
      // Cache miss
    }

    await this.provider.generateMatte(inputVideoPath, outputMattePath);
    return { mattePath: outputMattePath, cached: false, provider: this.provider.name };
  }
}
