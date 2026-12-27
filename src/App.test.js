import { fireEvent, render, screen } from "@testing-library/react";
import CardStat from "./components/CardStat";
import ConfirmModal from "./components/ConfirmModal";
import PlayerSearchSelect from "./components/PlayerSearchSelect";
import AdminLogin from "./pages/AdminLogin";
import Settings from "./pages/Settings";
import {
  clearAdminSession,
  getAdminToken,
  isAdminLoggedIn,
  onAdminLogout,
} from "./utils/auth";
import {
  formatINR,
  isSafeHttpUrl,
  isSafeImageUrl,
  maskSecret,
} from "./utils/security";
import {
  buildMatchKey,
  calculateSoloPayouts,
  hasPartialPaidSession,
  isEligibleForResults,
  isSettledTournament,
  isSoloDynamicMode,
} from "./utils/soloPrize";

jest.mock(
  "react-router-dom",
  () => ({
    Link: ({ children, to, ...rest }) => (
      <a href={typeof to === "string" ? to : "/"} {...rest}>
        {children}
      </a>
    ),
    useNavigate: () => jest.fn(),
  }),
  { virtual: true }
);

describe("Security utilities", () => {
  test("validates safe HTTP/HTTPS and image URLs while blocking XSS schemes", () => {
    expect(isSafeHttpUrl("https://crimsonarena.gg/banner.png")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:5005/api")).toBe(true);
    const jsUrl = ["java", "script:alert(1)"].join("");
    expect(isSafeHttpUrl(jsUrl)).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(
      false
    );
    expect(isSafeHttpUrl("")).toBe(false);

    expect(isSafeImageUrl("/pwa-192x192.png")).toBe(true);
    expect(isSafeImageUrl("//evil.example/payload.png")).toBe(false);
    expect(isSafeImageUrl(["java", "script:void(0)"].join(""))).toBe(false);
  });

  test("formats INR currency and masks secrets safely", () => {
    expect(formatINR(2500)).toBe("₹2,500");
    expect(formatINR("invalid")).toBe("₹0");
    expect(maskSecret("secret-ifsc")).toMatch(/^•{6,12}$/);
    expect(maskSecret("")).toBe("—");
  });
});

describe("Auth session lifecycle", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("clearAdminSession clears keys and notifies logout subscribers", () => {
    localStorage.setItem("adminToken", "test-jwt");
    localStorage.setItem("bgmi_admin_logged_in", "true");

    expect(getAdminToken()).toBe("test-jwt");
    expect(isAdminLoggedIn()).toBe(true);

    const listener = jest.fn();
    const unsubscribe = onAdminLogout(listener);

    clearAdminSession();

    expect(getAdminToken()).toBe("");
    expect(isAdminLoggedIn()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });
});

describe("Core UI components", () => {
  test("CardStat displays label, value, and subtitle", () => {
    render(
      <CardStat
        label="Pending Deposits"
        value={14}
        subtitle="₹12,500 awaiting review"
      />
    );

    expect(screen.getByText("Pending Deposits")).toBeInTheDocument();
    expect(screen.getByText("14")).toBeInTheDocument();
    expect(screen.getByText("₹12,500 awaiting review")).toBeInTheDocument();
  });

  test("ConfirmModal opens, triggers confirm/cancel callbacks, and hides when closed", () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();

    const { rerender } = render(
      <ConfirmModal
        open={false}
        title="Hidden Modal"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    rerender(
      <ConfirmModal
        open
        title="Confirm Payout"
        message="Credit tournament winners?"
        confirmLabel="Credit"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Credit" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test("AdminLogin and Settings render cleanly", () => {
    render(<AdminLogin />);
    expect(
      screen.getByRole("button", { name: /enter control room/i })
    ).toBeInTheDocument();

    render(<Settings />);
    expect(
      screen.getByText(/Admin Console Settings & Rules/i)
    ).toBeInTheDocument();
  });
});

describe("Solo reward points rules", () => {
  test("30 players with totalPoints 600 yields exact share values and 0 for rank 11+", () => {
    const result = calculateSoloPayouts(600, 30);
    expect(result.collection).toBe(600);
    expect(result.pool).toBe(600);
    expect(result.usedCount).toBe(10);
    expect(result.prizes.map((p) => p.prize)).toEqual([
      200, 100, 50, 7, 7, 7, 7, 7, 7, 7,
    ]);
    expect(result.sumPrizes).toBe(399);
    expect(result.commission).toBe(201);
    expect(result.prizeByRank(11)).toBe(0);
  });

  test("scales rank count dynamically when fewer than 10 players join", () => {
    const zero = calculateSoloPayouts(0, 0);
    expect(zero.usedCount).toBe(0);
    expect(zero.prizes).toEqual([]);
    expect(zero.pool).toBe(0);
    expect(zero.sumPrizes).toBe(0);
    expect(zero.commission).toBe(0);

    const one = calculateSoloPayouts(600, 1);
    expect(one.usedCount).toBe(1);
    expect(one.pool).toBe(600);
    expect(one.prizes.map((p) => p.prize)).toEqual([200]);
    expect(one.sumPrizes).toBe(200);
    expect(one.commission).toBe(400);

    const three = calculateSoloPayouts(600, 3);
    expect(three.usedCount).toBe(3);
    expect(three.pool).toBe(600);
    expect(three.prizes.map((p) => p.prize)).toEqual([200, 100, 50]);
    expect(three.sumPrizes).toBe(350);
    expect(three.commission).toBe(250);
  });

  test("mode check handles null safely and formats match_key", () => {
    expect(isSoloDynamicMode(null)).toBe(false);
    expect(isSoloDynamicMode(undefined)).toBe(false);
    expect(isSoloDynamicMode({ mode: "Solo", type: "Classic" })).toBe(true);
    expect(isSoloDynamicMode({ mode: "Duo", type: "Classic" })).toBe(false);
    expect(isSoloDynamicMode({ mode: "Squad", type: "Classic" })).toBe(false);
    expect(isSoloDynamicMode({ mode: "Solo", type: "TDM" })).toBe(false);
    expect(buildMatchKey("BG123", "2026-12-26", "18:30:00")).toBe(
      "BG123|2026-12-26|18:30"
    );
  });

  test("5, 8, 10, and 30 players at entry 20 match base-600 reward points formula", () => {
    const five = calculateSoloPayouts(5 * 20, 5);
    expect(five.collection).toBe(100);
    expect(five.pool).toBe(100);
    expect(five.usedCount).toBe(5);
    expect(five.prizes.map((p) => p.prize)).toEqual([33, 16, 8, 1, 1]);
    expect(five.sumPrizes).toBe(59);
    expect(five.commission).toBe(41);

    const eight = calculateSoloPayouts(8 * 20, 8);
    expect(eight.collection).toBe(160);
    expect(eight.pool).toBe(160);
    expect(eight.usedCount).toBe(8);
    expect(eight.prizes.map((p) => p.prize)).toEqual([
      53, 26, 13, 1, 1, 1, 1, 1,
    ]);
    expect(eight.sumPrizes).toBe(97);
    expect(eight.commission).toBe(63);

    const ten = calculateSoloPayouts(10 * 20, 10);
    expect(ten.collection).toBe(200);
    expect(ten.pool).toBe(200);
    expect(ten.prizes.map((p) => p.prize)).toEqual([
      66, 33, 16, 2, 2, 2, 2, 2, 2, 2,
    ]);
    expect(ten.sumPrizes).toBe(129);
    expect(ten.commission).toBe(71);

    const thirty = calculateSoloPayouts(30 * 20, 30);
    expect(thirty.collection).toBe(600);
    expect(thirty.pool).toBe(600);
    expect(thirty.prizes.map((p) => p.prize)).toEqual([
      200, 100, 50, 7, 7, 7, 7, 7, 7, 7,
    ]);
    expect(thirty.sumPrizes).toBe(399);
    expect(thirty.commission).toBe(201);
  });

  test("strict Live-only eligibility hides non-Live and closed tournaments unless partial_paid", () => {
    expect(isEligibleForResults({ tournament_status: "Live" })).toBe(true);
    expect(isEligibleForResults({ status: "live" })).toBe(true);
    expect(isEligibleForResults({ status: "LIVE" })).toBe(true);

    ["Upcoming", "Open", "Published", "Scheduled", "Draft", "Hidden", ""].forEach(
      (st) => {
        expect(isEligibleForResults({ status: st, mode: "Solo" })).toBe(false);
        expect(isEligibleForResults({ tournament_status: st, mode: "Squad" })).toBe(
          false
        );
      }
    );

    ["Completed", "Paid", "Cancelled"].forEach((st) => {
      expect(isEligibleForResults({ status: st, mode: "Solo" })).toBe(false);
      expect(
        isEligibleForResults({ status: st, mode: "Solo", session_status: "paid" })
      ).toBe(false);
      expect(
        isEligibleForResults({
          status: st,
          mode: "Solo",
          session_status: "partial_paid",
        })
      ).toBe(true);
      expect(
        isEligibleForResults(
          { status: st, mode: "Solo" },
          [{ status: "partial_paid" }]
        )
      ).toBe(true);
    });

    expect(
      hasPartialPaidSession({
        status: "Completed",
        sessions: [{ status: "paid" }, { status: "partial_paid" }],
      })
    ).toBe(true);
    expect(
      hasPartialPaidSession({
        status: "Completed",
        sessions: [{ status: "paid" }],
      })
    ).toBe(false);

    expect(
      isSettledTournament({ status: "Live", sessions: [{ status: "open" }] })
    ).toBe(false);
    expect(
      isSettledTournament({
        status: "Live",
        sessions: [{ status: "partial_paid" }],
      })
    ).toBe(false);
    expect(
      isSettledTournament({ status: "Live", sessions: [{ status: "paid" }] })
    ).toBe(true);
    expect(
      isEligibleForResults({ status: "Live", sessions: [{ status: "paid" }] })
    ).toBe(false);
    expect(
      isEligibleForResults({
        status: "Live",
        sessions: [{ status: "partial_paid" }],
      })
    ).toBe(true);
  });
});

describe("PlayerSearchSelect", () => {
  const sampleOptions = [
    {
      value: "j1",
      bgmiName: "ProKillers",
      bgmiId: "5123456789",
      playerName: "Rahul",
      profileId: "USR1",
      disabled: false,
      disabledReason: "",
    },
    {
      value: "j2",
      bgmiName: "Kill",
      bgmiId: "5999888777",
      playerName: "Aman",
      profileId: "USR2",
      disabled: false,
      disabledReason: "",
    },
    {
      value: "j3",
      bgmiName: "Shadow Killer",
      bgmiId: "5111222333",
      playerName: "Vikram",
      profileId: "USR3",
      disabled: true,
      disabledReason: "Paid Rank #1",
    },
  ];

  test("matches case-insensitively ignoring extra spaces, puts exact match first, and selects on Enter", () => {
    const handleChange = jest.fn();
    render(
      <PlayerSearchSelect
        options={sampleOptions}
        value=""
        onChange={handleChange}
        ariaLabel="Select player for Rank 2"
      />
    );

    const input = screen.getByRole("combobox", {
      name: "Select player for Rank 2",
    });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "  kILL  " } });

    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Kill");
    expect(options[2]).toHaveAttribute("aria-disabled", "true");
    expect(options[2]).toHaveTextContent("Paid Rank #1");

    fireEvent.keyDown(input, { key: "Enter" });
    expect(handleChange).toHaveBeenCalledWith("j2");
  });

  test("matches BGMI ID without spaces, shows No player found when unmatched, and clears selection", () => {
    const handleChange = jest.fn();
    const { rerender } = render(
      <PlayerSearchSelect
        options={sampleOptions}
        value="j1"
        onChange={handleChange}
        ariaLabel="Select player for Rank 3"
      />
    );

    const input = screen.getByRole("combobox", {
      name: "Select player for Rank 3",
    });
    expect(input).toHaveValue("ProKillers · 5123456789");

    fireEvent.click(
      screen.getByRole("button", { name: "Clear selected player" })
    );
    expect(handleChange).toHaveBeenCalledWith("");

    rerender(
      <PlayerSearchSelect
        options={sampleOptions}
        value=""
        onChange={handleChange}
        ariaLabel="Select player for Rank 3"
      />
    );

    fireEvent.change(input, { target: { value: "51234 56789" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("ProKillers");

    fireEvent.change(input, { target: { value: "does-not-exist-xyz" } });
    expect(screen.getByText("No player found")).toBeInTheDocument();
  });
});
