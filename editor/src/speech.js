// Rozpoznawanie mowy lokalnie (Whisper przez transformers.js + ONNX Runtime).
// Nagranie nie opuszcza komputera; z sieci pobierany jest tylko model, raz, do katalogu użytkownika.
import { pipeline, env } from '@huggingface/transformers';

import { SPEECH_MODEL } from './speech-model.js';

export { SPEECH_MODEL };
const LANGS = { pl: 'polish', en: 'english' };

/**
 * @param {{ cacheDir: string, onProgress?: (p: { file: string, loaded: number, total: number }) => void }} opts
 */
export function createRecognizer({ cacheDir, onProgress = () => {} }) {
  env.cacheDir = cacheDir;
  env.allowLocalModels = false; // tylko model z repozytorium, nic z dysku projektu
  let loading = null;

  const load = () => (loading ||= pipeline('automatic-speech-recognition', SPEECH_MODEL, {
    dtype: 'q8',
    device: 'cpu',
    progress_callback: (p) => {
      if (p.status === 'progress' && p.total) onProgress({ file: p.file, loaded: p.loaded, total: p.total });
    },
  }).catch((err) => { loading = null; throw err; }));

  return {
    load,
    /** @param {Float32Array} audio mono 16 kHz  @param {string} [lang] 'pl' | 'en' | inny = wykrywanie */
    async transcribe(audio, lang) {
      const asr = await load();
      const out = await asr(audio, {
        language: LANGS[lang] ?? null,
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
      });
      return String(out.text || '').trim();
    },
  };
}
