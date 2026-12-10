import { randomUUID } from 'node:crypto';
import type {
  Application, ApplicationAuditEntry, ApplicationInput, ApplicationInvite, ApplicationStatistics,
  ApplicationToken, CreateApplicationInput, InstallApplicationInput, Installation, InstallTarget,
  InteractionInput, ServerApplication,
} from './platform-types.js';
import { RestTransport, segment } from './transport.js';
import type { Command, CommandInput, CommandType, Interaction } from './types.js';
import { apiRootUrl, validateToken } from './url.js';

export interface ApplicationsOptions {
  baseUrl?: string;
  /** User JWT for authenticated application operations. */
  accessToken?: string;
}

function application(id: string): `/applications/${string}` {
  return `/applications/${segment(id)}`;
}

export class BlyamApplications {
  readonly #transport: RestTransport;
  readonly #publicTransport: RestTransport;

  constructor(options: ApplicationsOptions = {}) {
    const url = apiRootUrl(options.baseUrl);
    this.#publicTransport = new RestTransport(url);
    this.#transport = options.accessToken === undefined
      ? this.#publicTransport
      : new RestTransport(url, `Bearer ${validateToken(options.accessToken, 'user JWT')}`);
  }

  listApplications(): Promise<Application[]> {
    return this.#transport.items('/applications');
  }

  createApplication(body: CreateApplicationInput): Promise<Application> {
    return this.#transport.request('POST', '/applications', { body });
  }

  getApplication(id: string): Promise<Application> {
    return this.#transport.request('GET', application(id));
  }

  updateApplication(id: string, body: ApplicationInput): Promise<Application> {
    return this.#transport.request('PUT', application(id), { body });
  }

  deleteApplication(id: string): Promise<void> {
    return this.#transport.request('DELETE', application(id));
  }

  rotateToken(id: string): Promise<ApplicationToken> {
    return this.#transport.request('POST', `${application(id)}/token`);
  }

  revokeToken(id: string): Promise<void> {
    return this.#transport.request('DELETE', `${application(id)}/token`);
  }

  uploadAvatar(id: string, file: Blob, filename = 'avatar'): Promise<Application> {
    const body = new FormData();
    body.append('file', file, filename);
    return this.#transport.request('PUT', `${application(id)}/avatar`, { body });
  }

  removeAvatar(id: string): Promise<Application> {
    return this.#transport.request('DELETE', `${application(id)}/avatar`);
  }

  getInstallPreview(id: string): Promise<Application> {
    return this.#transport.request('GET', `${application(id)}/install`);
  }

  getInvite(id: string): Promise<ApplicationInvite> {
    return this.#publicTransport.request('GET', `${application(id)}/invite`);
  }

  listInstallTargets(id: string): Promise<InstallTarget[]> {
    return this.#transport.items(`${application(id)}/install-targets`);
  }

  install(id: string, body: InstallApplicationInput): Promise<Installation> {
    return this.#transport.request('PUT', `${application(id)}/install`, { body });
  }

  listInstallations(id: string): Promise<Installation[]> {
    return this.#transport.items(`${application(id)}/installations`);
  }

  uninstall(id: string, serverId: string): Promise<void> {
    return this.#transport.request('DELETE', `${application(id)}/installations/${segment(serverId)}`);
  }

  listServerApplications(serverId: string): Promise<ServerApplication[]> {
    return this.#transport.items(`/servers/${segment(serverId)}/applications`);
  }

  listOnlineBots(serverId: string): Promise<string[]> {
    return this.#transport.items(`/servers/${segment(serverId)}/applications/presence`);
  }

  getStatistics(id: string): Promise<ApplicationStatistics> {
    return this.#transport.request('GET', `${application(id)}/statistics`);
  }

  listAudit(id: string, page?: number): Promise<ApplicationAuditEntry[]> {
    return this.#transport.items(`${application(id)}/audit`, { query: { page } });
  }

  listCommands(id: string, serverId?: string): Promise<Command[]> {
    return this.#transport.items(`${application(id)}/commands`, { query: { server_id: serverId } });
  }

  async setCommands(id: string, body: readonly CommandInput[], serverId?: string): Promise<Command[]> {
    const result = await this.#transport.request<{ items: Command[] }>('PUT', `${application(id)}/commands`, {
      body, query: { server_id: serverId },
    });
    return result.items;
  }

  listChannelCommands(channelId: string, type?: CommandType): Promise<Command[]> {
    return this.#transport.items(`/channels/${segment(channelId)}/commands`, { query: { type } });
  }

  invokeInteraction(channelId: string, interaction: InteractionInput): Promise<Interaction> {
    return this.#transport.request('POST', `/channels/${segment(channelId)}/interactions`, {
      body: { ...interaction, client_nonce: interaction.client_nonce ?? randomUUID() },
    });
  }

  listInteractions(channelId: string): Promise<Interaction[]> {
    return this.#transport.items(`/channels/${segment(channelId)}/interactions`);
  }
}
