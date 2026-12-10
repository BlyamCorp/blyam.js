import { BlyamGateway } from './gateway.js';
import type { GatewayOptions } from './gateway.js';
import { BlyamRest } from './rest.js';
import type { ConnectionOptions } from './types.js';

export { BlyamGateway, BlyamGatewayError } from './gateway.js';
export type { GatewayOptions, GatewayReady } from './gateway.js';
export { BlyamRest, BlyamApiError } from './rest.js';
export type { RequestOptions } from './rest.js';
export { BlyamApplications } from './applications.js';
export type { ApplicationsOptions } from './applications.js';
export type * from './platform-types.js';
export type * from './types.js';
export { BlyamUploadError, putAttachmentUpload } from './uploads.js';
export type {
  Attachment, AttachmentInput, AttachmentKind, AttachmentUploadPlan, AttachmentUploadRequest,
  MessageAttachment, UploadTarget,
} from './uploads.js';

export interface BlyamClientOptions extends ConnectionOptions {
  gateway?: GatewayOptions;
}

export class BlyamClient {
  readonly rest: BlyamRest;
  readonly gateway: BlyamGateway;

  constructor(options: BlyamClientOptions) {
    this.rest = new BlyamRest(options);
    this.gateway = new BlyamGateway({ ...options.gateway, token: options.token, baseUrl: options.baseUrl });
  }
}
