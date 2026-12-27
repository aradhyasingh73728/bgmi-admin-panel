export const SOLO_COMMISSION_PERCENT = 20;
export const SOLO_POOL_PERCENT = 80;
export const SOLO_SHARE_BASE = 600;
export const SOLO_RANK_SHARES = [200, 100, 50, 7, 7, 7, 7, 7, 7, 7];
export const SOLO_RANK_WEIGHTS = SOLO_RANK_SHARES;

const toNonNegativeNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
};

const toNonNegativeInt = (value) => {
  const num = Math.floor(Number(value));
  return Number.isFinite(num) && num > 0 ? num : 0;
};

export const isSoloDynamicMode = (tournament) => {
  if (!tournament || typeof tournament !== "object") return false;
  const { mode, game_mode, type, match_type } = tournament;
  const modeVal = String(mode ?? game_mode ?? "").trim().toLowerCase();
  const typeVal = String(type ?? match_type ?? "Classic").trim().toLowerCase();
  return modeVal === "solo" && !typeVal.includes("tdm");
};

export const normalizeDatePart = (date) => {
  if (!date) return "";
  return String(date).trim().slice(0, 10);
};

export const normalizeTimePart = (time) => {
  if (!time) return "00:00";
  const str = String(time).trim();
  const match = str.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return str.slice(0, 5);
  return `${match[1].padStart(2, "0")}:${match[2]}`;
};

export const buildMatchKey = (tournamentId, date, time) => {
  const idPart = String(tournamentId ?? "").trim();
  const datePart = normalizeDatePart(date);
  const timePart = normalizeTimePart(time);
  return `${idPart}|${datePart}|${timePart}`;
};

export const parseMatchKey = (matchKey) => {
  const [tournamentId = "", date = "", time = "00:00"] = String(matchKey || "").split("|");
  return {
    tournamentId,
    date: normalizeDatePart(date),
    time: normalizeTimePart(time),
  };
};

/**
 * Solo non-cash reward points formula:
 *   SOLO_RANK_SHARES = [200, 100, 50, 7, 7, 7, 7, 7, 7, 7]
 *   SOLO_SHARE_BASE  = 600
 *   usedCount        = min(10, max(0, floor(playerCount)))
 *   used             = SOLO_RANK_SHARES.slice(0, usedCount)
 *   points(rank)     = floor((totalPoints * used[rank - 1]) / 600)
 *   sumPoints        = sum of all rank points
 *
 * Ranks 11 and below receive 0 points.
 * Frontend calculation is for display/preview only; server remains authoritative.
 */
export const calculateSoloPayouts = (collectionAmount, playerCount = 10) => {
  const totalPoints = toNonNegativeNumber(collectionAmount);
  const paidCount = toNonNegativeInt(playerCount);
  const usedCount = Math.min(SOLO_RANK_SHARES.length, Math.max(0, Math.floor(paidCount)));
  const usedShares = SOLO_RANK_SHARES.slice(0, usedCount);
  const totalWeight = usedShares.reduce((sum, w) => sum + w, 0);
  const pool = totalPoints > 0 && usedCount > 0 ? totalPoints : 0;

  const prizes = usedShares.map((share, index) => ({
    rank: index + 1,
    weight: share,
    prize: Math.floor((pool * share) / SOLO_SHARE_BASE),
  }));

  const sumPrizes = prizes.reduce((sum, item) => sum + item.prize, 0);
  const commission = Math.round((totalPoints - sumPrizes) * 100) / 100;

  return {
    playerCount: paidCount,
    usedCount,
    usedWeights: usedShares,
    totalWeight,
    collection: totalPoints,
    pool,
    prizes,
    sumPrizes,
    commission,
    prizeByRank: (rank) => {
      const idx = Number(rank) - 1;
      return idx >= 0 && idx < prizes.length ? prizes[idx].prize : 0;
    },
  };
};

const CLOSED_TOURNAMENT_STATUSES = new Set(["completed", "paid", "cancelled"]);

export const hasPartialPaidSession = (tournament, extraSessions = null) => {
  const norm = (val) => String(val ?? "").trim().toLowerCase();

  if (
    tournament?.has_partial_paid_session === true ||
    tournament?.partial_paid === true
  ) {
    return true;
  }

  if (
    norm(tournament?.session_status) === "partial_paid" ||
    norm(tournament?.payout_status) === "partial_paid" ||
    norm(tournament?.match_session_status) === "partial_paid"
  ) {
    return true;
  }

  const embeddedSessions = Array.isArray(tournament?.sessions)
    ? tournament.sessions
    : [];
  if (embeddedSessions.some((s) => norm(s?.status) === "partial_paid")) {
    return true;
  }

  if (
    Array.isArray(extraSessions) &&
    extraSessions.some((s) => norm(s?.status) === "partial_paid")
  ) {
    return true;
  }

  return false;
};

const SETTLED_SESSION_STATUSES = new Set(["paid", "cancelled_refunded"]);

export const isSettledTournament = (tournament, extraSessions = null) => {
  if (!tournament || typeof tournament !== "object") return false;
  const norm = (val) => String(val ?? "").trim().toLowerCase();

  const status = norm(tournament?.tournament_status ?? tournament?.status ?? "");
  if (CLOSED_TOURNAMENT_STATUSES.has(status)) {
    return true;
  }

  if (
    SETTLED_SESSION_STATUSES.has(norm(tournament?.session_status)) ||
    SETTLED_SESSION_STATUSES.has(norm(tournament?.payout_status)) ||
    SETTLED_SESSION_STATUSES.has(norm(tournament?.match_session_status))
  ) {
    return true;
  }

  const sessionList = Array.isArray(extraSessions)
    ? extraSessions
    : Array.isArray(tournament?.sessions)
    ? tournament.sessions
    : [];

  if (sessionList.length > 0) {
    return sessionList.every((s) => SETTLED_SESSION_STATUSES.has(norm(s?.status)));
  }

  return false;
};

/**
 * Strict Results & Payouts eligibility:
 * - Explicitly "Live" (case-insensitive) -> eligible (unless all sessions are already settled).
 * - Completed / Paid / Cancelled -> eligible ONLY when an in-progress
 *   partial_paid session still needs remaining rank payouts finished.
 * - Upcoming, Open, Published, Scheduled, Draft, Hidden, etc. -> hidden.
 */
export const isEligibleForResults = (tournament, extraSessions = null) => {
  if (!tournament || typeof tournament !== "object") return false;
  const status = String(
    tournament?.tournament_status ?? tournament?.status ?? "Draft"
  )
    .trim()
    .toLowerCase();

  if (status === "live") {
    if (hasPartialPaidSession(tournament, extraSessions)) {
      return true;
    }
    return !isSettledTournament(tournament, extraSessions);
  }

  if (CLOSED_TOURNAMENT_STATUSES.has(status)) {
    return hasPartialPaidSession(tournament, extraSessions);
  }

  return false;
};

