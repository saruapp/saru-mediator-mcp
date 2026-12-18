import { describe, expect, it } from 'vitest';
import { withClient } from './helpers.js';

const json = (text: string): unknown => JSON.parse(text);

describe('varlık araçları — cases (MCP-SPEC §7.2)', () => {
  it('list → GET /cases; get → GET /cases/:id', async () => {
    await withClient(
      (request) => {
        if (request.path === '/cases') return { body: [{ id: 'c1', fileNo: '2026-1' }] };
        if (request.path === '/cases/c1') return { body: { id: 'c1', fileNo: '2026-1' } };
        return { status: 404, body: { statusCode: 404, code: 'NOT_FOUND', message: 'yok' } };
      },
      async (t) => {
        const list = await t.call('cases', { operation: 'list' });
        expect(list.isError).toBe(false);
        expect(json(list.text)).toEqual([{ id: 'c1', fileNo: '2026-1' }]);

        const get = await t.call('cases', { operation: 'get', id: 'c1' });
        expect(json(get.text)).toEqual({ id: 'c1', fileNo: '2026-1' });
      },
    );
  });

  it('create → POST /cases gövdesi input; eksik zorunlu alan isError (istek yok)', async () => {
    const input = {
      bureau: 'b1',
      type: 't1',
      fileNo: '2026-1',
      applicationNo: '2026/1',
      subject: 'Konu',
    };
    await withClient(
      (request) =>
        request.method === 'POST' ? { body: { id: 'c1', ...input } } : { status: 404, body: {} },
      async (t) => {
        const created = await t.call('cases', { operation: 'create', input });
        expect(created.isError).toBe(false);
        expect(t.requests[0]).toMatchObject({ method: 'POST', path: '/cases' });
        expect(t.requests[0].body).toEqual(input);

        const invalid = await t.call('cases', {
          operation: 'create',
          input: { bureau: 'b1', type: 't1', applicationNo: '2026/1' },
        });
        expect(invalid.isError).toBe(true);
        expect(t.requests).toHaveLength(1);
      },
    );
  });

  it('update/delete revision → If-Match başlığı', async () => {
    await withClient(
      () => ({ body: { id: 'c1', revision: 4 } }),
      async (t) => {
        await t.call('cases', { operation: 'update', id: 'c1', input: { subject: 'X' }, revision: 3 });
        expect(t.requests[0]).toMatchObject({ method: 'PATCH', path: '/cases/c1' });
        expect(t.requests[0].body).toEqual({ subject: 'X' });
        expect(t.requests[0].headers['if-match']).toBe('3');

        await t.call('cases', { operation: 'delete', id: 'c1', revision: 4 });
        expect(t.requests[1]).toMatchObject({ method: 'DELETE', path: '/cases/c1' });
        expect(t.requests[1].headers['if-match']).toBe('4');
      },
    );
  });

  it('get id olmadan → isError; sunucu 404 → anlaşılır mesaj', async () => {
    await withClient(
      () => ({
        status: 404,
        body: { statusCode: 404, code: 'NOT_FOUND', message: 'Dosya bulunamadı' },
      }),
      async (t) => {
        const missingId = await t.call('cases', { operation: 'get' });
        expect(missingId.isError).toBe(true);
        expect(t.requests).toHaveLength(0);

        const notFound = await t.call('cases', { operation: 'get', id: 'yok' });
        expect(notFound.isError).toBe(true);
        expect(notFound.text).toBe('Dosya bulunamadı');
      },
    );
  });
});

describe('varlık araçları — contacts / kataloglar / profile (MCP-SPEC §7.2)', () => {
  it('contacts CRUD uçları', async () => {
    await withClient(
      () => ({ body: { id: 'k1' } }),
      async (t) => {
        await t.call('contacts', { operation: 'list' });
        await t.call('contacts', {
          operation: 'create',
          input: { name: 'Ayşe', type: 'person' },
        });
        await t.call('contacts', {
          operation: 'update',
          id: 'k1',
          input: { name: 'Ayşe Yılmaz', type: 'person' },
          revision: 2,
        });
        await t.call('contacts', { operation: 'delete', id: 'k1', revision: 3 });

        expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
          'GET /contacts',
          'POST /contacts',
          'PATCH /contacts/k1',
          'DELETE /contacts/k1',
        ]);
        expect(t.requests[2].headers['if-match']).toBe('2');
        expect(t.requests[3].headers['if-match']).toBe('3');
      },
    );
  });

  it('kataloglar: bureaus / casetypes / case_results doğru yollara gider', async () => {
    await withClient(
      () => ({ body: [] }),
      async (t) => {
        for (const [tool, path] of [
          ['bureaus', '/bureaus'],
          ['casetypes', '/casetypes'],
          ['case_results', '/case-results'],
        ] as const) {
          await t.call(tool, { operation: 'list' });
          await t.call(tool, { operation: 'create', input: { name: 'X' } });
          await t.call(tool, { operation: 'update', id: 'i1', input: { name: 'Y' }, revision: 1 });
          await t.call(tool, { operation: 'delete', id: 'i1', revision: 2 });
        }
        const paths = t.requests.map((r) => `${r.method} ${r.path}`);
        expect(paths).toContain('POST /bureaus');
        expect(paths).toContain('PATCH /case-results/i1');
        expect(paths).toContain('DELETE /casetypes/i1');
        expect(t.requests[2].headers['if-match']).toBe('1');
      },
    );
  });

  it('profile: get → GET /lawyer-profile/me; upsert → PUT', async () => {
    await withClient(
      () => ({ body: { firstName: 'Ali' } }),
      async (t) => {
        const got = await t.call('profile', { operation: 'get' });
        expect(json(got.text)).toEqual({ firstName: 'Ali' });

        await t.call('profile', {
          operation: 'upsert',
          input: {
            firstName: 'Ali',
            lastName: 'Veli',
            registrationNumber: '1234',
            email: 'ali@example.com',
            phone: '555',
          },
        });
        expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
          'GET /lawyer-profile/me',
          'PUT /lawyer-profile/me',
        ]);
      },
    );
  });
});

describe('varlık araçları — documents (MCP-SPEC §7.2)', () => {
  it('list / list?caseId / get(metadata) / content(base64) / delete', async () => {
    await withClient(
      (request) => {
        if (request.path === '/documents') return { body: [{ id: 'd1' }] };
        if (request.path === '/documents/case/k1') return { body: [{ id: 'd1' }] };
        if (request.path === '/documents/d1') {
          return { body: { document: { id: 'd1', mimeType: 'application/pdf' }, fileBlob: 'aGVsbG8=' } };
        }
        return { status: 404, body: {} };
      },
      async (t) => {
        await t.call('documents', { operation: 'list' });
        await t.call('documents', { operation: 'list', caseId: 'k1' });

        const meta = await t.call('documents', { operation: 'get', id: 'd1' });
        expect(json(meta.text)).toEqual({ id: 'd1', mimeType: 'application/pdf' });

        const content = await t.call('documents', { operation: 'content', id: 'd1' });
        expect(json(content.text)).toEqual({
          document: { id: 'd1', mimeType: 'application/pdf' },
          content: 'aGVsbG8=',
        });

        await t.call('documents', { operation: 'delete', id: 'd1' });
        expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
          'GET /documents',
          'GET /documents/case/k1',
          'GET /documents/d1',
          'GET /documents/d1',
          'DELETE /documents/d1',
        ]);
      },
    );
  });
});
