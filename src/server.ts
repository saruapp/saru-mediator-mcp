/**
 * SPEC §4 / §7 — MCP sunucusu ve araç kaydı.
 *
 * `createSaruServer` verilen `ApiClient` ile bir `McpServer` döndürür ve Faz 1
 * araçlarını kaydeder:
 * - Varlık araçları (operation discriminant'lı): `cases`, `contacts`, `bureaus`,
 *   `casetypes`, `case_results`, `documents`, `profile`
 * - Eylem araçları: `documents_upload`, `documents_generate`, `documents_preview`,
 *   `extract_deterministic`, `extraction_schemas`
 * - Kompozit: `case_create_from_document`
 *
 * Tool sonuç kuralı: başarıda `content: [{ type: 'text', text: JSON.stringify(data, null, 2) }]`;
 * hatalar `toToolError(...)` ile `isError: true` döner (iş kuralı hataları
 * protokol hatası değildir). AI model çağrısı araçları KAYIT EDİLMEZ.
 *
 * `runStdioServer`: `resolveConnection` → `createApiClient` (persistTokens =
 * `saveTokens`) → `createSaruServer` → `StdioServerTransport`. stdout YALNIZ
 * MCP protokolü içindir; loglar stderr'e gider.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createApiClient, toToolError, type ApiClient } from './api.js';
import {
  resolveConnection,
  saveTokens,
  type ConnectionOptions,
} from './config.js';

export interface ServerDeps {
  api: ApiClient;
}

/* --------------------------------------------------------------- yardımcı */

type ToolReturn =
  | { content: Array<{ type: 'text'; text: string }> }
  | ReturnType<typeof toToolError>;

async function runTool(work: () => Promise<unknown>): Promise<ToolReturn> {
  try {
    const data = await work();
    return {
      content: [{ type: 'text', text: JSON.stringify(data ?? null, null, 2) }],
    };
  } catch (error) {
    return toToolError(error);
  }
}

function decodeBase64(content: string): Uint8Array<ArrayBuffer> {
  const cleaned = content.replace(/\s+/g, '');
  if (cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new Error('Geçersiz base64 içerik (content).');
  }
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
  const buffer = Buffer.from(padded, 'base64');
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return bytes;
}

function normalizeName(value: string): string {
  return value.trim().toLocaleLowerCase('tr-TR');
}

function encodeId(id: string): string {
  return encodeURIComponent(id);
}

/* ----------------------------------------------------------- zod şemaları */

const caseCreateSchema = z.looseObject({
  bureau: z.string(),
  type: z.string(),
  result: z.string().nullable().optional(),
  fileNo: z.string(),
  applicationNo: z.string(),
  subject: z.string().optional(),
  typeText: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  lastMinutesDate: z.string().nullable().optional(),
  lastMinutesPlace: z.string().nullable().optional(),
  firstMeetingDate: z.string().nullable().optional(),
  firstMeetingTime: z.string().nullable().optional(),
  firstMeetingPlace: z.string().nullable().optional(),
  mediationFee: z.number().nullable().optional(),
  feeRequestDate: z.string().nullable().optional(),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  paymentDate: z.string().nullable().optional(),
  collectedNet: z.number().nullable().optional(),
  receiptDate: z.string().nullable().optional(),
  isEnded: z.boolean().optional(),
  communications: z.array(z.looseObject({})).optional(),
  meetings: z.array(z.looseObject({})).optional(),
  applicants: z.array(z.looseObject({ contact: z.string() })).optional(),
  opponents: z.array(z.looseObject({ contact: z.string() })).optional(),
  nonAttendanceReason: z.string().nullable().optional(),
  kapanisNedeni: z.string().nullable().optional(),
  anlasilanHususlar: z.string().nullable().optional(),
  anlasilamayanHususlar: z.string().nullable().optional(),
  firstSessionOutcome: z.string().nullable().optional(),
});

