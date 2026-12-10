import type { ConnectionOptions, Dispatch, GatewayEvents, GatewayIntent } from './types.js';
import { apiBaseUrl, validateToken } from './url.js';

export interface GatewayReady {
  application_id: string;
  session_id: string;
  resumed: boolean;
}

export interface GatewayOptions {
  intents?: readonly GatewayIntent[];
  onError?: (error: Error) => void;
  onReady?: (ready: GatewayReady) => void | Promise<void>;
}

export class BlyamGatewayError extends Error {
  constructor(message: string, readonly closeCode?: number) {
    super(message);
    this.name = 'BlyamGatewayError';
  }
}

interface Session {
  id: string;
  sequence: number;
}

interface Connection {
  socket: WebSocket;
  timeout?: ReturnType<typeof setTimeout>;
  heartbeat?: ReturnType<typeof setInterval>;
  heartbeatInterval?: number;
  awaitingAck: boolean;
  ready: boolean;
  resume?: Session;
  pending: number;
}

type Listener<T> = (data: T, event: Dispatch) => void | Promise<void>;

function isSequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class BlyamGateway {
  readonly #url: URL;
  readonly #token: string;
  readonly #intents: GatewayIntent[];
  readonly #options: GatewayOptions;
  readonly #listeners = new Map<string, Set<Listener<never>>>();
  readonly #dispatchListeners = new Set<(event: Dispatch) => void | Promise<void>>();
  readonly #handled = new Set<string>();
  #running = false;
  #generation = 0;
  #connection: Connection | undefined;
  #session: Session | undefined;
  #reconnect: ReturnType<typeof setTimeout> | undefined;
  #delay = 1000;
  #queue = Promise.resolve();

  constructor(options: ConnectionOptions & GatewayOptions) {
    this.#url = new URL('gateway', apiBaseUrl(options.baseUrl));
    this.#url.protocol = this.#url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.#token = validateToken(options.token);
    this.#intents = [...new Set(options.intents)];
    this.#options = options;
  }

  on<K extends keyof GatewayEvents>(event: K, listener: Listener<GatewayEvents[K]>): () => void {
    const listeners = this.#listeners.get(event) ?? new Set<Listener<never>>();
    this.#listeners.set(event, listeners);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  onDispatch(listener: (event: Dispatch) => void | Promise<void>): () => void {
    this.#dispatchListeners.add(listener);
    return () => { this.#dispatchListeners.delete(listener); };
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#connect();
  }

  stop(): void {
    this.#running = false;
    this.#generation++;
    clearTimeout(this.#reconnect);
    this.#reconnect = undefined;
    this.#session = undefined;
    this.#handled.clear();
    this.#queue = Promise.resolve();
    this.#delay = 1000;
    if (this.#connection) this.#dispose(this.#connection, true);
  }

  #connect(): void {
    const socket = new WebSocket(this.#url);
    const connection: Connection = {
      socket, awaitingAck: false, ready: false, pending: 0,
    };
    this.#connection = connection;
    connection.timeout = setTimeout(() => {
      this.#fail(connection, new BlyamGatewayError('Bot Gateway handshake timed out'));
    }, 15_000);
    socket.addEventListener('message', ({ data }) => {
      if (this.#connection !== connection) return;
      try {
        this.#receive(connection, data);
      } catch {
        this.#fail(connection, new BlyamGatewayError('Invalid Bot Gateway packet'));
      }
    });
    socket.addEventListener('close', ({ code }) => {
      if (this.#connection !== connection) return;
      this.#dispose(connection);
      if (code === 4003 && !connection.resume && !connection.ready) {
        this.stop();
        this.#report(new BlyamGatewayError('Bot Gateway rejected IDENTIFY. Check the token and intents.', code));
        return;
      }
      if (code === 4001 || code === 4002 || code === 4003) this.#session = undefined;
      this.#scheduleReconnect();
    });
    socket.addEventListener('error', () => {
      if (this.#connection === connection) {
        this.#fail(connection, new BlyamGatewayError('Bot Gateway connection failed'));
      }
    });
  }

  #receive(connection: Connection, raw: unknown): void {
    if (typeof raw !== 'string') throw new TypeError('Expected a text frame');
    const packet: Record<string, unknown> = JSON.parse(raw);
    switch (packet.op) {
      case 'HELLO': {
        const interval = packet.heartbeat_interval;
        if (connection.heartbeatInterval !== undefined || !isSequence(interval) || interval < 1000 ||
            interval > 2_147_483_647) {
          throw new TypeError('Invalid HELLO');
        }
        if (packet.version !== 1) {
          this.stop();
          this.#report(new BlyamGatewayError('Unsupported Bot Gateway version'));
          return;
        }
        connection.heartbeatInterval = interval;
        connection.resume = this.#session;
        const credentials = { token: this.#token, intents: this.#intents };
        connection.socket.send(JSON.stringify(connection.resume ? {
          op: 'RESUME', ...credentials, session_id: connection.resume.id, s: connection.resume.sequence,
        } : { op: 'IDENTIFY', ...credentials }));
        break;
      }
      case 'READY':
      case 'RESUMED': {
        if (connection.ready || connection.heartbeatInterval === undefined || !isSequence(packet.s) ||
            typeof packet.session_id !== 'string' || typeof packet.application_id !== 'string') {
          throw new TypeError('Invalid Bot Gateway session');
        }
        this.#session = { id: packet.session_id, sequence: packet.s };
        connection.ready = true;
        this.#delay = 1000;
        clearTimeout(connection.timeout);
        connection.heartbeat = setInterval(() => this.#sendHeartbeat(connection), connection.heartbeatInterval);
        void this.#call(() => this.#options.onReady?.({
          application_id: packet.application_id as string,
          session_id: packet.session_id as string,
          resumed: packet.op === 'RESUMED',
        }));
        break;
      }
      case 'HEARTBEAT_ACK':
        connection.awaitingAck = false;
        break;
      case 'DISPATCH':
        if (!connection.ready || !isSequence(packet.s) || typeof packet.event_id !== 'string' ||
            typeof packet.t !== 'string') {
          throw new TypeError('Invalid DISPATCH');
        }
        this.#enqueue(connection, { s: packet.s, event_id: packet.event_id, t: packet.t, data: packet.data });
        break;
    }
  }

  #sendHeartbeat(connection: Connection): void {
    if (this.#connection !== connection || !this.#session) return;
    if (connection.awaitingAck) {
      this.#fail(connection, new BlyamGatewayError('Bot Gateway heartbeat was not acknowledged'));
      return;
    }
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    connection.awaitingAck = true;
    connection.socket.send(JSON.stringify({ op: 'HEARTBEAT', s: this.#session.sequence }));
  }

  #enqueue(connection: Connection, event: Dispatch): void {
    if (connection.pending >= 128) {
      this.#fail(connection, new BlyamGatewayError('Bot Gateway event queue is full'));
      return;
    }
    const generation = this.#generation;
    connection.pending++;
    this.#queue = this.#queue.then(async () => {
      try {
        if (this.#connection !== connection) return;
        if (!this.#handled.has(event.event_id)) {
          const listeners = [...(this.#listeners.get(event.t) ?? [])];
          const dispatchListeners = [...this.#dispatchListeners];
          await Promise.all([
            ...listeners.map(listener => this.#call(() => listener(event.data as never, event))),
            ...dispatchListeners.map(listener => this.#call(() => listener(event))),
          ]);
          if (this.#generation !== generation) return;
          this.#handled.add(event.event_id);
          if (this.#handled.size > 4096) {
            const oldest = this.#handled.values().next();
            if (!oldest.done) this.#handled.delete(oldest.value);
          }
        }
        if (this.#connection === connection && this.#session) {
          this.#session.sequence = Math.max(this.#session.sequence, event.s);
        }
      } finally {
        connection.pending--;
      }
    });
  }

  #dispose(connection: Connection, closeSocket = false): void {
    clearTimeout(connection.timeout);
    clearInterval(connection.heartbeat);
    this.#connection = undefined;
    if (closeSocket && connection.socket.readyState < WebSocket.CLOSING) connection.socket.close();
  }

  #fail(connection: Connection, error: Error): void {
    this.#dispose(connection, true);
    this.#scheduleReconnect();
    this.#report(error);
  }

  #scheduleReconnect(): void {
    if (!this.#running) return;
    this.#reconnect = setTimeout(() => this.#connect(), this.#delay + Math.random() * 500);
    this.#delay = Math.min(30_000, this.#delay * 2);
  }

  async #call(callback: () => void | Promise<void>): Promise<void> {
    try {
      await callback();
    } catch (error) {
      this.#report(error instanceof Error ? error : new Error('Blyam event listener failed', { cause: error }));
    }
  }

  #report(error: Error): void {
    try {
      if (this.#options.onError) this.#options.onError(error);
      else process.emitWarning(error);
    } catch (handlerError) {
      process.emitWarning('Blyam Gateway onError callback failed', { detail: String(handlerError) });
    }
  }
}
