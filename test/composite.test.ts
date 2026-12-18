import { describe, expect, it } from 'vitest';
import { withClient, type MockResponse, type RecordedRequest } from './helpers.js';

const base64 = (value: string): string => Buffer.from(value, 'utf8').toString('base64');

const EXTRACTION = {
  extraction: {
    schemaId: 's1',
    status: 'completed',
    result: null,
    sources: {},
    candidates: [],
    conflicts: [],
    usage: null,
  },
  mapped: {
    fileNo: '2026-1',
    applicationNo: '2026/1',
    bureauName: 'Ankara Arabuluculuk Merkezi',
    resultName: null as string | null,
    subject: 'Konu',
    mediationFee: 1500,
    startDate: '2026-01-05',
    endDate: null,
    lastMinutesDate: null,
    lastMinutesPlace: null,
    firstMeetingDate: null,
    firstMeetingTime: null,
    firstMeetingPlace: null,
    feeRequestDate: null,
    description: 'Açıklama',
    applicants: [
      {
        name: 'Ayşe Yılmaz',
        type: 'person',
        tcNo: '12345678901',
        taxNo: null,
        address: null,
        phone: null,
        email: null,
        attorneys: [] as Array<{ name: string; registrationNo: string | null }>,
      },
    ],
    opponents: [
      {
        name: 'Ali Veli',
        type: 'person',
        tcNo: null,
        taxNo: null,
        address: null,
        phone: null,
        email: null,
        attorneys: [],
      },
    ],
  },
  duplicateCase: null as { id: string; fileNo: string } | null,
  catalogMatches: {},
  diff: null,
};

const BASE_ARGS = {
  schemaId: 's1',
  fileName: 'takip.pdf',
  mimeType: 'application/pdf',
  content: base64('belge'),
  typeName: 'Ticari Uyuşmazlık',
};

function happyHandler(overrides: Partial<Record<string, (r: RecordedRequest) => MockResponse>> = {}) {
  return (request: RecordedRequest): MockResponse => {
    const key = `${request.method} ${request.path}`;
    const custom = overrides[key];
    if (custom) return custom(request);
    switch (key) {
      case 'POST /cases/extract-deterministic':
        return { body: EXTRACTION };
      case 'GET /bureaus':
        return { body: [] };
      case 'POST /bureaus':
        return { body: { id: 'sb', name: 'Ankara Arabuluculuk Merkezi' } };
      case 'GET /casetypes':
        return { body: [{ id: 'st', name: ' ticari uyuşmazlık ' }] };
      case 'GET /case-results':
        return { body: [] };
      case 'POST /case-results':
        return { body: { id: 'sr', name: 'Anlaşma' } };
      case 'GET /contacts':
        return { body: [{ id: 'sc1', name: 'Ayşe Yılmaz' }] };
      case 'POST /contacts': {
        const name = (request.body as { name: string }).name;
        return { body: { id: name === 'Ali Veli' ? 'sc2' : 'sc-new', name } };
      }
      case 'POST /cases':
        return { body: { id: 'case-1', fileNo: '2026-1' } };
      case 'POST /documents/upload':
        return { body: { id: 'doc-1', documentType: 'takip' } };
      default:
        return { status: 404, body: { statusCode: 404, code: 'NOT_FOUND', message: key } };
    }
  };
}

