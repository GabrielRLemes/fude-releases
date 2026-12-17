// App desktop (plano .dupla/rodadas/2026-12-13-app-windows.md, D1-D7 + R1).
// Sem porta TCP: front e API servidos pelo esquema privilegiado vnstudio://app via protocol.handle.

import { app, BrowserWindow, dialog, Menu, protocol, screen, session, shell } from 'electron';
import { allowedPanel, fitBounds, type Panel } from './popouts';
import fs from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createProjectsApi } from '../server/api';
import { createSafeProjects, SafeFsError } from '../server/fsSafe';
import type { Project } from '../src/core/types';

// Preserve o perfil da 0.1.0 antes do lock e da criação da sessão Chromium.
// VN_PROFILE_DIR: so para testes automaticos (perfil separado, nao disputa o lock com o app do usuario).
const profileDir = process.env.VN_PROFILE_DIR ? path.resolve(process.env.VN_PROFILE_DIR) : path.join(app.getPath('appData'), 'T3 VN Studio');
app.setPath('userData', profileDir);
app.setPath('sessionData', profileDir);

const SCHEME = 'vnstudio';
const HOST = 'app';
const APP_ORIGIN = `${SCHEME}://${HOST}`;
const API_PREFIX = '/api/projects';
declare const __HAS_GENERATOR__: boolean;

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // style= do React e CSS vars dos efeitos
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

// precisa rodar antes do evento ready
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

const isAppUrl = (raw: string): boolean => {
  try {
    const u = new URL(raw);
    return u.protocol === `${SCHEME}:` && u.host === HOST;
  } catch {
    return false;
  }
};

function projectsDir(): string {
  if (process.env.VN_PROJECTS_DIR) return path.resolve(process.env.VN_PROJECTS_DIR);
  if (app.isPackaged) return path.join(app.getPath('documents'), 'T3 VN Studio', 'projetos');
  return path.resolve(app.getAppPath(), '..', 'projects'); // npm run app: pasta do repositorio
}

/** le o corpo com limite aplicado durante a leitura (R1) */
async function readLimited(req: Request, limit: number): Promise<Buffer> {
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new SafeFsError(413, 'Corpo grande demais.');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function serveStatic(distDir: string, pathname: string): Response {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return new Response('Caminho inválido.', { status: 400 });
  }
  const full = path.resolve(distDir, '.' + path.posix.normalize('/' + rel));
  const inside = full === distDir || full.startsWith(distDir + path.sep);
  let file = inside ? full : '';
  if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(distDir, 'index.html'); // SPA
  const ext = path.extname(file).toLowerCase();
  const headers: Record<string, string> = {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  };
  if (ext === '.html') {
    headers['Content-Security-Policy'] = CSP;
    headers['Cache-Control'] = 'no-store';
  }
  return new Response(fs.readFileSync(file), { status: 200, headers });
}

type Store = ReturnType<typeof createSafeProjects>;
const pendingFiles: string[] = [];
const quitFlag = '--fude-quit-for-update';
let updateToken = '';

function reportUpdate(result: 'saved' | 'cancelled') {
  if (!updateToken) return;
  const socket = connect('\\\\.\\pipe\\fude-' + updateToken);
  updateToken = '';
  socket.on('error', () => socket.destroy());
  socket.end(result);
}

function enqueueProjects(argv: string[], cwd: string) {
  for (const arg of argv.slice(1)) {
    if (!arg.startsWith('-') && path.extname(arg).toLowerCase() === '.feng') {
      pendingFiles.push(path.resolve(cwd, arg));
    }
  }
}

