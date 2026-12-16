'use strict';
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const { compareVersions } = require('./release.cjs');
const run = promisify(execFile);
const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
async function query(script) {
  const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; " + script],
    { windowsHide: true, timeout: 12000 });
  return JSON.parse(stdout.trim());
}

function identify(data) {
  if (!data) return { kind: 'none' };
  const { exe, version, marker } = data;
  if (exe && /^\d+\.\d+\.\d+$/.test(version)) {
    const legacy = marker === null && compareVersions(version, '0.4.1') <= 0;
    const edition = legacy ? 'full' : marker?.edition;
    if (edition === 'full' || edition === 'lite') return { kind: 'ok', version, edition, legacy, exe };
  }
  return { kind: 'ambiguous', reason: 'Executável, versão ou edição inválida. Confira a instalação do Fude.' };
}

async function detect() {
  try {
    return identify(await query(
      "$key='HKCU:\\Software\\497dfd45-3e32-5860-86b5-b2ba88c0685e'; " +
      "if (!(Test-Path $key)) { if ((Test-Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\497dfd45-3e32-5860-86b5-b2ba88c0685e') -or (Test-Path \"$env:LOCALAPPDATA\\Programs\\vn-node-engine\\Fude VN Engine.exe\")) {throw 'registro incompleto'}; 'null'; exit }; " +
      "$dir=Get-ItemPropertyValue $key InstallLocation; if ($dir -notmatch '^[a-z]:\\\\') { throw 'pasta' }; " +
      "$exe=Get-Item -LiteralPath (Join-Path $dir 'Fude VN Engine.exe'); " +
      "if ($exe.VersionInfo.ProductName -ne 'Fude VN Engine') {throw 'produto'}; " +
      "$file=Join-Path $dir 'resources\\edition.json'; $marker=$null; " +
      "if (Test-Path -LiteralPath $file) { $marker=Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json; if (!$marker.edition) {throw 'edicao'} }; " +
      "@{exe=$exe.FullName;version=$exe.VersionInfo.FileVersion;marker=$marker} | ConvertTo-Json -Compress"));
  } catch {
    return { kind: 'ambiguous', reason: 'Não consegui conferir o registro ou os arquivos do Fude.' };
  }
}

const running = () => query("([bool](Get-Process -Name 'Fude VN Engine' -ErrorAction SilentlyContinue)) | ConvertTo-Json");
function askQuit(exe) {
  const token = randomBytes(16).toString('hex');
  const pipe = '\\\\.\\pipe\\fude-' + token;
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => {
      let response = '';
      socket.setTimeout(5000, () => socket.destroy());
      socket.on('data', chunk => { response += chunk; });
      socket.on('error', finish);
      socket.on('end', () => finish(response === 'saved' ? null : new Error('O editor cancelou ou não conseguiu salvar.')));
    });
    const timer = setTimeout(() => finish(new Error('O editor não confirmou o fechamento.')), 90000);
    function finish(error) {
      clearTimeout(timer);
      server.close();
      if (error) reject(error);
      else resolve();
    }
    server.once('error', finish);
    server.listen(pipe, () => {
      execFile(exe, ['--fude-quit-for-update', token], { windowsHide: true }, error => {
        if (error) finish(error);
      });
    });
  });
}

async function closeEditor(detect) {
  if (!(await running())) return;
  if (detect.kind !== 'ok' || detect.legacy) throw new Error('Feche o Fude manualmente e tente de novo.');
  await askQuit(detect.exe);
  for (let i = 0; i < 12; i++) {
    if (!(await running())) return;
    await delay(500);
  }
  throw new Error('O editor ainda está em execução.');
}

function launch(file, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: 'ignore', shell: false });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

const FOLDER = 'Fude VN Engine';
const NEEDED = 600 * 1024 ** 2;
const defaultFolder = () => path.join(process.env.LOCALAPPDATA, 'Programs', FOLDER);

