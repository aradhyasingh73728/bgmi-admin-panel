/**
 * Drop-in admin authentication middleware for Express servers (5002, 5004, 5005).
 * Verifies the Bearer JWT against admin-login-server-5000 /admin/verify.
 *
 * Env:
 *   ADMIN_AUTH_URL=https://admin-login-server-5000.onrender.com
 */
const ADMIN_AUTH_URL = (
  process.env.ADMIN_AUTH_URL || "https://admin-login-server-5000.onrender.com"
).replace(/\/+$/, "");

async function requireAdmin(req, res, next) {
  try {
    const header = String(req.headers.authorization || "");
    if (!header.startsWith("Bearer ")) {
      return res
        .status(401)
        .json({ success: false, error: "Admin authorization token required." });
    }

    const token = header.slice(7).trim();
    if (!token) {
      return res
        .status(401)
        .json({ success: false, error: "Admin authorization token missing." });
    }

    const verifyRes = await fetch(`${ADMIN_AUTH_URL}/admin/verify`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });

    if (!verifyRes.ok) {
      return res
        .status(401)
        .json({ success: false, error: "Invalid or expired admin token." });
    }

    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyData?.success) {
      return res
        .status(403)
        .json({ success: false, error: "Admin access denied." });
    }

    req.admin = verifyData.admin || { id: verifyData.adminId || "admin" };
    return next();
  } catch (err) {
    console.error("ADMIN VERIFY ERROR:", err?.message || err);
    return res.status(503).json({
      success: false,
      error: "Admin authentication service unavailable.",
    });
  }
}

module.exports = { requireAdmin };
