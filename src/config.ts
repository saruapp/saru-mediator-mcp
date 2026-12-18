/**
 * SPEC §4.2 / §5 / §6 — Bağlantı ve kimlik yapılandırması.
 *
 * Mod önceliği:
 * 1. `--desktop` → desktop'un yazdığı `connection.json` (`SARU_CONNECTION_FILE` env
 *    veya platform varsayılanı; Linux `~/.config/Saru/connection.json`,
 *    macOS `~/Library/Application Support/Saru/connection.json`,
 *    Windows `%APPDATA%/Saru/connection.json`).
 * 2. Env → `SARU_API_URL` + `SARU_TOKEN` (ikisi birlikte; refresh yok).
 * 3. Cloud → `setup` ile oluşan `config.json` (`~/.config/saru-mediator-mcp/config.json`
 *    ve macOS/Windows karşılıkları).
 *
 * Hata mesajları yönlendiricidir ("Saru Desktop'ı açın", "setup çalıştırın");
 * token'lar loglara/consoleye yazılmaz.
 */

import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export type ConnectionMode = 'desktop' | 'env' | 'cloud';

export interface ConnectionFile {
  version: number;
  mode: 'local';
  apiUrl: string;
  accessToken: string;
  refreshToken: string;
}

export interface CloudConfigFile {
  apiUrl: string;
  accessToken: string;
  refreshToken: string;
  email?: string;
}

export interface ResolvedConnection {
  mode: ConnectionMode;
  apiUrl: string;
  accessToken: string;
  refreshToken: string | null;
  /** Token tazelemede geri yazılacak dosya yolu; env modunda null. */
  persistPath: string | null;
}

export interface ConnectionPathOptions {
  platform?: NodeJS.Platform;
  home?: string;
  env?: Record<string, string | undefined>;
}

export interface ConnectionOptions extends ConnectionPathOptions {
  desktop?: boolean;
  connectionFile?: string;
  configFile?: string;
}

export const CONNECTION_VERSION = 1;
export const DEFAULT_CLOUD_API_URL = 'https://api.saruapp.tech';

export type ConnectionErrorCode = 'NO_CONNECTION' | 'INVALID_CONNECTION' | 'ENV_INCOMPLETE';

export class ConnectionError extends Error {
  constructor(
    readonly code: ConnectionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ConnectionError';
  }
}

function joinFor(platform: NodeJS.Platform): (...parts: string[]) => string {
  return platform === 'win32' ? path.win32.join : path.posix.join;
}

function dataDir(options: ConnectionPathOptions, dirName: string): string {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  const join = joinFor(platform);
  if (platform === 'win32') {
    const appData = env.APPDATA ?? join(home, 'AppData', 'Roaming');
    return join(appData, dirName);
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', dirName);
  }
  return join(home, '.config', dirName);
}

/**
 * Platforma göre desktop bağlantı dosyası yolu. `SARU_CONNECTION_FILE` env
 * override'ı `resolveConnection` içindedir; bu fonksiyon saf yolu hesaplar:
 * - win32: `<APPDATA|~/AppData/Roaming>/Saru/connection.json`
 * - darwin: `~/Library/Application Support/Saru/connection.json`
 * - diğer (linux): `~/.config/Saru/connection.json`
 */
export function defaultConnectionFile(options: ConnectionPathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  return joinFor(platform)(dataDir(options, 'Saru'), 'connection.json');
}

/**
 * Cloud config dosyası yolu (aynı platform düzeni, dizin `saru-mediator-mcp`):
 * - win32: `<APPDATA>/saru-mediator-mcp/config.json`
 * - darwin: `~/Library/Application Support/saru-mediator-mcp/config.json`
 * - diğer: `~/.config/saru-mediator-mcp/config.json`
 */
