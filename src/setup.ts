/**
 * SPEC §6 — Cloud girişi (`saru-mediator-mcp setup`).
 *
 * `setupCloud`: `POST {apiUrl}/auth/signin` `{ emailOrUsername, password }` →
 * yanıt `{ user: { email? }, tokens: { accessToken, refreshToken } }` →
 * `configFile`'a `{ apiUrl, accessToken, refreshToken, email }` 0600 izinle
 * yazılır (dizin yoksa oluşturulur). Başarısız yanıt `ApiError` fırlatır,
 * dosya yazılmaz. Şifre saklanmaz.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ApiError, type ApiErrorShape } from './api.js';
import { DEFAULT_CLOUD_API_URL, type CloudConfigFile } from './config.js';

export interface SetupCommandInput {
  /** Varsayılan: DEFAULT_CLOUD_API_URL. */
  apiUrl?: string;
  emailOrUsername: string;
  password: string;
  configFile: string;
  fetch?: typeof fetch;
}

export async function setupCloud(input: SetupCommandInput): Promise<CloudConfigFile> {
  const fetchImpl = input.fetch ?? globalThis.fetch;
  const apiUrl = (input.apiUrl ?? DEFAULT_CLOUD_API_URL).replace(/\/+$/, '');

  let response: Response;
  try {
    response = await fetchImpl(`${apiUrl}/auth/signin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        emailOrUsername: input.emailOrUsername,
        password: input.password,
      }),
    });
  } catch (error) {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      error instanceof Error ? error.message : 'Sunucuya ulaşılamadı',
    );
  }

  if (!response.ok) {
    let payload: Partial<ApiErrorShape> = {};
    try {
      payload = (await response.json()) as Partial<ApiErrorShape>;
    } catch {
      // JSON olmayan hata gövdesi
    }
    throw new ApiError(
      typeof payload.statusCode === 'number' ? payload.statusCode : response.status,
      payload.code ?? 'UNEXPECTED_ERROR',
      payload.message ?? `Giriş başarısız (HTTP ${response.status})`,
    );
  }

  const payload = (await response.json()) as {
    user?: { email?: string };
    tokens?: { accessToken?: string; refreshToken?: string };
  };
  const accessToken = payload.tokens?.accessToken;
  const refreshToken = payload.tokens?.refreshToken;
  if (!accessToken || !refreshToken) {
    throw new ApiError(500, 'UNEXPECTED_ERROR', 'Giriş yanıtı beklenmedik biçimde.');
  }

  const config: CloudConfigFile = {
    apiUrl,
    accessToken,
    refreshToken,
    ...(payload.user?.email ? { email: payload.user.email } : {}),
  };

  await fs.mkdir(path.dirname(input.configFile), { recursive: true });
  await fs.writeFile(input.configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  await fs.chmod(input.configFile, 0o600).catch(() => undefined);
  return config;
}
