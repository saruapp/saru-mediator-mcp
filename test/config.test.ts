import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONNECTION_VERSION,
  ConnectionError,
  defaultConfigFile,
  defaultConnectionFile,
  readConnectionFile,
  resolveConnection,
  saveTokens,
} from '../src/config.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'saru-mcp-config-'));
  tempDirs.push(dir);
  return dir;
}

function writeJson(file: string, value: unknown): string {
  writeFileSync(file, JSON.stringify(value, null, 2));
  return file;
}

const CONNECTION = {
  version: CONNECTION_VERSION,
  mode: 'local',
  apiUrl: 'http://127.0.0.1:45123',
  accessToken: 'local-access',
  refreshToken: 'local-refresh',
};

const CLOUD = {
  apiUrl: 'https://api.saruapp.tech',
  accessToken: 'cloud-access',
  refreshToken: 'cloud-refresh',
  email: 'user@example.com',
};

describe('defaultConnectionFile / defaultConfigFile (MCP-SPEC §5/§6)', () => {
  it('platformlara göre connection.json yolları', () => {
    expect(defaultConnectionFile({ platform: 'linux', home: '/home/ali', env: {} })).toBe(
      '/home/ali/.config/Saru/connection.json',
    );
    expect(defaultConnectionFile({ platform: 'darwin', home: '/Users/ali', env: {} })).toBe(
      '/Users/ali/Library/Application Support/Saru/connection.json',
    );
    expect(
      defaultConnectionFile({
        platform: 'win32',
        home: 'C:\\Users\\ali',
        env: { APPDATA: 'C:\\Users\\ali\\AppData\\Roaming' },
      }),
    ).toBe('C:\\Users\\ali\\AppData\\Roaming\\Saru\\connection.json');
  });

  it('platformlara göre config.json yolları', () => {
    expect(defaultConfigFile({ platform: 'linux', home: '/home/ali', env: {} })).toBe(
      '/home/ali/.config/saru-mediator-mcp/config.json',
    );
    expect(defaultConfigFile({ platform: 'darwin', home: '/Users/ali', env: {} })).toBe(
      '/Users/ali/Library/Application Support/saru-mediator-mcp/config.json',
    );
    expect(
      defaultConfigFile({
        platform: 'win32',
        home: 'C:\\Users\\ali',
        env: { APPDATA: 'C:\\Users\\ali\\AppData\\Roaming' },
      }),
    ).toBe('C:\\Users\\ali\\AppData\\Roaming\\saru-mediator-mcp\\config.json');
  });
});

