import { describe, expect, it } from 'vitest';
import { withClient } from './helpers.js';

const json = (text: string): unknown => JSON.parse(text);
const base64 = (value: string): string => Buffer.from(value, 'utf8').toString('base64');

describe('eylem araçları (MCP-SPEC §7.3 — Faz 1)', () => {
  it('documents_upload: multipart (file + case_id + documentType) → POST /documents/upload', async () => {
    await withClient(
      () => ({ body: { id: 'd1', documentType: 'davet-mektubu' } }),
      async (t) => {
        const result = await t.call('documents_upload', {
          caseId: 'k1',
          documentType: 'davet-mektubu',
          fileName: 'davet.pdf',
          mimeType: 'application/pdf',
          content: base64('merhaba'),
        });
        expect(result.isError).toBe(false);
        expect(json(result.text)).toMatchObject({ id: 'd1' });

        const request = t.requests[0];
        expect(request).toMatchObject({ method: 'POST', path: '/documents/upload' });
        expect(request.form?.get('case_id')).toBe('k1');
        expect(request.form?.get('documentType')).toBe('davet-mektubu');
        const file = request.form?.get('file') as File;
        expect(file).toBeInstanceOf(Blob);
        expect(file.name).toBe('davet.pdf');
        expect(await file.text()).toBe('merhaba');
      },
    );
  });

  it('documents_upload: geçersiz base64 → isError, HTTP isteği yok', async () => {
    await withClient(
      () => ({ body: {} }),
      async (t) => {
        const result = await t.call('documents_upload', {
          caseId: 'k1',
          documentType: 'x',
          fileName: 'a.pdf',
          content: '***not-base64***',
        });
        expect(result.isError).toBe(true);
        expect(t.requests).toHaveLength(0);
      },
    );
  });

  it('documents_generate: portal gövde şekliyle POST /documents/generate', async () => {
    await withClient(
      () => ({ body: { document: { id: 'g1' }, companions: [] } }),
      async (t) => {
        await t.call('documents_generate', {
          caseId: 'k1',
          templateType: 'davet-mektubu',
        });
        expect(t.requests[0]).toMatchObject({ method: 'POST', path: '/documents/generate' });
        expect(t.requests[0].body).toEqual({ caseId: 'k1', templateType: 'davet-mektubu' });

        await t.call('documents_generate', {
          caseId: 'k1',
          templateType: 'davet-mektubu',
          options: { mediationFee: 1500 },
          formats: ['pdf'],
        });
        expect(t.requests[1].body).toEqual({
          caseId: 'k1',
          templateType: 'davet-mektubu',
          options: { mediationFee: 1500 },
          formats: ['pdf'],
        });
      },
    );
  });

  it('documents_preview: POST /documents/preview → { html }', async () => {
    await withClient(
      () => ({ body: { html: '<p>önizleme</p>' } }),
      async (t) => {
        const result = await t.call('documents_preview', {
          caseId: 'k1',
          templateType: 'ilk-toplanti',
        });
        expect(json(result.text)).toEqual({ html: '<p>önizleme</p>' });
        expect(t.requests[0]).toMatchObject({ method: 'POST', path: '/documents/preview' });
        expect(t.requests[0].body).toEqual({ caseId: 'k1', templateType: 'ilk-toplanti' });
      },
    );
  });

  it('extract_deterministic: multipart (file + schemaId [+ caseId]) → POST /cases/extract-deterministic', async () => {
    await withClient(
      () => ({ body: { mapped: { fileNo: '2026-1' }, duplicateCase: null } }),
      async (t) => {
        const result = await t.call('extract_deterministic', {
          schemaId: 'davet-mektubu',
          fileName: 'belge.pdf',
          mimeType: 'application/pdf',
          content: base64('belge'),
        });
        expect(result.isError).toBe(false);
        expect(json(result.text)).toMatchObject({ mapped: { fileNo: '2026-1' } });
        expect(t.requests[0]).toMatchObject({
          method: 'POST',
          path: '/cases/extract-deterministic',
        });
        expect(t.requests[0].form?.get('schemaId')).toBe('davet-mektubu');
        expect(t.requests[0].form?.get('caseId')).toBeNull();
        expect(((t.requests[0].form?.get('file') as File).name)).toBe('belge.pdf');

        await t.call('extract_deterministic', {
          schemaId: 'davet-mektubu',
          fileName: 'belge.pdf',
          content: base64('belge'),
          caseId: 'k9',
        });
        expect(t.requests[1].form?.get('caseId')).toBe('k9');
      },
    );
  });

  it('extraction_schemas: GET /cases/ai/schemas listesini döner', async () => {
    await withClient(
      () => ({ body: [{ id: 'davet-mektubu', name: 'Davet Mektubu', fields: [] }] }),
      async (t) => {
        const result = await t.call('extraction_schemas');
        expect(json(result.text)).toEqual([
          { id: 'davet-mektubu', name: 'Davet Mektubu', fields: [] },
        ]);
        expect(t.requests[0]).toMatchObject({ method: 'GET', path: '/cases/ai/schemas' });
      },
    );
  });
});