function registerDesktopApi(win: BrowserWindow, dir: string, store: Store) {
  const wc = win.webContents;
  function handle(channel: string, action: (value: unknown) => unknown) {
    wc.ipc.handle(channel, (event, value: unknown) => {
      const frame = event.senderFrame;
      if (event.sender !== wc || !frame || frame !== wc.mainFrame || !isAppUrl(frame.url)) {
        throw new Error('Origem IPC inválida.');
      }
      return action(value);
    });
  }

  handle('ui:set-zoom', (factor) => {
    if (typeof factor !== 'number' || !Number.isFinite(factor)) throw new Error('Escala inválida.');
    wc.setZoomFactor(Math.max(0.8, Math.min(1.5, factor)));
    for (const child of popouts.values()) child.webContents.setZoomFactor(wc.getZoomFactor());
    return wc.getZoomFactor();
  });
  handle('ui:get-zoom', () => wc.getZoomFactor());
  handle('ui:open-projects', async () => {
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });
  function requireRef(ref: unknown) {
    if (typeof ref !== 'string') throw new Error('Referência de projeto inválida.');
    return ref;
  }
  /** Abre o projeto da própria pasta; um arquivo avulso é extraído para a pasta de projetos. */
  async function openAny(file: string): Promise<string | null> {
    const known = path.extname(file).toLowerCase() === '.zip' ? null : store.openFile(file);
    if (known) return known;
    const twin = store.twin(file);
    if (!twin) return store.importFile(file);
    const about = ({ savedAt, revision }: { savedAt: number; revision: number }) =>
      `${new Date(savedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}, revisão ${revision}`;
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'Projeto já existe',
      message: `Você já tem o projeto “${twin.title}” neste computador.`,
      detail: `Neste computador: ${about(twin.mine)}\nNo arquivo: ${about(twin.file)}\n\nAo atualizar, a versão de agora continua guardada em outra pasta e na lista de recentes.`,
      buttons: ['Abrir o que já tenho', 'Atualizar com este arquivo', 'Guardar os dois', 'Cancelar'],
      defaultId: 0, cancelId: 3, noLink: true,
    });
    if (response === 0) return twin.ref;
    if (response === 1) return store.replaceWith(twin.ref, file);
    return response === 2 ? store.importFile(file, true) : null;
  }
  handle('projects:open', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Abrir projeto', properties: ['openFile'], filters: [{ name: 'Projeto do Fude', extensions: ['feng', 'zip'] }],
    });
    return result.canceled || !result.filePaths[0] ? null : openAny(result.filePaths[0]);
  });
  handle('projects:create', async (value) => {
    const { name, project } = value as { name: string; project: Project };
    if (typeof name !== 'string' || !project) throw new Error('Projeto inválido.');
    const result = await dialog.showOpenDialog(win, {
      title: 'Escolha onde criar a pasta do projeto', properties: ['openDirectory', 'createDirectory'],
    });
    const parent = result.filePaths[0];
    return result.canceled || !parent ? null : store.create(name, project, parent);
  });
  handle('projects:save-as', async (value) => {
    const { ref: raw, project, editor } = value as { ref: unknown; project: Project; editor?: string };
    const ref = requireRef(raw);
    if (!project || (editor !== undefined && (typeof editor !== 'string' || Buffer.byteLength(editor) > 512 * 1024))) {
      throw new Error('Projeto ou arrumação inválida.');
    }
    const location = store.location(ref);
    const result = await dialog.showSaveDialog(win, {
      title: 'Salvar como',
      defaultPath: path.join(path.dirname(location), path.basename(location) + ' (cópia).feng'),
      filters: [{ name: 'Projeto do Fude', extensions: ['feng'] }],
    });
    return result.canceled || !result.filePath ? null : store.saveAs(ref, project, editor, result.filePath);
  });
  handle('projects:export', async (value) => {
    const { ref: raw, editor, format } = value as { ref: unknown; editor: unknown; format: unknown };
    const ref = requireRef(raw);
    const ext = format === 'zip' ? 'zip' : 'feng';
    if (editor !== undefined && (typeof editor !== 'string' || editor.length > 512 * 1024)) throw new Error('Arrumação inválida.');
    const result = await dialog.showSaveDialog(win, {
      title: 'Exportar cópia',
      defaultPath: path.join(app.getPath('desktop'), path.basename(store.location(ref)) + '.' + ext),
      filters: [ext === 'zip' ? { name: 'Pasta organizada', extensions: ['zip'] } : { name: 'Projeto do Fude', extensions: ['feng'] }],
    });
    if (result.canceled || !result.filePath) return null;
    const file = path.extname(result.filePath).toLowerCase() === '.' + ext ? result.filePath : result.filePath + '.' + ext;
    return { file, ...await store.exportPackage(ref, file, editor) };
  });
  handle('projects:reveal', async (value) => {
    const error = await shell.openPath(store.location(requireRef(value)));
    if (error) throw new Error(error);
  });
  // O preload pede um item por vez, somente enquanto a UI tiver um assinante.
  handle('projects:next', async () => {
    while (pendingFiles.length) {
      const file = pendingFiles.shift()!;
      try {
        const ref = await openAny(file);
        if (ref) return ref;
      } catch (error) {
        dialog.showErrorBox('Não foi possível abrir o projeto', `${file}\n\n${String(error)}`);
      }
    }
    return null;
  });
  handle('ui:fullscreen', () => win.setFullScreen(!win.isFullScreen()));
  handle('ui:devtools', () => wc.toggleDevTools());
  handle('ui:reload', () => wc.reload());
  handle('ui:quit', () => app.quit());
  handle('ui:update-result', async (value) => {
    const { saved, token: reply } = value as { saved: unknown; token: unknown };
    if (!updateToken || reply !== updateToken) return;
    if (saved !== true) return reportUpdate('cancelled');
    const token = updateToken;
    const errors = await store.flush();
    if (errors.length) {
      dialog.showMessageBoxSync(win, {
        type: 'warning', title: 'O arquivo .feng não foi atualizado', buttons: ['Continuar'],
        message: 'Seu trabalho está salvo na pasta do projeto, mas o arquivo .feng para copiar ficou na versão anterior.', detail: errors.join('\n'),
      });
    }
    if (!token || token !== updateToken) return; // o launcher desistiu enquanto esperava
    app.once('will-quit', (event) => {
      if (token !== updateToken) return;
      event.preventDefault();
      reportUpdate('saved');
      setTimeout(() => app.exit(0), 250);
    });
    app.quit();
  });
  handle('ui:about', () => ({ version: app.getVersion(), electron: process.versions.electron, projectsDir: dir }));
}

