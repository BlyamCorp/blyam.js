import { randomUUID } from 'node:crypto';
import type {
  Channel, CreateChannelInput, CreateRoleInput, Member, MemberTimeout, Role, Server, ServerAuditEntry, ServerAuditQuery,
  UpdateChannelInput, UpdateRoleInput,
} from './platform-types.js';
import type {
  BotUser, Command, CommandInput, ConnectionOptions, FollowupInput, Interaction, InteractionCallback,
  Message, MessageContent, MessageInput, Page, PollInput,
} from './types.js';
import { apiBaseUrl, validateToken } from './url.js';
import { makeUploadRequest, putAttachmentUpload } from './uploads.js';
import type { Attachment, AttachmentInput, AttachmentUploadPlan, AttachmentUploadRequest } from './uploads.js';

import { RestTransport, segment } from './transport.js';
import type { Method, RequestOptions } from './transport.js';

export { BlyamApiError } from './transport.js';
export type { RequestOptions } from './transport.js';

function messagesPath(channelId: string): `/${string}` {
  return `/channels/${segment(channelId)}/messages`;
}

function serverPath(serverId: string): `/servers/${string}` {
  return `/servers/${segment(serverId)}`;
}

export class BlyamRest {
  readonly #transport: RestTransport;

  constructor(options: ConnectionOptions) {
    this.#transport = new RestTransport(apiBaseUrl(options.baseUrl), `Bot ${validateToken(options.token)}`);
  }

  /** Send a request to a relative route under /api/v1/bots. */
  request<T = unknown>(method: Method, path: `/${string}`, options?: RequestOptions): Promise<T> {
    return this.#transport.request(method, path, options);
  }

  getMe(): Promise<BotUser> {
    return this.request('GET', '/users/@me');
  }

  getServer(serverId: string): Promise<Server> {
    return this.request('GET', serverPath(serverId));
  }

  getServerAuditLog(serverId: string, query: ServerAuditQuery = {}): Promise<Page<ServerAuditEntry>> {
    return this.request('GET', `${serverPath(serverId)}/audit-log`, { query: { ...query } });
  }

  listChannels(serverId: string): Promise<Channel[]> {
    return this.#transport.items(`${serverPath(serverId)}/channels`);
  }

  createChannel(serverId: string, body: CreateChannelInput): Promise<Channel> {
    return this.request('POST', `${serverPath(serverId)}/channels`, { body });
  }

  getChannel(channelId: string): Promise<Channel> {
    return this.request('GET', `/channels/${segment(channelId)}`);
  }

  updateChannel(channelId: string, body: UpdateChannelInput): Promise<Channel> {
    return this.request('PATCH', `/channels/${segment(channelId)}`, { body });
  }

  deleteChannel(channelId: string): Promise<void> {
    return this.request('DELETE', `/channels/${segment(channelId)}`);
  }

  listMessages(channelId: string, page: { before?: string; limit?: number } = {}): Promise<Page<Message>> {
    return this.request('GET', messagesPath(channelId), { query: page });
  }

  getMessage(channelId: string, messageId: string): Promise<Message> {
    return this.request('GET', `${messagesPath(channelId)}/${segment(messageId)}`);
  }

  listPins(channelId: string, query: { before?: string; limit?: number } = {}): Promise<Page<Message> & { can_manage: boolean }> {
    return this.request('GET', `/channels/${segment(channelId)}/pins`, { query });
  }

  pinMessage(channelId: string, messageId: string): Promise<void> {
    return this.request('PUT', `/channels/${segment(channelId)}/pins/${segment(messageId)}`);
  }

  unpinMessage(channelId: string, messageId: string): Promise<void> {
    return this.request('DELETE', `/channels/${segment(channelId)}/pins/${segment(messageId)}`);
  }

  sendMessage(channelId: string, message: MessageInput): Promise<Message> {
    return this.request('POST', messagesPath(channelId), {
      body: { ...message, client_nonce: message.client_nonce ?? randomUUID() },
    });
  }

  createPoll(channelId: string, content: string, poll: PollInput, clientNonce?: string): Promise<Message> {
    return this.sendMessage(channelId, { content, poll, client_nonce: clientNonce });
  }

  editMessage(channelId: string, messageId: string, body: MessageContent): Promise<Message> {
    return this.request('PATCH', `${messagesPath(channelId)}/${segment(messageId)}`, { body });
  }

  deleteMessage(channelId: string, messageId: string): Promise<void> {
    return this.request('DELETE', `${messagesPath(channelId)}/${segment(messageId)}`);
  }

  bulkDeleteMessages(channelId: string, messageIds: readonly string[]): Promise<void> {
    return this.request('POST', `${messagesPath(channelId)}/bulk-delete`, { body: { message_ids: messageIds } });
  }

  addReaction(channelId: string, messageId: string, emoji: string): Promise<void> {
    return this.request('PUT', `${messagesPath(channelId)}/${segment(messageId)}/reactions/${segment(emoji)}/@me`);
  }

  removeReaction(channelId: string, messageId: string, emoji: string): Promise<void> {
    return this.request('DELETE', `${messagesPath(channelId)}/${segment(messageId)}/reactions/${segment(emoji)}/@me`);
  }