const caseUpdateSchema = z.looseObject({
  bureau: z.string().optional(),
  type: z.string().optional(),
  result: z.string().nullable().optional(),
  fileNo: z.string().optional(),
  applicationNo: z.string().optional(),
  subject: z.string().optional(),
  typeText: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  lastMinutesDate: z.string().nullable().optional(),
  lastMinutesPlace: z.string().nullable().optional(),
  firstMeetingDate: z.string().nullable().optional(),
  firstMeetingTime: z.string().nullable().optional(),
  firstMeetingPlace: z.string().nullable().optional(),
  mediationFee: z.number().nullable().optional(),
  feeRequestDate: z.string().nullable().optional(),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  paymentDate: z.string().nullable().optional(),
  collectedNet: z.number().nullable().optional(),
  receiptDate: z.string().nullable().optional(),
  isEnded: z.boolean().optional(),
  communications: z.array(z.looseObject({})).optional(),
  meetings: z.array(z.looseObject({})).optional(),
  applicants: z.array(z.looseObject({ contact: z.string() })).optional(),
  opponents: z.array(z.looseObject({ contact: z.string() })).optional(),
  nonAttendanceReason: z.string().nullable().optional(),
  kapanisNedeni: z.string().nullable().optional(),
  anlasilanHususlar: z.string().nullable().optional(),
  anlasilamayanHususlar: z.string().nullable().optional(),
  firstSessionOutcome: z.string().nullable().optional(),
});

const casesInput = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }),
  z.object({ operation: z.literal('get'), id: z.string() }),
  z.object({ operation: z.literal('create'), input: caseCreateSchema }),
  z.object({
    operation: z.literal('update'),
    id: z.string(),
    input: caseUpdateSchema,
    revision: z.number().int().optional(),
  }),
  z.object({
    operation: z.literal('delete'),
    id: z.string(),
    revision: z.number().int().optional(),
  }),
]);

const contactInputSchema = z.looseObject({
  name: z.string(),
  type: z.enum(['person', 'company', 'lawyer', 'public']),
  phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  tcNo: z.string().nullable().optional(),
  taxNo: z.string().nullable().optional(),
  lawyerRegistrationNo: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

const contactsInput = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }),
  z.object({ operation: z.literal('create'), input: contactInputSchema }),
  z.object({
    operation: z.literal('update'),
    id: z.string(),
    input: contactInputSchema,
    revision: z.number().int().optional(),
  }),
  z.object({
    operation: z.literal('delete'),
    id: z.string(),
    revision: z.number().int().optional(),
  }),
]);

const catalogInputSchema = z.looseObject({
  name: z.string(),
  description: z.string().nullable().optional(),
  prosecutorOffice: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  isGlobal: z.boolean().optional(),
});

const catalogInput = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }),
  z.object({ operation: z.literal('create'), input: catalogInputSchema }),
  z.object({
    operation: z.literal('update'),
    id: z.string(),
    input: catalogInputSchema,
    revision: z.number().int().optional(),
  }),
  z.object({
    operation: z.literal('delete'),
    id: z.string(),
    revision: z.number().int().optional(),
  }),
]);

const documentsInput = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list'), caseId: z.string().optional() }),
  z.object({ operation: z.literal('get'), id: z.string() }),
  z.object({ operation: z.literal('content'), id: z.string() }),
  z.object({ operation: z.literal('delete'), id: z.string() }),
]);

const profileInputSchema = z.looseObject({
  firstName: z.string(),
  lastName: z.string(),
  registrationNumber: z.string(),
  email: z.string(),
  phone: z.string(),
  homeAddress: z.string().nullable().optional(),
  workAddress: z.string().nullable().optional(),
  iban: z.string().nullable().optional(),
  bankName: z.string().nullable().optional(),
  branchName: z.string().nullable().optional(),
  signatureImage: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  barAssociation: z.string().nullable().optional(),
  kep: z.string().nullable().optional(),
  letterheads: z.array(z.looseObject({})).optional(),
  activeLetterheadId: z.string().nullable().optional(),
  mukellefiyet: z.enum(['vergi-levhasi-var', 'vergi-levhasi-yok']).optional(),
  siteBrandingFooter: z.boolean().optional(),
  isLawyer: z.boolean().optional(),
});

const profileInput = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('get') }),
  z.object({ operation: z.literal('upsert'), input: profileInputSchema }),
]);

const uploadInput = z.object({
  caseId: z.string(),
  documentType: z.string(),
  fileName: z.string(),
  mimeType: z.string().optional(),
  content: z.string().describe('Dosya içeriği, base64'),
});

const generateInput = z.object({
  caseId: z.string(),
  templateType: z.string(),
  options: z.record(z.string(), z.unknown()).optional(),
  formats: z.array(z.enum(['pdf', 'docx'])).optional(),
});

const previewInput = z.object({
  caseId: z.string(),
  templateType: z.string(),
  options: z.record(z.string(), z.unknown()).optional(),
});