describe('resolveConnection — öncelik ve hata mesajları (MCP-SPEC §4.2)', () => {
  it('--desktop: connection.json okunur, persistPath dosya yoludur', async () => {
    const file = writeJson(join(tempDir(), 'connection.json'), CONNECTION);
    const resolved = await resolveConnection({ desktop: true, connectionFile: file });
    expect(resolved).toEqual({
      mode: 'desktop',
      apiUrl: 'http://127.0.0.1:45123',
      accessToken: 'local-access',
      refreshToken: 'local-refresh',
      persistPath: file,
    });
  });

  it('--desktop: dosya yoksa yönlendirici NO_CONNECTION; fallback yok', async () => {
    const missing = join(tempDir(), 'yok.json');
    const env = { SARU_API_URL: 'http://env.test', SARU_TOKEN: 'env-token' };
    try {
      await resolveConnection({ desktop: true, connectionFile: missing, env });
      throw new Error('beklenen hata yok');
    } catch (error) {
      expect(error).toBeInstanceOf(ConnectionError);
      const connectionError = error as ConnectionError;
      expect(connectionError.code).toBe('NO_CONNECTION');
      expect(connectionError.message).toContain('Saru Desktop');
    }
  });

  it('bozuk/eksik connection.json → INVALID_CONNECTION', async () => {
    const dir = tempDir();
    const broken = join(dir, 'broken.json');
    writeFileSync(broken, '{ nope');
    await expect(
      resolveConnection({ desktop: true, connectionFile: broken }),
    ).rejects.toMatchObject({ name: 'ConnectionError', code: 'INVALID_CONNECTION' });

    const wrongVersion = writeJson(join(dir, 'v2.json'), { ...CONNECTION, version: 2 });
    await expect(
      resolveConnection({ desktop: true, connectionFile: wrongVersion }),
    ).rejects.toMatchObject({ code: 'INVALID_CONNECTION' });

    const missingToken = writeJson(join(dir, 'notoken.json'), {
      ...CONNECTION,
      accessToken: '',
    });
    await expect(
      resolveConnection({ desktop: true, connectionFile: missingToken }),
    ).rejects.toMatchObject({ code: 'INVALID_CONNECTION' });
  });

  it('env: SARU_API_URL + SARU_TOKEN → mode env, refresh/persist yok; trailing slash kırpılır', async () => {
    const resolved = await resolveConnection({
      env: { SARU_API_URL: 'http://env.test/', SARU_TOKEN: 'env-token' },
    });
    expect(resolved).toEqual({
      mode: 'env',
      apiUrl: 'http://env.test',
      accessToken: 'env-token',
      refreshToken: null,
      persistPath: null,
    });
  });

  it('env: eksik olan → ENV_INCOMPLETE (iki değişken adı mesajda)', async () => {
    await expect(
      resolveConnection({ env: { SARU_API_URL: 'http://env.test' } }),
    ).rejects.toMatchObject({ code: 'ENV_INCOMPLETE' });
    try {
      await resolveConnection({ env: { SARU_TOKEN: 'only-token' } });
      throw new Error('beklenen hata yok');
    } catch (error) {
      expect((error as ConnectionError).message).toContain('SARU_API_URL');
      expect((error as ConnectionError).message).toContain('SARU_TOKEN');
    }
  });

  it('cloud config: mode cloud, persistPath config dosyası', async () => {
    const file = writeJson(join(tempDir(), 'config.json'), CLOUD);
    const resolved = await resolveConnection({ env: {}, configFile: file });
    expect(resolved).toEqual({
      mode: 'cloud',
      apiUrl: 'https://api.saruapp.tech',
      accessToken: 'cloud-access',
      refreshToken: 'cloud-refresh',
      persistPath: file,
    });
  });

  it('hiçbiri yoksa NO_CONNECTION; mesaj hem --desktop hem setup yönlendirir', async () => {
    try {
      await resolveConnection({ env: {}, configFile: join(tempDir(), 'yok.json') });
      throw new Error('beklenen hata yok');
    } catch (error) {
      expect(error).toBeInstanceOf(ConnectionError);
      expect((error as ConnectionError).code).toBe('NO_CONNECTION');
      expect((error as ConnectionError).message).toContain('--desktop');
      expect((error as ConnectionError).message).toContain('setup');
    }
  });

  it('öncelik: desktop > env > cloud config', async () => {
    const dir = tempDir();
    const connectionFile = writeJson(join(dir, 'connection.json'), CONNECTION);
    const configFile = writeJson(join(dir, 'config.json'), CLOUD);
    const env = { SARU_API_URL: 'http://env.test', SARU_TOKEN: 'env-token' };

    expect(
      (await resolveConnection({ desktop: true, connectionFile, configFile, env })).mode,
    ).toBe('desktop');
    expect((await resolveConnection({ connectionFile, configFile, env })).mode).toBe('env');
    expect((await resolveConnection({ env: {}, configFile })).mode).toBe('cloud');
  });

  it('readConnectionFile ham dosyayı doğrular', async () => {
    const file = writeJson(join(tempDir(), 'connection.json'), CONNECTION);
    expect(await readConnectionFile(file)).toEqual(CONNECTION);
  });
});

describe('saveTokens (MCP-SPEC §4.4)', () => {
  it('connection.json: token’lar güncellenir, diğer alanlar korunur, izin 0600', async () => {
    const file = writeJson(join(tempDir(), 'connection.json'), CONNECTION);
    const connection = await resolveConnection({ desktop: true, connectionFile: file });
    await saveTokens(connection, { accessToken: 'new-access', refreshToken: 'new-refresh' });

    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved).toEqual({
      ...CONNECTION,
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
    });
    // Windows NTFS POSIX 0600 mod bitlerini raporlamaz (MCP-SPEC §4.4).
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it('cloud config: apiUrl/email korunur; refreshToken verilmezse eskisi kalır', async () => {
    const file = writeJson(join(tempDir(), 'config.json'), CLOUD);
    const connection = await resolveConnection({ env: {}, configFile: file });
    await saveTokens(connection, { accessToken: 'new-access' });

    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved).toEqual({ ...CLOUD, accessToken: 'new-access' });
  });

  it('env modunda persistPath null → dosya yazılmaz (no-op)', async () => {
    const connection = await resolveConnection({
      env: { SARU_API_URL: 'http://env.test', SARU_TOKEN: 't' },
    });
    await expect(saveTokens(connection, { accessToken: 'yeni' })).resolves.toBeUndefined();
  });
});
