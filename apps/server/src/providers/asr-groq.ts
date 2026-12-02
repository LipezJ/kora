import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { WordTimestamp } from '@kora/shared';

export interface AsrResult {
  text: string;
  words: WordTimestamp[];
}

export interface AsrProvider {
  transcribe(filePath: string, opts?: { language?: string }): Promise<AsrResult>;
}

/**
 * Groq Whisper API (`whisper-large-v3-turbo`):
 * Free tier ($0 up to 25 MB/file) or $0.04/hr paid, with word-level timestamps.
 */
export class GroqWhisperAsrProvider implements AsrProvider {
  private readonly apiKey: string;
  private readonly model: string;

  constructor(opts?: { apiKey?: string; model?: string }) {
    this.apiKey = opts?.apiKey ?? process.env.GROQ_API_KEY ?? '';
    this.model = opts?.model ?? 'whisper-large-v3-turbo';
  }

  async transcribe(filePath: string, opts?: { language?: string }): Promise<AsrResult> {
    if (!this.apiKey) {
      throw new Error('GROQ_API_KEY is not configured');
    }

    const bytes = await readFile(filePath);
    const form = new FormData();
    form.append('file', new Blob([bytes]), basename(filePath));
    form.append('model', this.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    if (opts?.language) form.append('language', opts.language);

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: form,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Groq Whisper failed (${res.status}): ${body.slice(0, 200)}`);
    }

    const json = (await res.json()) as {
      text?: string;
      words?: Array<{ word: string; start: number; end: number }>;
    };

    const words: WordTimestamp[] = (json.words ?? []).map((w) => ({
      word: w.word.trim(),
      startSec: Number(w.start.toFixed(3)),
      endSec: Number(w.end.toFixed(3)),
    }));

    return {
      text: (json.text ?? words.map((w) => w.word).join(' ')).trim(),
      words,
    };
  }
}
