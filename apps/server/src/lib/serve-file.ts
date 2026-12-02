import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';

export function inferMimeType(filename: string): string {
  const ext = extname(filename).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.pdf') return 'application/pdf';
  return 'application/octet-stream';
}

function safeNodeStreamToWeb(
  absPath: string,
  opts?: { start?: number; end?: number },
): ReadableStream<Uint8Array> {
  let nodeStream: ReturnType<typeof createReadStream> | null = null;
  let closed = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream = createReadStream(absPath, opts);
      nodeStream.on('data', (chunk) => {
        if (closed) return;
        try {
          controller.enqueue(
            typeof chunk === 'string' ? Buffer.from(chunk) : new Uint8Array(chunk),
          );
        } catch {
          closed = true;
          nodeStream?.destroy();
        }
      });
      nodeStream.on('end', () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // ignore already-closed controller on Node 24
        }
      });
      nodeStream.on('error', (err) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(err);
        } catch {
          // ignore
        }
      });
    },
    cancel() {
      closed = true;
      nodeStream?.destroy();
    },
  });
}

export async function serveFileResponse(
  absPath: string,
  rangeHeader?: string | null,
  contentTypeOverride?: string,
): Promise<Response> {
  const st = await stat(absPath);
  const totalSize = st.size;
  const contentType = contentTypeOverride ?? inferMimeType(absPath);

  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
    const start = startStr ? Number.parseInt(startStr, 10) : 0;
    const end = endStr ? Math.min(totalSize - 1, Number.parseInt(endStr, 10)) : totalSize - 1;

    if (
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      start >= 0 &&
      end >= start &&
      start < totalSize
    ) {
      const chunkSize = end - start + 1;
      return new Response(safeNodeStreamToWeb(absPath, { start, end }), {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(chunkSize),
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }
  }

  return new Response(safeNodeStreamToWeb(absPath), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(totalSize),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
