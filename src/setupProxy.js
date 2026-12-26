const { createProxyMiddleware } = require("http-proxy-middleware");

const createCorsBypassProxy = (prefix, target) =>
  createProxyMiddleware({
    target,
    changeOrigin: true,
    secure: true,
    proxyTimeout: 45000,
    timeout: 45000,
    pathRewrite: {
      [`^${prefix}`]: "",
    },
    onProxyReq: (proxyReq) => {
      // Rewrite browser preview origin so Render's CORS whitelist does not reject *.run.app
      proxyReq.setHeader("origin", "http://localhost:3000");
    },
    onError: (err, req, res) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
      }
      res.end(
        JSON.stringify({
          success: false,
          message: `Upstream proxy error: ${err?.message || "Bad Gateway"}`,
        })
      );
    },
  });

module.exports = function setupProxy(app) {
  app.use(
    "/__ca_proxy/auth",
    createCorsBypassProxy(
      "/__ca_proxy/auth",
      "https://admin-login-server-5000.onrender.com"
    )
  );

  app.use(
    "/__ca_proxy/tournament",
    createCorsBypassProxy(
      "/__ca_proxy/tournament",
      "https://create-tournament-server-5005.onrender.com"
    )
  );
};
