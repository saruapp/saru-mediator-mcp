#!/usr/bin/env node
/**
 * SPEC §4.2 / §6 — CLI giriş noktası.
 *
 * `saru-mediator-mcp [--desktop]` → MCP sunucusunu stdio'da çalıştırır
 * (`--desktop` bağlantı dosyasını kullandırır).
 * Alt komutlar (MCP oturumu dışında, stdout serbest):
 * - `setup [--api-url <url>]` → e-posta/kullanıcı adı + şifre (gizli TTY girdisi)
 *   ile cloud girişi; config dosyası yazılır.
 * - `status` → aktif mod + kullanıcı + tier (token gerekirse tazelenir).
 * - `logout` → cloud config dosyasını siler.
 * - `--help` → kullanım metni.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import readline from 'node:readline/promises';
import { createApiClient } from './api.js';
import {
  DEFAULT_CLOUD_API_URL,
  defaultConfigFile,
  resolveConnection,
  saveTokens,
} from './config.js';
import { runStdioServer } from './server.js';
import { setupCloud } from './setup.js';

const HELP = `Saru Mediator MCP — Saru Arabuluculuk için MCP sunucusu

Kullanım:
  saru-mediator-mcp --desktop          Saru Desktop açıkken yerel çalışma alanına bağlan
  saru-mediator-mcp setup [--api-url]  Cloud hesabıyla giriş yap (refresh token saklanır)
  saru-mediator-mcp status             Aktif bağlantı, kullanıcı ve paket bilgisi
  saru-mediator-mcp logout             Cloud yapılandırmasını sil
  saru-mediator-mcp --help             Bu yardımı göster

Ortam değişkenleri:
  SARU_API_URL / SARU_TOKEN            (gelişmiş) doğrudan API adresi + token
  SARU_CONNECTION_FILE                 connection.json yolu (varsayılan platform yolu)

MCP istemcisine kayıt örnekleri README'de (Claude Code, Codex CLI, OpenCode, ...).
Cloud API: ${DEFAULT_CLOUD_API_URL}
`;

async function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) return prompt(question);
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
    };
    const onData = (char: string) => {
      if (char === '\n' || char === '\r') {
        cleanup();
        process.stdout.write('\n');
        resolve(value);
      } else if (char === '\u0003') {
        cleanup();
        process.stdout.write('\n');
        process.exit(130);
      } else if (char === '\u007f' || char === '\b') {
        value = value.slice(0, -1);
      } else {
        value += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function setupCommand(args: string[]): Promise<void> {
  const apiUrlIndex = args.indexOf('--api-url');
  const apiUrl =
    apiUrlIndex >= 0 ? args[apiUrlIndex + 1] : process.env.SARU_API_URL?.trim() || undefined;
  const emailOrUsername = await prompt('E-posta veya kullanıcı adı: ');
  const password = await promptHidden('Şifre: ');
  const configFile = defaultConfigFile();
  const config = await setupCloud({
    ...(apiUrl ? { apiUrl } : {}),
    emailOrUsername,
    password,
    configFile,
  });
  process.stdout.write(
    `Giriş başarılı — yapılandırma kaydedildi: ${configFile}\nHesap: ${config.email ?? emailOrUsername}\n`,
  );
}

async function statusCommand(): Promise<void> {
  const connection = await resolveConnection();
  const api = createApiClient(connection, {
    persistTokens: (tokens) => saveTokens(connection, tokens),
  });
  const me = await api.request<{
    email?: string;
    username?: string;
    tier?: string;
    role?: string;
  }>('/auth/me');
  process.stdout.write(
    [
      `Mod: ${connection.mode}`,
      `API: ${connection.apiUrl}`,
      `Kullanıcı: ${me.email ?? me.username ?? '—'}`,
      `Paket: ${me.tier ?? '—'}`,
      `Rol: ${me.role ?? '—'}`,
      '',
    ].join('\n'),
  );
}

async function logoutCommand(): Promise<void> {
  const configFile = defaultConfigFile();
  await fs.rm(configFile, { force: true });
  process.stdout.write(`Cloud yapılandırması silindi: ${configFile}\n`);
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const command = argv[0];
  if (command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(HELP);
    return;
  }
  if (command === 'setup') {
    await setupCommand(argv.slice(1));
    return;
  }
  if (command === 'status') {
    await statusCommand();
    return;
  }
  if (command === 'logout') {
    await logoutCommand();
    return;
  }
  const desktop = argv.includes('--desktop');
  await runStdioServer({ connection: { desktop } });
}

const isEntry =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntry) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
