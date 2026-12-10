// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Magos Holdings, LLC
import type { paths } from './schema.js';

/** Route keys without the `/api/cli/v1` prefix, so a call reads `client.request('get', '/flows/{id}', ...)`. */
export type ApiPaths = { [K in keyof paths as K extends `/api/cli/v1${infer R}` ? R : never]: paths[K] };
export type Path = keyof ApiPaths & string;

type HttpMethod = 'get' | 'put' | 'post' | 'delete' | 'patch';
/** The methods a path really has. */
export type MethodOf<P extends Path> = { [M in HttpMethod]: [NonNullable<ApiPaths[P][M & keyof ApiPaths[P]]>] extends [never] ? never : M }[HttpMethod];
type OperationOf<P extends Path, M extends MethodOf<P>> = NonNullable<ApiPaths[P][M & keyof ApiPaths[P]]>;

type Part<O, K extends 'path' | 'query' | 'header'> = O extends { parameters: infer Q } ? (Q extends { [k in K]?: infer V } ? Exclude<V, undefined> : never) : never;
type Needs<K extends string, V> = [V] extends [never] ? {} : {} extends V ? { [k in K]?: V } : { [k in K]: V };
type Shape<O> = Needs<'path', Part<O, 'path'>> & Needs<'query', Part<O, 'query'>> & Needs<'header', Part<O, 'header'>>;
type ParamsOption<O> = [keyof Shape<O>] extends [never] ? { params?: undefined } : {} extends Shape<O> ? { params?: Shape<O> } : { params: Shape<O> };

type JsonBody<R> = R extends { content: { 'application/json': infer B } } ? B : never;
type BodyOf<O> = O extends { requestBody?: infer R } ? JsonBody<NonNullable<R>> : never;
type BodyOption<O> = [BodyOf<O>] extends [never] ? { body?: undefined } : {} extends Pick<O, 'requestBody' & keyof O> ? { body?: BodyOf<O> } : { body: BodyOf<O> };

type ResponsesOf<O> = O extends { responses: infer R } ? R : never;
type Success<O> = ResponsesOf<O>[Extract<keyof ResponsesOf<O>, 200 | 201 | 202 | 203 | 204>];
/** Body of the 2xx answer; `undefined` too when the route can answer 304, which has no body. */
export type DataOf<P extends Path, M extends MethodOf<P>> = JsonBody<Success<OperationOf<P, M>>> | (304 extends keyof ResponsesOf<OperationOf<P, M>> ? undefined : never);
/** Body of any answer, for calls made with `lenient`. */
export type AnyDataOf<P extends Path, M extends MethodOf<P>> = JsonBody<ResponsesOf<OperationOf<P, M>>[keyof ResponsesOf<OperationOf<P, M>>]> | undefined;

export type RequestOptions<P extends Path, M extends MethodOf<P>> = {
  /** Use this token for the one call instead of the client's. */
  token?: string;
  /** Sent as `Idempotency-Key`. With it a network failure or 5xx is retried (same key), so the server replays the first success. */
  idempotencyKey?: string;
  /** Extra headers that are not part of the route's documented parameters. */
  headers?: Record<string, string>;
  signal?: AbortSignal;
} & ParamsOption<OperationOf<P, M>> &
  BodyOption<OperationOf<P, M>>;

export interface ApiResponse<T> {
  status: number;
  data: T;
  headers: Headers;
  requestId?: string;
}

/** What went wrong. `http` carries the status and the parsed body; the rest never got a usable answer. */
export type ApiErrorKind = 'http' | 'network' | 'redirect' | 'too_large';

export class ApiError extends Error {
  /** Worth repeating a keyed request: the answer was lost, or the server could not do it yet. */
  readonly retryable: boolean;
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly details: { status?: number; body?: unknown; headers?: Headers; requestId?: string; cause?: unknown } = {},
  ) {
    super(message, details.cause !== undefined ? { cause: details.cause } : undefined);
    this.name = 'ApiError';
    const code = this.code;
    this.retryable = kind === 'network' || (kind === 'http' && [500, 502, 503, 504].includes(details.status ?? 0)) || code === 'idempotency_in_progress';
  }
  get status(): number { return this.details.status ?? 0; }
  get body(): unknown { return this.details.body; }
  get headers(): Headers | undefined { return this.details.headers; }
  get requestId(): string | undefined { return this.details.requestId; }
  /** The API's `error.code`, when the answer had one. */
  get code(): string | undefined {
    const e = (this.details.body as { error?: { code?: unknown } } | null | undefined)?.error;
    return typeof e?.code === 'string' ? e.code : undefined;
  }
}

