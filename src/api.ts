/**
 * SPEC §4.3 / §4.4 — REST istemcisi + hata eşleme.
 *
 * - Her istek `Authorization: Bearer <accessToken>` taşır (anonymous hariç).
 * - 401 → `POST /auth/refresh { refreshToken }` BİR KEZ denenir; başarılıysa
 *   token'lar güncellenir (persistTokens callback'i ile diske de yazılır) ve
 *   istek tekrarlanır. Refresh başarısızsa veya tekrar 401 gelirse
 *   `ApiError(401, 'SESSION_EXPIRED', ...)` fırlatılır.
 * - Sunucu hata gövdesi `{ statusCode, code, message }` → `ApiError`.
 * - Ağ hatası → `ApiError(0, 'NETWORK_ERROR', ...)`.
 * - `toToolError` kapı kodlarını anlaşılır Türkçe mesaja eşler; token/şifre
 *   asla çıktıya yazılmaz.
 */

import { ConnectionError, type ResolvedConnection } from './config.js';

export interface ApiErrorShape {
  statusCode: number;
  code: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** JSON gövde (`Content-Type: application/json`). */
  json?: unknown;
  /** Multipart gövde (FormData; Content-Type'ı fetch belirler). */
  form?: FormData;
  /** İyimser eşzamanlılık: `If-Match: <revision>` başlığı. */
  ifMatch?: number;
  /** Token/refresh atla (login, refresh uçları). */
  anonymous?: boolean;
}

export interface ApiClient {
  /** Güncel bağlantı (token tazelemeden sonra accessToken güncellenmiş olur). */
  readonly connection: ResolvedConnection;
  request<T>(path: string, options?: ApiRequestOptions): Promise<T>;
}

export interface ApiClientDeps {
  fetch?: typeof fetch;
  /** Token tazelemesi sonrası kalıcılık (config/connection dosyasına geri yazım). */
  persistTokens?: (tokens: { accessToken: string; refreshToken: string }) => Promise<void> | void;
}

export interface ToolErrorResult {
  [key: string]: unknown;
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: Record<string, unknown>;
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let payload: Partial<ApiErrorShape> = {};
  try {
    payload = (await response.json()) as Partial<ApiErrorShape>;
  } catch {
    // JSON olmayan gövde (proxy/gateway)
  }
  return new ApiError(
    typeof payload.statusCode === 'number' ? payload.statusCode : response.status,
    payload.code ?? 'UNEXPECTED_ERROR',
    payload.message ?? `İstek başarısız (HTTP ${response.status})`,
  );
}

/**
 * API istemcisini oluşturur. Sözleşme (testlerle sabit):
 * - `path` `/` ile başlar; istek `apiUrl + path`'e gider.
 * - JSON gövde varsa `content-type: application/json` ve `JSON.stringify(json)`.
 * - `form` varsa gövde FormData'dır, content-type ELLE set edilmez.
 * - `ifMatch` varsa `if-match: <n>` başlığı eklenir.
 * - 401 (anonymous değilse) → refresh bir kez: `POST {apiUrl}/auth/refresh`
 *   gövde `{ refreshToken }`; yanıt `{ tokens: { accessToken, refreshToken? } }`.
 *   Yeni accessToken ile orijinal istek tekrarlanır; `persistTokens` çağrılır
 *   (`refreshToken` yanıtta yoksa eski değer korunur). refreshToken yoksa veya
 *   refresh yanıtı ok değilse `ApiError(401, 'SESSION_EXPIRED', ...)`.
 *   Tekrar 401 gelirse de aynı SESSION_EXPIRED hatası (döngü yok).
 * - 204 / boş gövde → `undefined as T`; aksi halde JSON parse.
 * - Hata gövdesi `{ statusCode, code, message }` → `ApiError(status, code ?? 'UNEXPECTED_ERROR',
 *   message ?? 'İstek başarısız (HTTP <status>)')`.
 */