const extractInput = z.object({
  schemaId: z.string(),
  fileName: z.string(),
  mimeType: z.string().optional(),
  content: z.string().describe('Belge içeriği, base64'),
  caseId: z.string().optional(),
});

const createFromDocumentInput = z.object({
  schemaId: z.string(),
  fileName: z.string(),
  mimeType: z.string().optional(),
  content: z.string().describe('Belge içeriği, base64'),
  typeName: z.string().describe('Dosya türü (katalogda yoksa oluşturulur)'),
  bureauName: z.string().optional(),
  resultName: z.string().optional(),
  subject: z.string().optional(),
  description: z.string().optional(),
  fileNo: z.string().optional(),
  applicationNo: z.string().optional(),
});

/* --------------------------------------------------------- kompozit tipler */

interface MappedAttorney {
  name: string;
  registrationNo?: string | null;
}

interface MappedParty {
  name: string;
  type: 'person' | 'company' | 'public';
  tcNo?: string | null;
  taxNo?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  attorneys?: MappedAttorney[];
}

interface MappedCase {
  fileNo: string | null;
  applicationNo: string | null;
  bureauName: string | null;
  resultName: string | null;
  subject: string | null;
  mediationFee: number | null;
  startDate: string | null;
  endDate: string | null;
  lastMinutesDate: string | null;
  lastMinutesPlace: string | null;
  firstMeetingDate: string | null;
  firstMeetingTime: string | null;
  firstMeetingPlace: string | null;
  feeRequestDate: string | null;
  description: string | null;
  applicants: MappedParty[];
  opponents: MappedParty[];
}

interface ExtractResult {
  mapped: MappedCase;
  duplicateCase: { id: string; fileNo: string } | null;
}

interface CatalogItem {
  id: string;
  name: string;
}

interface ContactItem {
  id: string;
  name: string;
}

function pickOverride(override: string | undefined, mapped: string | null | undefined): string {
  if (override !== undefined && override.trim()) return override.trim();
  return (mapped ?? '').trim();
}

/* ------------------------------------------------------------- sunucu */