export function defaultConfigFile(options: ConnectionPathOptions = {}): string {
  const platform = options.platform ?? process.platform;
  return joinFor(platform)(dataDir(options, 'saru-mediator-mcp'), 'config.json');
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function invalidConnection(file: string): ConnectionError {
  return new ConnectionError(
    'INVALID_CONNECTION',
    `connection.json geçersiz (${file}). Saru Desktop'ı yeniden açıp tekrar deneyin.`,
  );
}

/**
 * `connection.json`'ı okur ve doğrular (`version === CONNECTION_VERSION`,
 * `mode === 'local'`, apiUrl/accessToken/refreshToken boş değil).
 * - Dosya yok → ConnectionError('NO_CONNECTION', ... "Saru Desktop'ı açın" ...)
 * - Bozuk JSON / eksik alan / yanlış version → ConnectionError('INVALID_CONNECTION')
 */
export async function readConnectionFile(file: string): Promise<ConnectionFile> {
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ConnectionError(
        'NO_CONNECTION',
        `Saru Desktop bağlantısı bulunamadı (${file}). Saru Desktop'ı açın ve tekrar deneyin.`,
      );
    }
    throw new ConnectionError(
      'NO_CONNECTION',
      `Saru Desktop bağlantısı okunamadı (${file}). Saru Desktop'ı açın ve tekrar deneyin.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalidConnection(file);
  }
  const record = parsed as Partial<ConnectionFile> | null;
  if (
    !record ||
    typeof record !== 'object' ||
    record.version !== CONNECTION_VERSION ||
    record.mode !== 'local' ||
    typeof record.apiUrl !== 'string' ||
    !record.apiUrl.trim() ||
    typeof record.accessToken !== 'string' ||
    !record.accessToken.trim() ||
    typeof record.refreshToken !== 'string' ||
    !record.refreshToken.trim()
  ) {
    throw invalidConnection(file);
  }
  return {
    version: record.version,
    mode: 'local',
    apiUrl: record.apiUrl,
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
  };
}

/**
 * Aktif bağlantıyı çözer (öncelik: `--desktop` > env > cloud config).
 *
 * - `desktop: true` → connectionFile (option ?? env `SARU_CONNECTION_FILE` ??
 *   platform varsayılanı); hata varsa fallback YOK, doğrudan fırlatılır.
 * - Env: `SARU_API_URL` veya `SARU_TOKEN`'dan biri/both set ise ikisi de
 *   zorunlu (eksik → ConnectionError('ENV_INCOMPLETE')); refreshToken null,
 *   persistPath null.
 * - Cloud: configFile (option ?? platform varsayılanı); dosya yok →
 *   ConnectionError('NO_CONNECTION', ... hem `--desktop` hem `setup`
 *   yönlendirmesi). mode 'cloud', persistPath = config dosyası yolu.
 * - `apiUrl` sonundaki `/` kırpılır.
 */
export async function resolveConnection(
  options: ConnectionOptions = {},
): Promise<ResolvedConnection> {
  const env = options.env ?? process.env;
  const pathOptions: ConnectionPathOptions = {
    platform: options.platform,
    home: options.home,
    env,
  };

  if (options.desktop) {
    const file =
      options.connectionFile ??
      env.SARU_CONNECTION_FILE ??
      defaultConnectionFile(pathOptions);
    const connection = await readConnectionFile(file);
    return {
      mode: 'desktop',
      apiUrl: trimSlash(connection.apiUrl),
      accessToken: connection.accessToken,
      refreshToken: connection.refreshToken,
      persistPath: file,
    };
  }

  const envApiUrl = env.SARU_API_URL?.trim();
  const envToken = env.SARU_TOKEN?.trim();
  if (envApiUrl || envToken) {
    if (!envApiUrl || !envToken) {
      throw new ConnectionError(
        'ENV_INCOMPLETE',
        'SARU_API_URL ve SARU_TOKEN birlikte ayarlanmalıdır.',
      );
    }
    return {
      mode: 'env',
      apiUrl: trimSlash(envApiUrl),
      accessToken: envToken,
      refreshToken: null,
      persistPath: null,
    };
  }

  const configFile = options.configFile ?? defaultConfigFile(pathOptions);
  let raw: string;
  try {
    raw = await fs.readFile(configFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ConnectionError(
        'NO_CONNECTION',
        "Bağlantı bulunamadı. Saru Desktop açıksa `saru-mediator-mcp --desktop` kullanın veya `saru-mediator-mcp setup` çalıştırın.",
      );
    }
    throw new ConnectionError(
      'NO_CONNECTION',
      `Cloud yapılandırması okunamadı (${configFile}). \`saru-mediator-mcp setup\` çalıştırın.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConnectionError(
      'INVALID_CONNECTION',
      `Cloud yapılandırması geçersiz (${configFile}). \`saru-mediator-mcp setup\` çalıştırın.`,
    );
  }
  const record = parsed as Partial<CloudConfigFile> | null;
  if (
    !record ||
    typeof record !== 'object' ||
    typeof record.apiUrl !== 'string' ||
    !record.apiUrl.trim() ||
    typeof record.accessToken !== 'string' ||
    !record.accessToken.trim() ||
    typeof record.refreshToken !== 'string' ||
    !record.refreshToken.trim()
  ) {
    throw new ConnectionError(
      'INVALID_CONNECTION',
      `Cloud yapılandırması geçersiz (${configFile}). \`saru-mediator-mcp setup\` çalıştırın.`,
    );
  }

  return {
    mode: 'cloud',
    apiUrl: trimSlash(record.apiUrl),
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
    persistPath: configFile,
  };
}

/**
 * Token tazelemesini kaynağa geri yazar (`persistPath === null` → no-op).
 * connection.json: `version/mode/apiUrl` korunur, token'lar güncellenir;
 * cloud config: `apiUrl/email` korunur. Dosya 0600 izinle yazılır.
 */
export async function saveTokens(
  connection: ResolvedConnection,
  tokens: { accessToken: string; refreshToken?: string | null },
): Promise<void> {
  if (!connection.persistPath) return;
  const file = connection.persistPath;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
  } catch {
    parsed = { ...connection };
    delete (parsed as Record<string, unknown>).persistPath;
  }
  parsed.accessToken = tokens.accessToken;
  if (tokens.refreshToken !== undefined && tokens.refreshToken !== null) {
    parsed.refreshToken = tokens.refreshToken;
  }
  await fs.writeFile(file, JSON.stringify(parsed, null, 2), { mode: 0o600 });
  await fs.chmod(file, 0o600).catch(() => undefined);
}
