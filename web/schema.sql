-- Lista oczekujących Healforge (Cloudflare D1 / SQLite). Nowa baza: ten plik. Istniejąca: migrations/.
CREATE TABLE IF NOT EXISTS signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  editor TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  consent_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ref_code TEXT,
  referred_by TEXT NOT NULL DEFAULT '',
  consent_version TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS signups_ref_code ON signups(ref_code);
CREATE INDEX IF NOT EXISTS signups_referred_by ON signups(referred_by);
