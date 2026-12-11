// Osobny proces (Electron utilityProcess) na rozpoznawanie mowy: ciężkie obliczenia nie blokują edytora.
import { createRecognizer } from './speech.js';

const port = process.parentPort;
let recognizer = null;

port.on('message', async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'init') {
      recognizer = createRecognizer({
        cacheDir: data.cacheDir,
        onProgress: (p) => port.postMessage({ type: 'progress', ...p }),
      });
      return;
    }
    if (type === 'transcribe') {
      const text = await recognizer.transcribe(data.audio, data.lang);
      port.postMessage({ id, ok: true, value: text });
    }
  } catch (err) {
    port.postMessage({ id, ok: false, error: err.message });
  }
});
