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
