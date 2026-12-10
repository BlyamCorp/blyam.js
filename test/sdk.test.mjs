import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';
import {
  BlyamApiError, BlyamApplications, BlyamClient, BlyamGateway, BlyamRest, BlyamUploadError, putAttachmentUpload,
} from '@blyamcorp/blyam.js';

async function serve(t, requestHandler) {
  const server = createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = raw && request.headers['content-type']?.startsWith('application/json') ? JSON.parse(raw) : raw;
      await requestHandler(request, response, body);
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  const gateway = new WebSocketServer({ server, path: '/api/v1/bots/gateway' });
  t.after(() => {
    for (const socket of gateway.clients) socket.terminate();
    gateway.close();
    return new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { baseUrl: `http://127.0.0.1:${server.address().port}/api/v1/`, gateway };
}

function json(response, body, status = 200, headers = {}) {
  response.writeHead(status, { ...headers, 'Content-Type': 'application/json' }).end(JSON.stringify(body));
}

test('REST sends bot authorization, encodes query values, and preserves caller-provided nonces', async t => {
  const requests = [];
  const { baseUrl } = await serve(t, (request, response, body) => {
    requests.push({ method: request.method, url: request.url, auth: request.headers.authorization, body });
    if (request.method === 'DELETE') return response.writeHead(200).end();
    if (request.method === 'GET') return json(response, { items: [], has_more: false, next_cursor: null });
    json(response, { id: 'm', content: body.content });
  });
  const rest = new BlyamRest({ baseUrl, token: 'test-token' });

  assert.deepEqual(await rest.sendMessage('c', { content: 'hello' }), { id: 'm', content: 'hello' });
  await rest.sendMessage('c', { content: 'hello', client_nonce: 'f74a3d8a-fb51-4455-b7c1-a7e66a930095' });
  assert.deepEqual(await rest.listMessages('c', { before: 'a&b', limit: 3 }), {
    items: [], has_more: false, next_cursor: null,
  });
  assert.equal(await rest.deleteMessage('c', 'm'), undefined);

  assert.match(requests[0].body.client_nonce, /^[a-f0-9-]{36}$/);
  assert.equal(requests[1].body.client_nonce, 'f74a3d8a-fb51-4455-b7c1-a7e66a930095');
  assert.equal(requests[0].url, '/api/v1/bots/channels/c/messages');
  assert.equal(requests[2].url, '/api/v1/bots/channels/c/messages?before=a%26b&limit=3');
  assert.equal(requests[3].url, '/api/v1/bots/channels/c/messages/m');
  assert.ok(requests.every(request => request.auth === 'Bot test-token'));
});

test('REST exposes rate-limit details and keeps requests within the Bot API', async t => {
  const { baseUrl } = await serve(t, (request, response) => {
    if (request.url.endsWith('/redirect')) return response.writeHead(302, { Location: '/target' }).end();
    json(response, {
      error: { code: 'BOT_RATE_LIMITED', message: 'Too many requests', request_id: 'r', details: { quota: 30 } },
    }, 429, { 'Retry-After': '2' });
  });
  const rest = new BlyamRest({ baseUrl, token: 'test-token' });
  await assert.rejects(rest.getMe(), error => {
    assert.ok(error instanceof BlyamApiError);
    assert.equal(error.status, 429);
    assert.equal(error.code, 'BOT_RATE_LIMITED');
    assert.equal(error.message, 'Too many requests');
    assert.equal(error.requestId, 'r');
    assert.equal(error.retryAfterMs, 2000);
    assert.deepEqual(error.details, { quota: 30 });
    return true;
  });
  await assert.rejects(rest.request('GET', '/redirect'), { status: 302 });
  await assert.rejects(rest.request('GET', '/%2e%2e/users'), TypeError);
});

test('Gateway handles /ping, acknowledges processed events, and deduplicates replay', { timeout: 8000 }, async t => {
  const requests = [];
  const { baseUrl, gateway } = await serve(t, (request, response, body) => {
    requests.push({ method: request.method, url: request.url, body });
    json(response, request.method === 'PUT' ? { items: body } : { id: 'i', state: 'RESPONDED' });
  });
  const respond = { type: 'MESSAGE', ephemeral: true, message: { content: 'Pong!' } };
  const ping = {
    op: 'DISPATCH', t: 'INTERACTION_CREATE', event_id: 'ping', s: 14,
    data: { id: 'i', type: 'COMMAND', command: { name: 'ping' } },
  };
  const { promise, resolve } = Promise.withResolvers();
  const packets = [];
  const lifecycle = [];
  const seen = [];
  const errors = [];
  let connection = 0;
  gateway.on('connection', socket => {
    const number = ++connection;
    const send = packet => socket.send(JSON.stringify(packet));
    send({ op: 'HELLO', version: 1, heartbeat_interval: 1000 });
    socket.on('message', raw => {
      const packet = JSON.parse(String(raw));
      packets.push(packet);
      if (packet.op === 'IDENTIFY') {
        send({ op: 'READY', application_id: 'app', session_id: 'sess', s: 10 });
        send(ping);
      }
      if (packet.op === 'RESUME') {
        send({ op: 'RESUMED', application_id: 'app', session_id: 'sess', s: 14 });
        send(ping);
        send({ ...ping, event_id: 'next', s: 18, t: 'UNRECOGNIZED_EVENT' });
      }
      if (packet.op === 'HEARTBEAT') {
        send({ op: 'HEARTBEAT_ACK', s: packet.s });
        if (number === 1) socket.close(4009);
        else resolve();
      }
    });
  });
  const client = new BlyamClient({
    baseUrl, token: 'test-token',
    gateway: { onError: error => errors.push(error), onReady: ready => { lifecycle.push(ready); } },
  });
  t.after(() => client.gateway.stop());
  client.gateway.on('INTERACTION_CREATE', async interaction => {
    if (interaction.type === 'COMMAND' && interaction.command.name === 'ping') {
      await client.rest.respondToInteraction(interaction.id, respond);
    }
  });
  client.gateway.onDispatch(event => { seen.push(event.event_id); });
  await client.rest.setCommands([{ name: 'ping', description: 'test' }], 'server');
  client.gateway.start();
  await promise;
  client.gateway.stop();

  assert.deepEqual(packets, [
    { op: 'IDENTIFY', token: 'test-token', intents: [] },
    { op: 'HEARTBEAT', s: 14 },
    { op: 'RESUME', token: 'test-token', intents: [], session_id: 'sess', s: 14 },
    { op: 'HEARTBEAT', s: 18 },
  ]);
  assert.deepEqual(seen, ['ping', 'next']);
  assert.deepEqual(lifecycle.map(event => event.resumed), [false, true]);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, [
    { method: 'PUT', url: '/api/v1/bots/commands?server_id=server', body: [{ name: 'ping', description: 'test' }] },
    { method: 'POST', url: '/api/v1/bots/interactions/i/response', body: respond },
  ]);
});

test('an expired Gateway session falls back to IDENTIFY and an invalid IDENTIFY reports an error',
  { timeout: 6500 }, async t => {
    const { baseUrl, gateway } = await serve(t, (request, response) => response.writeHead(404).end());
    const { promise, resolve } = Promise.withResolvers();
    const operations = [];
    gateway.on('connection', socket => {
      socket.send(JSON.stringify({ op: 'HELLO', version: 1, heartbeat_interval: 1000 }));
      socket.once('message', raw => {
        operations.push(JSON.parse(String(raw)).op);
        if (operations.length === 1) {
          socket.send(JSON.stringify({ op: 'READY', application_id: 'app', session_id: 'expired', s: 0 }));
          socket.close(4009);
        } else {
          socket.close(4003);
        }
      });
    });
    const client = new BlyamGateway({ baseUrl, token: 'test-token', onError: resolve });
    t.after(() => client.stop());
    client.start();
    const error = await promise;
    assert.equal(error.closeCode, 4003);
    assert.deepEqual(operations, ['IDENTIFY', 'RESUME', 'IDENTIFY']);
  });

test('named methods cover the Bot Platform HTTP routes with the correct credential and payload', async t => {
  const seen = [];
  const { baseUrl } = await serve(t, (request, response, body) => {
    seen.push({ route: `${request.method} ${request.url}`, auth: request.headers.authorization, body });
    if (request.method === 'GET' && request.url.includes('/members?')) {
      return json(response, { items: [], has_more: false });
    }
    json(response, { items: [], id: 'value' });
  });
  const bot = new BlyamRest({ baseUrl, token: 'bot' });
  const apps = new BlyamApplications({ baseUrl, accessToken: 'jwt' });
  const botRoutes = [
    ['getMe', [], 'GET /users/@me'],
    ['getServer', ['s'], 'GET /servers/s'],
    ['getServerAuditLog', ['s', { action: 'MEMBER_BAN', actor_id: 'u' }],
      'GET /servers/s/audit-log?action=MEMBER_BAN&actor_id=u'],
    ['listChannels', ['s'], 'GET /servers/s/channels'],
    ['createChannel', ['s', { name: 'chat', type: 'TEXT' }], 'POST /servers/s/channels'],
    ['getChannel', ['c'], 'GET /channels/c'],
    ['updateChannel', ['c', { parent_id: null }], 'PATCH /channels/c', { parent_id: null }],
    ['deleteChannel', ['c'], 'DELETE /channels/c'],
    ['listMessages', ['c'], 'GET /channels/c/messages'],
    ['getMessage', ['c', 'm'], 'GET /channels/c/messages/m'],
    ['listPins', ['c', { before: 'm', limit: 5 }], 'GET /channels/c/pins?before=m&limit=5'],
    ['pinMessage', ['c', 'm'], 'PUT /channels/c/pins/m'],
    ['unpinMessage', ['c', 'm'], 'DELETE /channels/c/pins/m'],
    ['sendMessage', ['c', { content: 'hello' }], 'POST /channels/c/messages'],
    ['editMessage', ['c', 'm', { content: 'updated' }], 'PATCH /channels/c/messages/m'],
    ['deleteMessage', ['c', 'm'], 'DELETE /channels/c/messages/m'],
    ['bulkDeleteMessages', ['c', ['m']], 'POST /channels/c/messages/bulk-delete', { message_ids: ['m'] }],
    ['addReaction', ['c', 'm', '👍'], 'PUT /channels/c/messages/m/reactions/%F0%9F%91%8D/@me'],
    ['removeReaction', ['c', 'm', '👍'], 'DELETE /channels/c/messages/m/reactions/%F0%9F%91%8D/@me'],
    ['listMembers', ['s', { after: 'b', limit: 5 }], 'GET /servers/s/members?after=b&limit=5'],
    ['getMember', ['s', 'u'], 'GET /servers/s/members/u'],
    ['kickMember', ['s', 'u'], 'DELETE /servers/s/members/u'],
    ['timeoutMember', ['s', 'u', { until: null }], 'PATCH /servers/s/members/u/timeout', { until: null }],
    ['listRoles', ['s'], 'GET /servers/s/roles'],
    ['getRole', ['s', 'r'], 'GET /servers/s/roles/r'],
    ['createRole', ['s', { name: 'role' }], 'POST /servers/s/roles', { name: 'role' }],
    ['updateRole', ['s', 'r', { permissions: [] }], 'PATCH /servers/s/roles/r', { permissions: [] }],
    ['deleteRole', ['s', 'r'], 'DELETE /servers/s/roles/r'],
    ['assignRole', ['s', 'u', 'r'], 'PUT /servers/s/members/u/roles/r'],
    ['removeRole', ['s', 'u', 'r'], 'DELETE /servers/s/members/u/roles/r'],
    ['listBans', ['s'], 'GET /servers/s/bans'],
    ['banMember', ['s', 'u', 'reason'], 'PUT /servers/s/bans/u', { reason: 'reason' }],
    ['unbanMember', ['s', 'u'], 'DELETE /servers/s/bans/u'],
    ['listCommands', ['s'], 'GET /commands?server_id=s'],
    ['setCommands', [[], 's'], 'PUT /commands?server_id=s', []],
    ['respondToInteraction', ['i', { type: 'DEFER' }], 'POST /interactions/i/response', { type: 'DEFER' }],
    ['editInteractionResponse', ['i', { content: 'edited' }], 'PATCH /interactions/i/response',
      { type: 'MESSAGE', message: { content: 'edited' } }],
    ['createFollowup', ['i', { client_nonce: 'nonce', ephemeral: true, message: { content: 'Extra' } }],
      'POST /interactions/i/followups', { client_nonce: 'nonce', ephemeral: true, message: { content: 'Extra' } }],
    ['initiateAttachmentUpload', ['c', { version: 2 }], 'POST /attachments/uploads?channel_id=c', { version: 2 }],
    ['completeAttachmentUpload', ['c', 't'], 'POST /attachments/uploads/complete?channel_id=c', { ticket: 't' }],
    ['abortAttachmentUpload', ['t'], 'POST /attachments/uploads/abort', { ticket: 't' }],
  ];
  const appRoutes = [
    ['listApplications', [], 'GET /applications'],
    ['createApplication', [{ name: 'App', username: 'app' }], 'POST /applications', { name: 'App', username: 'app' }],
    ['getApplication', ['a'], 'GET /applications/a'],
    ['updateApplication', ['a', { name: 'Name' }], 'PUT /applications/a', { name: 'Name' }],
    ['deleteApplication', ['a'], 'DELETE /applications/a'],
    ['rotateToken', ['a'], 'POST /applications/a/token'],
    ['revokeToken', ['a'], 'DELETE /applications/a/token'],
    ['uploadAvatar', ['a', new Blob(['avatar'], { type: 'image/png' }), 'avatar.png'], 'PUT /applications/a/avatar'],
    ['removeAvatar', ['a'], 'DELETE /applications/a/avatar'],
    ['getInvite', ['a'], 'GET /applications/a/invite'],
    ['getInstallPreview', ['a'], 'GET /applications/a/install'],
    ['listInstallTargets', ['a'], 'GET /applications/a/install-targets'],
    ['install', ['a', { server_id: 's', permissions: [] }], 'PUT /applications/a/install', { server_id: 's', permissions: [] }],
    ['listInstallations', ['a'], 'GET /applications/a/installations'],
    ['uninstall', ['a', 's'], 'DELETE /applications/a/installations/s'],
    ['listServerApplications', ['s'], 'GET /servers/s/applications'],
    ['listOnlineBots', ['s'], 'GET /servers/s/applications/presence'],
    ['getStatistics', ['a'], 'GET /applications/a/statistics'],
    ['listAudit', ['a', 2], 'GET /applications/a/audit?page=2'],
    ['listCommands', ['a', 's'], 'GET /applications/a/commands?server_id=s'],
    ['setCommands', ['a', []], 'PUT /applications/a/commands', []],
    ['listChannelCommands', ['c', 'MESSAGE'], 'GET /channels/c/commands?type=MESSAGE'],
    ['invokeInteraction', ['c', { type: 'COMMAND', command_id: 'command', client_nonce: 'nonce' }],
      'POST /channels/c/interactions', { type: 'COMMAND', command_id: 'command', client_nonce: 'nonce' }],
    ['listInteractions', ['c'], 'GET /channels/c/interactions'],
  ];

  for (const [client, routes, prefix, credential] of [[bot, botRoutes, '/bots', 'Bot bot'], [apps, appRoutes, '', 'Bearer jwt']]) {
    for (const [method, args, route, payload] of routes) {
      const result = await client[method](...args);
      const request = seen.at(-1);
      assert.equal(request.route, route.replace(' /', ` /api/v1${prefix}/`), method);
      assert.equal(request.auth, method === 'getInvite' ? undefined : credential, method);
      if (payload !== undefined) assert.deepEqual(request.body, payload, method);
      if (method === 'uploadAvatar') {
        assert.match(request.body, /name="file"; filename="avatar\.png"\r\nContent-Type: image\/png/);
      }
      if (method === 'listMembers') assert.deepEqual(result, { items: [], has_more: false, next_cursor: null });
    }
  }
  assert.equal(new Set(seen.map(request => request.route)).size, botRoutes.length + appRoutes.length);
});

test('direct uploads use signed storage headers, support preview and reuse, and keep tokens on the API', async t => {
  const seen = [];
  let version = 2;
  let storageStatus = 200;
  const uploadResponse = { id: 'attachment', kind: 'image', filename: 'original.png' };
  const target = (path, type, length) => ({
    url: new URL(path, baseUrl).href, headers: { 'content-type': [type], 'x-amz-checksum-sha256': ['signed'] },
    offset: 0, length,
  });
  const { baseUrl } = await serve(t, (request, response, body) => {
    seen.push({ method: request.method, url: request.url, headers: request.headers, body });
    if (request.method === 'PUT') return response.writeHead(storageStatus).end();
    if (request.url.includes('/complete?')) return json(response, uploadResponse);
    json(response, {
      version, ticket: 'ticket',
      targets: body.allow_reuse ? [] : [target('/original', 'image/png', body.size)],
      preview_targets: [target('/preview', 'image/jpeg', body.metadata.preview_size)],
      reuse_original: Boolean(body.allow_reuse), reuse_preview: false,
    });
  });
  const rest = new BlyamRest({ token: 'bot', baseUrl });
  const input = {
    kind: 'image', filename: 'original.png', idempotency_key: 'stable',
    data: new Blob(['original'], { type: 'image/png' }),
    preview: new Blob(['preview'], { type: 'image/jpeg' }),
    metadata: { width: 10, height: 20, animated: false },
  };
  assert.deepEqual(await rest.uploadAttachment('channel', input), uploadResponse);
  assert.deepEqual(seen.map(item => item.url), [
    '/api/v1/bots/attachments/uploads?channel_id=channel', '/original', '/preview',
    '/api/v1/bots/attachments/uploads/complete?channel_id=channel',
  ]);
  assert.equal(seen[0].body.sha256, createHash('sha256').update('original').digest('hex'));
  assert.equal(seen[0].body.metadata.preview_sha256, createHash('sha256').update('preview').digest('hex'));
  assert.equal(seen[0].body.idempotency_key, 'stable');
  for (const [item, bytes] of [[seen[1], 'original'], [seen[2], 'preview']]) {
    assert.equal(item.headers.authorization, undefined);
    assert.equal(item.headers['x-amz-checksum-sha256'], 'signed');
    assert.equal(item.headers['content-length'], String(bytes.length));
    assert.equal(item.body, bytes);
  }
  assert.equal(seen[3].headers.authorization, 'Bot bot');
  assert.deepEqual(seen[3].body, { ticket: 'ticket' });

  seen.length = 0;
  await rest.uploadAttachment('channel', { ...input, allow_reuse: true });
  assert.ok(!seen.some(item => item.url === '/original'));
  version = 1;
  await assert.rejects(rest.uploadAttachment('channel', input), /upload plan version/);
  version = 2;
  storageStatus = 403;
  await assert.rejects(rest.uploadAttachment('channel', input), error => error instanceof BlyamUploadError && error.status === 403);
  await assert.rejects(putAttachmentUpload({ version: 2, targets: [], reuse_original: false }, input.data),
    /does not match/);
});

test('all documented Bot Gateway dispatch names support individual subscriptions', { timeout: 5000 }, async t => {
  const { baseUrl, gateway } = await serve(t, (_request, response) => response.writeHead(404).end());
  const names = [
    'INTERACTION_CREATE', 'MESSAGE_CREATE', 'MESSAGE_UPDATE', 'MESSAGE_DELETE', 'MESSAGE_REACTION_ADD',
    'MESSAGE_PIN_UPDATE', 'MESSAGE_POLL_UPDATE',
    'MESSAGE_REACTION_REMOVE', 'GUILD_MEMBER_ADD', 'GUILD_MEMBER_UPDATE', 'GUILD_MEMBER_REMOVE',
    'GUILD_ROLE_CREATE', 'GUILD_ROLE_UPDATE', 'GUILD_ROLE_DELETE', 'CHANNEL_CREATE', 'CHANNEL_UPDATE', 'CHANNEL_DELETE',
  ];
  const intents = ['GUILDS', 'GUILD_MEMBERS', 'GUILD_MESSAGES', 'GUILD_REACTIONS', 'MESSAGE_CONTENT'];
  const { promise, resolve } = Promise.withResolvers();
  gateway.on('connection', socket => {
    const send = packet => socket.send(JSON.stringify(packet));
    send({ op: 'HELLO', version: 1, heartbeat_interval: 30_000 });
    socket.once('message', raw => {
      assert.deepEqual(JSON.parse(raw.toString()), { op: 'IDENTIFY', token: 'test-token', intents });
      send({ op: 'READY', application_id: 'app', session_id: 'session', s: 0 });
      for (const [index, name] of names.entries()) {
        send({ op: 'DISPATCH', t: name, event_id: name, s: index + 1, data: { index } });
      }
    });
  });
  const client = new BlyamGateway({ baseUrl, token: 'test-token', intents });
  t.after(() => client.stop());
  const observed = [];
  for (const name of names) {
    client.on(name, (data, event) => {
      observed.push([event.t, data.index]);
      if (observed.length === names.length) resolve();
    });
  }
  client.start();
  await promise;
  assert.deepEqual(observed, names.map((name, index) => [name, index]));
});

test('polls and menu commands preserve their wire fields', async t => {
  const seen = [];
  const { baseUrl } = await serve(t, (request, response, body) => {
    seen.push(body);
    json(response, { items: [] });
  });
  const bot = new BlyamRest({ baseUrl, token: 'bot' });
  const apps = new BlyamApplications({ baseUrl, accessToken: 'jwt' });
  await bot.createPoll('c', 'Best time?', { options: ['Today', 'Tomorrow'], duration_hours: 24 }, 'poll-nonce');
  await bot.setCommands([{ name: 'inspect', label: 'Inspect message', type: 'MESSAGE' }]);
  await apps.invokeInteraction('c', { type: 'COMMAND', command_id: 'cmd', target_id: 'm', client_nonce: 'invoke-nonce' });
  assert.deepEqual(seen, [
    { content: 'Best time?', poll: { options: ['Today', 'Tomorrow'], duration_hours: 24 }, client_nonce: 'poll-nonce' },
    [{ name: 'inspect', label: 'Inspect message', type: 'MESSAGE' }],
    { type: 'COMMAND', command_id: 'cmd', target_id: 'm', client_nonce: 'invoke-nonce' },
  ]);
});
