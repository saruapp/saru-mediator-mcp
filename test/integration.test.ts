/**
 * MCP-SPEC §9 — Integration testi: gerçek backend'e karşı araç çağrıları.
 * `SARU_E2E_API_URL` + `SARU_E2E_TOKEN` verilmedikçe skip edilir.
 * Örnek: `SARU_E2E_API_URL=http://localhost:2517 SARU_E2E_TOKEN=... npm test`.
 */
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../src/api.js';
import { resolveConnection } from '../src/config.js';
import { connectTestClientWithApi } from './helpers.js';

const API_URL = process.env.SARU_E2E_API_URL;
const TOKEN = process.env.SARU_E2E_TOKEN;

describe.skipIf(!API_URL || !TOKEN)('integration — gerçek backend (MCP-SPEC §9)', () => {
  it('contacts + bureaus CRUD round-trip; cases list çalışır', async () => {
    const connection = await resolveConnection({
      env: { SARU_API_URL: API_URL, SARU_TOKEN: TOKEN },
    });
    const api = createApiClient(connection, { fetch: globalThis.fetch });
    const t = await connectTestClientWithApi(api);
    const suffix = `${Date.now()}`;
    const contactName = `MCP IT ${suffix}`;
    const bureauName = `MCP Büro ${suffix}`;

    try {
      const created = await t.call('contacts', {
        operation: 'create',
        input: { name: contactName, type: 'person', tcNo: '12345678901' },
      });
      expect(created.isError).toBe(false);
      const contact = JSON.parse(created.text) as { id: string; revision: number };
      expect(contact.id).toBeTruthy();

      const listed = await t.call('contacts', { operation: 'list' });
      expect(JSON.parse(listed.text)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: contact.id, name: contactName })]),
      );

      const updated = await t.call('contacts', {
        operation: 'update',
        id: contact.id,
        input: { name: `${contactName} güncel`, type: 'person' },
        revision: contact.revision,
      });
      expect(updated.isError).toBe(false);
      const updatedContact = JSON.parse(updated.text) as { revision: number };
      expect(updatedContact.revision).toBeGreaterThan(contact.revision);

      const deleted = await t.call('contacts', {
        operation: 'delete',
        id: contact.id,
        revision: updatedContact.revision,
      });
      expect(deleted.isError).toBe(false);

      const bureau = await t.call('bureaus', {
        operation: 'create',
        input: { name: bureauName },
      });
      expect(bureau.isError).toBe(false);
      const bureauRow = JSON.parse(bureau.text) as { id: string; revision: number };
      const bureauList = await t.call('bureaus', { operation: 'list' });
      expect(JSON.parse(bureauList.text)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: bureauRow.id, name: bureauName })]),
      );
      const bureauDeleted = await t.call('bureaus', {
        operation: 'delete',
        id: bureauRow.id,
        revision: bureauRow.revision,
      });
      expect(bureauDeleted.isError).toBe(false);

      const cases = await t.call('cases', { operation: 'list' });
      expect(cases.isError).toBe(false);
      expect(Array.isArray(JSON.parse(cases.text))).toBe(true);
    } finally {
      await t.close();
    }
  });
});
