# saru-mediator-mcp

SARU: [saruapp.tech/open-source/saru-mediator-mcp](https://saruapp.tech/open-source/saru-mediator-mcp)

Saru Arabuluculuk için açık kaynak **MCP (Model Context Protocol)** sunucusu.
Kendi AI ajanınızdan (Claude Code/Desktop, Codex CLI, OpenCode, DeepSeek harness…) Saru
çalışma alanınıza araç erişimi: dava/kişi/katalog yönetimi, belge yükleme ve üretme,
deterministik belge çıkarımı.

- **Ücretsiz (lokal):** Saru Desktop açıkken yerel çalışma alanı — tüm araçlar sınırsız,
  sunucuya istek gitmez.
- **Ücretli (cloud hesabı):** aynı sunucu bulut API'ye konuşur; mevcut üyelik kapıları
  sunucuda aynen geçerlidir.
- AI model çağrıları (Saru AI sohbet/çıkarım) MCP araç listesinde **yer almaz** — ajanın
  kendisi zaten bir modeldir. Model çağırmayan deterministik çıkarım dahildir.
- Lisans: **MIT + NO CLAUDE (MITNC-1.0)**. Sözleşme/karar kaydı: monorepo `docs/MCP-SPEC.md` ve
  [`docs/SIMPLIFICATIONS.md`](./docs/SIMPLIFICATIONS.md).

## Kurulum (Windows / Linux)

Node/npm gerekmez. Güncel sürümü
[Releases](https://github.com/saruapp/saru-mediator-mcp/releases/latest)
sayfasından indirin.

### Linux — kurulum sihirbazı (`.deb` / `.AppImage`)

- **Ubuntu / Pardus ve Debian tabanlılar:** `saru-mcp-installer-*-linux-x64.deb` →
  `sudo apt install ./saru-mcp-installer-*.deb` ya da çift tıkla.
- **Diğer dağıtımlar:** `saru-mcp-installer-*-linux-x64.AppImage` →
  `chmod +x saru-mcp-installer-*.AppImage` ve çalıştır.

Sihirbaz kurulu AI ajanlarını (Claude Code/Desktop, Codex CLI, OpenCode) algılar;
seçtiğiniz ajanlara yerleşik sürümü yazar, mevcut `npx` kaydını onayınızla yerleşik
sürüme geçirir; yerel (Saru Desktop) / bulut modunu seçebilirsiniz.

### Windows — tek dosya binary (elle kayıt)

- `saru-mediator-mcp-windows-x64.zip` → çıkarın (ör. `%LOCALAPPDATA%\Saru\`); ajan
  kaydında `command` alanına **Saru MCP binary'sinin (exe'nin) tam yolunu**, `args`
  alanına `["--desktop"]` yazın (cloud için `args = []`). İlk çalıştırmada SmartScreen
  uyarısı çıkabilir → "Daha fazla bilgi → Yine de çalıştır". (Görsel kurulum sihirbazı
  ve Microsoft Store paketi yolda.)

### Tek dosya binary (Linux, elle kayıt — yedek yol)

Installer yerine binary'yi elle kullanmak isterseniz:

- `saru-mediator-mcp-linux-x64.tar.gz` → `~/.local/bin/` altına çıkarın ve
  `chmod +x ~/.local/bin/saru-mediator-mcp-linux-x64` yapın.
- Ajan kaydındaki `command` alanına **ajanın/CLI'nin değil, bu MCP binary'sinin tam
  yolunu** yazın. Örnek — Codex (`~/.codex/config.toml`):

  ```toml
  [mcp_servers.saru]
  command = "/home/<kullanici>/.local/bin/saru-mediator-mcp-linux-x64"
  args = ["--desktop"]   # bulut hesabı için: args = []
  ```

  Tam yol, `~/.local/bin` PATH'te olmadığında da çalışır. Görsel kurulum sihirbazı
  (`.deb` / `.AppImage`) binary'yi `~/.local/bin/saru-mediator-mcp` altına kopyalar ve
  bu yolu ajan config'ine sizin adınıza yazar — elle kurulumda bu adım gerekmez.
- Bütünlük: `SHA256SUMS.txt`.
- macOS: `npx -y saru-mediator-mcp --desktop`.

## Hızlı başlangıç — Desktop (ücretsiz)

1. Saru Desktop uygulamasını açın (yerel backend'i başlatır ve bağlantı dosyasını yazar).
2. AI ajanınıza aşağıdaki platform snippet'lerinden birini kaydedin.
3. Ajanınıza "dosyaları listele" veya "bu belgeyi Saru'ya kaydet" deyin.

Token/port ayarı yoktur: `--desktop` bağlantı dosyasını (`connection.json`) okur —
Linux `~/.config/Saru/connection.json`, macOS `~/Library/Application Support/Saru/connection.json`,
Windows `%APPDATA%\Saru\connection.json`.

## Hızlı başlangıç — Cloud (hesaplı kullanım)

```bash
npx -y saru-mediator-mcp setup
```

E-posta/kullanıcı adı + şifre girer, giriş yapar ve `~/.config/saru-mediator-mcp/config.json`
içine **refresh token** yazar (şifre saklanmaz). Sonra ajan kaydında `--desktop` vermeyin.

```bash
npx -y saru-mediator-mcp status   # aktif mod, kullanıcı, paket
npx -y saru-mediator-mcp logout   # cloud yapılandırmasını sil
```

## Platform kayıt örnekleri

### Claude Code

```bash
claude mcp add saru -- npx -y saru-mediator-mcp --desktop
```

Cloud hesabı için sondaki `--desktop` argümanını kaldırın.

### Claude Desktop

`claude_desktop_config.json` içindeki `mcpServers` bloğuna ekleyin:

```json
{
  "mcpServers": {
    "saru": {
      "command": "npx",
      "args": ["-y", "saru-mediator-mcp", "--desktop"]
    }
  }
}
```

### Codex CLI

```bash
codex mcp add saru -- npx -y saru-mediator-mcp --desktop
```

veya `~/.codex/config.toml`:

```toml
[mcp_servers.saru]
command = "npx"
args = ["-y", "saru-mediator-mcp", "--desktop"]
```

### OpenCode

`opencode.json` (veya `~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "saru": {
      "type": "local",
      "command": ["npx", "-y", "saru-mediator-mcp", "--desktop"],
      "enabled": true
    }
  }
}
```

### DeepSeek harness (ve diğer stdio MCP istemcileri)

İstemcinin MCP ayarlarında stdio sunucusu olarak tanımlayın:

- komut: `npx`
- argümanlar: `-y saru-mediator-mcp --desktop` (cloud için `--desktop` yok)

Kesin dosya/komut adı istemcinin sürümüne göre değişebilir; güncel kayıt yöntemi için
istemcinizin MCP dokümanına bakın.

## Araçlar (Faz 1)

| Araç                                     | Açıklama                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `cases`                                  | `list` · `get` · `create` · `update` · `delete` (ops. `revision` → `If-Match`)                 |
| `contacts`                               | `list` · `create` · `update` · `delete`                                                        |
| `bureaus` · `casetypes` · `case_results` | `list` · `create` · `update` · `delete`                                                        |
| `documents`                              | `list` (ops. `caseId`) · `get` (metadata) · `content` (base64) · `delete`                      |
| `profile`                                | `get` · `upsert`                                                                               |
| `documents_upload`                       | Dosyaya belge yükle (base64 içerik)                                                            |
| `documents_generate`                     | Şablondan belge üret (ops. PDF/DOCX eş kopya)                                                  |
| `documents_preview`                      | Belge önizleme HTML'i                                                                          |
| `extraction_schemas`                     | Deterministik çıkarım şemaları (`schemaId` kaynağı)                                            |
| `extract_deterministic`                  | Belgeden deterministik alan/parti çıkarımı (model çağırmaz)                                    |
| `case_create_from_document`              | **Kompozit:** belgeyi yükle → çıkar → katalog/kişi bul-veya-oluştur → dosya aç → belgeyi bağla |

Kalan tüm uçlar (abonelik, sync, tarife, Excel aktarımı, editör, admin, …) Faz 2'de araç
olarak eklenecektir; eşleme ve bilinçli dışlamalar `docs/SIMPLIFICATIONS.md`'de izlenir.
Kapı kodları (`MEMBERSHIP_REQUIRED`, `INSUFFICIENT_COINS`, …) anlaşılır Türkçe mesaja
eşlenir.

## Ortam değişkenleri (gelişmiş)

| Değişken                      | Anlam                                                     |
| ----------------------------- | --------------------------------------------------------- |
| `SARU_API_URL` + `SARU_TOKEN` | Doğrudan API adresi + token (ikisi birlikte; refresh yok) |
| `SARU_CONNECTION_FILE`        | `connection.json` yolu override'ı (`--desktop` modu)      |

Öncelik: `--desktop` (bağlantı dosyası) > env > cloud `config.json`.

## Güvenlik notları

- Token'lar diskte `0600` izinle tutulur; loglara ve araç çıktılarına yazılmaz.
- `setup` şifreyi saklamaz; yalnız refresh token saklanır.
- Yerel `connection.json` yalnız bu makinedeki Saru Desktop yerel backend'ini
  (`127.0.0.1`) işaret eder. Dosyayı paylaşmayın.

## Geliştirme

```bash
npm install
npm run lint        # tsc --noEmit
npm test            # Vitest (unit)
npm run build       # dist/ (tsc)
npm run test:stdio  # build + gerçek stdio MCP smoke

# Sürüm yayını (lint+test+build+stdio → CHANGELOG → commit+tag+push; CI npm'e basar)
npm run release patch -- --note "Düzeltme özeti"
```

Opsiyonel: `SARU_E2E_API_URL` + `SARU_E2E_TOKEN` verilirse integration testi çalışan bir
backend'e karşı CRUD round-trip yapar.

Bu depo, `saruapp/saru-nx` monorepo'sunda `packages/saru-mediator-mcp` altında submodule
olarak da kullanılır. Lisans MIT + NO CLAUDE (MITNC-1.0) — [`LICENSE`](./LICENSE).
