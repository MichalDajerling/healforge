/* global require, monaco */
'use strict';
{
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const c of kids) if (c != null) n.append(c);
    return n;
  };

  const S = {
    project: null,          // { root, name, testCmd }
    tabs: new Map(),        // path -> { model, savedVersion, view }
    active: null,
    expanded: new Set(['']),
    files: null,
    healing: false,
    report: null,           // ostatni raport naprawy
    flowStart: null,
    flowTimer: null,
  };
  let editor, diffEditor;

  // ——— komunikaty ———
  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
  }
  const status = (msg) => { $('st-msg').textContent = msg; };
  async function call(promise) {
    const r = await promise;
    if (!r.ok) throw new Error(r.error);
    return r.value;
  }

  // ——— Monaco ———
  function loadMonaco() {
    return new Promise((resolve, reject) => {
      require.config({ paths: { vs: '../node_modules/monaco-editor/min/vs' } });
      require(['vs/editor/editor.main'], resolve, reject);
    });
  }

  function initEditors() {
    monaco.editor.defineTheme('ff', {
      base: 'vs', inherit: true,
      // Pełne kolorowanie składni (kontrast ≥ 4.5:1 na białym tle).
      rules: [
        { token: '', foreground: '1F2328' },
        { token: 'comment', foreground: '6A737D', fontStyle: 'italic' },
        { token: 'comment.doc', foreground: '5C6F5C', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'C0157A', fontStyle: 'bold' },
        { token: 'keyword.flow', foreground: 'C0157A', fontStyle: 'bold' },
        { token: 'storage', foreground: 'C0157A' },
        { token: 'string', foreground: '0B7A3E' },
        { token: 'string.escape', foreground: '8A5A00' },
        { token: 'string.key.json', foreground: '1D4ED8' },
        { token: 'string.value.json', foreground: '0B7A3E' },
        { token: 'number', foreground: 'B45309' },
        { token: 'constant', foreground: 'B45309' },
        { token: 'regexp', foreground: 'A21CAF' },
        { token: 'type', foreground: '0E7490' },
        { token: 'type.identifier', foreground: '0E7490', fontStyle: 'bold' },
        { token: 'identifier', foreground: '1F2328' },
        { token: 'variable', foreground: '9A3412' },
        { token: 'variable.predefined', foreground: '6D28D9' },
        { token: 'predefined', foreground: '6D28D9' },
        { token: 'annotation', foreground: '6D28D9' },
        { token: 'metatag', foreground: '6D28D9' },
        { token: 'delimiter', foreground: '57606A' },
        { token: 'delimiter.bracket', foreground: '57606A' },
        { token: 'operator', foreground: 'C2410C' },
        { token: 'tag', foreground: '1D4ED8', fontStyle: 'bold' },
        { token: 'attribute.name', foreground: '9A3412' },
        { token: 'attribute.value', foreground: '0B7A3E' },
        { token: 'attribute.value.number', foreground: 'B45309' },
        { token: 'attribute.value.unit', foreground: 'B45309' },
        { token: 'key', foreground: '1D4ED8' },
        { token: 'invalid', foreground: 'DC2626', fontStyle: 'underline' },
      ],
      colors: {
        'editor.lineHighlightBackground': '#fff6c2', 'editorCursor.foreground': '#2840FF', 'editor.selectionBackground': '#c9d0ff',
        'editorBracketHighlight.foreground1': '#2840FF', 'editorBracketHighlight.foreground2': '#C0157A', 'editorBracketHighlight.foreground3': '#0B7A3E',
      },
    });
    editor = monaco.editor.create($('editor'), {
      theme: 'ff', automaticLayout: true, fontSize: 14, minimap: { enabled: true },
      bracketPairColorization: { enabled: true }, guides: { bracketPairs: true },
      fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace', smoothScrolling: true, model: null,
    });
    diffEditor = monaco.editor.createDiffEditor($('diff'), { theme: 'ff', automaticLayout: true, readOnly: true, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false, fontSize: 14 });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save());
    editor.onDidChangeCursorPosition((e) => {
      $('st-pos').textContent = `Ln ${e.position.lineNumber}, Kol ${e.position.column}`;
      persistSoon();
    });
  }

  // Monaco koloruje leniwie w tle; świeże modele (zwłaszcza w podglądzie różnic) potrafią zostać czarne.
  // Wymuszamy tokenizację widocznego początku pliku, resztę Monaco dokończy samo.
  function colorize(model) {
    try { model.tokenization?.forceTokenization?.(Math.min(model.getLineCount(), 3000)); } catch { /* kolor to nie warunek działania */ }
  }

  // ——— projekt ———
  function setProject(info) {
    S.project = info;
    S.files = null;
    for (const t of S.tabs.values()) t.model.dispose();
    S.tabs.clear(); S.active = null; S.expanded = new Set(['']);
    $('ai-log').replaceChildren(el('div', { class: 'ai-empty', text: `Projekt ${info.name}. Zapytaj o jego kod — asystent widzi otwarty plik i zaznaczenie.` }));
    $('project-name').textContent = info.name;
    $('test-cmd').value = info.testCmd || '';
    for (const id of ['btn-quick', 'btn-search', 'btn-test', 'btn-heal', 'btn-flow', 'test-cmd']) $(id).disabled = false;
    $('welcome').hidden = true;
    renderTabs(); renderTree(); refreshHistory();
    call(window.ff.setState({ lastRoot: info.root, lastName: info.name, open: [], active: null }));
    status(info.testCmd ? `Komenda testów: ${info.testCmd}` : 'Nie wykryto komendy testów — wpisz ją u góry');
  }

  async function openProject() {
    try {
      const info = await call(window.ff.openProject());
      if (info) setProject(info);
    } catch (e) { toast(e.message); }
  }

  // ——— drzewo plików ———
  async function renderTree() {
    const tree = $('tree');
    tree.replaceChildren();
    async function add(rel, depth) {
      let items;
      try { items = await call(window.ff.list(rel)); } catch (e) { tree.append(el('div', { class: 'node', text: e.message })); return; }
      for (const it of items) {
        const open = S.expanded.has(it.path);
        const node = el('button', { class: `node${S.active === it.path ? ' active' : ''}`, role: 'treeitem', title: it.path, style: `padding-left:${8 + depth * 14}px` },
          el('span', { class: 'ic', text: it.dir ? (open ? '▾' : '▸') : '' }), el('span', { text: it.name }));
        node.addEventListener('click', () => {
          if (it.dir) { if (open) S.expanded.delete(it.path); else S.expanded.add(it.path); renderTree(); }
          else openFile(it.path);
        });
        tree.append(node);
        if (it.dir && open) await add(it.path, depth + 1);
      }
    }
    await add('', 0);
  }

  // ——— karty i pliki ———
  async function openFile(rel, position) {
    try {
      if (!S.tabs.has(rel)) {
        const { text, language } = await call(window.ff.read(rel));
        const model = monaco.editor.createModel(text, language, monaco.Uri.parse(`ff:///${encodeURI(rel)}`));
        colorize(model);
        const tab = { model, savedVersion: model.getAlternativeVersionId(), view: null };
        model.onDidChangeContent(() => { renderTabs(); updateDirty(); });
        S.tabs.set(rel, tab);
      }
      activate(rel);
      if (position) {
        editor.setPosition(position);
        editor.revealPositionInCenter(position);
      }
      editor.focus();
    } catch (e) { toast(`${rel}: ${e.message}`); }
  }

  function activate(rel) {
    if (S.active && S.tabs.has(S.active)) S.tabs.get(S.active).view = editor.saveViewState();
    S.active = rel;
    const tab = S.tabs.get(rel);
    showDiff(false);
    editor.setModel(tab ? tab.model : null);
    if (tab?.view) editor.restoreViewState(tab.view);
    $('st-lang').textContent = tab ? tab.model.getLanguageId() : '';
    renderTabs(); updateDirty(); renderTree(); persistSoon();
  }

  const isDirty = (rel) => { const t = S.tabs.get(rel); return !!t && t.model.getAlternativeVersionId() !== t.savedVersion; };

  function renderTabs() {
    const bar = $('tabs');
    bar.replaceChildren();
    for (const rel of S.tabs.keys()) {
      const name = rel.split('/').pop();
      const tab = el('div', { class: `tab${rel === S.active ? ' active' : ''}${isDirty(rel) ? ' dirty' : ''}`, role: 'tab', 'aria-selected': String(rel === S.active), title: rel, tabindex: '0' },
        el('span', { text: name }),
        el('button', { class: 'x', 'aria-label': `Zamknij ${name}`, text: '×', onclick: (e) => { e.stopPropagation(); closeTab(rel); } }));
      tab.addEventListener('click', () => activate(rel));
      tab.addEventListener('keydown', (e) => { if (e.key === 'Enter') activate(rel); });
      bar.append(tab);
    }
  }

  function closeTab(rel) {
    if (isDirty(rel)) { toast(`${rel} ma niezapisane zmiany — zapisz (Ctrl+S) albo cofnij je przed zamknięciem`); return; }
    const keys = [...S.tabs.keys()];
    const i = keys.indexOf(rel);
    S.tabs.get(rel).model.dispose();
    S.tabs.delete(rel);
    if (S.active === rel) {
      const next = keys[i + 1] || keys[i - 1];
      S.active = null;
      if (next && S.tabs.has(next)) activate(next); else { editor.setModel(null); renderTabs(); updateDirty(); }
    } else renderTabs();
    persistSoon();
  }

  function updateDirty() {
    const n = [...S.tabs.keys()].filter(isDirty).length;
    $('st-dirty').textContent = n ? `Niezapisane: ${n}` : '';
  }

  async function save() {
    const rel = S.active;
    if (!rel) return;
    const tab = S.tabs.get(rel);
    try {
      await call(window.ff.write(rel, tab.model.getValue()));
      tab.savedVersion = tab.model.getAlternativeVersionId();
      renderTabs(); updateDirty(); status(`Zapisano ${rel}`);
    } catch (e) { toast(`Nie zapisano: ${e.message}`); }
  }

  // Po zmianie na dysku (apply/undo) odświeża otwarte, niezmienione karty.
  async function reloadFromDisk(paths) {
    for (const rel of paths) {
      const tab = S.tabs.get(rel);
      if (!tab || isDirty(rel)) continue;
      const { text } = await call(window.ff.read(rel));
      tab.model.setValue(text);
      colorize(tab.model);
      tab.savedVersion = tab.model.getAlternativeVersionId();
    }
    renderTabs(); updateDirty();
  }

  // ——— szybkie otwieranie ———
  let quickSel = 0, quickList = [];
  function fuzzy(q, s) {
    q = q.toLowerCase(); s = s.toLowerCase();
    let i = 0, score = 0, last = -1;
    for (let j = 0; j < s.length && i < q.length; j++) if (s[j] === q[i]) { score += j === last + 1 ? 3 : 1; last = j; i++; }
    return i === q.length ? score - s.length / 100 : -1;
  }
  async function openQuick() {
    if (!S.project) return;
    if (!S.files) S.files = await call(window.ff.files());
    $('quick').hidden = false; $('quick-q').value = ''; renderQuick(); $('quick-q').focus();
  }
  function renderQuick() {
    const q = $('quick-q').value.trim();
    quickList = (q ? S.files.map((f) => [fuzzy(q, f), f]).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0]).map(([, f]) => f) : S.files).slice(0, 60);
    quickSel = 0;
    const ul = $('quick-res'); ul.replaceChildren();
    quickList.forEach((f, i) => ul.append(el('li', { text: f, 'aria-selected': String(i === 0), onclick: () => pickQuick(i) })));
  }
  function pickQuick(i) { const f = quickList[i]; $('quick').hidden = true; if (f) openFile(f); }

  // ——— wyszukiwanie w projekcie ———
  let findTimer;
  function showSideTab(which) {
    const files = which === 'files';
    $('tab-files').setAttribute('aria-selected', String(files));
    $('tab-find').setAttribute('aria-selected', String(!files));
    $('tree').hidden = !files; $('find').hidden = files;
    if (!files) $('find-q').focus();
  }
  async function runFind() {
    const q = $('find-q').value;
    const box = $('find-res');
    if (!q.trim()) { box.replaceChildren(); return; }
    box.replaceChildren(el('div', { text: 'Szukam…' }));
    try {
      const hits = await call(window.ff.search(q, { caseSensitive: $('find-case').checked }));
      box.replaceChildren(el('div', { text: hits.length ? `${hits.length}${hits.length >= 500 ? '+' : ''} trafień` : 'Brak trafień' }));
      for (const h of hits) {
        box.append(el('button', { class: 'hit', onclick: () => openFile(h.path, { lineNumber: h.line, column: h.col }) },
          el('b', { text: `${h.path}:${h.line}` }), el('code', { text: h.text })));
      }
    } catch (e) { box.replaceChildren(el('div', { text: e.message })); }
  }

  // ——— testy ———
  function showPanel(which) {
    const out = which === 'out';
    $('ptab-out').setAttribute('aria-selected', String(out));
    $('ptab-heal').setAttribute('aria-selected', String(!out));
    $('out').hidden = !out; $('hlog').hidden = out;
  }
  async function runTests() {
    const cmd = $('test-cmd').value.trim();
    if (!cmd) { toast('Wpisz komendę testów u góry, np. npm test'); $('test-cmd').focus(); return; }
    $('out').textContent = `$ ${cmd}\n`; showPanel('out');
    try { await call(window.ff.runStart(cmd)); $('btn-stop').hidden = false; status('Testy działają…'); } catch (e) { toast(e.message); }
  }

  // ——— naprawa ———
  function card(...kids) { const c = $('heal-card'); c.className = 'card'; c.replaceChildren(...kids); }

  async function heal() {
    if (S.healing) return;
    const cmd = $('test-cmd').value.trim();
    if (!cmd) { toast('Wpisz komendę testów u góry, np. npm test'); $('test-cmd').focus(); return; }
    const dirty = [...S.tabs.keys()].filter(isDirty);
    if (dirty.length) { toast(`Najpierw zapisz: ${dirty.join(', ')} — naprawa działa na plikach z dysku`); return; }
    S.healing = true; $('btn-heal').disabled = true;
    $('hlog').textContent = ''; showPanel('heal'); showRight('heal');
    card(el('span', { class: 'badge run', text: 'TRWA' }), el('p', { class: 'why', text: 'Uruchamiam testy, szukam błędu i sprawdzam poprawkę w izolowanej kopii projektu…' }));
    status('Naprawa w toku…');
    try {
      const report = await call(window.ff.heal(cmd, 'auto'));
      S.report = report;
      renderReport(report);
      refreshHistory();
      return report;
    } catch (e) {
      card(el('span', { class: 'badge bad', text: 'BŁĄD' }), el('p', { class: 'why', text: e.message }));
      return { status: 'error', error: e.message };
    } finally {
      S.healing = false; $('btn-heal').disabled = false; status('Gotowy');
    }
  }

  function renderReport(r) {
    if (r.status === 'clean') {
      card(el('span', { class: 'badge ok', text: 'CZYSTO' }), el('p', { class: 'why', text: 'Testy przechodzą — nie ma czego naprawiać.' }));
      toast('Testy przechodzą');
      return;
    }
    const notes = (r.notes || []).map((n) => el('p', { class: 'meta', text: n }));
    if (r.status !== 'verified') {
      card(el('span', { class: 'badge bad', text: 'NIE NAPRAWIONO' }),
        el('p', { class: 'why', text: r.target ? `${r.target.kind}: ${r.target.message}` : 'Nie udało się zlokalizować błędu.' }),
        ...notes, el('p', { class: 'meta', text: 'Twój kod nie został zmieniony.' }));
      return;
    }
    const a = r.attempts[r.attempts.length - 1];
    const files = [...new Set(r.edits.map((e) => e.file))];
    card(
      el('span', { class: 'badge ok', text: r.applied ? 'ZASTOSOWANO' : 'ZWERYFIKOWANO' }),
      el('p', { class: 'why', text: a.rationale }),
      el('p', { class: 'meta', text: `Pliki: ${files.join(', ')}\nPrzed: ${r.before.failCount ?? '?'} nieudanych · Po: ${r.after.failCount ?? '?'} · dostawca: ${a.provider}` }),
      ...notes,
      el('div', { class: 'row' },
        el('button', { class: 'btn', text: 'Pokaż różnicę', onclick: () => previewFix(r) }),
        r.applied
          ? el('button', { class: 'btn', text: 'Cofnij', onclick: () => undoFix(r.id) })
          : el('button', { class: 'btn btn-hot', text: 'Zastosuj', onclick: () => applyFix(r.id) })),
    );
  }

  // Zastosowanie edycji tak jak healer: dokładnie jedno wystąpienie, zachowane końce linii.
  function patched(text, edits) {
    for (const e of edits) {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const search = e.search.replace(/\r?\n/g, eol);
      const i = text.indexOf(search);
      if (i === -1) throw new Error(`Plik ${e.file} zmienił się od czasu naprawy`);
      text = text.slice(0, i) + e.replace.replace(/\r?\n/g, eol) + text.slice(i + search.length);
    }
    return text;
  }

  let diffModels = [];
  async function previewFix(r) {
    const file = r.edits[0].file;
    try {
      const { text, language } = await call(window.ff.read(file));
      const after = r.applied ? text : patched(text, r.edits.filter((e) => e.file === file));
      const before = r.applied ? '(poprawka już zastosowana — poniżej stan obecny)\n' : text;
      diffModels.forEach((m) => m.dispose());
      diffModels = [monaco.editor.createModel(before, language), monaco.editor.createModel(after, language)];
      showDiff(true);
      const updated = new Promise((res) => {
        const sub = diffEditor.onDidUpdateDiff(() => { sub.dispose(); res(); });
        setTimeout(res, 5000);
      });
      diffEditor.setModel({ original: diffModels[0], modified: diffModels[1] });
      // Monaco nie zawsze koloruje świeżo podpięte modele podglądu — wymuszamy ponowną tokenizację.
      diffModels.forEach(colorize);
      diffEditor.layout();
      $('diff-title').textContent = `Proponowana poprawka: ${file}${r.edits.length > 1 ? ` (+${r.edits.length - 1} zmian)` : ''}`;
      $('diff-apply').hidden = !!r.applied;
      $('diff-apply').onclick = () => applyFix(r.id);
      await updated;
      const change = diffEditor.getLineChanges()?.[0];
      if (change) diffEditor.getModifiedEditor().revealLineInCenter(change.modifiedStartLineNumber);
    } catch (e) { toast(e.message); }
  }
  function showDiff(on) {
    $('diff').hidden = !on; $('diffbar').hidden = !on; $('editor').hidden = on;
    if (on) $('welcome').hidden = true;
  }

  async function applyFix(id) {
    const r = S.report && S.report.id === id ? S.report : null;
    const files = r ? [...new Set(r.edits.map((e) => e.file))] : [];
    const dirty = files.filter(isDirty);
    if (dirty.length) { toast(`Zapisz najpierw: ${dirty.join(', ')}`); return; }
    try {
      const updated = await call(window.ff.healApply(id));
      S.report = updated;
      await reloadFromDisk(updated.backupFiles || files);
      showDiff(false); renderReport(updated); refreshHistory();
      toast('Zastosowano poprawkę. Możesz ją cofnąć przyciskiem Cofnij.');
    } catch (e) { toast(e.message); }
  }
  async function undoFix(id) {
    try {
      const updated = await call(window.ff.healUndo(id));
      S.report = updated;
      await reloadFromDisk(updated.backupFiles || []);
      renderReport(updated); refreshHistory();
      toast('Cofnięto poprawkę.');
    } catch (e) { toast(e.message); }
  }
  async function refreshHistory() {
    const ul = $('heal-list'); ul.replaceChildren();
    if (!S.project) return;
    try {
      const list = await call(window.ff.healList());
      if (!list.length) { ul.append(el('li', { text: 'Brak napraw w tym projekcie.' })); return; }
      for (const r of list.slice(0, 20)) {
        ul.append(el('li', {}, el('code', { text: r.id }), el('div', { text: `${r.status}${r.applied ? ' · zastosowana' : ''}${r.target ? ` · ${r.target.kind}` : ''}` })));
      }
    } catch { ul.append(el('li', { text: 'Historia niedostępna.' })); }
  }

  // ——— tryb skupienia ———
  function toggleFlow() {
    const on = !S.flowStart;
    $('app').classList.toggle('flow', on);
    $('btn-flow').setAttribute('aria-pressed', String(on));
    if (on) {
      S.flowStart = Date.now();
      $('st-flow').hidden = false;
      const tick = () => {
        const s = Math.floor((Date.now() - S.flowStart) / 1000);
        $('st-flow').textContent = `SKUPIENIE ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      };
      tick(); S.flowTimer = setInterval(tick, 1000);
      toast('Tryb skupienia: panele schowane. Wyjście: Ctrl+Shift+Enter');
    } else {
      const min = Math.round((Date.now() - S.flowStart) / 60000);
      clearInterval(S.flowTimer); S.flowStart = null; $('st-flow').hidden = true;
      toast(`Koniec skupienia: ${min} min bez przerywania.`);
    }
    editor?.focus();
  }

  // ——— „gdzie skończyłeś” ———
  let persistTimer;
  function persistSoon() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      if (!S.project) return;
      const pos = editor?.getPosition();
      window.ff.setState({
        lastRoot: S.project.root, lastName: S.project.name,
        open: [...S.tabs.keys()], active: S.active,
        cursor: pos ? { lineNumber: pos.lineNumber, column: pos.column } : null,
      });
    }, 600);
  }

  async function showResume() {
    const st = await call(window.ff.getState()).catch(() => ({}));
    if (!st.lastRoot) return;
    const box = $('resume');
    const when = st.savedAt ? new Date(st.savedAt).toLocaleString('pl-PL') : '';
    const where = st.active ? `${st.active}${st.cursor ? `, linia ${st.cursor.lineNumber}` : ''}` : 'bez otwartego pliku';
    box.replaceChildren(
      el('h2', { text: `Wróć do: ${st.lastName}` }),
      el('p', { text: `Skończyłeś na: ${where}. ${when ? `Ostatnio: ${when}.` : ''}` }),
      el('button', { class: 'btn btn-hot', text: 'Kontynuuj', onclick: () => resume(st) }),
    );
    box.hidden = false;
  }
  async function resume(st) {
    try {
      const info = await call(window.ff.openPath(st.lastRoot));
      setProject(info);
      for (const rel of st.open || []) await openFile(rel);
      if (st.active) await openFile(st.active, st.cursor || undefined);
    } catch (e) { toast(`Nie mogę otworzyć ${st.lastRoot}: ${e.message}`); }
  }

  // ——— asystent (Claude) ———
  const AI = { status: null, busy: false, bot: null, botText: '', reply: '', think: null, raf: 0, speak: false };

  function showRight(which) {
    const ai = which === 'ai';
    $('ai').hidden = !ai; $('healpane').hidden = ai; $('ai-settings').hidden = !ai;
    $('rtab-ai').setAttribute('aria-selected', String(ai));
    $('rtab-heal').setAttribute('aria-selected', String(!ai));
    if (ai && $('ai-setup').hidden) $('ai-input').focus();
  }

  async function refreshAiStatus() {
    try { AI.status = await call(window.ff.assistantStatus()); } catch { return null; }
    const st = AI.status;
    $('ai-consent').checked = st.consent;
    $('ai-keystate').textContent = {
      stored: 'Klucz zapisany na tym komputerze (zaszyfrowany).',
      env: 'Używam klucza ze zmiennej środowiskowej ANTHROPIC_API_KEY.',
      none: 'Brak zapisanego klucza. Wklej go poniżej (albo zaloguj się w terminalu: ant auth login).',
    }[st.key];
    $('ai-key-clear').hidden = st.key !== 'stored';
    return st;
  }
  function aiSetup(open) {
    $('ai-setup').hidden = !open;
    if (open) $(AI.status?.consent ? 'ai-key' : 'ai-consent').focus(); else $('ai-input').focus();
  }

  function aiContext() {
    if (!S.active || !S.tabs.has(S.active)) return '';
    const pos = editor.getPosition();
    const parts = [`[Kontekst z edytora] Otwarty plik: ${S.active}${pos ? `, kursor w linii ${pos.lineNumber}` : ''}.`];
    const sel = editor.getSelection();
    if (sel && !sel.isEmpty()) {
      const txt = editor.getModel().getValueInRange(sel).slice(0, 8000);
      parts.push(`Zaznaczenie (linie ${sel.startLineNumber}-${sel.endLineNumber}):\n\`\`\`\n${txt}\n\`\`\``);
    }
    if (isDirty(S.active)) parts.push('Plik ma niezapisane zmiany; na dysku jest starsza wersja.');
    return parts.join('\n');
  }

  async function aiSend() {
    const text = $('ai-input').value.trim();
    if (!text || AI.busy) return;
    if (!S.project) { toast('Najpierw otwórz folder projektu'); return; }
    if (!AI.status?.consent) { aiSetup(true); toast('Zaznacz zgodę na przesyłanie danych, żeby rozmawiać z asystentem'); return; }
    stopDictation();
    if (!S.files) S.files = await call(window.ff.files()).catch(() => null); // do rozpoznawania ścieżek w odpowiedzi
    $('ai-input').value = '';
    $('ai-log').querySelector('.ai-empty')?.remove();
    $('ai-log').append(el('div', { class: 'msg user', text }));
    $('ai-log').scrollTop = $('ai-log').scrollHeight;
    AI.bot = null; AI.reply = ''; AI.think = null;
    setAiBusy(true);
    try { await call(window.ff.assistantSend(text, aiContext())); } catch (e) { setAiBusy(false); aiError(e.message); }
  }
  function setAiBusy(b) {
    AI.busy = b;
    $('ai-send').textContent = b ? 'Stop' : 'Wyślij';
    $('ai-send').classList.toggle('btn-hot', !b);
    status(b ? 'Asystent pracuje…' : 'Gotowy');
  }

  function ensureBot() {
    if (!AI.bot) {
      AI.think = null;
      AI.bot = el('div', { class: 'msg bot typing' });
      AI.botText = '';
      $('ai-log').append(AI.bot);
    }
  }
  function renderBot() { AI.raf = 0; if (AI.bot) AI.bot.replaceChildren(md(AI.botText)); }
  function finishBot() {
    if (!AI.bot) return;
    cancelAnimationFrame(AI.raf); renderBot();
    AI.bot.classList.remove('typing');
    AI.reply += `${AI.botText}\n`;
    AI.bot = null;
  }
  function aiError(text) { $('ai-log').append(el('div', { class: 'msg err', text })); }

  function onAiEvent(ev) {
    const log = $('ai-log');
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    switch (ev.type) {
      case 'text':
        ensureBot(); AI.botText += ev.delta;
        if (!AI.raf) AI.raf = requestAnimationFrame(renderBot);
        break;
      case 'thinking':
        if (!AI.think) {
          AI.think = el('div');
          log.append(el('details', { class: 'think' }, el('summary', { text: 'Tok myślenia' }), AI.think));
        }
        AI.think.textContent += ev.delta;
        break;
      case 'tool': finishBot(); log.append(el('div', { class: 'step', text: `→ ${ev.label}` })); break;
      case 'step': finishBot(); AI.think = null; break;
      case 'notice': log.append(el('div', { class: 'step', text: ev.text })); break;
      case 'proposal': finishBot(); log.append(proposalCard(ev.proposal)); break;
      case 'refusal':
        finishBot(); setAiBusy(false);
        aiError('Claude nie odpowie na tę prośbę (zadziałał filtr bezpieczeństwa). Spróbuj sformułować ją inaczej.');
        break;
      case 'error': finishBot(); setAiBusy(false); aiError(aiErrorText(ev)); break;
      case 'done':
        finishBot(); setAiBusy(false);
        if (ev.stop === 'aborted') log.append(el('div', { class: 'step', text: 'Zatrzymano.' }));
        else speak(AI.reply);
        break;
    }
    if (stick) log.scrollTop = log.scrollHeight;
  }
  function aiErrorText(ev) {
    if (ev.kind === 'auth') { aiSetup(true); return 'Brak ważnego klucza API. Wklej klucz w ustawieniach asystenta.'; }
    if (ev.kind === 'rate') return 'Anthropic chwilowo ogranicza liczbę zapytań. Odczekaj chwilę i spróbuj ponownie.';
    if (ev.kind === 'network') return 'Brak połączenia z Anthropic. Sprawdź internet.';
    return `Błąd asystenta: ${ev.message}`;
  }

  // Lekki markdown: akapity, listy, nagłówki, bloki kodu, `kod` i **pogrubienie**. Budowane z węzłów DOM — bez innerHTML.
  const FILE_REF = /^([\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z0-9]+(:\d+)?$/;
  function inline(text) {
    const out = [];
    for (const part of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/)) {
      if (!part) continue;
      if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
        const code = part.slice(1, -1);
        const [file, line] = code.split(':');
        if (S.project && FILE_REF.test(code) && (S.files ? S.files.includes(file) : file.includes('/'))) {
          out.push(el('a', { class: 'ref', title: 'Otwórz w edytorze', onclick: (e) => { e.preventDefault(); openFile(file, line ? { lineNumber: +line, column: 1 } : undefined); } }, el('code', { text: code })));
        } else out.push(el('code', { text: code }));
      } else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) out.push(el('b', { text: part.slice(2, -2) }));
      else out.push(document.createTextNode(part));
    }
    return out;
  }
  function md(text) {
    const frag = document.createDocumentFragment();
    text.split('```').forEach((chunk, i) => {
      if (i % 2) { // blok kodu (także niedomknięty w trakcie strumienia)
        const nl = chunk.indexOf('\n');
        frag.append(el('pre', { text: (nl >= 0 ? chunk.slice(nl + 1) : '').replace(/\n$/, '') }));
        return;
      }
      let list = null, para = [];
      const flush = () => { if (para.length) { frag.append(el('p', {}, ...inline(para.join('\n')))); para = []; } };
      for (const line of chunk.split('\n')) {
        const item = line.match(/^\s*(?:[-*]|(\d+)\.)\s+(.*)$/);
        const head = line.match(/^#{1,4}\s+(.*)$/);
        if (item) {
          flush();
          const tag = item[1] ? 'ol' : 'ul';
          if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); frag.append(list); }
          list.append(el('li', {}, ...inline(item[2])));
        } else if (head) { flush(); list = null; frag.append(el('h4', {}, ...inline(head[1]))); }
        else if (!line.trim()) { flush(); list = null; }
        else { list = null; para.push(line); }
      }
      flush();
    });
    return frag;
  }

  function langOf(rel) {
    const ext = `.${rel.split('.').pop().toLowerCase()}`;
    return monaco.languages.getLanguages().find((l) => (l.extensions || []).includes(ext))?.id || 'plaintext';
  }
  function proposalCard(p) {
    const card = el('div', { class: 'prop' }, el('b', { text: `${p.isNew ? 'Nowy plik' : 'Propozycja zmiany'}: ${p.path}` }), el('p', { text: p.explanation }));
    card.append(el('div', { class: 'row' },
      el('button', { class: 'btn btn-sm', text: 'Pokaż różnicę', onclick: () => previewProposal(p, card) }),
      el('button', { class: 'btn btn-sm btn-hot', text: 'Zastosuj', onclick: () => applyProposal(p, card) })));
    return card;
  }
  async function previewProposal(p, card) {
    const language = langOf(p.path);
    diffModels.forEach((m) => m.dispose());
    diffModels = [monaco.editor.createModel(p.before, language), monaco.editor.createModel(p.after, language)];
    showDiff(true);
    diffEditor.setModel({ original: diffModels[0], modified: diffModels[1] });
    diffModels.forEach(colorize);
    diffEditor.layout();
    $('diff-title').textContent = `Asystent proponuje: ${p.path}`;
    $('diff-apply').hidden = !!p.applied;
    $('diff-apply').onclick = () => applyProposal(p, card);
  }
  async function applyProposal(p, card) {
    if (isDirty(p.path)) { toast(`Zapisz najpierw ${p.path} — zmiana dotyczy wersji z dysku`); return; }
    try {
      await call(window.ff.assistantApply(p.id));
      p.applied = true;
      const tab = S.tabs.get(p.path);
      if (tab) {
        // Zmiana jako zwykła edycja: Ctrl+Z ją cofa (potem Ctrl+S zapisuje cofnięcie).
        const { text } = await call(window.ff.read(p.path));
        tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text }], () => null);
        tab.savedVersion = tab.model.getAlternativeVersionId();
        activate(p.path);
      } else await openFile(p.path);
      if (p.isNew) renderTree();
      showDiff(false);
      card.classList.add('done');
      card.querySelector('.row').replaceChildren(el('span', { text: 'Zastosowano. Cofnięcie: Ctrl+Z w pliku i Ctrl+S.' }));
      toast(`Zapisano zmianę w ${p.path}`);
    } catch (e) { toast(e.message); }
  }

  // Czytanie odpowiedzi na głos (głosy systemu Windows).
  function speak(text) {
    if (!AI.speak || !text.trim() || !window.speechSynthesis) return;
    const plain = text.replace(/```[\s\S]*?(```|$)/g, ' (fragment kodu) ').replace(/[`*#]/g, '');
    const u = new SpeechSynthesisUtterance(plain);
    u.lang = 'pl-PL';
    const voice = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('pl'));
    if (voice) u.voice = voice;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }

  // ——— dyktowanie: nagranie → Whisper lokalnie (proces mowy) → tekst w polu asystenta ———
  const DICT = { state: 'idle', rec: null, stream: null, chunks: [], keep: false };
  function setMic(label, pressed, disabled = false) {
    const b = $('ai-mic');
    b.textContent = label; b.setAttribute('aria-pressed', String(pressed)); b.disabled = disabled;
  }
  async function toggleDictation() {
    if (DICT.state === 'recording') { stopDictation(true); return; }
    if (DICT.state !== 'idle') return;
    try {
      DICT.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch (e) { toast(`Brak dostępu do mikrofonu (${e.message}). Sprawdź ustawienia prywatności Windows → Mikrofon.`); return; }
    const st = await call(window.ff.speechStatus()).catch(() => ({ ready: true }));
    if (!st.ready) toast('Pierwsze dyktowanie: pobiorę model rozpoznawania mowy (~75 MB, jednorazowo). Nagranie zostaje na tym komputerze.');
    DICT.chunks = []; DICT.keep = false;
    DICT.rec = new MediaRecorder(DICT.stream);
    DICT.rec.ondataavailable = (e) => { if (e.data.size) DICT.chunks.push(e.data); };
    DICT.rec.onstop = transcribeRecording;
    DICT.rec.start();
    DICT.state = 'recording';
    setMic('Stop', true);
    status('Słucham… kliknij Stop (albo Ctrl+Shift+M), gdy skończysz');
  }
  function stopDictation(keep = false) {
    if (DICT.state !== 'recording') return;
    DICT.keep = keep;
    DICT.state = 'stopping';
    DICT.rec.stop();
    DICT.stream.getTracks().forEach((t) => t.stop());
  }
  async function transcribeRecording() {
    if (!DICT.keep) { DICT.state = 'idle'; setMic('Mów', false); status('Gotowy'); return; }
    DICT.state = 'busy';
    setMic('Rozpoznaję…', true, true);
    status('Rozpoznaję mowę…');
    try {
      const blob = new Blob(DICT.chunks, { type: DICT.rec.mimeType });
      const ctx = new AudioContext({ sampleRate: 16000 }); // Whisper oczekuje 16 kHz mono
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
      ctx.close();
      const audio = decoded.getChannelData(0);
      if (audio.length < 16000 * 0.4) { toast('Nagranie za krótkie'); return; }
      const text = await call(window.ff.transcribe(audio, 'pl'));
      if (!text) { toast('Nic nie usłyszałem — spróbuj mówić bliżej mikrofonu'); return; }
      insertDictated(text);
    } catch (e) { toast(`Rozpoznawanie mowy: ${e.message}`); }
    finally { DICT.state = 'idle'; setMic('Mów', false); status('Gotowy'); }
  }
  function insertDictated(text) {
    const box = $('ai-input');
    const { selectionStart: a, selectionEnd: b, value } = box;
    const before = value.slice(0, a);
    const glue = before && !/\s$/.test(before) ? ' ' : '';
    box.value = before + glue + text + value.slice(b);
    const caret = (before + glue + text).length;
    box.focus(); box.setSelectionRange(caret, caret);
  }

  function bindAssistant() {
    $('rtab-ai').addEventListener('click', () => showRight('ai'));
    $('rtab-heal').addEventListener('click', () => showRight('heal'));
    $('ai-settings').addEventListener('click', () => aiSetup($('ai-setup').hidden));
    $('ai-consent').addEventListener('change', async (e) => {
      await call(window.ff.assistantConsent(e.target.checked)); await refreshAiStatus();
    });
    $('ai-key-save').addEventListener('click', async () => {
      try { await call(window.ff.assistantSetKey($('ai-key').value)); $('ai-key').value = ''; await refreshAiStatus(); toast('Klucz zapisany (zaszyfrowany)'); } catch (e) { toast(e.message); }
    });
    $('ai-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('ai-key-save').click(); });
    $('ai-key-clear').addEventListener('click', async () => { await call(window.ff.assistantClearKey()); await refreshAiStatus(); toast('Usunięto zapisany klucz'); });
    $('ai-key-help').addEventListener('click', (e) => { e.preventDefault(); window.ff.openExternal('https://platform.claude.com/settings/keys'); });
    $('ai-setup-done').addEventListener('click', () => {
      if (!AI.status?.consent) { toast('Zaznacz zgodę, żeby korzystać z asystenta'); $('ai-consent').focus(); return; }
      aiSetup(false);
    });
    $('ai-form').addEventListener('submit', (e) => { e.preventDefault(); if (AI.busy) window.ff.assistantStop(); else aiSend(); });
    $('ai-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('ai-form').requestSubmit(); } });
    $('ai-new').addEventListener('click', async () => {
      await call(window.ff.assistantReset());
      setAiBusy(false); AI.bot = null;
      $('ai-log').replaceChildren(el('div', { class: 'ai-empty', text: 'Nowa rozmowa. O co chcesz zapytać?' }));
      $('ai-input').focus();
    });
    $('ai-mic').addEventListener('click', toggleDictation);
    $('ai-speak').addEventListener('click', () => {
      AI.speak = !AI.speak;
      $('ai-speak').setAttribute('aria-pressed', String(AI.speak));
      if (!AI.speak) window.speechSynthesis?.cancel();
    });
    window.ff.onAssistant(onAiEvent);
    let lastPct = -1;
    window.ff.onSpeechProgress((p) => {
      const pct = Math.floor((p.loaded / p.total) * 100);
      if (pct !== lastPct) { lastPct = pct; status(`Pobieram model mowy: ${pct}% (${Math.round(p.total / 1e6)} MB, jednorazowo)`); }
    });
    refreshAiStatus().then((st) => { if (st && (!st.consent || st.key === 'none')) $('ai-setup').hidden = false; });
  }

  // ——— zdarzenia ———
  function bind() {
    bindAssistant();
    $('btn-open').addEventListener('click', openProject);
    $('w-open').addEventListener('click', openProject);
    $('btn-quick').addEventListener('click', openQuick);
    $('btn-search').addEventListener('click', () => showSideTab('find'));
    $('tab-files').addEventListener('click', () => showSideTab('files'));
    $('tab-find').addEventListener('click', () => showSideTab('find'));
    $('find-q').addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(runFind, 250); });
    $('find-case').addEventListener('change', runFind);
    $('btn-test').addEventListener('click', runTests);
    $('btn-stop').addEventListener('click', () => window.ff.runStop());
    $('btn-heal').addEventListener('click', heal);
    $('btn-flow').addEventListener('click', toggleFlow);
    $('ptab-out').addEventListener('click', () => showPanel('out'));
    $('ptab-heal').addEventListener('click', () => showPanel('heal'));
    $('diff-close').addEventListener('click', () => showDiff(false));
    $('quick-q').addEventListener('input', renderQuick);
    $('quick-q').addEventListener('keydown', (e) => {
      const items = $('quick-res').children;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        quickSel = Math.max(0, Math.min(quickList.length - 1, quickSel + (e.key === 'ArrowDown' ? 1 : -1)));
        [...items].forEach((li, i) => li.setAttribute('aria-selected', String(i === quickSel)));
        items[quickSel]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') pickQuick(quickSel);
      else if (e.key === 'Escape') $('quick').hidden = true;
    });
    window.ff.onRunData((d) => { const o = $('out'); o.textContent += d; o.scrollTop = o.scrollHeight; });
    window.ff.onRunExit((code) => {
      $('out').textContent += `\n[zakończono, kod ${code}]\n`; $('btn-stop').hidden = true;
      status(code === 0 ? 'Testy przechodzą' : 'Testy padają — kliknij Napraw błąd');
    });
    window.ff.onHealLog((msg) => { const o = $('hlog'); o.textContent += `· ${msg}\n`; o.scrollTop = o.scrollHeight; });

    window.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'p' && !e.shiftKey) { e.preventDefault(); openQuick(); }
      else if (k === 's' && !e.shiftKey) { e.preventDefault(); save(); }
      else if (e.shiftKey && k === 'f' && S.project) { e.preventDefault(); showSideTab('find'); }
      else if (e.shiftKey && k === 'h' && S.project) { e.preventDefault(); heal(); }
      else if (e.shiftKey && k === 't' && S.project) { e.preventDefault(); runTests(); }
      else if (e.shiftKey && e.key === 'Enter' && S.project) { e.preventDefault(); toggleFlow(); }
      else if (k === 'o' && !e.shiftKey) { e.preventDefault(); openProject(); }
      else if (e.shiftKey && k === 'a') { e.preventDefault(); showRight('ai'); }
      else if (e.shiftKey && k === 'm') { e.preventDefault(); showRight('ai'); toggleDictation(); }
    });
    window.addEventListener('beforeunload', persistSoon);
  }

  // Sprawdza, że słowo kluczowe i tekst mają różne kolory w działającym edytorze.
  async function syntaxProbe() {
    const tokens = monaco.editor.tokenize('export const a = "x"; // c', 'javascript')[0].map((t) => t.type);
    let res;
    for (let i = 0; i < 20; i++) { // czekamy na wyrenderowanie (do ~2 s)
      const spans = [...document.querySelectorAll('#editor .view-line span span')];
      const color = (word) => { const s = spans.find((x) => x.textContent.trim() === word); return s ? getComputedStyle(s).color : null; };
      res = { tokens, keyword: color('export'), ident: color('toSummary') };
      if (res.keyword && res.ident) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    return res;
  }

  // ——— test dymny (npm run smoke) ———
  window.ff.onSmokeStart(async (info) => {
    try {
      await ready;
      setProject(info);
      await openFile('src/orders.js');
      const r = await heal();
      const checks = {};
      if (r && r.status === 'verified') {
        await applyFix(r.id);
        checks.applied = S.tabs.get('src/orders.js').model.getValue().includes('order.items?.length ?? 0');
        await undoFix(r.id);
        checks.undone = S.tabs.get('src/orders.js').model.getValue().includes('order.items.length;');
        checks.syntax = await syntaxProbe();
        await previewFix(S.report);
        S.report.applied = false; await previewFix(S.report); // podgląd dla zrzutu ekranu
        await new Promise((res) => setTimeout(res, 2500));
        const ds = [...document.querySelectorAll('#diff .view-line span span')].find((x) => x.textContent.trim() === 'export');
        checks.diffKeyword = ds ? getComputedStyle(ds).color : null;
      }
      // Panel asystenta na nagranych zdarzeniach (bez sieci): markdown, kroki, karta propozycji.
      showRight('ai'); $('ai-setup').hidden = true;
      $('ai-log').append(el('div', { class: 'msg user', text: 'Dlaczego toSummary wywala się na pustym zamówieniu?' }));
      AI.busy = true;
      for (const ev of [
        { type: 'tool', label: 'Czytam src/orders.js' },
        { type: 'text', delta: 'W `src/orders.js:2` funkcja czyta `order.items.length`, a zamówienie bez pozycji nie ma pola **items**.\n\n' },
        { type: 'text', delta: 'Proponuję:\n- domyślne `0` dla braku pozycji\n- bez zmian w testach\n\n```js\nconst total = order.items?.length ?? 0;\n```' },
        { type: 'proposal', proposal: { id: 'smoke', path: 'src/orders.js', explanation: 'Brak items daje 0 zamiast wyjątku.', before: 'a', after: 'b' } },
        { type: 'done', stop: 'end_turn' },
      ]) onAiEvent(ev);
      checks.assistantUi = !!document.querySelector('#ai-log a.ref') && !!document.querySelector('#ai-log pre') && !!document.querySelector('#ai-log .prop');
      // Klucz: zapis zaszyfrowany → status „stored” → usunięcie (profil tymczasowy testu, bez zapytań do API).
      await call(window.ff.assistantSetKey('sk-ant-smoke-test-000000000000000000000000'));
      const stored = (await call(window.ff.assistantStatus())).key === 'stored';
      await call(window.ff.assistantClearKey());
      const cleared = (await call(window.ff.assistantStatus())).key !== 'stored';
      checks.keyStore = stored && cleared;
      checks.assistantUi = checks.assistantUi && checks.keyStore;
      // Nagrywanie jak przy dyktowaniu, ale ze źródła syntetycznego: MediaRecorder → dekodowanie do 16 kHz.
      {
        const gen = new AudioContext();
        const osc = gen.createOscillator(); const dest = gen.createMediaStreamDestination();
        osc.connect(dest); osc.start();
        const rec = new MediaRecorder(dest.stream); const parts = [];
        rec.ondataavailable = (e) => parts.push(e.data);
        const stopped = new Promise((r) => { rec.onstop = r; });
        rec.start(); await new Promise((r) => setTimeout(r, 1200)); rec.stop(); await stopped; osc.stop(); gen.close();
        const ctx = new AudioContext({ sampleRate: 16000 });
        const decoded = await ctx.decodeAudioData(await new Blob(parts, { type: rec.mimeType }).arrayBuffer()); ctx.close();
        checks.recorder = { mime: rec.mimeType, rate: decoded.sampleRate, seconds: +(decoded.length / decoded.sampleRate).toFixed(2) };
      }
      if (info.speechSample) {
        try {
          checks.speechText = await call(window.ff.transcribe(info.speechSample, 'pl'));
          checks.speech = /wyjątek/i.test(checks.speechText);
        } catch (e) { checks.speechText = `BŁĄD: ${e.message}`; checks.speech = false; }
      }
      const colored = checks.syntax && checks.syntax.keyword && checks.syntax.keyword !== checks.syntax.ident && checks.diffKeyword === checks.syntax.keyword;
      const ok = r?.status === 'verified' && checks.applied && checks.undone && colored && checks.assistantUi && checks.speech !== false && checks.recorder?.rate === 16000 && checks.recorder.seconds > 0.3;
      window.ff.smokeDone({ status: ok ? 'verified' : 'failed', id: r?.id, checks, error: r?.error || null, tabs: [...S.tabs.keys()] });
    } catch (e) { window.ff.smokeDone({ status: 'error', error: e.message }); }
  });

  const ready = loadMonaco().then(() => { initEditors(); bind(); showResume(); status('Gotowy'); });
  ready
    .catch((e) => { document.body.prepend(el('pre', { text: `Nie udało się wczytać edytora: ${e.message || e}` })); });
}
