import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createApiClient, type ApiClient } from '../src/api.js';
import type { ResolvedConnection } from '../src/config.js';
import { createSaruServer } from '../src/server.js';

export interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
  form?: FormData;
}

export type MockResponse = { status?: number; body?: unknown } | undefined;

/** REST çağrılarını kaydeden ve route handler'dan yanıt üreten fetch sahtesi. */
export function createFetchMock(handler: (request: RecordedRequest) => MockResponse): {
  fetch: typeof fetch;
  requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const rawBody = init?.body;
    let body: unknown;
    let form: FormData | undefined;
    if (rawBody instanceof FormData) {
      form = rawBody;
    } else if (typeof rawBody === 'string') {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    const request: RecordedRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path,
      headers,
      body,
      ...(form ? { form } : {}),
    };
    requests.push(request);
    const mock = handler(request) ?? { status: 200, body: {} };
    const status = mock.status ?? 200;
    const payload =
      mock.body === undefined
        ? ''
        : typeof mock.body === 'string'
          ? mock.body
          : JSON.stringify(mock.body);
    return new Response(status === 204 ? null : payload, {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetch: fetchImpl, requests };
}

export function testConnection(overrides: Partial<ResolvedConnection> = {}): ResolvedConnection {
  return {
    mode: 'env',
    apiUrl: 'http://saru.test',
    accessToken: 'tok-1',
    refreshToken: 'ref-1',
    persistPath: null,
    ...overrides,
  };
}

export interface TestClient {
  client: Client;
  requests: RecordedRequest[];
  call: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<{ isError: boolean; text: string; raw: unknown }>;
  close: () => Promise<void>;
}

export async function connectTestClient(
  handler: (request: RecordedRequest) => MockResponse,
): Promise<TestClient & { requests: RecordedRequest[] }> {
  const { fetch, requests } = createFetchMock(handler);
  const api = createApiClient(testConnection(), { fetch });
  return withApiClient(api, requests);
}

export async function connectTestClientWithApi(api: ApiClient): Promise<TestClient> {
  return withApiClient(api, []);
}

async function withApiClient(
  api: ApiClient,
  requests: RecordedRequest[],
): Promise<TestClient> {
  const server = createSaruServer({ api });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'saru-test-client', version: '1.0.0' });
  await client.connect(clientTransport);

  const call: TestClient['call'] = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text?: string }>;
    const text = content.find((item) => item.type === 'text')?.text ?? '';
    return { isError: Boolean(result.isError), text, raw: result };
  };

  return {
    client,
    requests,
    call,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

export async function withClient<T>(
  handler: (request: RecordedRequest) => MockResponse,
  run: (t: TestClient) => Promise<T>,
): Promise<T> {
  const t = await connectTestClient(handler);
  try {
    return await run(t);
  } finally {
    await t.close();
  }
}