function buildMenu(win: BrowserWindow, dir: string) {
  const scale = (dir: 1 | -1 | 0) => () => win.webContents.send('ui:scale-step', dir);
  return Menu.buildFromTemplate([
    {
      label: 'Arquivo',
      submenu: [
        { label: 'Abrir pasta de projetos', click: () => void shell.openPath(dir) },
        { type: 'separator' },
        { role: 'reload', label: 'Recarregar' },
        { role: 'quit', label: 'Sair' },
      ],
    },
    {
      label: 'Exibir',
      submenu: [
        { role: 'togglefullscreen', label: 'Tela cheia' },
        { accelerator: 'CmdOrCtrl+=', label: 'Aumentar zoom', click: scale(1) },
        { accelerator: 'CmdOrCtrl+Plus', label: 'Aumentar zoom', visible: false, click: scale(1) },
        { accelerator: 'CmdOrCtrl+-', label: 'Diminuir zoom', click: scale(-1) },
        { accelerator: 'CmdOrCtrl+0', label: 'Zoom normal', click: scale(0) },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Ferramentas de desenvolvedor' },
      ],
    },
    {
      label: 'Ajuda',
      submenu: [
        {
          label: 'Sobre',
          click: () =>
            void dialog.showMessageBox(win, {
              title: `Sobre ${app.getName()}`,
              message: `${app.getName()} ${app.getVersion()}`,
              detail: `Electron ${process.versions.electron}\nProjetos: ${dir}`,
            }),
        },
      ],
    },
  ]);
}

let mainWindow: BrowserWindow | null = null;
const popouts = new Map<Panel, BrowserWindow>();