export function createSaruServer(deps: ServerDeps): McpServer {
  const { api } = deps;
  const server = new McpServer({ name: 'saru-mediator-mcp', version: '0.1.0' });

  /* ------------------------------------------------------------- cases */

  server.registerTool(
    'cases',
    {
      title: 'Dosyalar (davalar)',
      description:
        'Arabuluculuk dosyaları: list (tümü), get (id), create (input: bureau, type, fileNo, applicationNo, subject?...), update (id, input, ops. revision → If-Match), delete (id, ops. revision).',
      inputSchema: casesInput,
    },
    async (args) =>
      runTool(async () => {
        switch (args.operation) {
          case 'list':
            return api.request('/cases');
          case 'get':
            return api.request(`/cases/${encodeId(args.id)}`);
          case 'create':
            return api.request('/cases', { method: 'POST', json: args.input });
          case 'update':
            return api.request(`/cases/${encodeId(args.id)}`, {
              method: 'PATCH',
              json: args.input,
              ...(args.revision !== undefined ? { ifMatch: args.revision } : {}),
            });
          case 'delete':
            return api.request(`/cases/${encodeId(args.id)}`, {
              method: 'DELETE',
              ...(args.revision !== undefined ? { ifMatch: args.revision } : {}),
            });
        }
      }),
  );

  /* ---------------------------------------------------------- contacts */

  server.registerTool(
    'contacts',
    {
      title: 'Kişiler',
      description:
        'Kişi/kurum/avukat kayıtları: list, create (input: name, type: person|company|lawyer|public, tcNo/taxNo/phone/email?...), update (id, input, ops. revision), delete (id, ops. revision).',
      inputSchema: contactsInput,
    },
    async (args) =>
      runTool(async () => {
        switch (args.operation) {
          case 'list':
            return api.request('/contacts');
          case 'create':
            return api.request('/contacts', { method: 'POST', json: args.input });
          case 'update':
            return api.request(`/contacts/${encodeId(args.id)}`, {
              method: 'PATCH',
              json: args.input,
              ...(args.revision !== undefined ? { ifMatch: args.revision } : {}),
            });
          case 'delete':
            return api.request(`/contacts/${encodeId(args.id)}`, {
              method: 'DELETE',
              ...(args.revision !== undefined ? { ifMatch: args.revision } : {}),
            });
        }
      }),
  );

  /* ---------------------------------------------------------- kataloglar */

  for (const [toolName, basePath, title, description] of [
    ['bureaus', '/bureaus', 'Bürolar', 'Arabuluculuk büroları kataloğu: list/create/update/delete.'],
    ['casetypes', '/casetypes', 'Dosya türleri', 'Dosya türleri kataloğu: list/create/update/delete.'],
    ['case_results', '/case-results', 'Dosya sonuçları', 'Dosya sonuçları kataloğu: list/create/update/delete.'],
  ] as const) {
    server.registerTool(
      toolName,
      {
        title,
        description: `${description} input: name (description/prosecutorOffice/isActive ops.); update/delete ops. revision → If-Match.`,
        inputSchema: catalogInput,
      },
      async (args) =>
        runTool(async () => {
          switch (args.operation) {
            case 'list':
              return api.request(basePath);
            case 'create':
              return api.request(basePath, { method: 'POST', json: args.input });
            case 'update':
              return api.request(`${basePath}/${encodeId(args.id)}`, {
                method: 'PATCH',
                json: args.input,
                ...(args.revision !== undefined ? { ifMatch: args.revision } : {}),
              });
            case 'delete':
              return api.request(`${basePath}/${encodeId(args.id)}`, {
                method: 'DELETE',
                ...(args.revision !== undefined ? { ifMatch: args.revision } : {}),
              });
          }
        }),
    );
  }

  /* ---------------------------------------------------------- documents */

  server.registerTool(
    'documents',
    {
      title: 'Belgeler',
      description:
        'Belge kayıtları: list (ops. caseId), get (id → metadata), content (id → { document, content: base64 }), delete (id). Yükleme için documents_upload kullanın.',
      inputSchema: documentsInput,
    },
    async (args) =>
      runTool(async () => {
        switch (args.operation) {
          case 'list':
            return api.request(
              args.caseId ? `/documents/case/${encodeId(args.caseId)}` : '/documents',
            );
          case 'get': {
            const payload = await api.request<{ document: unknown; fileBlob: string }>(
              `/documents/${encodeId(args.id)}`,
            );
            return payload.document;
          }
          case 'content': {
            const payload = await api.request<{ document: unknown; fileBlob: string }>(
              `/documents/${encodeId(args.id)}`,
            );
            return { document: payload.document, content: payload.fileBlob };
          }
          case 'delete':
            return api.request(`/documents/${encodeId(args.id)}`, { method: 'DELETE' });
        }
      }),
  );

  /* ------------------------------------------------------------ profile */

  server.registerTool(
    'profile',
    {
      title: 'Arabulucu profili',
      description:
        'Arabulucu profili: get; upsert (input: firstName, lastName, registrationNumber, email, phone + opsiyonel alanlar).',
      inputSchema: profileInput,
    },
    async (args) =>
      runTool(async () => {
        if (args.operation === 'get') return api.request('/lawyer-profile/me');
        return api.request('/lawyer-profile/me', { method: 'PUT', json: args.input });
      }),
  );

  /* ------------------------------------------------------------ eylemler */

  server.registerTool(
    'documents_upload',
    {
      title: 'Belge yükle',
      description:
        'Dosyaya belge yükler: caseId, documentType, fileName, mimeType?, content (base64).',
      inputSchema: uploadInput,
    },
    async (args) =>
      runTool(async () => {
        const bytes = decodeBase64(args.content);
        const mimeType = args.mimeType ?? 'application/octet-stream';
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: mimeType }), args.fileName);
        form.append('case_id', args.caseId);
        form.append('documentType', args.documentType);
        return api.request('/documents/upload', { method: 'POST', form });
      }),
  );

  server.registerTool(
    'documents_generate',
    {
      title: 'Belge üret',
      description:
        'Şablondan belge üretir: caseId, templateType (ör. davet-mektubu, ilk-toplanti, son-tutanak), ops. options, formats (pdf/docx).',
      inputSchema: generateInput,
    },
    async (args) =>
      runTool(async () => {
        const body: Record<string, unknown> = {
          caseId: args.caseId,
          templateType: args.templateType,
        };
        if (args.options !== undefined) body.options = args.options;
        if (args.formats && args.formats.length > 0) body.formats = args.formats;
        return api.request('/documents/generate', { method: 'POST', json: body });
      }),
  );

  server.registerTool(
    'documents_preview',
    {
      title: 'Belge önizleme',
      description: 'Belge önizleme HTML’i üretir (kayıt/blob oluşturmaz).',
      inputSchema: previewInput,
    },
    async (args) =>
      runTool(async () => {
        const body: Record<string, unknown> = {
          caseId: args.caseId,
          templateType: args.templateType,
        };
        if (args.options !== undefined) body.options = args.options;
        return api.request('/documents/preview', { method: 'POST', json: body });
      }),
  );

  server.registerTool(
    'extract_deterministic',
    {
      title: 'Deterministik çıkarım',
      description:
        'Belgeden deterministik alan/parti/özet çıkarımı (model çağırmaz, ücretsiz): schemaId (extraction_schemas), fileName, content (base64), mimeType?, caseId?.',
      inputSchema: extractInput,
    },
    async (args) =>
      runTool(async () => {
        const bytes = decodeBase64(args.content);
        const mimeType = args.mimeType ?? 'application/octet-stream';
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: mimeType }), args.fileName);
        form.append('schemaId', args.schemaId);
        if (args.caseId) form.append('caseId', args.caseId);
        return api.request('/cases/extract-deterministic', { method: 'POST', form });
      }),
  );

  server.registerTool(
    'extraction_schemas',
    {
      title: 'Çıkarım şemaları',
      description: 'Deterministik çıkarım için mevcut şemaları listeler (schemaId kaynağı).',
      inputSchema: z.object({}),
    },
    async () => runTool(() => api.request('/cases/ai/schemas')),
  );

  /* ------------------------------------------------------------- kompozit */

  server.registerTool(
    'case_create_from_document',
    {
      title: 'Belgeden dosya aç',
      description:
        'Belgeyi yükler, deterministik çıkarım yapar, büro/tür/sonuç/kişileri ad ile bulur ya da oluşturur, dosyayı açar ve belgeyi dosyaya bağlar. Girdi: schemaId, fileName, content (base64), typeName (dava türü) + opsiyonel override’lar (bureauName, resultName, subject, description, fileNo, applicationNo, mimeType).',
      inputSchema: createFromDocumentInput,
    },
    async (args) =>
      runTool(async () => {
        const bytes = decodeBase64(args.content);
        const mimeType = args.mimeType ?? 'application/octet-stream';

        const extractForm = new FormData();
        extractForm.append('file', new Blob([bytes], { type: mimeType }), args.fileName);
        extractForm.append('schemaId', args.schemaId);
        const extraction = await api.request<ExtractResult>('/cases/extract-deterministic', {
          method: 'POST',
          form: extractForm,
        });

        if (extraction.duplicateCase) {
          throw new Error(
            `Bu dosya numarası hesabınızda zaten var: ${extraction.duplicateCase.fileNo} (${extraction.duplicateCase.id})`,
          );
        }

        const mapped: MappedCase = extraction.mapped ?? {
          fileNo: null,
          applicationNo: null,
          bureauName: null,
          resultName: null,
          subject: null,
          mediationFee: null,
          startDate: null,
          endDate: null,
          lastMinutesDate: null,
          lastMinutesPlace: null,
          firstMeetingDate: null,
          firstMeetingTime: null,
          firstMeetingPlace: null,
          feeRequestDate: null,
          description: null,
          applicants: [],
          opponents: [],
        };

        const fileNo = pickOverride(args.fileNo, mapped.fileNo);
        const applicationNo = pickOverride(args.applicationNo, mapped.applicationNo);
        const bureauName = pickOverride(args.bureauName, mapped.bureauName);
        const typeName = args.typeName.trim();
        const resultName = pickOverride(args.resultName, mapped.resultName);

        if (!fileNo) throw new Error('Dosya No belirlenemedi — fileNo alanıyla verin.');
        if (!applicationNo) {
          throw new Error('Başvuru No belirlenemedi — applicationNo alanıyla verin.');
        }
        if (!bureauName) throw new Error('Büro belirlenemedi — bureauName alanıyla verin.');
        if (!typeName) throw new Error('Dosya türü gerekli (typeName).');

        const findOrCreateCatalog = async (basePath: string, name: string): Promise<string> => {
          const items = await api.request<CatalogItem[]>(basePath);
          const existing = items.find((item) => normalizeName(item.name) === normalizeName(name));
          if (existing) return existing.id;
          const created = await api.request<CatalogItem>(basePath, {
            method: 'POST',
            json: { name },
          });
          return created.id;
        };

        const bureauId = await findOrCreateCatalog('/bureaus', bureauName);
        const typeId = await findOrCreateCatalog('/casetypes', typeName);
        const resultId = resultName ? await findOrCreateCatalog('/case-results', resultName) : null;

        let contactCache: ContactItem[] | null = null;
        const ensureContact = async (input: {
          name: string;
          type: string;
          tcNo?: string | null;
          taxNo?: string | null;
          phone?: string | null;
          email?: string | null;
          address?: string | null;
          lawyerRegistrationNo?: string | null;
        }): Promise<string> => {
          if (!contactCache) {
            contactCache = await api.request<ContactItem[]>('/contacts');
          }
          const existing = contactCache.find(
            (item) => normalizeName(item.name) === normalizeName(input.name),
          );
          if (existing) return existing.id;
          const body: Record<string, unknown> = { name: input.name, type: input.type };
          if (input.tcNo) body.tcNo = input.tcNo;
          if (input.taxNo) body.taxNo = input.taxNo;
          if (input.phone) body.phone = input.phone;
          if (input.email) body.email = input.email;
          if (input.address) body.address = input.address;
          if (input.lawyerRegistrationNo) {
            body.lawyerRegistrationNo = input.lawyerRegistrationNo;
          }
          const created = await api.request<ContactItem>('/contacts', {
            method: 'POST',
            json: body,
          });
          contactCache.push({ id: created.id, name: created.name ?? input.name });
          return created.id;
        };

        const mapParty = async (party: MappedParty): Promise<Record<string, unknown>> => {
          const contactId = await ensureContact({
            name: party.name,
            type: party.type,
            tcNo: party.tcNo ?? null,
            taxNo: party.taxNo ?? null,
            phone: party.phone ?? null,
            email: party.email ?? null,
            address: party.address ?? null,
          });
          const attorneys: string[] = [];
          for (const attorney of party.attorneys ?? []) {
            const attorneyId = await ensureContact({
              name: attorney.name,
              type: 'lawyer',
              lawyerRegistrationNo: attorney.registrationNo ?? null,
            });
            attorneys.push(attorneyId);
          }
          return { contact: contactId, ...(attorneys.length > 0 ? { attorneys } : {}) };
        };

        const applicants: Array<Record<string, unknown>> = [];
        for (const party of mapped.applicants ?? []) applicants.push(await mapParty(party));
        const opponents: Array<Record<string, unknown>> = [];
        for (const party of mapped.opponents ?? []) opponents.push(await mapParty(party));

        const subject = pickOverride(args.subject, mapped.subject);
        const description = pickOverride(args.description, mapped.description);

        const casePayload: Record<string, unknown> = {
          bureau: bureauId,
          type: typeId,
          result: resultId,
          fileNo,
          applicationNo,
          applicants,
          opponents,
        };
        if (subject) casePayload.subject = subject;
        if (description) casePayload.description = description;
        if (mapped.mediationFee !== null && mapped.mediationFee !== undefined) {
          casePayload.mediationFee = mapped.mediationFee;
        }
        for (const field of [
          'startDate',
          'endDate',
          'lastMinutesDate',
          'lastMinutesPlace',
          'firstMeetingDate',
          'firstMeetingTime',
          'firstMeetingPlace',
          'feeRequestDate',
        ] as const) {
          const value = mapped[field];
          if (value !== null && value !== undefined && String(value).trim() !== '') {
            casePayload[field] = value;
          }
        }

        const createdCase = await api.request<{ id: string }>('/cases', {
          method: 'POST',
          json: casePayload,
        });

        const documentType = args.fileName.replace(/\.[^.]+$/, '').trim() || 'Doküman';
        const uploadForm = new FormData();
        uploadForm.append('file', new Blob([bytes], { type: mimeType }), args.fileName);
        uploadForm.append('case_id', createdCase.id);
        uploadForm.append('documentType', documentType);
        const createdDocument = await api.request<{ id: string }>('/documents/upload', {
          method: 'POST',
          form: uploadForm,
        });

        return { case: createdCase, document: createdDocument, extracted: mapped };
      }),
  );

  return server;
}

export async function runStdioServer(
  options: { connection?: ConnectionOptions } = {},
): Promise<void> {
  const connection = await resolveConnection(options.connection ?? {});
  const api = createApiClient(connection, {
    persistTokens: (tokens) => saveTokens(connection, tokens),
  });
  const server = createSaruServer({ api });
  await server.connect(new StdioServerTransport());
}