export interface ClientOptions {
  /** The API origin, such as `https://initfinity.io`. */
  baseUrl: string;
  /** A personal access token (`infy_...`). */
  token?: string;
  fetch?: (input: URL, init: RequestInit) => Promise<Response>;
  /** Sent as `X-Initfinity-Client`. The server keeps `cli` and `mcp` and drops anything else. */
  client?: string;
  userAgent?: string;
  /** Per-request time limit. Default 30 seconds. */
  timeoutMs?: number;
  /** Largest response body read, in characters. Default 8 MiB. */
  maxBodyChars?: number;
  /** Called before each repeat of a keyed request. */
  onRetry?: (error: ApiError, attempt: number, attempts: number) => void;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
}

const RETRY_DELAYS_MS = [500, 1500];
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BODY = 8 * 1024 * 1024;

export interface Client {
  request<P extends Path, M extends MethodOf<P>>(method: M, path: P, options: RequestOptions<P, M> & { lenient: true }): Promise<ApiResponse<AnyDataOf<P, M>>>;
  request<P extends Path, M extends MethodOf<P>>(method: M, path: P, ...options: {} extends RequestOptions<P, M> ? [options?: RequestOptions<P, M>] : [options: RequestOptions<P, M>]): Promise<ApiResponse<DataOf<P, M>>>;
}

type Loose = { params?: { path?: Record<string, unknown>; query?: Record<string, unknown>; header?: Record<string, unknown> }; body?: unknown; token?: string; idempotencyKey?: string; headers?: Record<string, string>; lenient?: boolean; signal?: AbortSignal };

/**
 * A typed client for `/api/cli/v1`. Paths, parameters, bodies and answers are checked against the OpenAPI
 * document at compile time. Failures are `ApiError`s. Redirects are refused (a token must only go to the
 * address you chose), bodies are read with a size cap, and the token is never logged.
 */
export function createClient(opts: ClientOptions): Client {
  const doFetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function once(method: string, path: string, o: Loose, extraHeaders: Record<string, string>): Promise<ApiResponse<unknown>> {
    const filled = path.replace(/\{([^}]+)\}/g, (_, name: string) => {
      const v = o.params?.path?.[name];
      if (v === undefined || v === null) throw new TypeError(`Missing path parameter ${name} for ${path}`);
      return encodeURIComponent(String(v));
    });
    const url = new URL(`/api/cli/v1${filled}`, opts.baseUrl);
    for (const [k, v] of Object.entries(o.params?.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const token = o.token ?? opts.token;
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const outer = [o.signal, opts.signal].filter((s): s is AbortSignal => !!s);

    let res: Response;
    try {
      res = await doFetch(url, {
        method: method.toUpperCase(),
        redirect: 'manual',
        signal: outer.length ? AbortSignal.any([...outer, timeout]) : timeout,
        headers: {
          ...(opts.userAgent ? { 'User-Agent': opts.userAgent } : {}),
          ...(opts.client ? { 'X-Initfinity-Client': opts.client } : {}),
          Accept: 'application/json',
          ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...Object.fromEntries(Object.entries(o.params?.header ?? {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])),
          ...(o.headers ?? {}),
          ...extraHeaders,
        },
        ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      });
    } catch (err) {
      throw networkError(err);
    }

    const requestId = res.headers.get('x-request-id') ?? undefined;
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      throw new ApiError('redirect', `The API answered with a redirect (${res.status})`, { status: res.status, headers: res.headers, requestId });
    }
    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      throw networkError(err);
    }
    if (text.length > (opts.maxBodyChars ?? DEFAULT_MAX_BODY)) throw new ApiError('too_large', 'The API response was too large', { status: res.status, requestId });
    let body: unknown;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    }
    if (res.ok || res.status === 304 || o.lenient) return { status: res.status, data: body, headers: res.headers, requestId };
    const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
    throw new ApiError('http', typeof message === 'string' && message ? message : `The API answered with status ${res.status}`, { status: res.status, body, headers: res.headers, requestId });
  }

  const request = async (method: string, path: string, options: Loose = {}): Promise<ApiResponse<unknown>> => {
    if (options.idempotencyKey === undefined) return once(method, path, options, {});
    const key = { 'Idempotency-Key': options.idempotencyKey };
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(method, path, options, key);
      } catch (err) {
        if (!(err instanceof ApiError) || !err.retryable || attempt >= RETRY_DELAYS_MS.length) throw err;
        opts.onRetry?.(err, attempt + 2, RETRY_DELAYS_MS.length + 1);
        await sleep(RETRY_DELAYS_MS[attempt]!);
      }
    }
  };
  return { request } as Client;
}

function networkError(err: unknown): ApiError {
  const reason = err instanceof Error && err.name === 'TimeoutError' ? 'the request timed out' : err instanceof Error ? err.message : 'unknown error';
  return new ApiError('network', `Could not reach the Initfinity API (${reason})`, { cause: err });
}