  async listMembers(serverId: string, query: { after?: string; limit?: number } = {}): Promise<Page<Member>> {
    const page = await this.request<Omit<Page<Member>, 'next_cursor'> & { next_cursor?: string | null }>(
      'GET', `${serverPath(serverId)}/members`, { query },
    );
    return { ...page, next_cursor: page.next_cursor ?? null };
  }

  getMember(serverId: string, memberId: string): Promise<Member> {
    return this.request('GET', `${serverPath(serverId)}/members/${segment(memberId)}`);
  }

  kickMember(serverId: string, memberId: string): Promise<void> {
    return this.request('DELETE', `${serverPath(serverId)}/members/${segment(memberId)}`);
  }

  timeoutMember(serverId: string, memberId: string, body: MemberTimeout): Promise<void> {
    return this.request('PATCH', `${serverPath(serverId)}/members/${segment(memberId)}/timeout`, { body });
  }

  listRoles(serverId: string): Promise<Role[]> {
    return this.#transport.items(`${serverPath(serverId)}/roles`);
  }

  getRole(serverId: string, roleId: string): Promise<Role> {
    return this.request('GET', `${serverPath(serverId)}/roles/${segment(roleId)}`);
  }

  createRole(serverId: string, body: CreateRoleInput): Promise<Role> {
    return this.request('POST', `${serverPath(serverId)}/roles`, { body });
  }

  updateRole(serverId: string, roleId: string, body: UpdateRoleInput): Promise<Role> {
    return this.request('PATCH', `${serverPath(serverId)}/roles/${segment(roleId)}`, { body });
  }

  deleteRole(serverId: string, roleId: string): Promise<void> {
    return this.request('DELETE', `${serverPath(serverId)}/roles/${segment(roleId)}`);
  }

  assignRole(serverId: string, memberId: string, roleId: string): Promise<void> {
    return this.request('PUT', `${serverPath(serverId)}/members/${segment(memberId)}/roles/${segment(roleId)}`);
  }

  removeRole(serverId: string, memberId: string, roleId: string): Promise<void> {
    return this.request('DELETE', `${serverPath(serverId)}/members/${segment(memberId)}/roles/${segment(roleId)}`);
  }

  banMember(serverId: string, memberId: string, reason?: string): Promise<void> {
    return this.request('PUT', `${serverPath(serverId)}/bans/${segment(memberId)}`, { body: { reason } });
  }

  unbanMember(serverId: string, memberId: string): Promise<void> {
    return this.request('DELETE', `${serverPath(serverId)}/bans/${segment(memberId)}`);
  }

  /** The API returns member projections with the ban reason in nickname. */
  listBans(serverId: string): Promise<Member[]> {
    return this.#transport.items(`${serverPath(serverId)}/bans`);
  }

  initiateAttachmentUpload(channelId: string, body: AttachmentUploadRequest, signal?: AbortSignal): Promise<AttachmentUploadPlan> {
    return this.request('POST', '/attachments/uploads', { body, query: { channel_id: channelId }, signal });
  }

  completeAttachmentUpload(channelId: string, ticket: string, signal?: AbortSignal): Promise<Attachment> {
    return this.request('POST', '/attachments/uploads/complete', {
      body: { ticket }, query: { channel_id: channelId }, signal,
    });
  }

  abortAttachmentUpload(ticket: string, signal?: AbortSignal): Promise<void> {
    return this.request('POST', '/attachments/uploads/abort', { body: { ticket }, signal });
  }

  async uploadAttachment(channelId: string, input: AttachmentInput, signal?: AbortSignal): Promise<Attachment> {
    const body = await makeUploadRequest(input, signal);
    const plan = await this.initiateAttachmentUpload(channelId, body, signal);
    await putAttachmentUpload(plan, input.data, input.kind === 'image' ? input.preview : undefined, signal);
    return this.completeAttachmentUpload(channelId, plan.ticket, signal);
  }

  async listCommands(serverId?: string): Promise<Command[]> {
    const result = await this.request<{ items: Command[] }>('GET', '/commands', { query: { server_id: serverId } });
    return result.items;
  }

  /** Replace the entire command list for the selected scope. */
  async setCommands(commands: readonly CommandInput[], serverId?: string): Promise<Command[]> {
    const result = await this.request<{ items: Command[] }>('PUT', '/commands', {
      query: { server_id: serverId },
      body: commands,
    });
    return result.items;
  }

  respondToInteraction(id: string, body: InteractionCallback): Promise<Interaction> {
    return this.request('POST', `/interactions/${segment(id)}/response`, { body });
  }

  createFollowup(id: string, followup: FollowupInput): Promise<Interaction> {
    return this.request('POST', `/interactions/${segment(id)}/followups`, {
      body: { ...followup, client_nonce: followup.client_nonce ?? randomUUID() },
    });
  }

  editInteractionResponse(id: string, message: MessageContent): Promise<Interaction> {
    return this.request('PATCH', `/interactions/${segment(id)}/response`, {
      body: { type: 'MESSAGE', message },
    });
  }
}
