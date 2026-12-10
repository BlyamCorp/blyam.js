export type Permission =
  | 'VIEW_CHANNEL' | 'READ_MESSAGE_HISTORY' | 'ATTACH_FILES' | 'EMBED_LINKS'
  | 'MODERATE_MEMBERS' | 'SEND_MESSAGES' | 'ADD_REACTIONS' | 'MENTION_EVERYONE'
  | 'MANAGE_MESSAGES' | 'CONNECT' | 'SPEAK' | 'STREAM' | 'MUTE_MEMBERS'
  | 'DEAFEN_MEMBERS' | 'MOVE_MEMBERS' | 'MANAGE_CHANNELS' | 'MANAGE_WEBHOOKS'
  | 'MANAGE_EMOJIS' | 'MANAGE_ROLES' | 'KICK_MEMBERS' | 'BAN_MEMBERS' | 'MANAGE_SERVER' | 'VIEW_AUDIT_LOG';

export interface Server {
  id: string;
  name: string;
  description: string | null;
  owner_id: string;
  icon_url: string | null;
  banner_url: string | null;
  verified: boolean;
  created_at: string;
  community_enabled: boolean;
  community_topic: string | null;
}

export type ChannelType = 'TEXT' | 'VOICE' | 'CATEGORY';

export interface Channel {
  id: string;
  server_id: string;
  parent_id: string | null;
  name: string;
  type: ChannelType;
  position: number;
  topic: string | null;
  user_limit: number;
  bitrate: number | null;
  rtc_region: string | null;
  rtc_node_id?: string | null;
  permissions_synced: boolean;
  created_at: string;
}

interface ChannelFields {
  parent_id?: string | null;
  position?: number;
  topic?: string | null;
  user_limit?: number;
  bitrate?: number;
  rtc_region?: string | null;
}

export interface CreateChannelInput extends ChannelFields {
  name: string;
  type: ChannelType;
}

export interface UpdateChannelInput extends ChannelFields {
  name?: string;
  permissions_synced?: boolean;
  clear_rtc_region?: boolean;
}

export interface Member {
  user_id: string;
  username: string;
  display_name: string;
  nickname: string | null;
  joined_at: string;
  roles: string[];
  is_bot: boolean;
  application_id: string | null;
}

export interface Role {
  id: string;
  name: string;
  color: string | null;
  permissions: Permission[];
  position: number;
  is_default: boolean;
  managed_by_bot: boolean;
}

export interface CreateRoleInput {
  name: string;
  color?: string | null;
  permissions?: readonly Permission[];
  position?: number;
}

export type UpdateRoleInput = Partial<CreateRoleInput>;

export interface MemberTimeout {
  until: string | null;
  reason?: string;
}

export interface ApplicationInput {
  name: string;
  description?: string | null;
  permissions?: readonly Permission[];
  enabled?: boolean;
  message_content?: boolean;
}

export interface CreateApplicationInput extends ApplicationInput {
  username: string;
}

export interface ApplicationInvite {
  id: string;
  name: string;
  username: string;
  description: string | null;
  avatar_url: string | null;
}

export interface Application extends ApplicationInvite {
  bot_id: string;
  owner_id: string;
  permissions: Permission[];
  enabled: boolean;
  message_content: boolean;
  created_at: string;
}

export interface ApplicationToken {
  application_id: string;
  token: string;
  version: number;
}

export interface InstallApplicationInput {
  server_id: string;
  permissions: readonly Permission[];
}

export interface Installation {
  application_id: string;
  server_id: string;
  role_id: string;
  permissions: Permission[];
  created_at: string;
}

export interface InstallTarget {
  server_id: string;
  name: string;
  available_permissions: Permission[];
  bot_is_member: boolean;
  installation: Installation | null;
}

export interface ServerApplication {
  application: Application;
  permissions: Permission[];
  role_id: string;
}

export interface ApplicationStatistics {
  installations: number;
  active_interactions: number;
  gateway_connections: number;
}

export interface ApplicationAuditEntry {
  id: string;
  application_id: string;
  actor_id: string;
  action: string;
  created_at: string;
}

export interface ServerAuditQuery {
  before?: string;
  limit?: number;
  action?: string;
  actor_id?: string;
}

interface AuditUser {
  id: string;
  username: string | null;
  display_name: string;
  avatar_url?: string | null;
}

export interface ServerAuditEntry {
  id: string;
  action: string;
  actor: AuditUser | null;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  target_user: AuditUser | null;
  changes: { key: string; old_value: unknown; new_value: unknown }[];
  details: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}

export type InteractionInput = { client_nonce?: string } & (
  | ({ type: 'COMMAND'; command_id: string } & (
    | { target_id?: never; options?: Record<string, string | number | boolean> }
    | { target_id: string; options?: never }
  ))
  | {
    type: 'AUTOCOMPLETE';
    command_id: string;
    focused: string;
    options?: Record<string, string | number | boolean>;
  }
  | ({
    type: 'COMPONENT';
    custom_id: string;
    values?: string[];
  } & ({ message_id: string; parent_id?: never } | { parent_id: string; message_id?: never }))
  | { type: 'MODAL_SUBMIT'; parent_id: string; custom_id: string; options: Record<string, string> }
);
