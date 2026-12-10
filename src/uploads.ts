import { createHash, randomUUID } from 'node:crypto';

export type AttachmentKind = 'file' | 'image' | 'voice_message';

export interface MessageAttachment {
  id: string;
  kind: AttachmentKind;
  filename: string;
  content_type: string;
  size: number;
  download_warning: boolean;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  waveform: number[] | null;
  url: string | null;
  preview_url: string | null;
  thumb_hash: string | null;
  url_expires_at: string | null;
}

export interface Attachment extends MessageAttachment {
  status: string;
  created_at: string;
  expires_at: string | null;
}

interface ImageMetadata {
  width: number;
  height: number;
  animated: boolean;
}

interface VoiceMetadata {
  duration_ms: number;
  waveform: readonly number[];
}

interface UploadOptions {
  filename: string;
  allow_reuse?: boolean;
}

export type AttachmentUploadRequest = UploadOptions & {
  version: 2;
  size: number;
  content_type: string;
  sha256: string;
  idempotency_key: string;
} & (
  | { kind: 'file'; metadata: Record<string, never> }
  | {
    kind: 'image';
    metadata: ImageMetadata & {
      preview_size: number;
      preview_sha256: string;
      preview_content_type: 'image/jpeg' | 'image/png';
    };
  }
  | { kind: 'voice_message'; metadata: VoiceMetadata }
);

export type AttachmentInput = UploadOptions & {
  data: Blob;
  content_type?: string;
  idempotency_key?: string;
} & (
  | { kind: 'file' }
  | { kind: 'image'; metadata: ImageMetadata; preview: Blob }
  | { kind: 'voice_message'; metadata: VoiceMetadata }
);

export interface UploadTarget {
  url: string;
  headers: Record<string, string[]>;
  offset: number;
  length: number;
}

export interface AttachmentUploadPlan {
  version: 2;
  ticket: string;
  expires_at: string;
  targets: UploadTarget[];
  preview_targets: UploadTarget[];
  reuse_original: boolean;
  reuse_preview: boolean;
}

export class BlyamUploadError extends Error {
  constructor(readonly status: number) {
    super(`Attachment storage returned HTTP ${status}`);
    this.name = 'BlyamUploadError';
  }
}

async function checksum(blob: Blob, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of blob.stream()) {
    signal?.throwIfAborted();
    hash.update(chunk);
  }
  return hash.digest('hex');
}

export async function makeUploadRequest(input: AttachmentInput, signal?: AbortSignal): Promise<AttachmentUploadRequest> {
  signal?.throwIfAborted();
  const common = {
    version: 2 as const,
    filename: input.filename,
    size: input.data.size,
    content_type: input.content_type ?? (input.data.type || 'application/octet-stream'),
    idempotency_key: input.idempotency_key ?? randomUUID(),
    allow_reuse: input.allow_reuse,
    sha256: await checksum(input.data, signal),
  };
  switch (input.kind) {
    case 'file':
      return { ...common, kind: 'file', metadata: {} };
    case 'voice_message':
      return { ...common, kind: 'voice_message', metadata: input.metadata };
    case 'image': {
      const { preview } = input;
      if (preview.type !== 'image/png' && preview.type !== 'image/jpeg') {
        throw new TypeError('The attachment preview must be a PNG or JPEG Blob with an explicit MIME type');
      }
      return {
        ...common,
        kind: 'image',
        metadata: {
          ...input.metadata,
          preview_size: preview.size,
          preview_sha256: await checksum(preview, signal),
          preview_content_type: preview.type,
        },
      };
    }
  }
}

function preparePut(
  targets: readonly UploadTarget[], reuse: boolean, data?: Blob,
): ((signal?: AbortSignal) => Promise<Response>) | undefined {
  if (!targets.length && (reuse || data === undefined)) return;
  const target = targets[0];
  if (reuse || targets.length !== 1 || !target || !data || target.offset !== 0 || target.length !== data.size) {
    throw new TypeError('Upload plan does not match the supplied attachment bytes');
  }
  const url = new URL(target.url);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new TypeError('Invalid attachment storage URL');
  }
  const headers = new Headers();
  for (const [name, values] of Object.entries(target.headers)) {
    for (const value of values) headers.append(name, value);
  }
  return signal => fetch(url, { method: 'PUT', body: data.slice(), headers, signal, redirect: 'manual' });
}

/** Send the original and optional preview to the storage targets in a v2 plan. */
export async function putAttachmentUpload(
  plan: AttachmentUploadPlan, data: Blob, preview?: Blob, signal?: AbortSignal,
): Promise<void> {
  if (plan.version !== 2) throw new TypeError('Unsupported attachment upload plan version');
  signal?.throwIfAborted();
  const original = preparePut(plan.targets, plan.reuse_original, data);
  const thumbnail = preparePut(plan.preview_targets, plan.reuse_preview, preview);
  for (const put of [original, thumbnail]) {
    if (!put) continue;
    signal?.throwIfAborted();
    const response = await put(signal);
    await response.body?.cancel();
    if (!response.ok) throw new BlyamUploadError(response.status);
  }
}
