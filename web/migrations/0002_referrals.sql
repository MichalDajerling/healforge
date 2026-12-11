-- Polecenia: każdy zapisany dostaje własny kod; zapisujemy, kto kogo polecił.
ALTER TABLE signups ADD COLUMN ref_code TEXT;
ALTER TABLE signups ADD COLUMN referred_by TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS signups_ref_code ON signups(ref_code);
CREATE INDEX IF NOT EXISTS signups_referred_by ON signups(referred_by);
