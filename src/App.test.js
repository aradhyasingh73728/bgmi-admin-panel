import { fireEvent, render, screen } from "@testing-library/react";
import CardStat from "./components/CardStat";
import ConfirmModal from "./components/ConfirmModal";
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
