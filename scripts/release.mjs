#!/usr/bin/env node
/**
 * saru-mediator-mcp sürüm yayını.
 *
 * Kullanım: node scripts/release.mjs <patch|minor|major> [--note "..."] [--dry-run]
 *
 * 1. Çalışma ağacı temiz olmalı; main dalı origin/main ile güncel olmalı
 * 2. lint + test + build + stdio smoke
 * 3. package.json sürümü artırılır, CHANGELOG.md başlığı eklenir
 * 4. commit + tag (`v<version>`) + push
 *
 * Tag CI'da npm publish tetikler (.github/workflows/release.yml).
 * 0.x semver: kırıcı değişiklik de `minor` ile yükseltilir (0.MINOR.PATCH).
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_NAME = 'saru-mediator-mcp';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
process.chdir(root);

const args = process.argv.slice(2);
const positional = args.filter((arg) => !arg.startsWith('--'));
const bump = positional[0] ?? 'patch';
const dryRun = args.includes('--dry-run');
const noteIndex = args.indexOf('--note');
const note = noteIndex !== -1 ? args[noteIndex + 1] : undefined;

const BUMP_TYPES = ['patch', 'minor', 'major'];

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function run(command) {
  execSync(command, { stdio: 'inherit' });
}

function capture(command) {
  return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function bumpVersion(version, type) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) fail(`package.json sürümü semver değil: "${version}"`);
  let [major, minor, patch] = match.slice(1).map(Number);
  if (type === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (type === 'minor') {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

function isPublished(version) {
  try {
    const output = capture(`npm view ${PACKAGE_NAME}@${version} version --json`);
    return output.length > 0;
  } catch (error) {
    const stderr = String(error.stderr ?? '');
    if (/E404|404 Not Found/.test(stderr)) return false;
    fail(`npm registry kontrolü başarısız: ${stderr.trim() || error.message}`);
  }
}

function updateChangelog(version, date, noteText) {
  const path = join(root, 'CHANGELOG.md');
  const entry = `## [${version}] — ${date}\n\n### Değişenler\n- ${noteText}\n\n`;
  if (!existsSync(path)) {
    writeFileSync(path, `# Changelog\n\n${entry}`);
    return;
  }
  let changelog = readFileSync(path, 'utf8');
  if (changelog.includes('\n## ')) {
    changelog = changelog.replace('\n## ', `\n${entry}## `);
  } else {
    changelog = `${changelog.trimEnd()}\n\n${entry}`;
  }
  writeFileSync(path, changelog);
}

if (!BUMP_TYPES.includes(bump)) {
  fail(`Geçersiz sürüm tipi: "${bump}" (patch | minor | major)`);
}
if (noteIndex !== -1 && !note) {
  fail('--note için bir açıklama metni verin.');
}

// 1. Git deposu, temizlik, dal ve güncellik kontrolü.
capture('git rev-parse --is-inside-work-tree');
const dirty = capture('git status --porcelain');
if (dirty) {
  fail("Çalışma ağacı temiz değil. Önce değişiklikleri commit edin veya stash'leyin.");
}
let detached = false;
try {
  capture('git symbolic-ref -q HEAD');
} catch {
  detached = true;
}
if (detached) {
  console.log('• Detached HEAD algılandı; main dalına geçiliyor…');
  run('git checkout main');
}
const branch = capture('git rev-parse --abbrev-ref HEAD');
if (branch !== 'main') {
  fail(`Sürüm yalnız main dalında kesilebilir (şu an: ${branch}).`);
}
console.log('• origin/main güncelleniyor…');
run('git pull --ff-only origin main');

// 2. Sürüm hesabı ve npm ön kontrolü.
const packagePath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
const current = pkg.version;
const next = bumpVersion(current, bump);
const tag = `v${next}`;

console.log(`• Sürüm: ${current} → ${next} (${bump})`);
if (isPublished(next)) {
  fail(`${PACKAGE_NAME}@${next} npm'de zaten yayında.`);
}
try {
  capture(`git rev-parse -q --verify refs/tags/${tag}`);
  fail(`${tag} etiketi zaten var.`);
} catch {
  // Etiket yok — beklenen durum.
}

if (dryRun) {
  console.log(`\n[dry-run] Yapılacaklar:`);
  console.log('  1. lint + test + build + test:stdio');
  console.log(`  2. package.json sürümü → ${next}`);
  console.log(`  3. CHANGELOG.md başlığı → ${tag} (${new Date().toISOString().slice(0, 10)})`);
  console.log(`  4. commit: chore(release): ${tag}`);
  console.log('  5. tag + push → GitHub Actions npm\'e yayınlar');
  process.exit(0);
}

// 3. Kalite kapıları — kırmızıysa hiçbir şey değişmez.
console.log('• lint…');
run('npm run lint');
console.log('• test…');
run('npm test');
console.log('• build…');
run('npm run build');
console.log('• stdio smoke…');
run('npm run test:stdio');

// 4. Sürüm + changelog.
pkg.version = next;
writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
updateChangelog(next, new Date().toISOString().slice(0, 10), note ?? 'Sürüm yükseltmesi.');

// 5. Commit + tag + push.
run('git add package.json CHANGELOG.md');
run(`git commit -m "chore(release): ${tag}"`);
run(`git tag -a ${tag} -m "${tag}"`);
run('git push origin main --follow-tags');

console.log(`\n✔ ${tag} push edildi; CI yayını başlatıyor.`);
console.log(`  https://github.com/saruapp/${PACKAGE_NAME}/actions`);
console.log('\n⚠ Ana repoda submodule referansını güncellemeyi unutmayın:');
console.log(`  git add packages/${PACKAGE_NAME} && git commit -m "chore(submodule): ${PACKAGE_NAME} ${tag}"`);