export function createApiClient(
  connection: ResolvedConnection,
  deps: ApiClientDeps = {},
): ApiClient {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const persistTokens = deps.persistTokens;
  const base = connection.apiUrl.replace(/\/+$/, '');
  let current: ResolvedConnection = { ...connection };

  async function refresh(): Promise<boolean> {
    if (!current.refreshToken) return false;
    let response: Response;
    try {
      response = await fetchImpl(`${base}/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
    } catch {
      return false;
    }
    if (!response.ok) return false;
    let payload: { tokens?: { accessToken?: string; refreshToken?: string } };
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      return false;
    }
    const accessToken = payload.tokens?.accessToken;
    if (!accessToken) return false;
    const refreshToken = payload.tokens?.refreshToken ?? current.refreshToken;
    current = { ...current, accessToken, refreshToken };
    try {
      await persistTokens?.({ accessToken, refreshToken });
    } catch {
      // kalıcılık hatası akışı bozmaz
    }
    return true;
  }

  async function send<T>(path: string, options: ApiRequestOptions, retried: boolean): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.form) {
      // FormData: content-type'ı fetch (boundary ile) belirler
    } else if (options.json !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (!options.anonymous && current.accessToken) {
      headers.authorization = `Bearer ${current.accessToken}`;
    }
    if (options.ifMatch !== undefined) headers['if-match'] = String(options.ifMatch);

    const body =
      options.form ?? (options.json !== undefined ? JSON.stringify(options.json) : undefined);

    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body,
      });
    } catch (error) {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        error instanceof Error ? error.message : 'Sunucuya ulaşılamadı',
      );
    }

    if (response.status === 401 && !options.anonymous && !retried) {
      const renewed = await refresh();
      if (renewed) return send<T>(path, options, true);
      throw new ApiError(401, 'SESSION_EXPIRED', 'Oturum süresi doldu.');
    }
    if (response.status === 401 && !options.anonymous && retried) {
      throw new ApiError(401, 'SESSION_EXPIRED', 'Oturum süresi doldu.');
    }

    if (!response.ok) throw await parseErrorResponse(response);
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    get connection() {
      return current;
    },
    request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
      return send<T>(path, options, false);
    },
  };
}

function redactTokens(text: string): string {
  return text.replace(/Bearer\s+\S+/gi, 'Bearer ***');
}

/**
 * Hata → MCP tool sonucu (`isError: true`). Metin eşlemesi (SPEC §4.3):
 * - SUBSCRIPTION_REQUIRED / MEMBERSHIP_REQUIRED / PREMIUM_REQUIRED →
 *   "Bu işlem aktif bir paket gerektirir. Saru Portal → üyelik sayfasından paket
 *   alabilirsiniz."
 * - INSUFFICIENT_COINS → "Bu işlem için yeterli coin yok. Saru Portal → üyelik
 *   sayfasından coin alabilirsiniz."
 * - CONFLICT → "Kayıt başka bir yerde değiştirildi (revision uyuşmazlığı). Güncel
 *   kaydı çekip tekrar deneyin."
 * - NOT_FOUND → sunucu mesajı (boşsa "Kayıt bulunamadı.")
 * - VALIDATION_ERROR → sunucu mesajı
 * - NETWORK_ERROR → "Saru API'ye ulaşılamadı — Saru Desktop açık mı / API adresi
 *   doğru mu?"
 * - SESSION_EXPIRED → "Oturum süresi doldu. Cloud için `saru-mediator-mcp setup`,
 *   desktop için Saru Desktop'ı yeniden açıp tekrar deneyin."
 * - ConnectionError → kendi mesajı (zaten yönlendirici)
 * - Diğer → `error.message` / "Beklenmeyen bir hata oluştu."
 * structuredContent: `{ statusCode, code }` (ApiError dışı: statusCode 0,
 * code: ConnectionError ise kendi kodu, değilse 'ERROR').
 * Metindeki `Bearer <token>` desenleri maskelenir (token asla çıktıya yazılmaz).
 */
export function toToolError(error: unknown): ToolErrorResult {
  let statusCode = 0;
  let code = 'ERROR';
  let text: string;

  if (error instanceof ApiError) {
    statusCode = error.statusCode;
    code = error.code;
    switch (error.code) {
      case 'SUBSCRIPTION_REQUIRED':
      case 'MEMBERSHIP_REQUIRED':
      case 'PREMIUM_REQUIRED':
        text =
          'Bu işlem aktif bir paket gerektirir. Saru Portal → üyelik sayfasından paket alabilirsiniz.';
        break;
      case 'INSUFFICIENT_COINS':
        text =
          'Bu işlem için yeterli coin yok. Saru Portal → üyelik sayfasından coin alabilirsiniz.';
        break;
      case 'CONFLICT':
        text =
          'Kayıt başka bir yerde değiştirildi (revision uyuşmazlığı). Güncel kaydı çekip tekrar deneyin.';
        break;
      case 'NOT_FOUND':
        text = error.message.trim() || 'Kayıt bulunamadı.';
        break;
      case 'VALIDATION_ERROR':
        text = error.message.trim() || 'Doğrulama hatası.';
        break;
      case 'NETWORK_ERROR':
        text = "Saru API'ye ulaşılamadı — Saru Desktop açık mı / API adresi doğru mu?";
        break;
      case 'SESSION_EXPIRED':
        text =
          "Oturum süresi doldu. Cloud için `saru-mediator-mcp setup`, desktop için Saru Desktop'ı yeniden açıp tekrar deneyin.";
        break;
      default:
        text = error.message.trim() || `İstek başarısız (HTTP ${error.statusCode})`;
    }
  } else if (error instanceof ConnectionError) {
    code = error.code;
    text = error.message;
  } else if (error instanceof Error) {
    text = error.message || 'Beklenmeyen bir hata oluştu.';
  } else {
    text = 'Beklenmeyen bir hata oluştu.';
  }

  return {
    isError: true,
    content: [{ type: 'text', text: redactTokens(text) }],
    structuredContent: { statusCode, code },
  };
}
