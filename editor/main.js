// Proces główny edytora: okno, dialogi, dostęp do plików i pętla naprawcza (healer).
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ws from './src/workspace.js';
import { PRODUCT } from './src/product.js';
import { detectTestCommand } from './src/project.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SMOKE = process.argv.includes('--smoke');

// healer jest w sąsiednim katalogu repozytorium; w paczce instalacyjnej — w resources/healer.
async function loadHealer() {
  const candidates = [path.join(here, '..', 'healer', 'src', 'heal.js'), path.join(process.resourcesPath || '', 'healer', 'src', 'heal.js')];
  for (const c of candidates) {
    try { await fs.access(c); return await import(`file://${c.replace(/\\/g, '/')}`); } catch { /* następny */ }
  }
  throw new Error('Nie znaleziono modułu healer');
}

let win;
let root = null;
let running = null;
const statePath = () => path.join(app.getPath('userData'), 'state.json');

async function readState() {
  try { return JSON.parse(await fs.readFile(statePath(), 'utf8')); } catch { return {}; }
}
async function writeState(patch) {
  const next = { ...(await readState()), ...patch, savedAt: new Date().toISOString() };
  await fs.mkdir(path.dirname(statePath()), { recursive: true });
  await fs.writeFile(statePath(), JSON.stringify(next, null, 2));
  return next;
}

function requireRoot() {
  if (!root) throw new Error('Najpierw otwórz folder projektu');
  return root;
}

async function setRoot(dir) {
  const st = await fs.stat(dir);
  if (!st.isDirectory()) throw new Error('To nie jest katalog');
  root = path.resolve(dir);
  win?.setTitle(`${path.basename(root)} — ${PRODUCT}`);
  return { root, name: path.basename(root), testCmd: await detectTestCommand(root) };
}

// Każdy handler zwraca { ok, value } albo { ok:false, error } — renderer nie dostaje wyjątków Electrona.
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (err) { return { ok: false, error: err.message }; }
  });
}

handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return setRoot(r.filePaths[0]);
});
handle('project:openPath', (dir) => setRoot(dir));
handle('fs:list', (rel) => ws.listDir(requireRoot(), rel));
handle('fs:read', async (rel) => ({ text: await ws.readFile(requireRoot(), rel), language: ws.languageOf(rel) }));
handle('fs:write', (rel, text) => ws.writeFile(requireRoot(), rel, text));
handle('fs:files', () => ws.walk(requireRoot()));
handle('fs:search', (q, opts) => ws.search(requireRoot(), q, opts));
handle('state:get', () => readState());
handle('state:set', (patch) => writeState(patch));

handle('run:start', (cmd) => {
  const cwd = requireRoot();
  if (running) throw new Error('Komenda już działa');
  running = spawn(cmd, { cwd, shell: true, env: { ...process.env, FORCE_COLOR: '0' } });
  const send = (d) => win?.webContents.send('run:data', String(d));
  running.stdout.on('data', send);
  running.stderr.on('data', send);
  running.on('close', (code) => { running = null; win?.webContents.send('run:exit', code); });
  running.on('error', (err) => { send(`\n${err.message}\n`); });
  return true;
});
handle('run:stop', () => { running?.kill(); return true; });

handle('heal:run', async (cmd, provider = 'auto') => {
  const r = requireRoot();
  const healer = await loadHealer();
  const log = (msg) => win?.webContents.send('heal:log', msg);
  return healer.heal({ root: r, cmd, provider, maxAttempts: 3, timeoutMs: 300_000, log });
});
handle('heal:apply', async (id) => (await loadHealer()).applyReport(requireRoot(), id));
handle('heal:undo', async (id) => (await loadHealer()).undoReport(requireRoot(), id));
handle('heal:list', async () => (await loadHealer()).listReports(requireRoot()));

handle('app:info', () => ({ product: PRODUCT, version: app.getVersion(), smoke: SMOKE, platform: process.platform }));
handle('shell:openExternal', (url) => {
  if (!/^https:\/\//.test(url)) throw new Error('Tylko adresy https');
  return shell.openExternal(url);
});

async function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 560,
    title: PRODUCT,
    backgroundColor: '#FFE14A',
    show: !SMOKE,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !SMOKE,
    },
    paintWhenInitiallyHidden: true,
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  await win.loadFile(path.join(here, 'renderer', 'index.html'));
}

// Tryb testu dymnego: otwiera kopię projektu przykładowego, uruchamia naprawę, robi zrzut ekranu i kończy.
async function smoke() {
  let src = path.join(here, '..', 'healer', 'examples', 'shop');
  try { await fs.access(src); } catch { src = path.join(process.resourcesPath, 'healer', 'examples', 'shop'); }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ff-smoke-'));
  await fs.cp(src, dir, { recursive: true });
  const info = await setRoot(dir);
  win.webContents.send('smoke:start', info);
  const out = process.env.SMOKE_OUT || path.join(os.tmpdir(), 'ff-smoke.png');
  const done = new Promise((resolve) => ipcMain.once('smoke:done', (_e, result) => resolve(result)));
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 90_000));
  const result = await Promise.race([done, timeout]);
  await new Promise((r) => setTimeout(r, 1500));
  win.webContents.invalidate();
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage();
  await fs.writeFile(out, img.toPNG());
  process.stdout.write(`SMOKE ${JSON.stringify({ ...result, screenshot: out })}\n`);
  await fs.rm(dir, { recursive: true, force: true });
  app.exit(result?.status === 'verified' ? 0 : 1);
}

app.whenReady().then(async () => {
  if (SMOKE) app.setPath('userData', await fs.mkdtemp(path.join(os.tmpdir(), 'ff-smoke-user-')));
  Menu.setApplicationMenu(null);
  await createWindow();
  if (SMOKE) await smoke();
});
app.on('window-all-closed', () => app.quit());
