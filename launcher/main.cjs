'use strict';
const { app, BrowserWindow, Menu, dialog } = require('electron');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const path = require('node:path');
const release = require('./release.cjs');
const windows = require('./windows.cjs');
const patch = require('./patch.cjs');
const version = require('./package.json').version;
const root = path.resolve(__dirname, '..');
const embedded = path.join(app.isPackaged ? process.resourcesPath : root, 'embedded');
const page = pathToFileURL(path.join(root, 'renderer/index.html')).href;
let win, controller, available, selfUpdate, installed, offlineAsset, todo;
let folder = windows.defaultFolder();
const journal = () => path.join(app.getPath('userData'), 'atualizacao.json');
let state = { phase: 'checking' };
let busy = false;

function show(phase, data = {}) {
  state = { phase, ...data };
  if (win && !win.isDestroyed()) win.webContents.send('state', state);
}
async function check() {
  show('checking');
  todo = null;
  // Uma troca interrompida (queda de energia, por exemplo) é desfeita antes de qualquer consulta.
  await patch.recover(journal());
  installed = await windows.detect();
  let manifest, note;
  offlineAsset = null;
  try {
    manifest = await release.latest(controller.signal);
  } catch (error) {
    note = error.message;
  }
  if (installed.kind === 'none') {
    try {
      offlineAsset = release.verifyEmbedded(embedded);
      await release.verifyFile(path.join(embedded, offlineAsset.name), offlineAsset);
    } catch (error) {
      offlineAsset = null;
      note = 'Lite embutida indisponível. ' + error.message;
    }
  }
  available = release.offer(manifest, installed);
  if (available?.pack && installed.kind === 'ok') {
    try {
      const index = await release.packIndex(available, controller.signal);
      todo = await patch.plan(index, path.dirname(installed.exe), controller.signal);
    } catch {
      controller.signal.throwIfAborted();
      todo = null; // sem o pacote, o instalador completo resolve
    }
  }
  const launcher = manifest?.assets.launcher;
  selfUpdate = launcher && release.compareVersions(launcher.version, version) > 0 ? launcher : null;
  const latest = manifest && manifest.assets['app-' + (installed.edition || 'lite')];
  if (latest && installed.version && release.compareVersions(installed.version, latest.version) > 0) {
    note = 'Sua versão é mais recente que a publicada.';
  }
  if (offlineAsset && available && release.compareVersions(offlineAsset.version, available.version) > 0) available = null;
  const { exe, ...detect } = installed;
  show('ready', {
    detect, latest: latest ? { version: latest.version, notes: manifest.notes, publishedAt: manifest.publishedAt } : null,
    offer: available && { version: available.version, size: todo ? todo.bytes : available.size, partial: !!todo },
    folder: installed.kind === 'none' ? folder : null, launcherUpdate: selfUpdate, offline: !manifest, embeddedLite: offlineAsset?.version || null, note,
  });
}

function progress(product) {
  let last = 0;
  show('downloading', { product, received: 0, total: 0 });
  return (received, total) => {
    if (Date.now() - last < 80 && received !== total) return;
    last = Date.now();
    show('downloading', { product, received, total });
  };
}

// Troca só os arquivos que mudaram. Devolve false quando é preciso usar o instalador completo.
async function updateParts(asset) {
  const dir = path.dirname(installed.exe);
  const { signal } = controller;
  try {
    await patch.build(todo, dir, journal(), release.packRange(asset, signal), signal, progress(asset.product));
  } catch {
    await patch.recover(journal());
    signal.throwIfAborted();
    return false;
  }
  try {
    show('waiting-app');
    await windows.closeEditor(installed);
    show('installing', { product: asset.product });
    await windows.unchanged(asset, installed);
  } catch (error) {
    await patch.recover(journal());
    throw error;
  }
  try {
    await patch.apply(todo, dir, journal(), () => windows.confirm(asset));
  } catch {
    // Só segue para o instalador completo com a versão anterior inteira de volta; senão, isto lança o erro.
    await patch.recover(journal());
    return false;
  }
  await windows.register(installed.version, asset.version).catch(() => {});
  await windows.refreshIcons().catch(() => {});
  return true;
}

