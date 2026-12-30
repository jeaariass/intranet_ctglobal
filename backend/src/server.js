require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const rateLimit = require("express-rate-limit");
const prisma = require("./lib/prisma");
const { startScheduler } = require("./lib/reminderScheduler");
const { startGastosScheduler } = require("./lib/gastosScheduler");

const app = express();
const PORT = process.env.PORT || 4000;

// Nº de proxies delante del backend, configurable porque depende del
// despliegue: 2 en el VPS Docker (nginx del host + nginx del contenedor
// "frontend"), distinto en otro entorno. Default 0 (no confiar en ningún
// proxy) para no quedar abierto a spoofing de X-Forwarded-For si esto se
// corre en algún lado sin fijar la variable.
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS ?? 0));

// ── Seguridad: headers ────────────────────────────────────────
// X-Frame-Options DENY solo para rutas API, NO para /uploads
// (los PDFs de facturas necesitan poder mostrarse en iframe)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  if (!req.path.startsWith("/uploads")) {
    res.setHeader("X-Frame-Options", "DENY");
  }
  next();
});

// ── Rate limiting ─────────────────────────────────────────────
// Un /64 de IPv6 suele ser de un solo cliente: sin truncar, da miles de
// millones de direcciones para esquivar el límite por IP.
function ipKey(ip) {
  if (!ip) return "sin-ip";
  if (ip.includes(":")) return ip.split(":").slice(0, 4).join(":");
  return ip;
}
const loginLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, max: 20,
  keyGenerator: (req) => ipKey(req.ip),
  message: { error: "Demasiados intentos. Espera 15 minutos." },
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, max: 300,
  message: { error: "Demasiadas solicitudes." },
});

// ── CORS ──────────────────────────────────────────────────────
app.use(cors({
  origin: process.env.FRONTEND_URL || "http://localhost:5173",
  credentials: true,
}));

// loginLimiter + límite de body propio para /api/auth, ANTES del parser
// general de 10mb: si no, un POST con un body enorme ya se parsea
// completo (costo de CPU/memoria) antes de que el rate limiter entre a
// jugar. loginLimiter va aquí en vez de en el require("./routes/auth")
// de abajo para que corra antes del parseo, no después.
app.use("/api/auth", loginLimiter, express.json({ limit: "10kb" }), express.urlencoded({ extended: false, limit: "10kb" }));

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use("/uploads", express.static(path.join(__dirname, "../uploads")));

// ── Rutas ─────────────────────────────────────────────────────
app.use("/api/auth",          require("./routes/auth"));
app.use("/api/users",         apiLimiter,   require("./routes/users"));
app.use("/api/announcements", apiLimiter,   require("./routes/announcements"));
app.use("/api/documents",     apiLimiter,   require("./routes/documents"));
app.use("/api/events",        apiLimiter,   require("./routes/events"));
app.use("/api/wiki",          apiLimiter,   require("./routes/wiki"));
app.use("/api/equipment",     apiLimiter,   require("./routes/equipment"));
app.use("/api/geoprojects",   apiLimiter,   require("./routes/geoprojects"));
app.use("/api/geoauth",       loginLimiter, require("./routes/geoauth"));
app.use("/api/sessions",      apiLimiter,   require("./routes/sessions"));
app.use("/api/gastos",        apiLimiter,   require("./routes/gastos"));
app.use("/api/contratos",     apiLimiter,   require("./routes/contratos"));
app.use("/api/finanzas",      apiLimiter,   require("./routes/finanzas"));
app.use("/api/reports",       apiLimiter,   require("./routes/reports"));
app.use("/api/reminders",     apiLimiter,   require("./routes/reminders"));

// ── Health check ──────────────────────────────────────────────
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", version: "2.0.0", ts: new Date() });
});

// ── Error handler ─────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(`[ERROR] ${req.method} ${req.path}:`, err.message);
  if (err.code === "LIMIT_FILE_SIZE")
    return res.status(413).json({ error: "Archivo demasiado grande (máx 20MB)" });
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === "production"
      ? "Error interno del servidor"
      : err.message,
  });
});

app.use("/api/*", (req, res) => res.status(404).json({ error: "Ruta no encontrada" }));

// ── Arrancar ──────────────────────────────────────────────────
async function start() {
  await prisma.$connect();
  console.log("✅ Conectado a PostgreSQL");

  startScheduler();
  startGastosScheduler();

  app.listen(PORT, () =>
    console.log(`✅ Servidor CTGlobal v2 en http://localhost:${PORT}`)
  );
}

start().catch((e) => { console.error("❌ Error al iniciar:", e.message); process.exit(1); });