// O desinstalador apaga a pasta inteira, então a engine sempre ganha uma subpasta só dela.
function targetFolder(chosen) {
  const dir = path.win32.resolve(chosen);
  return path.win32.basename(dir).toLowerCase() === FOLDER.toLowerCase() ? dir : path.win32.join(dir, FOLDER);
}

async function checkFolder(dir, launcherDir = path.dirname(process.execPath)) {
  const problem = text => { throw Object.assign(new Error(text), { folder: true }); };
  if (!/^[a-z]:\\[^"<>|?*\0]+$/i.test(dir) || dir.slice(2).includes(':') || dir.length > 150) problem('Escolha uma pasta de um disco deste computador.');
  const inside = path.win32.relative(launcherDir, dir);
  if (!inside.startsWith('..') && !path.win32.isAbsolute(inside)) problem('Escolha uma pasta fora da pasta do launcher.');
  let content = [];
  try { content = await fs.readdir(dir); } catch (error) {
    if (error.code !== 'ENOENT') problem('Não consigo usar ' + dir + '.');
  }
  if (content.length) problem('A pasta ' + dir + ' já tem arquivos. Escolha outro lugar.');
  let parent = path.dirname(dir);
  while (!(await fs.access(parent).then(() => true, () => false))) {
    if (parent === path.dirname(parent)) problem('Esse disco não está disponível.');
    parent = path.dirname(parent);
  }
  try { await fs.rmdir(await fs.mkdtemp(path.join(parent, '.fude-'))); } catch {
    problem('O Windows não deixa gravar nessa pasta. Escolha outra, como Documentos ou um disco de jogos.');
  }
  const { bavail, bsize } = await fs.statfs(parent);
  if (bavail * bsize < NEEDED) problem('Falta espaço: a instalação precisa de 600 MB livres.');
  return dir;
}

// Só aparência em "Aplicativos instalados"; a versão de verdade vem do executável.
async function register(before, after) {
  for (const version of [before, after]) if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Versão inválida.');
  await query("$key='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\497dfd45-3e32-5860-86b5-b2ba88c0685e'; " +
    `Set-ItemProperty $key DisplayVersion '${after}'; $name=(Get-ItemProperty $key).DisplayName; ` +
    `if ($name) { Set-ItemProperty $key DisplayName $name.Replace('${before}','${after}') }; 'true'`);
}

// Sem isto, o Windows segue mostrando o ícone antigo no atalho e nos arquivos .feng.
async function refreshIcons() {
  await run(path.join(process.env.SystemRoot, 'System32/ie4uinit.exe'), ['-show'], { windowsHide: true, timeout: 10000 });
}

async function unchanged(asset, before, system) {
  const current = await system.detect();
  if (current.kind === 'ambiguous' || JSON.stringify(current) !== JSON.stringify(before)
      || asset.product !== 'app-' + (current.edition || 'lite')
      || (current.version && compareVersions(asset.version, current.version) <= 0)
      || await system.running()) throw new Error('A instalação mudou ou o Fude continua aberto. Verifique de novo.');
}

async function confirm(asset, system = { detect }) {
  const after = await system.detect();
  if (after.kind !== 'ok' || asset.product !== 'app-' + after.edition || after.version !== asset.version) {
    throw new Error('Não consegui confirmar a versão e a edição depois da instalação.');
  }
  return after;
}

async function install(file, asset, before, folder, system = { detect, running, run }) {
  await unchanged(asset, before, system);
  // O NSIS exige /D por último e sem aspas, mesmo com espaços no caminho.
  await system.run(file, folder ? ['/S', '/D=' + folder] : ['/S'], { windowsHide: true, windowsVerbatimArguments: true });
  const after = await confirm(asset, system);
  if (folder && path.win32.dirname(after.exe).toLowerCase() !== folder.toLowerCase()) {
    throw new Error('O instalador usou outra pasta: ' + path.win32.dirname(after.exe));
  }
}
module.exports = {
  identify, detect, closeEditor, install, launch, defaultFolder, targetFolder, checkFolder, register, refreshIcons, confirm,
  unchanged: (asset, before, system = { detect, running }) => unchanged(asset, before, system),
};
