-- ============================================================================
-- CRIMSON ARENA: SOLO DYNAMIC PRIZE POOL (NO MIN-10, MANUAL PER-RANK PAYOUT)
-- Replaces earlier automatic cancel/refund & min-10 rules.
-- Safe, idempotent migration (preserves Duo/Squad/TDM, join, deposit, withdraw & history).
-- ============================================================================

-- Remove old automatic min-10 lock/check RPC
DROP FUNCTION IF EXISTS public.solo_lock_and_check_session(TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.solo_pay_winners(TEXT, TEXT, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.calc_solo_rank_prizes(NUMERIC);

CREATE TABLE IF NOT EXISTS public.match_sessions (
  match_key            TEXT PRIMARY KEY,
  tournament_id        TEXT NOT NULL,
  match_date           DATE NOT NULL,
  match_time           TEXT NOT NULL,
  starts_at            TIMESTAMPTZ,
  mode                 TEXT NOT NULL DEFAULT 'Solo',
  status               TEXT NOT NULL DEFAULT 'open',
  commission_percent   NUMERIC(5,2) NOT NULL DEFAULT 20,
  paid_players_count   INTEGER NOT NULL DEFAULT 0,
  collection_amount    NUMERIC(12,2) NOT NULL DEFAULT 0,
  prize_pool_amount    NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_prizes_paid    NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_amount    NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_refunded       NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_ranks_count     INTEGER NOT NULL DEFAULT 0,
  frozen_player_count  INTEGER,
  frozen_collection    NUMERIC(12,2),
  frozen_at            TIMESTAMPTZ,
  cancelled_at         TIMESTAMPTZ,
  paid_at              TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure all required columns exist on pre-existing match_sessions tables
ALTER TABLE public.match_sessions
  ADD COLUMN IF NOT EXISTS tournament_id       TEXT,
  ADD COLUMN IF NOT EXISTS match_date          DATE,
  ADD COLUMN IF NOT EXISTS match_time          TEXT,
  ADD COLUMN IF NOT EXISTS starts_at           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mode                TEXT NOT NULL DEFAULT 'Solo',
  ADD COLUMN IF NOT EXISTS status              TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS commission_percent  NUMERIC(5,2) NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS paid_players_count  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS collection_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS prize_pool_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_prizes_paid   NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_refunded      NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paid_ranks_count    INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS frozen_player_count INTEGER,
  ADD COLUMN IF NOT EXISTS frozen_collection   NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS frozen_at           TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS paid_at             TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Drop old min_players column if present (no longer used)
ALTER TABLE public.match_sessions
  DROP COLUMN IF EXISTS min_players;

-- Update status CHECK constraint to allow 'partial_paid'
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.match_sessions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.match_sessions DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.match_sessions
  ADD CONSTRAINT match_sessions_status_check
  CHECK (status IN ('open', 'partial_paid', 'paid', 'cancelled_refunded'));

CREATE INDEX IF NOT EXISTS idx_match_sessions_tournament
  ON public.match_sessions (tournament_id);

CREATE TABLE IF NOT EXISTS public.wallet_ledger (
  id              BIGSERIAL PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  profile_id      TEXT NOT NULL,
  tournament_id   TEXT,
  match_key       TEXT,
  entry_type      TEXT NOT NULL CHECK (entry_type IN ('solo_refund', 'solo_prize')),
  amount          NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  balance_after   NUMERIC(12,2),
  meta            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_ledger_profile
  ON public.wallet_ledger (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_ledger_match_key
  ON public.wallet_ledger (match_key);

ALTER TABLE public.create_tournament
  ADD COLUMN IF NOT EXISTS commission_percent NUMERIC(5,2) NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS payout_model       TEXT NOT NULL DEFAULT 'legacy';

ALTER TABLE public.create_tournament
  DROP COLUMN IF EXISTS min_players;

ALTER TABLE public.tournament_joins
  ADD COLUMN IF NOT EXISTS match_key       TEXT,
  ADD COLUMN IF NOT EXISTS entry_fee_paid  NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS payment_status  TEXT NOT NULL DEFAULT 'paid',
  ADD COLUMN IF NOT EXISTS refunded_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_amount   NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_tournament_joins_match_key
  ON public.tournament_joins (match_key);

ALTER TABLE public.tournament_results
  ADD COLUMN IF NOT EXISTS match_key         TEXT,
  ADD COLUMN IF NOT EXISTS payout_model      TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS rank_position     INTEGER,
  ADD COLUMN IF NOT EXISTS prize_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paid_at           TIMESTAMPTZ;

-- Safety: one rank paid only once per session, one player paid only once per session
CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_results_solo_rank
  ON public.tournament_results (match_key, rank_position)
  WHERE match_key IS NOT NULL AND payout_model = 'solo_rank_10' AND rank_position BETWEEN 1 AND 10;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_results_solo_join
  ON public.tournament_results (match_key, join_id)
  WHERE match_key IS NOT NULL AND payout_model = 'solo_rank_10';

-- Realtime updates for live prize pool in Player App
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.match_sessions;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.tournament_joins;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- Dynamic prize formula scaled to actual joined paid players:
--   weights      = [19, 10, 5, 2, 2, 2, 2, 2, 2, 2]
--   used         = first min(10, p_player_count) weights
--   pool         = floor(collection * 80 / 100)
--   prize(r)     = floor(pool * weight / sum(used))
--   commission   = collection - sum(prizes)
CREATE OR REPLACE FUNCTION public.calc_solo_rank_prizes(
  p_collection   NUMERIC,
  p_player_count INTEGER
)
RETURNS TABLE (
  rank_pos  INTEGER,
  weight    INTEGER,
  prize_amt NUMERIC
)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_weights      CONSTANT INTEGER[] := ARRAY[19, 10, 5, 2, 2, 2, 2, 2, 2, 2];
  v_used_count   INTEGER := LEAST(10, GREATEST(COALESCE(p_player_count, 0), 0));
  v_total_weight INTEGER := 0;
  v_pool         NUMERIC := 0;
  v_i            INTEGER;
BEGIN
  IF v_used_count <= 0 OR COALESCE(p_collection, 0) <= 0 THEN
    RETURN;
  END IF;

  FOR v_i IN 1..v_used_count LOOP
    v_total_weight := v_total_weight + v_weights[v_i];
  END LOOP;

  v_pool := FLOOR(GREATEST(COALESCE(p_collection, 0), 0) * 80 / 100);

  FOR v_i IN 1..v_used_count LOOP
    rank_pos := v_i;
    weight := v_weights[v_i];
    prize_amt := FLOOR(v_pool * v_weights[v_i] / v_total_weight);
    RETURN NEXT;
  END LOOP;
END;
$$;

-- Backfill match_key & entry_fee_paid on older Solo joins if missing
-- Detects whether public.create_tournament uses tournament_id or id (and mode or game_mode).
DO $$
DECLARE
  v_pk_col   TEXT;
  v_mode_col TEXT;
  v_cols     TEXT;
BEGIN
  SELECT column_name INTO v_pk_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('tournament_id', 'id')
  ORDER BY CASE column_name WHEN 'tournament_id' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_pk_col IS NULL THEN
    SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) INTO v_cols
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'create_tournament';
    RAISE EXCEPTION 'Could not find tournament_id or id column on public.create_tournament. Found columns: %', COALESCE(v_cols, 'none');
  END IF;

  SELECT column_name INTO v_mode_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('mode', 'game_mode')
  ORDER BY CASE column_name WHEN 'mode' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_mode_col IS NULL THEN
    SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) INTO v_cols
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'create_tournament';
    RAISE EXCEPTION 'Could not find mode or game_mode column on public.create_tournament. Found columns: %', COALESCE(v_cols, 'none');
  END IF;

  EXECUTE format(
    $q$
    UPDATE public.tournament_joins j
    SET match_key = j.tournament_id::text || '|' ||
                    COALESCE(to_char(t.date::date, 'YYYY-MM-DD'), '') || '|' ||
                    LEFT(COALESCE(t.time::text, '00:00'), 5),
        entry_fee_paid = COALESCE(j.entry_fee_paid, t.entry_fee, 0)
    FROM public.create_tournament t
    WHERE j.tournament_id::text = t.%I::text
      AND j.match_key IS NULL
      AND t.date IS NOT NULL
      AND LOWER(COALESCE(t.%I::text, '')) = 'solo'
    $q$,
    v_pk_col,
    v_mode_col
  );
END $$;

-- ============================================================================
-- RPC 1: Manual single-rank payout (freezes calculation on the FIRST payment)
-- - Never trusts frontend amounts
-- - One rank paid only once per session
-- - One player gets only one prize per session
-- - Blocked if session was cancelled & refunded
-- ============================================================================
CREATE OR REPLACE FUNCTION public.solo_pay_single_rank(
  p_tournament_id TEXT,
  p_match_key     TEXT,
  p_rank          INTEGER,
  p_join_id       TEXT,
  p_admin_id      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t              RECORD;
  v_t_json         JSONB;
  v_pk_col         TEXT;
  v_status_col     TEXT;
  v_mode           TEXT;
  v_type           TEXT;
  v_entry_fee      NUMERIC(12,2) := 0;
  v_match_date     DATE;
  v_match_time     TEXT;
  v_match_key      TEXT;
  v_starts_at      TIMESTAMPTZ;
  v_session        public.match_sessions%ROWTYPE;
  v_eff_count      INTEGER := 0;
  v_eff_collection NUMERIC(12,2) := 0;
  v_used_count     INTEGER := 0;
  v_pool           NUMERIC(12,2) := 0;
  v_sum_prizes     NUMERIC(12,2) := 0;
  v_commission     NUMERIC(12,2) := 0;
  v_prize          NUMERIC(12,2) := 0;
  v_join           RECORD;
  v_new_balance    NUMERIC(12,2);
  v_ledger_id      BIGINT;
  v_paid_ranks     INTEGER := 0;
  v_total_paid     NUMERIC(12,2) := 0;
  v_new_status     TEXT;
BEGIN
  IF p_rank IS NULL OR p_rank < 1 OR p_rank > 10 THEN
    RAISE EXCEPTION 'Rank must be between 1 and 10.';
  END IF;

  IF NULLIF(TRIM(p_join_id), '') IS NULL THEN
    RAISE EXCEPTION 'join_id is required.';
  END IF;

  SELECT column_name INTO v_pk_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('tournament_id', 'id')
  ORDER BY CASE column_name WHEN 'tournament_id' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_pk_col IS NULL THEN
    RAISE EXCEPTION 'Could not find tournament_id or id column on public.create_tournament.';
  END IF;

  SELECT column_name INTO v_status_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('status', 'tournament_status')
  ORDER BY CASE column_name WHEN 'status' THEN 1 ELSE 2 END
  LIMIT 1;

  EXECUTE format(
    'SELECT * FROM public.create_tournament WHERE %I::text = $1 FOR UPDATE',
    v_pk_col
  )
  INTO v_t
  USING p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament not found: %', p_tournament_id;
  END IF;

  v_t_json := to_jsonb(v_t);
  v_mode := LOWER(COALESCE(v_t_json->>'mode', v_t_json->>'game_mode', ''));
  v_type := LOWER(COALESCE(v_t_json->>'type', v_t_json->>'match_type', 'classic'));
  v_entry_fee := COALESCE(NULLIF(v_t_json->>'entry_fee', '')::numeric, 0);

  IF v_mode <> 'solo' OR v_type = 'tdm' THEN
    RAISE EXCEPTION 'solo_pay_single_rank is only for Solo mode tournaments.';
  END IF;

  v_match_date := COALESCE(NULLIF(TRIM(COALESCE(v_t_json->>'date', '')), '')::date, CURRENT_DATE);
  v_match_time := LEFT(COALESCE(NULLIF(TRIM(COALESCE(v_t_json->>'time', '')), ''), '00:00'), 5);
  v_match_key  := COALESCE(NULLIF(TRIM(p_match_key), ''), p_tournament_id || '|' || to_char(v_match_date, 'YYYY-MM-DD') || '|' || v_match_time);
  v_starts_at  := (to_char(v_match_date, 'YYYY-MM-DD') || ' ' || v_match_time || ':00+05:30')::timestamptz;

  INSERT INTO public.match_sessions (
    match_key, tournament_id, match_date, match_time, starts_at, mode, status, commission_percent
  )
  VALUES (
    v_match_key, p_tournament_id, v_match_date, v_match_time, v_starts_at, 'Solo', 'open', 20
  )
  ON CONFLICT (match_key) DO NOTHING;

  SELECT * INTO v_session
  FROM public.match_sessions
  WHERE match_key = v_match_key
  FOR UPDATE;

  IF v_session.status = 'cancelled_refunded' THEN
    RAISE EXCEPTION 'This match session has been cancelled and refunded. Payouts are blocked.';
  END IF;

  -- Check duplicate rank payment
  IF EXISTS (
    SELECT 1 FROM public.tournament_results
    WHERE match_key = v_match_key
      AND payout_model = 'solo_rank_10'
      AND rank_position = p_rank
  ) THEN
    RAISE EXCEPTION 'Rank #% has already been paid for this session.', p_rank;
  END IF;

  -- Check duplicate player payment
  IF EXISTS (
    SELECT 1 FROM public.tournament_results
    WHERE match_key = v_match_key
      AND payout_model = 'solo_rank_10'
      AND join_id::text = TRIM(p_join_id)
  ) THEN
    RAISE EXCEPTION 'This player has already received a prize for this session.';
  END IF;

  -- Freeze calculation snapshot on the FIRST payment
  IF v_session.frozen_at IS NULL THEN
    SELECT COUNT(*)::integer,
           COALESCE(SUM(COALESCE(entry_fee_paid, v_entry_fee, 0)), 0)
      INTO v_eff_count, v_eff_collection
    FROM public.tournament_joins
    WHERE tournament_id::text = p_tournament_id
      AND (match_key = v_match_key OR match_key IS NULL)
      AND LOWER(COALESCE(payment_status, 'paid')) = 'paid'
      AND LOWER(COALESCE(status, 'registered')) NOT IN ('rejected', 'refunded', 'cancelled')
      AND refunded_at IS NULL;

    IF v_eff_count <= 0 THEN
      RAISE EXCEPTION 'No active paid players found for this match session.';
    END IF;
  ELSE
    v_eff_count := v_session.frozen_player_count;
    v_eff_collection := v_session.frozen_collection;
  END IF;

  v_used_count := LEAST(10, v_eff_count);
  IF p_rank > v_used_count THEN
    RAISE EXCEPTION 'Rank #% is not eligible for a prize with % joined player(s).', p_rank, v_eff_count;
  END IF;

  v_pool := FLOOR(v_eff_collection * 80 / 100);
  SELECT COALESCE(SUM(prize_amt), 0) INTO v_sum_prizes
  FROM public.calc_solo_rank_prizes(v_eff_collection, v_eff_count);
  v_commission := v_eff_collection - v_sum_prizes;

  SELECT prize_amt INTO v_prize
  FROM public.calc_solo_rank_prizes(v_eff_collection, v_eff_count)
  WHERE rank_pos = p_rank;

  -- Validate selected player is an active paid join in this session
  SELECT * INTO v_join
  FROM public.tournament_joins
  WHERE id::text = TRIM(p_join_id)
    AND tournament_id::text = p_tournament_id
    AND (match_key = v_match_key OR match_key IS NULL)
    AND LOWER(COALESCE(payment_status, 'paid')) = 'paid'
    AND LOWER(COALESCE(status, 'registered')) NOT IN ('rejected', 'refunded', 'cancelled')
    AND refunded_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected player (join_id %) is not an active paid participant in this session.', p_join_id;
  END IF;

  -- Idempotent ledger insert
  INSERT INTO public.wallet_ledger (
    idempotency_key, profile_id, tournament_id, match_key, entry_type, amount, meta
  )
  VALUES (
    'prize:' || v_match_key || ':r' || p_rank::text,
    v_join.profile_id::text,
    p_tournament_id,
    v_match_key,
    'solo_prize',
    v_prize,
    jsonb_build_object(
      'join_id', v_join.id,
      'rank', p_rank,
      'admin_id', p_admin_id
    )
  )
  RETURNING id INTO v_ledger_id;

  UPDATE public.registeruser
     SET wallet_balance = COALESCE(wallet_balance, 0) + v_prize
   WHERE profile_id::text = v_join.profile_id::text
  RETURNING wallet_balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found in registeruser for profile_id: %', v_join.profile_id;
  END IF;

  UPDATE public.wallet_ledger
     SET balance_after = v_new_balance
   WHERE id = v_ledger_id;

  INSERT INTO public.tournament_results (
    tournament_id, join_id, profile_id, match_key, payout_model,
    kills, kill_amount, rank_position, is_winner,
    winner_prize, prize_amount, total_winning,
    commission_amount, status, paid_at
  )
  VALUES (
    p_tournament_id, v_join.id, v_join.profile_id, v_match_key, 'solo_rank_10',
    0, 0, p_rank, (p_rank = 1),
    v_prize, v_prize, v_prize,
    CASE WHEN v_session.frozen_at IS NULL THEN v_commission ELSE 0 END,
    'paid', NOW()
  );

  UPDATE public.tournament_joins
     SET status    = CASE WHEN p_rank = 1 THEN 'winner' ELSE 'loser' END,
         match_key = COALESCE(match_key, v_match_key)
   WHERE id = v_join.id;

  v_paid_ranks := COALESCE(v_session.paid_ranks_count, 0) + 1;
  v_total_paid := COALESCE(v_session.total_prizes_paid, 0) + v_prize;
  v_new_status := CASE WHEN v_paid_ranks >= v_used_count THEN 'paid' ELSE 'partial_paid' END;

  UPDATE public.match_sessions
     SET status              = v_new_status,
         paid_players_count  = v_eff_count,
         collection_amount   = v_eff_collection,
         prize_pool_amount   = v_pool,
         commission_amount   = v_commission,
         total_prizes_paid   = v_total_paid,
         paid_ranks_count    = v_paid_ranks,
         frozen_player_count = COALESCE(frozen_player_count, v_eff_count),
         frozen_collection   = COALESCE(frozen_collection, v_eff_collection),
         frozen_at           = COALESCE(frozen_at, NOW()),
         paid_at             = CASE WHEN v_new_status = 'paid' THEN NOW() ELSE paid_at END,
         updated_at          = NOW()
   WHERE match_key = v_match_key;

  IF v_new_status = 'paid' AND v_status_col IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.create_tournament SET %I = $1 WHERE %I::text = $2 AND COALESCE(%I::text, '''') NOT IN (''Completed'', ''Cancelled'')',
      v_status_col,
      v_pk_col,
      v_status_col
    )
    USING 'Completed', p_tournament_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'match_key', v_match_key,
    'status', v_new_status,
    'rank', p_rank,
    'join_id', v_join.id,
    'profile_id', v_join.profile_id,
    'prize_paid', v_prize,
    'paid_ranks_count', v_paid_ranks,
    'total_prizes_paid', v_total_paid,
    'frozen_player_count', v_eff_count,
    'frozen_collection', v_eff_collection,
    'prize_pool', v_pool,
    'commission', v_commission,
    'frozen_at', COALESCE(v_session.frozen_at, NOW())
  );
END;
$$;

-- ============================================================================
-- RPC 2: Manual Cancel & Refund (only allowed BEFORE any prize is paid)
-- - Blocked after first payment (frozen_at IS NOT NULL / paid_ranks_count > 0)
-- - Each player can never be refunded twice (wallet_ledger idempotency key)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.solo_manual_cancel_refund(
  p_tournament_id TEXT,
  p_match_key     TEXT,
  p_admin_id      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t            RECORD;
  v_t_json       JSONB;
  v_pk_col       TEXT;
  v_status_col   TEXT;
  v_mode         TEXT;
  v_type         TEXT;
  v_entry_fee    NUMERIC(12,2) := 0;
  v_match_date   DATE;
  v_match_time   TEXT;
  v_match_key    TEXT;
  v_starts_at    TIMESTAMPTZ;
  v_session      public.match_sessions%ROWTYPE;
  v_join         RECORD;
  v_ledger_id    BIGINT;
  v_new_balance  NUMERIC(12,2);
  v_refunded_cnt INTEGER := 0;
  v_refund_total NUMERIC(12,2) := 0;
BEGIN
  SELECT column_name INTO v_pk_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('tournament_id', 'id')
  ORDER BY CASE column_name WHEN 'tournament_id' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_pk_col IS NULL THEN
    RAISE EXCEPTION 'Could not find tournament_id or id column on public.create_tournament.';
  END IF;

  SELECT column_name INTO v_status_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('status', 'tournament_status')
  ORDER BY CASE column_name WHEN 'status' THEN 1 ELSE 2 END
  LIMIT 1;

  EXECUTE format(
    'SELECT * FROM public.create_tournament WHERE %I::text = $1 FOR UPDATE',
    v_pk_col
  )
  INTO v_t
  USING p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament not found: %', p_tournament_id;
  END IF;

  v_t_json := to_jsonb(v_t);
  v_mode := LOWER(COALESCE(v_t_json->>'mode', v_t_json->>'game_mode', ''));
  v_type := LOWER(COALESCE(v_t_json->>'type', v_t_json->>'match_type', 'classic'));
  v_entry_fee := COALESCE(NULLIF(v_t_json->>'entry_fee', '')::numeric, 0);

  IF v_mode <> 'solo' OR v_type = 'tdm' THEN
    RAISE EXCEPTION 'solo_manual_cancel_refund is only for Solo mode tournaments.';
  END IF;

  v_match_date := COALESCE(NULLIF(TRIM(COALESCE(v_t_json->>'date', '')), '')::date, CURRENT_DATE);
  v_match_time := LEFT(COALESCE(NULLIF(TRIM(COALESCE(v_t_json->>'time', '')), ''), '00:00'), 5);
  v_match_key  := COALESCE(NULLIF(TRIM(p_match_key), ''), p_tournament_id || '|' || to_char(v_match_date, 'YYYY-MM-DD') || '|' || v_match_time);
  v_starts_at  := (to_char(v_match_date, 'YYYY-MM-DD') || ' ' || v_match_time || ':00+05:30')::timestamptz;

  INSERT INTO public.match_sessions (
    match_key, tournament_id, match_date, match_time, starts_at, mode, status, commission_percent
  )
  VALUES (
    v_match_key, p_tournament_id, v_match_date, v_match_time, v_starts_at, 'Solo', 'open', 20
  )
  ON CONFLICT (match_key) DO NOTHING;

  SELECT * INTO v_session
  FROM public.match_sessions
  WHERE match_key = v_match_key
  FOR UPDATE;

  IF v_session.status = 'cancelled_refunded' THEN
    RAISE EXCEPTION 'This match session has already been cancelled and refunded.';
  END IF;

  IF v_session.frozen_at IS NOT NULL
     OR COALESCE(v_session.paid_ranks_count, 0) > 0
     OR v_session.status IN ('partial_paid', 'paid')
     OR EXISTS (
       SELECT 1 FROM public.tournament_results
       WHERE match_key = v_match_key
         AND payout_model = 'solo_rank_10'
         AND LOWER(COALESCE(status, '')) = 'paid'
     ) THEN
    RAISE EXCEPTION 'Cannot cancel and refund after a prize has already been paid for this session.';
  END IF;

  FOR v_join IN
    SELECT id,
           profile_id,
           COALESCE(entry_fee_paid, v_entry_fee, 0) AS fee_to_refund
    FROM public.tournament_joins
    WHERE tournament_id::text = p_tournament_id
      AND (match_key = v_match_key OR match_key IS NULL)
      AND LOWER(COALESCE(payment_status, 'paid')) = 'paid'
      AND LOWER(COALESCE(status, 'registered')) NOT IN ('rejected', 'refunded', 'cancelled')
      AND refunded_at IS NULL
    FOR UPDATE
  LOOP
    v_ledger_id := NULL;
    INSERT INTO public.wallet_ledger (
      idempotency_key, profile_id, tournament_id, match_key, entry_type, amount, meta
    )
    VALUES (
      'refund:' || v_join.id::text,
      v_join.profile_id::text,
      p_tournament_id,
      v_match_key,
      'solo_refund',
      v_join.fee_to_refund,
      jsonb_build_object('join_id', v_join.id, 'reason', 'manual_admin_cancel', 'admin_id', p_admin_id)
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_ledger_id;

    IF v_ledger_id IS NOT NULL THEN
      UPDATE public.registeruser
         SET wallet_balance = COALESCE(wallet_balance, 0) + v_join.fee_to_refund
       WHERE profile_id::text = v_join.profile_id::text
      RETURNING wallet_balance INTO v_new_balance;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'User not found in registeruser for profile_id: %', v_join.profile_id;
      END IF;

      UPDATE public.wallet_ledger
         SET balance_after = v_new_balance
       WHERE id = v_ledger_id;

      UPDATE public.tournament_joins
         SET status         = 'refunded',
             payment_status = 'refunded',
             refunded_at    = NOW(),
             refund_amount  = v_join.fee_to_refund,
             match_key      = COALESCE(match_key, v_match_key)
       WHERE id = v_join.id;

      v_refunded_cnt := v_refunded_cnt + 1;
      v_refund_total := v_refund_total + v_join.fee_to_refund;
    END IF;
  END LOOP;

  UPDATE public.match_sessions
     SET status         = 'cancelled_refunded',
         total_refunded = COALESCE(total_refunded, 0) + v_refund_total,
         cancelled_at   = NOW(),
         updated_at     = NOW()
   WHERE match_key = v_match_key;

  IF v_status_col IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.create_tournament SET %I = $1 WHERE %I::text = $2 AND COALESCE(%I::text, '''') NOT IN (''Completed'', ''Cancelled'')',
      v_status_col,
      v_pk_col,
      v_status_col
    )
    USING 'Cancelled', p_tournament_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'match_key', v_match_key,
    'status', 'cancelled_refunded',
    'refunded_players', v_refunded_cnt,
    'total_refunded', v_refund_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.calc_solo_rank_prizes(NUMERIC, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.calc_solo_rank_prizes(NUMERIC, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.solo_pay_single_rank(TEXT, TEXT, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solo_pay_single_rank(TEXT, TEXT, INTEGER, TEXT, TEXT) TO service_role;

-- ============================================================================
-- RPC 3: Atomic Pay All Selected (all-or-nothing single transaction)
-- - If ANY rank/player validation, duplicate check, or wallet update fails,
--   PostgreSQL rolls back the entire transaction so NOBODY is paid.
-- - Never trusts frontend amounts; recalculates everything server-side.
-- - Freezes calculation on the first payment.
-- - Every wallet credit is recorded in public.wallet_ledger with idempotency_key.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.solo_pay_all_selected(
  p_tournament_id TEXT,
  p_match_key     TEXT,
  p_assignments   JSONB,
  p_admin_id      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_t              RECORD;
  v_t_json         JSONB;
  v_pk_col         TEXT;
  v_status_col     TEXT;
  v_mode           TEXT;
  v_type           TEXT;
  v_entry_fee      NUMERIC(12,2) := 0;
  v_match_date     DATE;
  v_match_time     TEXT;
  v_match_key      TEXT;
  v_starts_at      TIMESTAMPTZ;
  v_session        public.match_sessions%ROWTYPE;
  v_eff_count      INTEGER := 0;
  v_eff_collection NUMERIC(12,2) := 0;
  v_used_count     INTEGER := 0;
  v_pool           NUMERIC(12,2) := 0;
  v_sum_prizes     NUMERIC(12,2) := 0;
  v_commission     NUMERIC(12,2) := 0;
  v_item           JSONB;
  v_rank           INTEGER;
  v_join_id        TEXT;
  v_prize          NUMERIC(12,2) := 0;
  v_join           RECORD;
  v_new_balance    NUMERIC(12,2);
  v_ledger_id      BIGINT;
  v_seen_ranks     INTEGER[] := ARRAY[]::INTEGER[];
  v_seen_joins     TEXT[] := ARRAY[]::TEXT[];
  v_batch_count    INTEGER := 0;
  v_batch_total    NUMERIC(12,2) := 0;
  v_paid_items     JSONB := '[]'::jsonb;
  v_is_first_pay   BOOLEAN := FALSE;
  v_paid_ranks     INTEGER := 0;
  v_total_paid     NUMERIC(12,2) := 0;
  v_new_status     TEXT;
BEGIN
  IF p_assignments IS NULL OR jsonb_typeof(p_assignments) <> 'array' OR jsonb_array_length(p_assignments) = 0 THEN
    RAISE EXCEPTION 'At least one rank assignment is required.';
  END IF;

  SELECT column_name INTO v_pk_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('tournament_id', 'id')
  ORDER BY CASE column_name WHEN 'tournament_id' THEN 1 ELSE 2 END
  LIMIT 1;

  IF v_pk_col IS NULL THEN
    RAISE EXCEPTION 'Could not find tournament_id or id column on public.create_tournament.';
  END IF;

  SELECT column_name INTO v_status_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'create_tournament'
    AND column_name IN ('status', 'tournament_status')
  ORDER BY CASE column_name WHEN 'status' THEN 1 ELSE 2 END
  LIMIT 1;

  EXECUTE format(
    'SELECT * FROM public.create_tournament WHERE %I::text = $1 FOR UPDATE',
    v_pk_col
  )
  INTO v_t
  USING p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament not found: %', p_tournament_id;
  END IF;

  v_t_json := to_jsonb(v_t);
  v_mode := LOWER(COALESCE(v_t_json->>'mode', v_t_json->>'game_mode', ''));
  v_type := LOWER(COALESCE(v_t_json->>'type', v_t_json->>'match_type', 'classic'));
  v_entry_fee := COALESCE(NULLIF(v_t_json->>'entry_fee', '')::numeric, 0);

  IF v_mode <> 'solo' OR v_type = 'tdm' THEN
    RAISE EXCEPTION 'solo_pay_all_selected is only for Solo mode tournaments.';
  END IF;

  v_match_date := COALESCE(NULLIF(TRIM(COALESCE(v_t_json->>'date', '')), '')::date, CURRENT_DATE);
  v_match_time := LEFT(COALESCE(NULLIF(TRIM(COALESCE(v_t_json->>'time', '')), ''), '00:00'), 5);
  v_match_key  := COALESCE(NULLIF(TRIM(p_match_key), ''), p_tournament_id || '|' || to_char(v_match_date, 'YYYY-MM-DD') || '|' || v_match_time);
  v_starts_at  := (to_char(v_match_date, 'YYYY-MM-DD') || ' ' || v_match_time || ':00+05:30')::timestamptz;

  INSERT INTO public.match_sessions (
    match_key, tournament_id, match_date, match_time, starts_at, mode, status, commission_percent
  )
  VALUES (
    v_match_key, p_tournament_id, v_match_date, v_match_time, v_starts_at, 'Solo', 'open', 20
  )
  ON CONFLICT (match_key) DO NOTHING;

  SELECT * INTO v_session
  FROM public.match_sessions
  WHERE match_key = v_match_key
  FOR UPDATE;

  IF v_session.status = 'cancelled_refunded' THEN
    RAISE EXCEPTION 'This match session has been cancelled and refunded. Payouts are blocked.';
  END IF;

  -- Freeze calculation snapshot on the FIRST payment
  IF v_session.frozen_at IS NULL THEN
    v_is_first_pay := TRUE;
    SELECT COUNT(*)::integer,
           COALESCE(SUM(COALESCE(entry_fee_paid, v_entry_fee, 0)), 0)
      INTO v_eff_count, v_eff_collection
    FROM public.tournament_joins
    WHERE tournament_id::text = p_tournament_id
      AND (match_key = v_match_key OR match_key IS NULL)
      AND LOWER(COALESCE(payment_status, 'paid')) = 'paid'
      AND LOWER(COALESCE(status, 'registered')) NOT IN ('rejected', 'refunded', 'cancelled')
      AND refunded_at IS NULL;

    IF v_eff_count <= 0 THEN
      RAISE EXCEPTION 'No active paid players found for this match session.';
    END IF;
  ELSE
    v_eff_count := v_session.frozen_player_count;
    v_eff_collection := v_session.frozen_collection;
  END IF;

  v_used_count := LEAST(10, v_eff_count);
  v_pool := FLOOR(v_eff_collection * 80 / 100);
  SELECT COALESCE(SUM(prize_amt), 0) INTO v_sum_prizes
  FROM public.calc_solo_rank_prizes(v_eff_collection, v_eff_count);
  v_commission := v_eff_collection - v_sum_prizes;

  -- Process every assignment inside the same atomic transaction;
  -- any RAISE EXCEPTION rolls back ALL prior credits in this call.
  FOR v_item IN
    SELECT elem
    FROM jsonb_array_elements(p_assignments) AS elem
    ORDER BY COALESCE(NULLIF(elem->>'rank', '')::integer, 999) ASC
  LOOP
    BEGIN
      v_rank := (v_item->>'rank')::integer;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Invalid rank value in assignments: %', v_item->>'rank';
    END;

    v_join_id := NULLIF(TRIM(COALESCE(v_item->>'join_id', '')), '');

    IF v_rank IS NULL OR v_rank < 1 OR v_rank > v_used_count THEN
      RAISE EXCEPTION 'Rank #% is not eligible for a prize with % joined player(s).', v_rank, v_eff_count;
    END IF;

    IF v_join_id IS NULL THEN
      RAISE EXCEPTION 'Missing join_id for Rank #%.', v_rank;
    END IF;

    IF v_rank = ANY(v_seen_ranks) THEN
      RAISE EXCEPTION 'Duplicate Rank #% in batch payout.', v_rank;
    END IF;

    IF v_join_id = ANY(v_seen_joins) THEN
      RAISE EXCEPTION 'Player (join_id %) appears more than once in batch payout.', v_join_id;
    END IF;

    v_seen_ranks := array_append(v_seen_ranks, v_rank);
    v_seen_joins := array_append(v_seen_joins, v_join_id);

    IF EXISTS (
      SELECT 1 FROM public.tournament_results
      WHERE match_key = v_match_key
        AND payout_model = 'solo_rank_10'
        AND rank_position = v_rank
    ) THEN
      RAISE EXCEPTION 'Rank #% has already been paid for this session.', v_rank;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.tournament_results
      WHERE match_key = v_match_key
        AND payout_model = 'solo_rank_10'
        AND join_id::text = v_join_id
    ) THEN
      RAISE EXCEPTION 'Player (join_id %) has already received a prize for this session.', v_join_id;
    END IF;

    SELECT prize_amt INTO v_prize
    FROM public.calc_solo_rank_prizes(v_eff_collection, v_eff_count)
    WHERE rank_pos = v_rank;

    SELECT * INTO v_join
    FROM public.tournament_joins
    WHERE id::text = v_join_id
      AND tournament_id::text = p_tournament_id
      AND (match_key = v_match_key OR match_key IS NULL)
      AND LOWER(COALESCE(payment_status, 'paid')) = 'paid'
      AND LOWER(COALESCE(status, 'registered')) NOT IN ('rejected', 'refunded', 'cancelled')
      AND refunded_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected player (join_id %) for Rank #% is not an active paid participant in this session.', v_join_id, v_rank;
    END IF;

    INSERT INTO public.wallet_ledger (
      idempotency_key, profile_id, tournament_id, match_key, entry_type, amount, meta
    )
    VALUES (
      'prize:' || v_match_key || ':r' || v_rank::text,
      v_join.profile_id::text,
      p_tournament_id,
      v_match_key,
      'solo_prize',
      v_prize,
      jsonb_build_object(
        'join_id', v_join.id,
        'rank', v_rank,
        'admin_id', p_admin_id,
        'batch', true
      )
    )
    RETURNING id INTO v_ledger_id;

    UPDATE public.registeruser
       SET wallet_balance = COALESCE(wallet_balance, 0) + v_prize
     WHERE profile_id::text = v_join.profile_id::text
    RETURNING wallet_balance INTO v_new_balance;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'User not found in registeruser for profile_id: %', v_join.profile_id;
    END IF;

    UPDATE public.wallet_ledger
       SET balance_after = v_new_balance
     WHERE id = v_ledger_id;

    INSERT INTO public.tournament_results (
      tournament_id, join_id, profile_id, match_key, payout_model,
      kills, kill_amount, rank_position, is_winner,
      winner_prize, prize_amount, total_winning,
      commission_amount, status, paid_at
    )
    VALUES (
      p_tournament_id, v_join.id, v_join.profile_id, v_match_key, 'solo_rank_10',
      0, 0, v_rank, (v_rank = 1),
      v_prize, v_prize, v_prize,
      CASE WHEN v_is_first_pay AND v_batch_count = 0 THEN v_commission ELSE 0 END,
      'paid', NOW()
    );

    UPDATE public.tournament_joins
       SET status    = CASE WHEN v_rank = 1 THEN 'winner' ELSE 'loser' END,
           match_key = COALESCE(match_key, v_match_key)
     WHERE id = v_join.id;

    v_batch_count := v_batch_count + 1;
    v_batch_total := v_batch_total + v_prize;
    v_paid_items := v_paid_items || jsonb_build_object(
      'rank', v_rank,
      'join_id', v_join.id,
      'profile_id', v_join.profile_id,
      'prize_paid', v_prize
    );
  END LOOP;

  v_paid_ranks := COALESCE(v_session.paid_ranks_count, 0) + v_batch_count;
  v_total_paid := COALESCE(v_session.total_prizes_paid, 0) + v_batch_total;
  v_new_status := CASE WHEN v_paid_ranks >= v_used_count THEN 'paid' ELSE 'partial_paid' END;

  UPDATE public.match_sessions
     SET status              = v_new_status,
         paid_players_count  = v_eff_count,
         collection_amount   = v_eff_collection,
         prize_pool_amount   = v_pool,
         commission_amount   = v_commission,
         total_prizes_paid   = v_total_paid,
         paid_ranks_count    = v_paid_ranks,
         frozen_player_count = COALESCE(frozen_player_count, v_eff_count),
         frozen_collection   = COALESCE(frozen_collection, v_eff_collection),
         frozen_at           = COALESCE(frozen_at, NOW()),
         paid_at             = CASE WHEN v_new_status = 'paid' THEN NOW() ELSE paid_at END,
         updated_at          = NOW()
   WHERE match_key = v_match_key;

  IF v_new_status = 'paid' AND v_status_col IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.create_tournament SET %I = $1 WHERE %I::text = $2 AND COALESCE(%I::text, '''') NOT IN (''Completed'', ''Cancelled'')',
      v_status_col,
      v_pk_col,
      v_status_col
    )
    USING 'Completed', p_tournament_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'match_key', v_match_key,
    'status', v_new_status,
    'paid_count', v_batch_count,
    'total_paid', v_batch_total,
    'paid_items', v_paid_items,
    'paid_ranks_count', v_paid_ranks,
    'total_prizes_paid', v_total_paid,
    'frozen_player_count', v_eff_count,
    'frozen_collection', v_eff_collection,
    'prize_pool', v_pool,
    'commission', v_commission,
    'frozen_at', COALESCE(v_session.frozen_at, NOW())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.solo_pay_all_selected(TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solo_pay_all_selected(TEXT, TEXT, JSONB, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.solo_manual_cancel_refund(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.solo_manual_cancel_refund(TEXT, TEXT, TEXT) TO service_role;
