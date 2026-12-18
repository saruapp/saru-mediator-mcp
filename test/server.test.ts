import { describe, expect, it } from 'vitest';
import { connectTestClient } from './helpers.js';

/** MCP-SPEC §7 — Faz 1 araç kataloğu (13 araç). */
const FAZ1_TOOLS = [
  'cases',
  'contacts',
  'bureaus',
  'casetypes',
  'case_results',
  'documents',
  'profile',
  'documents_upload',
  'documents_generate',
  'documents_preview',
  'extract_deterministic',
  'extraction_schemas',
  'case_create_from_document',
];

describe('createSaruServer — araç kaydı (MCP-SPEC §7)', () => {
  it('tools/list Faz 1 araçlarının tamamını, açıklamalı ve şemalı döner', async () => {
    const t = await connectTestClient(() => ({ body: {} }));
    try {
      const listed = await t.client.listTools();
      expect(listed.tools.map((tool) => tool.name).sort()).toEqual([...FAZ1_TOOLS].sort());

      for (const tool of listed.tools) {
        expect(tool.description?.trim().length ?? 0).toBeGreaterThan(10);
        expect(tool.inputSchema).toBeTruthy();
        expect(tool.inputSchema.type).toBe('object');
      }

      // AI model çağrısı araçları kayıtlı değildir (SPEC §7.5).
      const names = listed.tools.map((tool) => tool.name);
      expect(
        names.some((name) => /extract_ai|chat|semantic|extraction_record|queue/.test(name)),
      ).toBe(false);
    } finally {
      await t.close();
    }
  });

  it('istemci çağrısı protokol üzerinden uçtan uca çalışır (cases_list)', async () => {
    const t = await connectTestClient(() => ({ body: [{ id: 'c1' }] }));
    try {
      const result = await t.call('cases', { operation: 'list' });
      expect(result.isError).toBe(false);
      expect(JSON.parse(result.text)).toEqual([{ id: 'c1' }]);
    } finally {
      await t.close();
    }
  });
});
