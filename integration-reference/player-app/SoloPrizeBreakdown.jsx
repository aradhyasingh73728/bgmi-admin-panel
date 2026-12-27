import React, { useCallback, useEffect, useMemo, useState } from "react";
import "./SoloPrizeBreakdown.css";

const SOLO_WEIGHTS = [19, 10, 5, 2, 2, 2, 2, 2, 2, 2];

function calculateSoloBreakdown(entryFee, paidPlayers, explicitCollection) {
  const fee = Math.max(0, Number(entryFee) || 0);
  const count = Math.max(0, Math.floor(Number(paidPlayers) || 0));
  const collection =
    explicitCollection !== undefined && explicitCollection !== null
      ? Math.max(0, Number(explicitCollection) || 0)
      : fee * count;

  const usedCount = Math.min(SOLO_WEIGHTS.length, count);
  const usedWeights = SOLO_WEIGHTS.slice(0, usedCount);
  const totalWeight = usedWeights.reduce((sum, w) => sum + w, 0);
  const pool =
    collection > 0 && usedCount > 0 ? Math.floor((collection * 80) / 100) : 0;

  const ranks = usedWeights.map((weight, idx) => ({
    rank: idx + 1,
    prize: totalWeight > 0 ? Math.floor((pool * weight) / totalWeight) : 0,
  }));

  return { entryFee: fee, paidPlayers: count, collection, pool, ranks };
}

/**
 * Drop-in Player App component for Solo tournaments.
 * - No per-kill copy and no minimum-player / refund text.
 * - Shows Entry Fee, Live Prize Pool, Wallet Balance, and Rank Prizes updated in realtime.
 */
export default function SoloPrizeBreakdown({
  supabase,
  tournament,
  profileId = "",
  walletBalance = null,
  initialPaidCount = 0,
  initialCollection = null,
  fetchStats,
}) {
  const tournamentId = tournament?.tournament_id || tournament?.id;
  const entryFee = Number(tournament?.entry_fee ?? tournament?.entryFee ?? 0);

  const [paidPlayers, setPaidPlayers] = useState(initialPaidCount);
  const [collection, setCollection] = useState(initialCollection);
  const [liveBalance, setLiveBalance] = useState(walletBalance);

  useEffect(() => {
    if (walletBalance !== null && walletBalance !== undefined) {
      setLiveBalance(Number(walletBalance) || 0);
    }
  }, [walletBalance]);

  const loadLiveStats = useCallback(async () => {
    if (!tournamentId) return;

    if (supabase) {
      const { data, error } = await supabase
        .from("tournament_joins")
        .select("entry_fee_paid, payment_status, status, refunded_at")
        .eq("tournament_id", tournamentId);

      if (!error && Array.isArray(data)) {
        const activePaid = data.filter((row) => {
          const st = String(row.status || "").toLowerCase();
          const ps = String(row.payment_status || "paid").toLowerCase();
          if (row.refunded_at) return false;
          if (["rejected", "refunded", "cancelled"].includes(st)) return false;
          if (["refunded", "unpaid", "failed", "pending"].includes(ps)) return false;
          return true;
        });

        const sum = activePaid.reduce(
          (total, row) => total + (Number(row.entry_fee_paid) || entryFee),
          0
        );
        setPaidPlayers(activePaid.length);
        setCollection(sum);
      }

      if (profileId) {
        const { data: userRow, error: userErr } = await supabase
          .from("registeruser")
          .select("wallet_balance")
          .eq("profile_id", profileId)
          .maybeSingle();

        if (!userErr && userRow) {
          setLiveBalance(Number(userRow.wallet_balance) || 0);
        }
      }
      return;
    }

    if (typeof fetchStats === "function") {
      try {
        const fresh = await fetchStats();
        if (fresh) {
          setPaidPlayers(Number(fresh.paidPlayers ?? 0));
          setCollection(
            fresh.collection !== undefined ? Number(fresh.collection) : null
          );
          if (fresh.walletBalance !== undefined && fresh.walletBalance !== null) {
            setLiveBalance(Number(fresh.walletBalance) || 0);
          }
        }
      } catch {
        // Keep last known live numbers on transient network hiccup
      }
    }
  }, [supabase, tournamentId, profileId, entryFee, fetchStats]);

  useEffect(() => {
    loadLiveStats();

    const interval = setInterval(loadLiveStats, 15000);
    let channel = null;

    if (supabase && tournamentId) {
      channel = supabase
        .channel(`solo-prize-live-${tournamentId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "tournament_joins",
            filter: `tournament_id=eq.${tournamentId}`,
          },
          () => loadLiveStats()
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "match_sessions",
            filter: `tournament_id=eq.${tournamentId}`,
          },
          () => loadLiveStats()
        )
        .subscribe();
    }

    return () => {
      clearInterval(interval);
      if (supabase && channel) {
        supabase.removeChannel(channel).catch(() => {});
      }
    };
  }, [supabase, tournamentId, loadLiveStats]);

  const breakdown = useMemo(
    () => calculateSoloBreakdown(entryFee, paidPlayers, collection),
    [entryFee, paidPlayers, collection]
  );

  const fmt = (n) => `₹${Math.floor(Number(n) || 0).toLocaleString("en-IN")}`;

  return (
    <section className="spb-card" aria-label="Solo Prize Breakdown">
      <div className="spb-header">
        <div>
          <span className="spb-kicker">SOLO DYNAMIC PRIZE POOL</span>
          <h3 className="spb-title">
            {breakdown.ranks.length > 0
              ? `Top ${breakdown.ranks.length} Rank Prizes`
              : "Live Rank Prizes"}
          </h3>
        </div>
        <span className="spb-status ready">{breakdown.paidPlayers} Joined</span>
      </div>

      <div className="spb-metrics">
        <div className="spb-metric">
          <small>Entry Fee</small>
          <strong>{fmt(breakdown.entryFee)}</strong>
        </div>
        <div className="spb-metric spb-metric-accent">
          <small>Live Prize Pool</small>
          <strong>{fmt(breakdown.pool)}</strong>
        </div>
        {liveBalance !== null && liveBalance !== undefined && (
          <div className="spb-metric">
            <small>Wallet Balance</small>
            <strong>{fmt(liveBalance)}</strong>
          </div>
        )}
      </div>

      {breakdown.ranks.length > 0 ? (
        <div className="spb-ranks-grid">
          {breakdown.ranks.map((item) => (
            <div key={item.rank} className="spb-rank-row">
              <span className="spb-rank-num">#{item.rank}</span>
              <strong className="spb-rank-prize">{fmt(item.prize)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <p className="spb-footnote">
          Rank prizes appear as soon as players join this match.
        </p>
      )}

      <p className="spb-footnote">
        Prize pool updates in real time as players join. Ranks 11 and below receive ₹0.
      </p>
    </section>
  );
}
