# Sadeleştirme Kaydı (SIMPLIFICATIONS)

Bu dosya `docs/MCP-SPEC.md` §7.6 gereği **uç → araç eşlemesini**, bilinçli
sadeleştirmeleri, kompozitleri ve dışlamaları satır satır izler. Her PR araç
ekler/taşırsa bu dosyayı günceller. Faz 2 kapısı `tools/mcp-parity-audit.mjs`
(monorepo) bu tabloyu `apps/web-portal/src/shared/api/portal.api.ts` ile
karşılaştırır.

Sadeleştirme türleri: `birebir` · `birleşik araç` (varlık + `operation`) ·
`kompozit` (birden çok uç tek araç) · `dışlama` · `yeniden adlandırma`.

## Faz 1 — eşlenen uçlar

| Uç grubu (portal.api) | Erişim (araç / işlem) | Sadeleştirme | Gerekçe | Tarih |
|---|---|---|---|---|
| `casesApi.list` | `cases` / `operation: list` | birleşik araç | Varlık başına tek araç + `operation` — ajan tool sayısını düşük tutar | 2026-12-18 |
| `casesApi.get` | `cases` / `get` | birleşik araç | — | 2026-12-18 |
| `casesApi.create` | `cases` / `create` (`input`) | birleşik araç | — | 2026-12-18 |
| `casesApi.update` | `cases` / `update` (`id`, `input`, ops. `revision`) | birleşik araç | `revision` → `If-Match`; 409 CONFLICT anlaşılır mesaja eşlenir | 2026-12-18 |
| `casesApi.remove` | `cases` / `delete` (`id`, ops. `revision`) | birleşik araç | `revision` → `If-Match` | 2026-12-18 |
| `contactsApi` (list/create/update/remove) | `contacts` / `list|create|update|delete` | birleşik araç | — | 2026-12-18 |
| `catalogsApi.bureaus` | `bureaus` / `list|create|update|delete` | birleşik araç | — | 2026-12-18 |
| `catalogsApi.casetypes` | `casetypes` / `list|create|update|delete` | birleşik araç | — | 2026-12-18 |
| `catalogsApi.caseResults` | `case_results` / `list|create|update|delete` | birleşik araç + yeniden adlandırma | Uç `/case-results`; araç adı snake_case | 2026-12-18 |
| `documentsApi.list` / `listByCase` | `documents` / `list` (ops. `caseId`) | birleşik araç | `caseId` verilirse `/documents/case/:id`, yoksa `/documents` | 2026-12-18 |
| `documentsApi.content` | `documents` / `get` (yalnız metadata) ve `content` (`document` + base64 `content`) | birleşik araç | Aynı uç iki amaçla; `get` blob'u ayıklar, `content` base64'ü döner | 2026-12-18 |
| `documentsApi.remove` | `documents` / `delete` | birleşik araç | — | 2026-12-18 |
| `documentsApi.upload` | `documents_upload` (`caseId`, `documentType`, `fileName`, `mimeType?`, base64 `content`) | yeniden adlandırma + dosya kodu | Base64 → multipart (`file` + `case_id` + `documentType`); geçersiz base64 HTTP'siz reddedilir | 2026-12-18 |
| `documentsApi.generate` | `documents_generate` (`caseId`, `templateType`, `options?`, `formats?`) | yeniden adlandırma | Portal gövde şekliyle birebir (`options`/`formats` yalnız doluysa) | 2026-12-18 |
| `documentsApi.preview` | `documents_preview` | yeniden adlandırma | — | 2026-12-18 |
| `lawyerProfileApi.get` / `upsert` | `profile` / `get|upsert` | birleşik araç | — | 2026-12-18 |
| `aiApi.extractDeterministic` | `extract_deterministic` (multipart: `file` + `schemaId` [+ `caseId`]) | yeniden adlandırma | Deterministik (model çağırmaz) — dışlama değil | 2026-12-18 |
| `aiApi.schemas` | `extraction_schemas` | yeniden adlandırma | Deterministik çıkarımın şema kataloğu (AI model çağrısı değil); `extract_deterministic` ve kompozit için `schemaId` kaynağı | 2026-12-18 |
| (kompozit) `extractDeterministic` + katalog/kişi find-or-create (`GET/POST /bureaus`, `/casetypes`, `/case-results`, `/contacts`) + `cases.create` + `documents.upload` | `case_create_from_document` (`schemaId`, `fileName`, `content`, `typeName`, ops. `bureauName`/`resultName`/`subject`/`description`/`fileNo`/`applicationNo`/`mimeType`) | kompozit | Ajanın 4-5 adımlık akışı tek çağrıda kurması; `duplicateCase` varsa satır yazılmaz | 2026-12-18 |

## Bilinçli dışlamalar

| Dışlanan uçlar | Gerekçe | Tarih |
|---|---|---|
| `aiApi.extract` (AI model çıkarımı), `extractStatus`, `queueStats`, `cancelExtract`, `extractionRecords`, `extractionRecord`, `deleteExtractionRecord` + chatbot/semantik arama uçları | AI model çağrıları — ajanın kendisi zaten bir dil modeli (MCP-SPEC §2/§7.5). Deterministik çıkarım dahildir. | 2026-12-18 |
| `auth` uçları: signin, signup, send/verify e-posta-SMS, refresh, me | Araç değil: giriş `saru-mediator-mcp setup` CLI komutuyla; hesap açma/doğrulama insan etkileşimi gerektirir → portal/signup | 2026-12-18 |

## Faz 2 — planlı (henüz eşlenmedi)

`portal.api.ts` yüzeyinin kalanı bu fazda araçlara bağlanır ve bu tabloya
eklenir: dava Excel aktarımı + ücret önerisi uçları, `documentsApi` kalan
eylemleri (convert/render/updateContent/expenseSlip/shareEmail),
`subscriptionApi`/`packagesApi`/`coinsApi`/`coinBundlesApi`/`accountApi`,
sync uçları (`sync.ts` + shared-types push/pull/preflight), `tariffsApi`,
`interestApi`, `receiptApi`, `templateBodiesApi`, `editorApi`, `exportsApi`,
admin uçları (`usersApi`, `campaignsApi`, `statsApi`, `landingSiteApi`,
`landingProductsApi`, `packagesApi` yönetim, `coinBundlesApi` yönetim).
Kapsam paritesi `tools/mcp-parity-audit.mjs` ile denetlenir.