async function update(self) {
  if (state.phase !== 'ready') return;
  const asset = self ? selfUpdate : available || offlineAsset;
  if (!asset) return;
  if (!self && installed.kind === 'none') await windows.checkFolder(folder);
  if (!self && todo && await updateParts(asset)) {
    await finish(asset);
    return;
  }
  const { product } = asset;
  const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'fude-update-'));
  let handedOff = false;
  try {
    let file;
    if (asset === offlineAsset) {
      file = path.join(embedded, asset.name);
    } else {
      file = await release.download(asset, dir, controller.signal, progress(product));
    }
    controller.signal.throwIfAborted();
    show('verifying', { product });
    if (!self) {
      show('waiting-app');
      await windows.closeEditor(installed);
      show('verifying', { product });
    }
    await release.verifyFile(file, asset);
    show('installing', { product });
    if (self) {
      // --force-run: o instalador NSIS reabre o launcher atualizado no fim do /S
      await windows.launch(file, ['/S', '--force-run']);
      handedOff = true;
      app.exit(0);
      return;
    }
    // A pasta pode ter ganhado arquivos durante o download.
    if (installed.kind === 'none') await windows.checkFolder(folder);
    await windows.install(file, asset, installed, installed.kind === 'none' && folder);
    await finish(asset);
  } finally {
    if (!handedOff) await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function finish(asset) {
  const first = installed.kind === 'none';
  await check();
  if (state.phase === 'ready') show('ready', { ...state, finished: { version: asset.version, first } });
}

async function chooseFolder() {
  if (state.phase !== 'ready' || installed.kind !== 'none') return;
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Onde instalar o Fude VN Engine', buttonLabel: 'Instalar aqui',
    defaultPath: path.dirname(folder), properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths[0]) return;
  try {
    folder = await windows.checkFolder(windows.targetFolder(filePaths[0]));
    show('ready', { ...state, folder, folderError: null });
  } catch (error) {
    if (!error.folder) throw error;
    show('ready', { ...state, folderError: error.message });
  }
}

async function exclusive(action) {
  if (busy) return;
  busy = true;
  controller = new AbortController();
  try {
    await action();
  } catch (error) {
    if (error.folder && state.phase === 'ready') show('ready', { ...state, folderError: error.message });
    else show('error', { canceled: controller.signal.aborted, detail: error.message });
  } finally {
    busy = false;
  }
}

function start() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 960, height: 600, useContentSize: true, minWidth: 720, minHeight: 480,
    backgroundColor: '#31305e', icon: path.join(root, 'renderer/icone.png'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.session.setPermissionRequestHandler((_, __, callback) => callback(false));
  const methods = {
    version: () => version, state: () => state, check: () => exclusive(check),
    chooseFolder: () => exclusive(chooseFolder),
    install: () => exclusive(() => update(false)), updateLauncher: () => exclusive(() => update(true)),
    cancel: () => { if (state.phase === 'downloading') controller.abort(); },
    openApp: () => exclusive(async () => {
      const current = await windows.detect();
      if (current.kind !== 'ok') throw new Error('Instalação não identificada.');
      await windows.launch(current.exe);
    }),
  };
  for (const [method, fn] of Object.entries(methods)) {
    wc.ipc.handle(method, event => {
      if (event.senderFrame !== wc.mainFrame || event.senderFrame.url !== page) throw new Error('Origem inválida.');
      return fn();
    });
  }
  win.on('close', event => {
    if (['installing', 'waiting-app', 'verifying'].includes(state.phase)) event.preventDefault();
    else controller?.abort();
  });
  wc.once('did-finish-load', () => exclusive(check));
  win.loadURL(page);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { win?.restore(); win?.focus(); });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start);
}
