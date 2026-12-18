import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, toToolError } from '../src/api.js';
import { ConnectionError } from '../src/config.js';
import { createFetchMock, testConnection } from './helpers.js';

describe('createApiClient — istek eşleme (MCP-SPEC §4.3/§4.4)', () => {
  it('GET: apiUrl + path, Bearer token, JSON yanıt döner', async () => {
    const { fetch, requests } = createFetchMock(() => ({ body: [{ id: 'c1' }] }));
    const client = createApiClient(testConnection(), { fetch });

    const data = await client.request<Array<{ id: string }>>('/cases');

    expect(data).toEqual([{ id: 'c1' }]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      path: '/cases',
      headers: { authorization: 'Bearer tok-1' },
    });
  });

  it('json gövde: content-type application/json + JSON stringify; ifMatch → If-Match', async () => {
    const { fetch, requests } = createFetchMock(() => ({ body: { ok: true } }));
    const client = createApiClient(testConnection(), { fetch });

    await client.request('/cases/c1', {
      method: 'PATCH',
      json: { subject: 'Yeni' },
      ifMatch: 3,
    });

    expect(requests[0].method).toBe('PATCH');
    expect(requests[0].body).toEqual({ subject: 'Yeni' });
    expect(requests[0].headers['content-type']).toBe('application/json');
    expect(requests[0].headers['if-match']).toBe('3');
  });

  it('form gövdesi: FormData olduğu gibi gider, content-type elle set edilmez', async () => {
    const { fetch, requests } = createFetchMock(() => ({ body: { id: 'd1' } }));
    const client = createApiClient(testConnection(), { fetch });
    const form = new FormData();
    form.append('case_id', 'k1');

    await client.request('/documents/upload', { method: 'POST', form });

    expect(requests[0].method).toBe('POST');
    expect(requests[0].form).toBeInstanceOf(FormData);
    expect(requests[0].form?.get('case_id')).toBe('k1');
    expect(requests[0].headers['content-type']).toBeUndefined();
  });

  it('sunucu hata gövdesi ApiError’a eşlenir', async () => {
    const { fetch } = createFetchMock(() => ({
      status: 403,
      body: { statusCode: 403, code: 'MEMBERSHIP_REQUIRED', message: 'Üyelik gerekli' },
    }));
    const client = createApiClient(testConnection(), { fetch });

    await expect(client.request('/sync/push', { method: 'POST' })).rejects.toMatchObject({
      name: 'ApiError',
      statusCode: 403,
      code: 'MEMBERSHIP_REQUIRED',
      message: 'Üyelik gerekli',
    } satisfies Partial<ApiError>);
  });

  it('ağ hatası ApiError(0, NETWORK_ERROR) olur', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    const client = createApiClient(testConnection(), { fetch: fetchImpl });

    await expect(client.request('/cases')).rejects.toMatchObject({
      statusCode: 0,
      code: 'NETWORK_ERROR',
    });
  });
});

describe('createApiClient — 401 refresh akışı (MCP-SPEC §4.4)', () => {
  it('401 → refresh bir kez → yeni token ile retry; persistTokens çağrılır', async () => {
    let casesCalls = 0;
    const { fetch, requests } = createFetchMock((request) => {
      if (request.path === '/cases') {
        casesCalls += 1;
        if (casesCalls === 1) {
          return {
            status: 401,
            body: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Süresi doldu' },
          };
        }
        return { body: [] };
      }
      if (request.path === '/auth/refresh') {
        return { body: { tokens: { accessToken: 'tok-2' } } };
      }
      return { body: {} };
    });
    const persistTokens = vi.fn();
    const client = createApiClient(testConnection(), { fetch, persistTokens });

    const data = await client.request('/cases');

    expect(data).toEqual([]);
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /cases',
      'POST /auth/refresh',
      'GET /cases',
    ]);
    expect(requests[1].body).toEqual({ refreshToken: 'ref-1' });
    expect(requests[2].headers.authorization).toBe('Bearer tok-2');
    expect(persistTokens).toHaveBeenCalledTimes(1);
    expect(persistTokens).toHaveBeenCalledWith({ accessToken: 'tok-2', refreshToken: 'ref-1' });
    expect(client.connection.accessToken).toBe('tok-2');
  });

  it('refresh yanıtı yeni refresh token içerirse ikisi de kalıcılaşır', async () => {
    let first = true;
    const { fetch } = createFetchMock((request) => {
      if (request.path === '/cases') {
        if (first) {
          first = false;
          return {
            status: 401,
            body: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Süresi doldu' },
          };
        }
        return { body: [] };
      }
      if (request.path === '/auth/refresh') {
        return { body: { tokens: { accessToken: 'tok-2', refreshToken: 'ref-2' } } };
      }
      return { body: {} };
    });
    const persistTokens = vi.fn();
    const client = createApiClient(testConnection(), { fetch, persistTokens });

    await client.request('/cases');

    expect(persistTokens).toHaveBeenCalledWith({ accessToken: 'tok-2', refreshToken: 'ref-2' });
    expect(client.connection.refreshToken).toBe('ref-2');
  });

  it('refresh başarısızsa SESSION_EXPIRED; döngü yok', async () => {
    const { fetch, requests } = createFetchMock((request) => {
      if (request.path === '/auth/refresh') {
        return {
          status: 401,
          body: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Geçersiz refresh' },
        };
      }
      return {
        status: 401,
        body: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Süresi doldu' },
      };
    });
    const client = createApiClient(testConnection(), { fetch });

    await expect(client.request('/cases')).rejects.toMatchObject({
      statusCode: 401,
      code: 'SESSION_EXPIRED',
    });
    expect(requests.map((r) => r.path)).toEqual(['/cases', '/auth/refresh']);
  });

  it('refresh sonrası tekrar 401 gelirse SESSION_EXPIRED (ikinci refresh yok)', async () => {
    const { fetch, requests } = createFetchMock((request) => {
      if (request.path === '/auth/refresh') {
        return { body: { tokens: { accessToken: 'tok-2' } } };
      }
      return {
        status: 401,
        body: { statusCode: 401, code: 'UNAUTHORIZED', message: 'Yetkisiz' },
      };
    });
    const client = createApiClient(testConnection(), { fetch });

    await expect(client.request('/cases')).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    expect(requests.filter((r) => r.path === '/auth/refresh')).toHaveLength(1);
    expect(requests.filter((r) => r.path === '/cases')).toHaveLength(2);
  });
});

