# FlowForge — strona główna i lista oczekujących

Hosting: **Cloudflare Pages** (darmowy plan). Zgłoszenia zapisuje funkcja `functions/api/waitlist.js` do bazy **Cloudflare D1** (też darmowej).

| Ścieżka | Co to jest |
|---|---|
| `public/` | wszystko, co trafia do internetu: `index.html` (PL), `en/` (EN), `styles.css`, `app.js`, `privacy.html`, `404.html`, `_headers`, obrazki `og*.png` |
| `functions/api/waitlist.js` | `POST /api/waitlist`: sprawdza e-mail i zgodę, odsiewa boty, zapisuje do D1 bez duplikatów |
| `schema.sql` | tabela `signups` |
| `wrangler.toml` | konfiguracja Cloudflare (nazwa projektu, baza) |

## Darmowe limity (stan na 11.12.2026)

- Strona statyczna: bez limitu ruchu.
- Funkcja zapisu: 100 000 wywołań na dobę, wspólnie z innymi funkcjami na koncie. Wywołanie następuje tylko przy wysłaniu formularza.
- D1: 100 000 zapisanych wierszy na dobę, 5 GB miejsca. Jedno zgłoszenie to kilka wierszy, bo liczą się też indeksy.

Na 10 000 zapisów w tydzień to wystarcza z dużym zapasem. Po przekroczeniu limitu dobowego zapisy zwracają błąd do północy UTC, a strona uczciwie o tym informuje.

## Pierwsze wdrożenie (ok. 5 minut)

Z katalogu `web/`:

```sh
npm install                     # raz; instaluje wrangler
npx wrangler login              # otwiera przeglądarkę: załóż konto Cloudflare albo się zaloguj
npm run db:create               # tworzy bazę; skopiuj database_id z wyniku do wrangler.toml
npm run db:init                 # tworzy tabelę signups
npm run deploy                  # publikuje stronę i funkcję
```

Przy pierwszym `deploy` wrangler zapyta o nazwę projektu (zostaw `healforge`) i gałąź produkcyjną (zostaw domyślną). Adres strony to `https://<projekt>.pages.dev`.

Kolejne wdrożenia: tylko `npm run deploy`.

## Zgłoszenia

```sh
npm run signups:count           # ile osób jest na liście
npm run signups:sources         # skąd przyszli (utm_source)
npm run signups:export          # zrzut do signups.sql (plik nie trafia do gita)
```

Linki kampanii dodawaj z `?utm_source=<kanał>`, np. `?utm_source=hn` albo `?utm_source=tiktok`.

## Uruchomienie lokalne (bez konta)

```sh
npm run db:init:local
npm run dev                     # http://127.0.0.1:8788
```

## Przed udostępnieniem

- Uzupełnij administratora danych i e-mail kontaktowy w `public/privacy.html`, a potem usuń z niej oznaczenie „SZKIC”.
- Po pierwszym wdrożeniu wpisz pełny adres obrazka w `og:image` (np. `https://healforge.pages.dev/og.png`), żeby podgląd linków działał na X, LinkedIn i Slacku.
- Własna domena: Cloudflare → Workers & Pages → projekt → Custom domains.
