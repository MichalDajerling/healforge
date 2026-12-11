// Proces główny edytora: okno, dialogi, dostęp do plików i pętla naprawcza (healer).
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, session, shell, utilityProcess } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ws from './src/workspace.js';
import { PRODUCT } from './src/product.js';
import { detectTestCommand } from './src/project.js';
import { AssistantSession, ASSISTANT_MODEL } from './src/assistant.js';
import { SPEECH_MODEL } from './src/speech-model.js';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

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
  assistant.reset(); // rozmowa dotyczy jednego projektu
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

handle('heal:run', async (cmd) => {
  const r = requireRoot();
  const healer = await loadHealer();
  const log = (msg) => win?.webContents.send('heal:log', msg);
  // Kod idzie do Anthropic tylko po zgodzie użytkownika (ta sama co dla asystenta); bez niej — reguły lokalne.
  const consent = !!(await readState()).aiConsent;
  return healer.heal({ root: r, cmd, provider: consent ? 'auto' : 'rules', apiKey: await readApiKey(), sdk: { Anthropic, z, zodOutputFormat }, maxAttempts: 3, timeoutMs: 300_000, log });
});

// ——— klucz API: szyfrowany przez system (DPAPI w Windows), nigdy nie wraca do okna ———
const keyPath = () => path.join(app.getPath('userData'), 'anthropic-key.bin');
async function readApiKey() {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(await fs.readFile(keyPath()));
    if (result && shouldReEncrypt) await fs.writeFile(keyPath(), await safeStorage.encryptStringAsync(result)); // system zmienił klucz szyfrujący
    return result || undefined;
  } catch { return undefined; }
}
async function keySource() {
  if (await readApiKey()) return 'stored';
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return 'env';
  return 'none'; // SDK może jeszcze znaleźć profil z `ant auth login`
}

// ——— asystent ———
const assistant = new AssistantSession({
  getRoot: requireRoot,
  emit: (event) => win?.webContents.send('assistant:event', event),
});
handle('assistant:status', async () => ({ model: ASSISTANT_MODEL, key: await keySource(), consent: !!(await readState()).aiConsent, busy: assistant.busy, encryption: await safeStorage.isAsyncEncryptionAvailable() }));
handle('assistant:setKey', async (key) => {
  key = String(key || '').trim();
  if (!/^sk-ant-[\w-]{20,}$/.test(key)) throw new Error('To nie wygląda na klucz Anthropic (zaczyna się od sk-ant-)');
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('System nie udostępnia szyfrowania — ustaw zmienną ANTHROPIC_API_KEY');
  await fs.mkdir(path.dirname(keyPath()), { recursive: true });
  await fs.writeFile(keyPath(), await safeStorage.encryptStringAsync(key));
  return keySource();
});
handle('assistant:clearKey', async () => { await fs.rm(keyPath(), { force: true }); return keySource(); });
handle('assistant:consent', async (yes) => { await writeState({ aiConsent: !!yes }); return !!yes; });
handle('assistant:send', async (text, context) => {
  requireRoot();
  if (!(await readState()).aiConsent) throw new Error('Najpierw zaakceptuj przesyłanie danych do Anthropic');
  if (assistant.busy) throw new Error('Asystent jeszcze odpowiada');
  // Wynik płynie zdarzeniami assistant:event; send() sam zgłasza swoje błędy oknu.
  assistant.send(String(text), String(context || ''), await readApiKey()).catch((err) => win?.webContents.send('assistant:event', { type: 'error', kind: 'other', message: err.message }));
  return true;
});
handle('assistant:stop', () => { assistant.stop(); return true; });
handle('assistant:reset', () => { assistant.reset(); return true; });
handle('assistant:apply', (id) => assistant.apply(id));
handle('heal:apply', async (id) => (await loadHealer()).applyReport(requireRoot(), id));
handle('heal:undo', async (id) => (await loadHealer()).undoReport(requireRoot(), id));
handle('heal:list', async () => (await loadHealer()).listReports(requireRoot()));

// ——— dyktowanie: Whisper lokalnie w osobnym procesie ———
const modelsDir = () => process.env.HEALFORGE_MODELS_DIR || path.join(app.getPath('userData'), 'models'); // zmienna: testy bez ponownego pobierania
let speech = null;
let speechSeq = 0;
const speechPending = new Map();
function speechProcess() {
  if (speech) return speech;
  speech = utilityProcess.fork(path.join(here, 'src', 'speech-worker.js'), [], { serviceName: 'Healforge — rozpoznawanie mowy' });
  speech.on('message', (msg) => {
    if (msg.type === 'progress') { win?.webContents.send('speech:progress', msg); return; }
    const p = speechPending.get(msg.id);
    if (!p) return;
    speechPending.delete(msg.id);
    if (msg.ok) p.resolve(msg.value); else p.reject(new Error(msg.error));
  });
  speech.on('exit', () => {
    speech = null;
    for (const p of speechPending.values()) p.reject(new Error('Proces rozpoznawania mowy się zatrzymał — spróbuj ponownie'));
    speechPending.clear();
  });
  speech.postMessage({ type: 'init', cacheDir: modelsDir() });
  return speech;
}
handle('speech:transcribe', (audio, lang) => {
  if (!(audio instanceof Float32Array) || audio.length > 16000 * 600) throw new Error('Nieprawidłowe nagranie (maks. 10 minut)');
  const id = ++speechSeq;
  return new Promise((resolve, reject) => {
    speechPending.set(id, { resolve, reject });
    speechProcess().postMessage({ type: 'transcribe', id, audio, lang });
  });
});
handle('speech:status', async () => {
  const file = path.join(modelsDir(), ...SPEECH_MODEL.split('/'), 'onnx', 'decoder_model_merged_quantized.onnx');
  const ready = await fs.access(file).then(() => true, () => false);
  return { model: SPEECH_MODEL, ready };
});
app.on('before-quit', () => speech?.kill());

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
  // Opcjonalnie: próbka mowy (WAV PCM16 mono 16 kHz) do sprawdzenia dyktowania całą ścieżką okno → proces mowy.
  if (process.env.SMOKE_SPEECH_WAV) {
    const buf = await fs.readFile(process.env.SMOKE_SPEECH_WAV);
    const start = buf.indexOf('data') + 8;
    const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset + start, buf.byteOffset + start + ((buf.length - start) & ~1)));
    info.speechSample = Float32Array.from(pcm, (v) => v / 32768);
  }
  win.webContents.send('smoke:start', info);
  const out = process.env.SMOKE_OUT || path.join(os.tmpdir(), 'ff-smoke.png');
  const done = new Promise((resolve) => ipcMain.once('smoke:done', (_e, result) => resolve(result)));
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 240_000));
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
  // Mikrofon tylko dla naszego okna (dyktowanie); reszta uprawnień odrzucona.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => {
    cb(permission === 'media' && (details.mediaTypes || []).every((t) => t === 'audio'));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');
  await createWindow();
  if (SMOKE) await smoke();
});
app.on('window-all-closed', () => app.quit());
