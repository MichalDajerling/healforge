import { spawn } from 'node:child_process';
import { m } from './i18n.js';

const SECRET_VAR = /(KEY|TOKEN|SECRET|PASSWORD)/i;

/**
 * Kopia środowiska bez zmiennych wyglądających na sekrety.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function safeEnv(env = process.env) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !SECRET_VAR.test(name)) out[name] = value;
  }
  // Zmienne runnera testów rodzica zmieniłyby zachowanie (i kod wyjścia) testów projektu.
  delete out.NODE_TEST_CONTEXT;
  out.NO_COLOR = '1';
  out.FORCE_COLOR = '0';
  return out;
}

/**
 * Uruchamia komendę powłoki i zbiera połączone stdout+stderr.
 * @param {string} cmd
 * @param {{ cwd: string, env?: Record<string,string>, timeoutMs?: number }} opts
 * @returns {Promise<{ code: number, output: string, ms: number, timedOut: boolean }>}
 */
export function runCommand(cmd, { cwd, env = safeEnv(), timeoutMs = 300_000 }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = '';
    let timedOut = false;
    let settled = false;
    const child = spawn(cmd, { cwd, env, shell: true, windowsHide: true });
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, output, ms: Date.now() - started, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      output += `\n[healer] ${m.timeout(timeoutMs)}\n`;
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', (err) => { output += `\n[healer] ${err.message}\n`; finish(127); });
    child.on('close', (code) => finish(code ?? 1));
  });
}