describe('toToolError — kapı kodları ve mesaj eşleme (MCP-SPEC §4.3)', () => {
  const textOf = (error: unknown) => toToolError(error).content[0].text;

  it.each([
    ['SUBSCRIPTION_REQUIRED', /paket/],
    ['MEMBERSHIP_REQUIRED', /paket/],
    ['PREMIUM_REQUIRED', /paket/],
  ] as const)('%s → paket + portal yönlendirmesi', (code, pattern) => {
    const result = toToolError(new ApiError(403, code, 'x'));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(pattern);
    expect(result.content[0].text).toMatch(/Saru Portal/);
    expect(result.structuredContent).toMatchObject({ statusCode: 403, code });
  });

  it('INSUFFICIENT_COINS → coin + portal yönlendirmesi', () => {
    const result = toToolError(new ApiError(402, 'INSUFFICIENT_COINS', 'Yetersiz bakiye'));
    expect(result.content[0].text).toMatch(/coin/);
    expect(result.content[0].text).toMatch(/Saru Portal/);
    expect(result.structuredContent).toMatchObject({ statusCode: 402, code: 'INSUFFICIENT_COINS' });
  });

  it('CONFLICT → revision yönlendirmesi', () => {
    expect(textOf(new ApiError(409, 'CONFLICT', 'x'))).toMatch(/değiştirildi/);
    expect(textOf(new ApiError(409, 'CONFLICT', 'x'))).toMatch(/revision/);
  });

  it('NOT_FOUND → sunucu mesajı (boşsa varsayılan)', () => {
    expect(textOf(new ApiError(404, 'NOT_FOUND', 'Dosya bulunamadı'))).toBe('Dosya bulunamadı');
    expect(textOf(new ApiError(404, 'NOT_FOUND', ''))).toBe('Kayıt bulunamadı.');
  });

  it('VALIDATION_ERROR → sunucu mesajı', () => {
    expect(textOf(new ApiError(400, 'VALIDATION_ERROR', 'fileNo zorunlu'))).toBe('fileNo zorunlu');
  });

  it('NETWORK_ERROR → desktop/API adresi yönlendirmesi', () => {
    const result = toToolError(new ApiError(0, 'NETWORK_ERROR', 'fetch failed'));
    expect(result.content[0].text).toMatch(/Saru Desktop/);
    expect(result.structuredContent).toMatchObject({ statusCode: 0, code: 'NETWORK_ERROR' });
  });

  it('SESSION_EXPIRED → setup/Saru Desktop yönlendirmesi', () => {
    const result = toToolError(new ApiError(401, 'SESSION_EXPIRED', 'x'));
    expect(result.content[0].text).toMatch(/setup/);
    expect(result.content[0].text).toMatch(/Saru Desktop/);
  });

  it('ConnectionError → kendi mesajı + kodu structuredContent’te', () => {
    const result = toToolError(
      new ConnectionError('NO_CONNECTION', "Saru Desktop bağlantısı bulunamadı — Saru Desktop'ı açın."),
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Saru Desktop');
    expect(result.structuredContent).toMatchObject({ statusCode: 0, code: 'NO_CONNECTION' });
  });

  it('bilinmeyen hata → genel mesaj; token sızmaz', () => {
    const result = toToolError(new Error('boom'));
    expect(result.content[0].text).toBe('boom');
    const tokenError = toToolError(new Error('Authorization: Bearer tok-1 reddedildi'));
    expect(tokenError.content[0].text).not.toContain('tok-1');
  });
});
