-- 002_composite_pks_and_indexes.sql
-- Upgrades legacy single-column primary keys on trip_expenses and trip_settlements
-- to composite (trip_id, id) keys safely without data loss.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'trip_expenses'
      AND c.contype = 'p'
      AND array_length(c.conkey, 1) = 1
  ) THEN
    ALTER TABLE trip_expenses DROP CONSTRAINT trip_expenses_pkey;
    ALTER TABLE trip_expenses ADD PRIMARY KEY (trip_id, id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'trip_settlements'
      AND c.contype = 'p'
      AND array_length(c.conkey, 1) = 1
  ) THEN
    ALTER TABLE trip_settlements DROP CONSTRAINT trip_settlements_pkey;
    ALTER TABLE trip_settlements ADD PRIMARY KEY (trip_id, id);
  END IF;
END $$;
