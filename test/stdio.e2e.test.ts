/**
 * MCP-SPEC §9 — stdio e2e smoke: derlenmiş CLI (`dist/cli.js --desktop`) gerçek
 * stdio transportu üzerinden `initialize` + `tools/list` döndürür. Backend
 * gerekmez (araç listesi çağrı yapmaz); `connection.json` geçici olarak yazılır.
 *
 * Koşum: `npm run test:stdio` (önce build).
 */
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, '..', 'dist', 'cli.js');
/** Bundle edilmiş tek-dosya binary ile smoke (Faz 1 dağıtımı): `SARU_STDIO_BIN` yolu. */
const binPath = process.env.SARU_STDIO_BIN;
const enabled = process.env.SARU_STDIO_E2E === '1' && existsSync(binPath ?? cliPath);

describe.skipIf(!enabled)('stdio e2e — CLI/binary (MCP-SPEC §9)', () => {
  it('initialize + tools/list gerçek stdio üzerinden çalışır', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'saru-mcp-stdio-'));
    const connectionFile = join(dir, 'connection.json');
    writeFileSync(
      connectionFile,
      JSON.stringify({
        version: 1,
        mode: 'local',
        apiUrl: 'http://127.0.0.1:1',
        accessToken: 'dummy-access',
        refreshToken: 'dummy-refresh',
      }),
    );

    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (typeof value === 'string') env[key] = value;
    }
    env.SARU_CONNECTION_FILE = connectionFile;

    const transport = new StdioClientTransport({
      command: binPath ?? process.execPath,
      args: binPath ? ['--desktop'] : [cliPath, '--desktop'],
      env,
    });
    const client = new Client({ name: 'saru-stdio-test', version: '1.0.0' });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      expect(listed.tools.length).toBeGreaterThanOrEqual(13);
      expect(listed.tools.map((tool) => tool.name)).toContain('cases');
      expect(listed.tools.map((tool) => tool.name)).toContain('case_create_from_document');
    } finally {
      await client.close();
    }
  });
});
