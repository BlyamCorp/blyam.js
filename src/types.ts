import type { Channel, Member, Role } from './platform-types.js';
import type { MessageAttachment } from './uploads.js';

export interface ConnectionOptions {
  /** Full API base URL, including /api/v1. */
  baseUrl?: string | undefined;
  token: string;
}

export interface BotUser {
  id: string;
  application_id: string;
  username: string;
  is_bot: true;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface Embed {
  title?: string;
  description?: string;
  color?: number;
  url?: string;
  author?: { name: string; url?: string; icon_url?: string };
  footer?: { text: string; icon_url?: string };
  timestamp?: string;
  image?: { url: string };
  thumbnail?: { url: string };
  fields?: { name: string; value: string; inline?: boolean }[];
}

export type Component =
  | { type: 'BUTTON'; style: 'LINK'; url: string; label: string; disabled?: boolean }
  | {
    type: 'BUTTON';
    style?: 'PRIMARY' | 'SECONDARY' | 'SUCCESS' | 'DANGER';
    custom_id: string;
    label: string;
    disabled?: boolean;
  }
  | {
    type: 'STRING_SELECT';
    custom_id: string;
    label?: string;
    options: { label: string; value: string }[];
    min_values?: number;
    max_values?: number;
    disabled?: boolean;
  }
  | {
    type: 'USER_SELECT' | 'ROLE_SELECT' | 'CHANNEL_SELECT';
    custom_id: string;
    label?: string;
    min_values?: number;
    max_values?: number;
    disabled?: boolean;
  };

export interface MessageContent {
  content?: string | null;
  embeds?: Embed[];
  components?: Component[];
}

export interface PollInput {
  options: string[];
  duration_hours?: 1 | 4 | 8 | 24 | 72 | 168;
  multiple?: boolean;
}

export interface PollResults {
  options: { text: string; count: number }[];
  revision: number;
  voter_count: number;
}

export interface Poll extends PollResults {
  closes_at: string;
  multiple: boolean;
  own_options: number[];
}

export interface MessageInput extends MessageContent {
  client_nonce?: string;
  attachment_ids?: string[];
  reply_to?: { message_id: string; mention_author?: boolean };
  poll?: PollInput;
}

export interface Message {
  id: string;
  author_id: string | null;
  content?: string | null;
  embeds?: Embed[] | null;
  attachments?: MessageAttachment[] | null;
  bot?: { application_id: string; components: Component[] } | null;
  created_at: string;
  edited_at?: string | null;
  webhook_id?: string | null;
  webhook?: { id: string; username: string; avatar_url: string | null } | null;
  mentions?: string[];
  mention_roles?: string[];
  mention_everyone?: boolean;
  reactions?: { emoji: string; count: number; me: boolean }[];
  reply_to?: { message_id: string; mention_author?: boolean | null } | null;
  referenced_message?: {
    id: string;
    author_id: string | null;
    webhook: Message['webhook'];
    content: string | null;
    attachments_count: number;
    embeds_count: number;
    created_at: string;
    edited_at: string | null;
  } | null;
  pinned?: boolean;
  poll?: Poll | null;
}

export interface Choice {
  name: string;
  value: string | number;
}

export interface CommandOption {
  name: string;
  description: string;
  type: 'STRING' | 'INTEGER' | 'NUMBER' | 'BOOLEAN' | 'USER' | 'ROLE' | 'CHANNEL';
  required?: boolean;
  autocomplete?: boolean;
  choices?: Choice[];
}

export type CommandType = 'CHAT_INPUT' | 'MESSAGE' | 'USER';

interface CommandFields {
  name: string;
  permissions?: string[];
}

export type CommandInput = CommandFields & (
  | { type?: 'CHAT_INPUT'; description: string; options?: CommandOption[] }
  | { type: 'MESSAGE' | 'USER'; label: string; description?: string | null; options?: never[] }
);

export interface Command extends CommandFields {
  type?: CommandType;
  label?: string;
  description: string | null;
  options?: CommandOption[];
  id: string;
  application_id: string;
  scope_id: string;
  application_name?: string | null;
}

export interface Modal {
  title: string;
  custom_id: string;
  fields: {
    custom_id: string;
    label: string;
    required?: boolean;
    min_length?: number;
    max_length?: number;
  }[];
}

export type InteractionCallback =
  | { type: 'MESSAGE'; message: Omit<MessageInput, 'client_nonce'>; ephemeral?: boolean }
  | { type: 'DEFER'; ephemeral?: boolean }
  | { type: 'UPDATE_MESSAGE'; message: MessageContent }
  | { type: 'AUTOCOMPLETE'; choices: Choice[] }
  | { type: 'MODAL'; modal: Modal };

export interface FollowupInput {
  client_nonce?: string;
  ephemeral?: boolean;
  message: Omit<MessageInput, 'client_nonce'>;
}

interface InteractionEventBase {
  id: string;
  application_id: string;
  user_id: string;
  server_id: string;
  channel_id: string;
  options: Record<string, string | number | boolean>;
  values: string[];
  created_at: string;
  expires_at: string;
  acknowledge_by: string;
}

export type InteractionEvent = InteractionEventBase & (
  | { type: 'COMMAND'; command: Command; target_id?: string }
  | { type: 'AUTOCOMPLETE'; command: Command; focused: string }
  | { type: 'COMPONENT' | 'MODAL_SUBMIT'; custom_id: string; message_id?: string; parent_id?: string }
);

export interface Interaction {
  id: string;
  application_id: string;
  channel_id: string;
  type: InteractionEvent['type'] | 'FOLLOWUP';
  state: 'PENDING' | 'TIMED_OUT' | 'DEFERRED' | 'RESPONDED' | 'MODAL' | 'SUBMITTED';
  ephemeral: boolean;
  response?: unknown;
  version: number;
  created_at: string;
  expires_at: string;
}

export type GatewayIntent =
  | 'GUILDS' | 'GUILD_MEMBERS' | 'GUILD_MESSAGES' | 'GUILD_REACTIONS' | 'MESSAGE_CONTENT';

export interface GatewayEvents {
  INTERACTION_CREATE: InteractionEvent;
  MESSAGE_CREATE: { channel_id: string; server_id?: string; message: Message };
  MESSAGE_UPDATE: GatewayEvents['MESSAGE_CREATE'];
  MESSAGE_DELETE: { channel_id: string; message_id: string; server_id?: string };
  MESSAGE_PIN_UPDATE: { channel_id: string; message_id: string; pinned: boolean; user_id: string };
  MESSAGE_POLL_UPDATE: { channel_id: string; message_id: string; results: PollResults };
  MESSAGE_REACTION_ADD: { channel_id: string; message_id: string; user_id: string; emoji: string };
  MESSAGE_REACTION_REMOVE: GatewayEvents['MESSAGE_REACTION_ADD'];
  GUILD_MEMBER_ADD: { server_id: string; user_id: string };
  GUILD_MEMBER_REMOVE: GatewayEvents['GUILD_MEMBER_ADD'];
  GUILD_MEMBER_UPDATE: GatewayEvents['GUILD_MEMBER_ADD'] & { member?: Member };
  GUILD_ROLE_CREATE: { server_id: string; role: Role };
  GUILD_ROLE_UPDATE: GatewayEvents['GUILD_ROLE_CREATE'];
  GUILD_ROLE_DELETE: { server_id: string; role_id: string };
  CHANNEL_CREATE: Channel;
  CHANNEL_UPDATE: Channel;
  CHANNEL_DELETE: { server_id: string; channel_id: string };
}

export interface Dispatch {
  event_id: string;
  s: number;
  t: string;
  data: unknown;
}
