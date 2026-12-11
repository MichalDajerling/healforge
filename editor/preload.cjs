// Most między interfejsem a procesem głównym. Interfejs nie ma dostępu do Node — tylko do tych funkcji.
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch) => (fn) => {
  const h = (_e, ...a) => fn(...a);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('ff', {
  openProject: call('project:open'),
  openPath: call('project:openPath'),
  list: call('fs:list'),
  read: call('fs:read'),
  write: call('fs:write'),
  files: call('fs:files'),
  search: call('fs:search'),
  getState: call('state:get'),
  setState: call('state:set'),
  runStart: call('run:start'),
  runStop: call('run:stop'),
  onRunData: on('run:data'),
  onRunExit: on('run:exit'),
  heal: call('heal:run'),
  healApply: call('heal:apply'),
  healUndo: call('heal:undo'),
  healList: call('heal:list'),
  onHealLog: on('heal:log'),
  assistantStatus: call('assistant:status'),
  assistantSetKey: call('assistant:setKey'),
  assistantClearKey: call('assistant:clearKey'),
  assistantConsent: call('assistant:consent'),
  assistantSend: call('assistant:send'),
  assistantStop: call('assistant:stop'),
  assistantReset: call('assistant:reset'),
  assistantApply: call('assistant:apply'),
  onAssistant: on('assistant:event'),
  transcribe: call('speech:transcribe'),
  speechStatus: call('speech:status'),
  onSpeechProgress: on('speech:progress'),
  info: call('app:info'),
  openExternal: call('shell:openExternal'),
  onSmokeStart: on('smoke:start'),
  smokeDone: (result) => ipcRenderer.send('smoke:done', result),
});
