-- Wersja treści zgody, którą zobaczyła osoba zapisująca się (rozliczalność, art. 7 ust. 1 RODO).
ALTER TABLE signups ADD COLUMN consent_version TEXT NOT NULL DEFAULT '';
