// Healforge — interakcja „Zepsuj mi kod”.
// Przykładowe błędy poniżej to dane demonstracyjne, nie wyniki prawdziwych sesji.
(function () {
  'use strict';

  var EN = (document.documentElement.lang || 'pl').slice(0, 2) === 'en';

  // Teksty interfejsu w obu językach (strona PL: /index.html, EN: /en/index.html).
  var T = EN ? {
    demoStatus: function (file, proof, count) { return 'Demo data. Error in ' + file + ' fixed. ' + proof + '. Fixed this session: ' + count + '.'; },
    invalidEmail: 'Enter a valid email address.',
    needConsent: 'Tick the consent box so we can email you about the launch.',
    saving: 'Saving…',
    ok: "You're on the list. We'll write when Healforge is ready.",
    fail: "Signups aren't live on this server yet. Please try again soon.",
    refTitle: 'Your invite link',
    refLead: 'Know someone who fights failing tests? Send them your link yourself. You decide who gets it.',
    copy: 'Copy link', copied: 'Copied', copyFail: 'Select the link and copy it manually.',
    refCount: function (n) { return n === 1 ? '1 person joined from your link.' : n + ' people joined from your link.'; },
    shareText: 'Healforge: an editor that fixes failing tests in an isolated copy and proves the fix. Join the waitlist:'
  } : {
    demoStatus: function (file, proof, count) { return 'Dane demonstracyjne. Błąd w pliku ' + file + ' naprawiony. ' + proof + '. Naprawione w tej sesji: ' + count + '.'; },
    invalidEmail: 'Podaj poprawny adres e-mail.',
    needConsent: 'Zaznacz zgodę, żebyśmy mogli napisać o starcie.',
    saving: 'Zapisuję…',
    ok: 'Jesteś na liście. Napiszemy, gdy Healforge będzie gotowy.',
    fail: 'Zapisy jeszcze nie działają na tym serwerze. Spróbuj ponownie wkrótce.',
    refTitle: 'Twój link polecający',
    refLead: 'Znasz kogoś, kogo męczą padające testy? Wyślij mu swój link. To Ty decydujesz, komu.',
    copy: 'Kopiuj link', copied: 'Skopiowano', copyFail: 'Zaznacz link i skopiuj go ręcznie.',
    refCount: function (n) { return n === 1 ? 'Z Twojego linku zapisała się 1 osoba.' : 'Z Twojego linku zapisało się osób: ' + n + '.'; },
    shareText: 'Healforge: edytor, który naprawia padające testy w izolowanej kopii projektu i udowadnia poprawkę. Lista oczekujących:'
  };

  var ERRORS = [
    {
      file: 'orders.ts',
      message: "TypeError: Cannot read properties of undefined (reading 'length')",
      before: 'const total = order.items.length;',
      after: 'const total = order.items?.length ?? 0;',
      proof: EN ? 'Tests: 42 of 42 passing' : 'Testy: 42 z 42 przechodzi'
    },
    {
      file: 'users.controller.ts',
      message: 'ReferenceError: userId is not defined',
      before: 'return db.users.find(userId);',
      after: 'const { userId } = req.params;\nreturn db.users.find(userId);',
      proof: EN ? 'Tests: 18 of 18 passing' : 'Testy: 18 z 18 przechodzi'
    },
    {
      file: 'search.ts',
      message: "TS2345: Argument of type 'string' is not assignable to parameter of type 'number'",
      before: 'paginate(results, req.query.limit);',
      after: 'paginate(results, Number(req.query.limit) || 20);',
      proof: EN ? 'Build OK · tests: 9 of 9' : 'Kompilacja OK · testy: 9 z 9'
    },
    {
      file: 'report.py',
      message: "ModuleNotFoundError: No module named 'pandas'",
      before: EN ? '# requirements.txt without pandas' : '# requirements.txt bez pandas',
      after: '# requirements.txt\npandas==2.2.3',
      proof: EN ? 'Sandbox: install and tests OK' : 'Sandbox: instalacja i testy OK'
    },
    {
      file: 'cart.tsx',
      message: 'Warning: Each child in a list should have a unique "key" prop',
      before: '{items.map((it) => <Row item={it} />)}',
      after: '{items.map((it) => <Row key={it.id} item={it} />)}',
      proof: EN ? 'Warning gone · tests: 31 of 31' : 'Ostrzeżenie zniknęło · testy: 31 z 31'
    }
  ];

  function init() {
    var button = document.getElementById('break-btn');
    if (!button) return;

    var el = {
      count: document.getElementById('fix-count'),
      file: document.getElementById('err-file'),
      message: document.getElementById('err-message'),
      before: document.getElementById('err-before'),
      after: document.getElementById('err-after'),
      proof: document.getElementById('err-proof'),
      status: document.getElementById('demo-status'),
      panes: document.querySelector('.demo__panes')
    };

    // Stan początkowy zgodny z HTML: pierwszy błąd, licznik = 1.
    var state = { i: 0, count: 1 };

    function render() {
      var err = ERRORS[state.i % ERRORS.length];
      el.count.textContent = String(state.count);
      el.file.textContent = err.file;
      el.message.textContent = err.message;
      el.before.textContent = err.before;
      el.after.textContent = err.after;
      el.proof.textContent = err.proof;

      // Krótki komunikat dla czytników ekranu (aria-live="polite").
      el.status.textContent = T.demoStatus(err.file, err.proof, state.count);

      // Restart animacji paneli (wyłączana przez prefers-reduced-motion w CSS).
      el.panes.classList.remove('is-swapping');
      void el.panes.offsetWidth;
      el.panes.classList.add('is-swapping');
    }

    button.addEventListener('click', function () {
      state.i += 1;
      state.count += 1;
      render();
    });
  }

  // Lista oczekujących: POST na data-endpoint (domyślnie /api/waitlist — funkcja Cloudflare Pages zapisująca do D1).
  // Gdy odbiorca nie przyjmie zgłoszenia, strona mówi o tym wprost — nie udaje sukcesu.
  function initWaitlist() {
    var form = document.querySelector('.waitlist__form');
    if (!form) return;
    var status = document.getElementById('wl-status');
    var email = form.elements.email;
    var consent = form.elements.consent;
    var submit = form.querySelector('.waitlist__submit');

    // Źródło wejścia (utm_source, link polecający) — do mierzenia kanałów marketingowych.
    var refCode = '';
    try {
      var params = new URLSearchParams(window.location.search);
      var r = (params.get('ref') || '').toLowerCase();
      if (/^[a-z0-9]{8}$/.test(r)) refCode = r;
      var refHost = ''; try { refHost = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { refHost = ''; }
      form.elements.source.value = (params.get('utm_source') || (refCode ? 'referral' : '') || refHost || 'direct').slice(0, 120);
    } catch (e) { /* brak URLSearchParams — pole zostaje puste */ }

    function say(text, state) {
      status.textContent = text;
      status.setAttribute('data-state', state);
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (form.elements.company.value) return; // pułapka na boty

      var valid = email.value.trim() !== '' && email.checkValidity();
      email.setAttribute('aria-invalid', valid ? 'false' : 'true');
      if (!valid) { say(T.invalidEmail, 'error'); email.focus(); return; }
      if (!consent.checked) { say(T.needConsent, 'error'); consent.focus(); return; }

      var data = new FormData(form);
      data.append('lang', document.documentElement.lang || '');
      if (refCode) data.append('ref', refCode);
      var endpoint = form.getAttribute('data-endpoint') || '/api/waitlist';
      var request = fetch(endpoint, { method: 'POST', headers: { Accept: 'application/json' }, body: data });

      submit.disabled = true;
      say(T.saving, 'pending');
      request
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json().catch(function () { return {}; });
        })
        .then(function (body) {
          form.reset();
          say(T.ok, 'ok');
          if (body && /^[a-z0-9]{8}$/.test(body.code || '')) showReferral(form, body.code);
        })
        .catch(function () {
          say(T.fail, 'error');
        })
        .then(function () { submit.disabled = false; });
    });
  }

  // Link polecający: udostępnia go sam zapisany, ze swojego konta. My niczego nie wysyłamy.
  function showReferral(form, code) {
    var old = document.getElementById('referral');
    if (old) old.remove();
    var base = window.location.origin + (EN ? '/en/' : '/');
    var link = base + '?ref=' + code;
    var box = document.createElement('div');
    box.id = 'referral';
    box.className = 'referral';
    var h = document.createElement('h3'); h.className = 'referral__title'; h.textContent = T.refTitle;
    var p = document.createElement('p'); p.className = 'referral__lead'; p.textContent = T.refLead;
    var row = document.createElement('div'); row.className = 'referral__row';
    var input = document.createElement('input'); input.className = 'referral__link'; input.readOnly = true; input.value = link;
    input.setAttribute('aria-label', T.refTitle);
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn-primary referral__copy'; btn.textContent = T.copy;
    btn.addEventListener('click', function () {
      input.select();
      var done = function () { btn.textContent = T.copied; setTimeout(function () { btn.textContent = T.copy; }, 2000); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { btn.textContent = T.copyFail; });
      else btn.textContent = T.copyFail;
    });
    row.appendChild(input); row.appendChild(btn);
    var share = document.createElement('p'); share.className = 'referral__share';
    var text = encodeURIComponent(T.shareText);
    var url = encodeURIComponent(link);
    [['X', 'https://x.com/intent/post?text=' + text + '&url=' + url],
     ['LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url=' + url],
     ['Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + url]].forEach(function (s) {
      var a = document.createElement('a'); a.href = s[1]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = s[0];
      share.appendChild(a);
    });
    var count = document.createElement('p'); count.className = 'referral__count'; count.setAttribute('aria-live', 'polite');
    box.appendChild(h); box.appendChild(p); box.appendChild(row); box.appendChild(share); box.appendChild(count);
    form.parentNode.insertBefore(box, form.nextSibling);
    fetch('/api/referrals?code=' + code, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) count.textContent = T.refCount(j.count); })
      .catch(function () {});
  }

  function start() { init(); initWaitlist(); }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