function registerPopouts(win: BrowserWindow) {
  const wc = win.webContents;
  const file = path.join(profileDir, 'popouts.json');
  const bounds: Partial<Record<Panel, Electron.Rectangle>> = {};
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    bounds.preview = saved.preview;
    bounds.generator = saved.generator;
  } catch { /* primeiro uso ou arquivo invalido */ }

  wc.setWindowOpenHandler(details => {
    // HandlerDetails nao identifica o frame emissor. A CSP proibe subframes.
    const panel = allowedPanel(mainWindow?.webContents === wc,
      isAppUrl(wc.mainFrame.url) && wc.mainFrame.frames.length === 0, __HAS_GENERATOR__, details);
    if (!panel) return { action: 'deny' };
    const current = popouts.get(panel);
    if (current && !current.isDestroyed()) {
      if (current.isMinimized()) current.restore();
      current.focus();
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      outlivesOpener: true,
      overrideBrowserWindowOptions: {
        ...fitBounds(bounds[panel], screen.getPrimaryDisplay().workArea, screen.getAllDisplays().map(d => d.workArea)),
        autoHideMenuBar: true,
        backgroundColor: '#1b1d22',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
          spellcheck: false, zoomFactor: wc.getZoomFactor() },
      },
    };
  });
  wc.on('did-create-window', (child, details) => {
    const panel = details.frameName === 'fude-pop-preview' ? 'preview' : 'generator';
    popouts.set(panel, child);
    child.removeMenu();
    child.webContents.setZoomFactor(wc.getZoomFactor());
    // filha nao tem menu: F11 (tela cheia da propria filha) e escala da interface (repassada a principal)
    child.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F11') {
        event.preventDefault();
        child.setFullScreen(!child.isFullScreen());
        return;
      }
      if (!(process.platform === 'darwin' ? input.meta : input.control) || input.alt) return;
      const dir = input.key === '=' || input.key === '+' ? 1 : input.key === '-' ? -1 : input.key === '0' ? 0 : null;
      if (dir === null) return;
      event.preventDefault();
      if (!wc.isDestroyed()) wc.send('ui:scale-step', dir);
    });
    // guarda os limites a cada move/resize (window.close() vindo da principal nao emite 'close') e grava com atraso
    const keep = () => { if (!child.isDestroyed()) bounds[panel] = child.getNormalBounds(); };
    const write = () => {
      try { fs.writeFileSync(file, JSON.stringify(bounds)); }
      catch (err) { console.warn('Falha ao salvar limites dos painéis.', err); }
    };
    let timer: NodeJS.Timeout | undefined;
    const later = () => { keep(); clearTimeout(timer); timer = setTimeout(write, 400); };
    child.on('move', later);
    child.on('resize', later);
    child.on('close', keep);
    child.once('closed', () => { clearTimeout(timer); write(); popouts.delete(panel); });
  });
  win.once('closed', () => {
    for (const child of popouts.values()) child.destroy();
  });
}

function createWindow(dir: string, store: Store): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 950,
    show: false,
    autoHideMenuBar: true,
    title: app.getName(),
    backgroundColor: '#1b1d22',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(buildMenu(win, dir));
  win.setMenuBarVisibility(false);
  registerDesktopApi(win, dir, store);
  registerPopouts(win);
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });

  // App.tsx cancela o unload quando ha alteracao pendente; no Electron isso nao mostra dialogo sozinho (D5.2 + R1.5)
  win.webContents.on('will-prevent-unload', (event) => {
    if (updateToken) return reportUpdate('cancelled');
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: 'Alterações não salvas',
      message: 'Há alterações que ainda não foram salvas em disco.',
      detail: 'O editor já começou a salvar. Escolha Cancelar, espere um instante e tente de novo para não perder nada.',
      buttons: ['Sair mesmo assim', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (choice === 0) event.preventDefault(); // preventDefault aqui = permitir o unload ("Sair mesmo assim")
  });

  void win.loadURL(`${APP_ORIGIN}/`);
  return win;
}

