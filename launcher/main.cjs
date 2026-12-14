'use strict';
const { app, BrowserWindow, Menu } = require('electron');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const path = require('node:path');
const release = require('./release.cjs');
const windows = require('./windows.cjs');
const version = require('./package.json').version;
const root = path.resolve(__dirname, '..');
const embedded = path.join(app.isPackaged ? process.resourcesPath : root, 'embedded');
const page = pathToFileURL(path.join(root, 'renderer/index.html')).href;
let win, controller, available, selfUpdate, installed, offlineAsset;
let state = { phase: 'checking' };
let busy = false;

function show(phase, data = {}) {
  state = { phase, ...data };
  if (win && !win.isDestroyed()) win.webContents.send('state', state);
}
async function check() {
  show('checking');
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
    offer: available, launcherUpdate: selfUpdate, offline: !manifest, embeddedLite: offlineAsset?.version || null, note,
  });
}

async function update(self) {
  if (state.phase !== 'ready') return;
  const asset = self ? selfUpdate : available || offlineAsset;
  if (!asset) return;
  const { product, size: total } = asset;
  const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'fude-update-'));
  let handedOff = false;
  try {
    let file;
    if (asset === offlineAsset) {
      file = path.join(embedded, asset.name);
    } else {
      show('downloading', { product, received: 0, total });
      let last = 0;
      file = await release.download(asset, dir, controller.signal, received => {
        if (Date.now() - last < 80 && received !== total) return;
        last = Date.now();
        show('downloading', { product, received, total });
      });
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
    await windows.install(file, asset, installed);
    show('done', { message: 'Fude ' + asset.version + ' instalado.' });
    await check();
  } finally {
    if (!handedOff) await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function exclusive(action) {
  if (busy) return;
  busy = true;
  controller = new AbortController();
  try {
    await action();
  } catch (error) {
    show('error', { message: controller.signal.aborted ? 'Download cancelado.' : 'Não foi possível concluir a operação.', detail: error.message });
  } finally {
    busy = false;
  }
}

function start() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 585, height: 605, minWidth: 450, minHeight: 410,
    backgroundColor: '#121418', icon: path.join(root, 'renderer/icone.png'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.session.setPermissionRequestHandler((_, __, callback) => callback(false));
  const methods = {
    version: () => version, state: () => state, check: () => exclusive(check),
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
