# blyam.js

[![npm](https://img.shields.io/npm/v/@blyamcorp/blyam.js)](https://www.npmjs.com/package/@blyamcorp/blyam.js)

SDK для Bot API Blyam. Пакет `@blyamcorp/blyam.js` работает в Node.js 22.15+ с ES-модулями и включает типы TypeScript.

## Запуск примера

Создайте приложение Blyam, выпустите токен бота и установите приложение на тестовый сервер с правами `VIEW_CHANNEL` и `SEND_MESSAGES`. Выполните эти команды в PowerShell из папки репозитория.

```powershell
npm ci
npm run build
$env:BLYAM_BOT_TOKEN = '<токен бота>'
$env:BLYAM_SERVER_ID = '<UUID тестового сервера>'
node examples/ping.mjs
```

Вызовите `/ping` в доступном боту канале. Ответ `Pong!` увидит только тот, кто вызвал команду. Пример заменяет список команд тестового сервера, а если `BLYAM_SERVER_ID` опущен, заменяет глобальный список команд приложения. По умолчанию используется `https://api.blyam.ru/api/v1`. Для собственного стенда задайте `BLYAM_API_URL` с полным путём до `/api/v1`.

## REST

```js
import { BlyamRest } from '@blyamcorp/blyam.js';

const api = new BlyamRest({ token: process.env.BLYAM_BOT_TOKEN });
const channelId = process.env.BLYAM_CHANNEL_ID;

const message = await api.sendMessage(channelId, { content: 'Привет из Node.js!' });
const history = await api.listMessages(channelId, { limit: 20 });
const previous = history.has_more && history.next_cursor
  ? await api.listMessages(channelId, { before: history.next_cursor, limit: 20 })
  : null;
```

| Ресурс | Методы `BlyamRest` |
|---|---|
| Бот и сервер | `getMe`, `getServer`, `getServerAuditLog` |
| Каналы | `listChannels`, `getChannel`, `createChannel`, `updateChannel`, `deleteChannel` |
| Сообщения, опросы и реакции | `listMessages`, `getMessage`, `sendMessage`, `editMessage`, `deleteMessage`, `bulkDeleteMessages`, `createPoll`, `addReaction`, `removeReaction` |
| Закрепления | `listPins`, `pinMessage`, `unpinMessage` |
| Участники и модерация | `listMembers`, `getMember`, `kickMember`, `timeoutMember`, `listBans`, `banMember`, `unbanMember` |
| Роли | `listRoles`, `getRole`, `createRole`, `updateRole`, `deleteRole`, `assignRole`, `removeRole` |
| Команды и Interactions | `listCommands`, `setCommands`, `respondToInteraction`, `editInteractionResponse`, `createFollowup` |
| Вложения | `uploadAttachment`, `initiateAttachmentUpload`, `completeAttachmentUpload`, `abortAttachmentUpload` |

`listMessages` принимает курсор `before`, а `listMembers` — `after`. Оба метода возвращают `items`, `has_more` и `next_cursor`. Метод `setCommands` целиком заменяет команды выбранного сервера или глобального списка. Передайте `until: null` в `timeoutMember`, чтобы снять ограничение. Для прямого JSON-запроса доступен `api.request(method, path, options)` с путём относительно `/api/v1/bots`.

HTTP-ошибки доступны как `BlyamApiError` с полями `status`, `code`, `details`, `requestId` и `retryAfterMs`. SDK передаёт вызывающему коду решение о повторе. Если отправляете сообщение повторно после сетевой ошибки, задайте собственный UUID в `client_nonce` и используйте его с тем же телом запроса.

### Вложения

```js
import { openAsBlob } from 'node:fs';

const data = await openAsBlob('./notes.txt', { type: 'text/plain' });
const attachment = await api.uploadAttachment(channelId, {
  kind: 'file',
  filename: 'notes.txt',
  data,
});
await api.sendMessage(channelId, { attachment_ids: [attachment.id] });
```

`uploadAttachment` рассчитывает SHA-256, получает разрешение v2, отправляет байты на подписанные адреса S3 и завершает загрузку. Для `image` передайте подготовленный PNG или JPEG в `preview` и размеры с признаком анимации в `metadata`. Для `voice_message` передайте `duration_ms` и `waveform`. Чтобы повторить операцию с теми же данными, передайте свой стабильный `idempotency_key`. Для ручного выполнения используйте `initiateAttachmentUpload`, `putAttachmentUpload` и `completeAttachmentUpload`. Отменить загрузку по ticket можно через `abortAttachmentUpload`.

## Управление приложениями

```js
import { BlyamApplications } from '@blyamcorp/blyam.js';

const apps = new BlyamApplications({ accessToken: process.env.BLYAM_USER_JWT });
const applications = await apps.listApplications();
```

Для управления используется JWT пользователя. Публичный `getInvite` доступен и без токена.

| Ресурс | Методы `BlyamApplications` |
|---|---|
| Приложения | `listApplications`, `createApplication`, `getApplication`, `updateApplication`, `deleteApplication` |
| Токен и аватар | `rotateToken`, `revokeToken`, `uploadAvatar`, `removeAvatar` |
| Приглашения и установки | `getInvite`, `getInstallPreview`, `listInstallTargets`, `install`, `listInstallations`, `uninstall` |
| Сервер | `listServerApplications`, `listOnlineBots` |
| Статистика и аудит | `getStatistics`, `listAudit` |
| Команды и Interactions | `listCommands`, `setCommands`, `listChannelCommands`, `invokeInteraction`, `listInteractions` |

## Gateway

`BlyamClient` объединяет `rest` и `gateway`. Подпишитесь на нужное событие через `gateway.on(name, handler)` или на исходные конверты всех событий через `gateway.onDispatch(handler)`. Обе подписки возвращают функцию отписки. Вызовите `gateway.start()` после регистрации обработчиков, а при завершении процесса — `gateway.stop()`.

| Intent | События с типами |
|---|---|
| Без дополнительных Intents | `INTERACTION_CREATE` |
| `GUILD_MESSAGES` | `MESSAGE_CREATE`, `MESSAGE_UPDATE`, `MESSAGE_DELETE`, `MESSAGE_PIN_UPDATE`, `MESSAGE_POLL_UPDATE` |
| `GUILD_REACTIONS` | `MESSAGE_REACTION_ADD`, `MESSAGE_REACTION_REMOVE` |
| `GUILD_MEMBERS` | `GUILD_MEMBER_ADD`, `GUILD_MEMBER_UPDATE`, `GUILD_MEMBER_REMOVE` |
| `GUILDS` | `GUILD_ROLE_CREATE`, `GUILD_ROLE_UPDATE`, `GUILD_ROLE_DELETE`, `CHANNEL_CREATE`, `CHANNEL_UPDATE`, `CHANNEL_DELETE` |

Передайте нужные Intents в массиве `gateway.intents`. Для доступа к содержимому сообщений добавьте `MESSAGE_CONTENT` и включите его для приложения в Blyam.

Для опросов `MESSAGE_POLL_UPDATE` также требует `READ_MESSAGE_HISTORY`. В результатах приходят только счётчики вариантов. Для чтения серверного аудита предоставьте установке `VIEW_AUDIT_LOG`.

Команда из меню сообщения регистрируется через `setCommands` как `{type: 'MESSAGE', name: 'inspect-message', label: 'Информация о сообщении'}`. Для меню участника используйте `type: 'USER'`. В обоих случаях обработчик `INTERACTION_CREATE` получит `command.type` и `target_id`.

Дополнительный ответ можно отправить через `createFollowup(interaction.id, { message: { content: 'Готово' } })` после первого завершённого ответа. По умолчанию он наследует видимость исходного. Передайте свой `client_nonce`, если нужно безопасно повторить этот запрос.

Gateway подтверждает обработанную последовательность через heartbeat, восстанавливает сессию после обрыва и запоминает последние 4096 идентификаторов событий в памяти. События передаются по порядку, а обработчики одного события могут выполняться одновременно. Завершайте обработчики быстро. На подтверждение Interaction есть 3 секунды. Для длительной работы сначала отправьте `DEFER`. SDK передаёт исключения из обработчиков в `onError` и продолжает обработку очереди. Если сервер отклоняет восстановление сессии, SDK создаёт новую и сообщает `resumed: false` в `onReady`. При необходимости восстановите состояние через REST. Для защиты от повторного выполнения после перезапуска храните обработанные `event_id` в приложении.

## Разработка

Запустите `npm test` для локальных проверок REST и Gateway или `npm pack --dry-run` для просмотра содержимого npm-пакета.