if (!app.requestSingleInstanceLock() || process.argv.includes(quitFlag)) {
  app.quit();
} else {

  enqueueProjects(process.argv, process.cwd());
  app.on('second-instance', (_event, argv, cwd) => {
    enqueueProjects(argv, cwd);
    if (!mainWindow) return;
    if (pendingFiles.length) mainWindow.webContents.send('projects:pending');
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    const index = argv.indexOf(quitFlag);
    const token = argv[index + 1] ?? '';
    if (index < 0 || !/^[a-f0-9]{32}$/.test(token) || updateToken) return;
    updateToken = token;
    if (dialog.showMessageBoxSync(mainWindow, {
      message: 'Salvar e fechar o Fude para instalar a atualização?',
      buttons: ['Salvar e fechar', 'Cancelar'], cancelId: 1, defaultId: 1,
    }) !== 0) return reportUpdate('cancelled');
    setTimeout(() => {
      if (updateToken === token) reportUpdate('cancelled');
    }, 75000).unref(); // o launcher espera 90 s
    mainWindow.webContents.send('ui:update', token);
  });

  // R1.4: nada de janelas novas, navegacao externa, webviews ou permissoes
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e, url) => {
      if (mainWindow?.webContents !== wc || !isAppUrl(url)) e.preventDefault();
    });
    wc.on('will-redirect', (e, url) => {
      if (mainWindow?.webContents !== wc || !isAppUrl(url)) e.preventDefault();
    });
    wc.on('will-attach-webview', (e) => e.preventDefault());
  });

  app.on('window-all-closed', () => app.quit());

  void app.whenReady().then(() => {
    const dir = projectsDir();
    const distDir = path.resolve(app.getAppPath(), 'dist');
    let store: Store;
    let api: ReturnType<typeof createProjectsApi>;
    let generator: { prefix: string; handler: typeof api } | undefined;
    try {
      store = createSafeProjects(dir, profileDir, app.getVersion());
      let flushed = false;
      app.on('will-quit', (event) => {
        if (flushed || !store.pending) return;
        event.preventDefault();
        void store.flush().then((errors) => {
          flushed = true;
          if (errors.length) {
            dialog.showErrorBox('O arquivo .feng não foi atualizado',
              `Seu trabalho está salvo na pasta do projeto, mas o arquivo .feng para copiar ficou na versão anterior:\n\n${errors.join('\n')}`);
          }
          app.quit();
        });
      });
      api = createProjectsApi(store);
      if (__HAS_GENERATOR__) {
        // O esbuild elimina inclusive o require na edição lite.
        const { createComfyApi } = require('../server/comfy') as typeof import('../server/comfy');
        generator = { prefix: '/api/comfy', handler: createComfyApi(path.join(profileDir, 'comfy.json')) };
      }
    } catch (e) {
      dialog.showErrorBox(app.getName(), `Não foi possível usar a pasta de projetos:\n${dir}\n\n${String(e)}`);
      app.quit();
      return;
    }

    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    protocol.handle(SCHEME, async (request) => {
      try {
        const url = new URL(request.url);
        if (url.host !== HOST) return new Response('Não encontrado.', { status: 404 });
        const under = (p: string) => url.pathname === p || url.pathname.startsWith(p + '/');
        const route = under(API_PREFIX) ? { prefix: API_PREFIX, handler: api } : generator && under(generator.prefix) ? generator : null;
        if (!route) return under('/api') ? new Response('Não encontrado.', { status: 404 }) : serveStatic(distDir, url.pathname);

        // R1.3: confianca = iniciador e o proprio app + header proprio. Comparacao de string, sem URL.origin.
        const initiator = (request as Request & { initiatorOrigin?: string }).initiatorOrigin;
        const trusted = initiator === APP_ORIGIN && request.headers.get('x-vn-editor') === '1';
        const r = await route.handler({
          method: request.method,
          path: url.pathname.slice(route.prefix.length) || '/',
          query: url.searchParams,
          range: request.headers.get('range'),
          trusted,
          readBody: (limit) => readLimited(request, limit),
        });
        if ('file' in r) {
          const stream = fs.createReadStream(r.file.path, { start: r.file.start, end: r.file.end });
          return new Response(Readable.toWeb(stream) as ReadableStream, { status: r.status, headers: r.headers });
        }
        if ('bytes' in r) return new Response(r.bytes as Uint8Array<ArrayBuffer>, { status: r.status, headers: r.headers });
        return new Response(r.status === 416 ? null : r.body, { status: r.status, headers: r.headers });
      } catch (e) {
        console.error(e);
        return new Response('Erro interno.', { status: 500 });
      }
    });

    mainWindow = createWindow(dir, store);
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  });
}
