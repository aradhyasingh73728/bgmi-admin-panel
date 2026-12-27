const https = require("https");
const { createProxyMiddleware } = require("http-proxy-middleware");

const createFreshAgent = () =>
  new https.Agent({
    keepAlive: false,
  });

const createCorsBypassProxy = (prefix, target) =>
  createProxyMiddleware({
    target,
    changeOrigin: true,
    secure: true,
    agent: createFreshAgent(),
    proxyTimeout: 60000,
    timeout: 60000,
    pathRewrite: {
      [`^${prefix}`]: "",
    },
    onProxyReq: (proxyReq) => {
      // Rewrite browser preview origin so Render's CORS whitelist does not reject *.run.app
      proxyReq.setHeader("origin", "http://localhost:3000");
      // Prevent Render from closing a reused idle TLS keep-alive socket mid-request
      proxyReq.setHeader("connection", "close");
    },
    onError: (err, req, res) => {
      if (!res || typeof res.writeHead !== "function" || res.writableEnded) {
        return;
      }
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
      }
      const isReset = err?.code === "ECONNRESET";
      res.end(
        JSON.stringify({
          success: false,
          code: err?.code || "PROXY_ERROR",
          message: isReset
            ? "Upstream backend reset the connection. It may be waking up or restarting — please retry."
            : `Upstream proxy error: ${err?.message || "Bad Gateway"}`,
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