describe('kompozit — case_create_from_document (MCP-SPEC §7.4)', () => {
  it('mutlu yol: çıkar → katalog/kişi find-or-create → dava → belge', async () => {
    await withClient(happyHandler(), async (t) => {
      const result = await t.call('case_create_from_document', BASE_ARGS);
      expect(result.isError).toBe(false);
      const parsed = JSON.parse(result.text) as {
        case: { id: string };
        document: { id: string };
        extracted: { fileNo: string };
      };
      expect(parsed.case.id).toBe('case-1');
      expect(parsed.document.id).toBe('doc-1');
      expect(parsed.extracted.fileNo).toBe('2026-1');

      const index = (method: string, path: string) =>
        t.requests.findIndex((r) => r.method === method && r.path === path);
      expect(index('POST', '/cases/extract-deterministic')).toBe(0);
      expect(index('POST', '/bureaus')).toBeGreaterThan(-1);
      expect(index('GET', '/casetypes')).toBeLessThan(index('POST', '/cases'));
      expect(index('GET', '/contacts')).toBeLessThan(index('POST', '/cases'));
      expect(index('POST', '/cases')).toBeLessThan(index('POST', '/documents/upload'));
      // Eşleşen tür tekrar yaratılmaz; sonuç adı yoksa /case-results çağrılmaz.
      expect(t.requests.some((r) => r.method === 'POST' && r.path === '/casetypes')).toBe(false);
      expect(t.requests.some((r) => r.path === '/case-results')).toBe(false);

      const caseCreate = t.requests.find((r) => r.method === 'POST' && r.path === '/cases');
      expect(caseCreate?.body).toMatchObject({
        bureau: 'sb',
        type: 'st',
        result: null,
        fileNo: '2026-1',
        applicationNo: '2026/1',
        subject: 'Konu',
        mediationFee: 1500,
        startDate: '2026-01-05',
        description: 'Açıklama',
      });
      expect((caseCreate?.body as { applicants: unknown[] }).applicants).toEqual([
        { contact: 'sc1' },
      ]);
      expect((caseCreate?.body as { opponents: unknown[] }).opponents).toEqual([
        { contact: 'sc2' },
      ]);

      const createOpponentContact = t.requests.find(
        (r) =>
          r.method === 'POST' &&
          r.path === '/contacts' &&
          (r.body as { name: string }).name === 'Ali Veli',
      );
      expect(createOpponentContact?.body).toMatchObject({ name: 'Ali Veli', type: 'person' });

      const upload = t.requests.find((r) => r.path === '/documents/upload');
      expect(upload?.form?.get('case_id')).toBe('case-1');
      expect(upload?.form?.get('documentType')).toBe('takip');
      expect((upload?.form?.get('file') as File).name).toBe('takip.pdf');
    });
  });

  it('duplicateCase varsa satır yazılmaz (yalnız çıkarım çağrısı)', async () => {
    await withClient(
      happyHandler({
        'POST /cases/extract-deterministic': () => ({
          body: { ...EXTRACTION, duplicateCase: { id: 'c9', fileNo: '2026-1' } },
        }),
      }),
      async (t) => {
        const result = await t.call('case_create_from_document', BASE_ARGS);
        expect(result.isError).toBe(true);
        expect(result.text).toContain('2026-1');
        expect(t.requests).toHaveLength(1);
      },
    );
  });

  it('büro adı yoksa (mapped + override) isError; dava yaratılmaz', async () => {
    await withClient(
      happyHandler({
        'POST /cases/extract-deterministic': () => ({
          body: { ...EXTRACTION, mapped: { ...EXTRACTION.mapped, bureauName: null } },
        }),
      }),
      async (t) => {
        const result = await t.call('case_create_from_document', BASE_ARGS);
        expect(result.isError).toBe(true);
        expect(result.text.toLocaleLowerCase('tr-TR')).toContain('büro');
        expect(t.requests.some((r) => r.method === 'POST' && r.path === '/cases')).toBe(false);
      },
    );
  });

  it('override alanları mapped değerlerinin önüne geçer (bureauName + fileNo)', async () => {
    await withClient(
      happyHandler({
        'GET /bureaus': () => ({ body: [{ id: 'sbz', name: 'İzmir Arabuluculuk Merkezi' }] }),
      }),
      async (t) => {
        const result = await t.call('case_create_from_document', {
          ...BASE_ARGS,
          bureauName: 'İzmir Arabuluculuk Merkezi',
          fileNo: '2026-9',
        });
        expect(result.isError).toBe(false);
        const caseCreate = t.requests.find((r) => r.method === 'POST' && r.path === '/cases');
        expect(caseCreate?.body).toMatchObject({ bureau: 'sbz', fileNo: '2026-9' });
        expect(t.requests.some((r) => r.method === 'POST' && r.path === '/bureaus')).toBe(false);
      },
    );
  });

  it('avukatlar: lawyer kontağı yaratılır ve taraf attorneys id’sine bağlanır', async () => {
    const withAttorney = {
      ...EXTRACTION,
      mapped: {
        ...EXTRACTION.mapped,
        applicants: [
          {
            ...EXTRACTION.mapped.applicants[0],
            attorneys: [{ name: 'Av. Mehmet Kaya', registrationNo: '2345' }],
          },
        ],
      },
    };
    await withClient(
      happyHandler({
        'POST /cases/extract-deterministic': () => ({ body: withAttorney }),
        'POST /contacts': (request) => ({
          body: { id: 'sc-law', name: (request.body as { name: string }).name },
        }),
      }),
      async (t) => {
        const result = await t.call('case_create_from_document', BASE_ARGS);
        expect(result.isError).toBe(false);
        const lawyerCreate = t.requests.find(
          (r) =>
            r.method === 'POST' &&
            r.path === '/contacts' &&
            (r.body as { name: string }).name === 'Av. Mehmet Kaya',
        );
        expect(lawyerCreate?.body).toMatchObject({
          type: 'lawyer',
          lawyerRegistrationNo: '2345',
        });
        const caseCreate = t.requests.find((r) => r.method === 'POST' && r.path === '/cases');
        expect((caseCreate?.body as { applicants: unknown[] }).applicants).toEqual([
          { contact: 'sc1', attorneys: ['sc-law'] },
        ]);
      },
    );
  });

  it('sonuç adı varsa find-or-create ile bağlanır', async () => {
    await withClient(
      happyHandler({
        'POST /cases/extract-deterministic': () => ({
          body: { ...EXTRACTION, mapped: { ...EXTRACTION.mapped, resultName: 'Anlaşma' } },
        }),
      }),
      async (t) => {
        const result = await t.call('case_create_from_document', BASE_ARGS);
        expect(result.isError).toBe(false);
        const caseCreate = t.requests.find((r) => r.method === 'POST' && r.path === '/cases');
        expect(caseCreate?.body).toMatchObject({ result: 'sr' });
      },
    );
  });

  it('kısmi hata: katalog yaratımı 500 → isError; dava/belge çağrıları yapılmaz', async () => {
    await withClient(
      happyHandler({
        'POST /bureaus': () => ({
          status: 500,
          body: { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Sunucu hatası' },
        }),
      }),
      async (t) => {
        const result = await t.call('case_create_from_document', BASE_ARGS);
        expect(result.isError).toBe(true);
        expect(result.text).toContain('Sunucu hatası');
        expect(t.requests.some((r) => r.method === 'POST' && r.path === '/cases')).toBe(false);
        expect(t.requests.some((r) => r.path === '/documents/upload')).toBe(false);
      },
    );
  });

  it('typeName zorunlu: eksikse şema reddeder (istek yok)', async () => {
    await withClient(happyHandler(), async (t) => {
      const { typeName: _omit, ...withoutType } = BASE_ARGS;
      const result = await t.call('case_create_from_document', withoutType);
      expect(result.isError).toBe(true);
      expect(t.requests).toHaveLength(0);
    });
  });
});
