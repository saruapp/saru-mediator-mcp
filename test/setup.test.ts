import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { setupCloud } from '../src/setup.js';

function fakeFetch(handler: (url: string, init?: RequestInit) => Response): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return handler(url, init);
  }) as typeof fetch;
}

describe('setupCloud — cloud girişi (MCP-SPEC §6)', () => {
  it('signin yapar, config dosyasını 0600 yazar (dizin yoksa oluşturur)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'saru-mcp-setup-'));
    const configFile = join(dir, 'nested', 'config.json');
    const seen: Array<{ url: string; body: unknown }> = [];

    const fetchImpl = fakeFetch((url, init) => {
      seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(
        JSON.stringify({
          user: { email: 'ali@example.com' },
          tokens: { accessToken: 'at-1', refreshToken: 'rt-1' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const config = await setupCloud({
      emailOrUsername: 'ali@example.com',
      password: 'password123',
      configFile,
      fetch: fetchImpl,
    });

    expect(seen).toEqual([
      {
        url: 'https://api.saruapp.tech/auth/signin',
        body: { emailOrUsername: 'ali@example.com', password: 'password123' },
      },
    ]);
    expect(config).toEqual({
      apiUrl: 'https://api.saruapp.tech',
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      email: 'ali@example.com',
    });
    expect(JSON.parse(readFileSync(configFile, 'utf8'))).toEqual(config);
    // Windows NTFS POSIX 0600 mod bitlerini raporlamaz (MCP-SPEC §4.4).
    if (process.platform !== 'win32') {
      expect(statSync(configFile).mode & 0o777).toBe(0o600);
    }
  });

  it('--api-url override edilirse istek oraya gider', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'saru-mcp-setup-'));
    const urls: string[] = [];
    const fetchImpl = fakeFetch((url) => {
      urls.push(url);
      return new Response(
        JSON.stringify({
          user: { email: 'a@b.c' },
          tokens: { accessToken: 'at', refreshToken: 'rt' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    await setupCloud({
      apiUrl: 'http://localhost:2517/',
      emailOrUsername: 'kullanici',
      password: 'password123',
      configFile: join(dir, 'config.json'),
      fetch: fetchImpl,
    });
    expect(urls).toEqual(['http://localhost:2517/auth/signin']);
  });

  it('giriş başarısızsa ApiError fırlatır ve dosya yazmaz', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'saru-mcp-setup-'));
    const configFile = join(dir, 'config.json');
    const fetchImpl = fakeFetch(
      () =>
        new Response(
          JSON.stringify({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Hatalı giriş' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
    );

    await expect(
      setupCloud({
        emailOrUsername: 'ali@example.com',
        password: 'yanlis',
        configFile,
        fetch: fetchImpl,
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
    expect(existsSync(configFile)).toBe(false);
  });
});
