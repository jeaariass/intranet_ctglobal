const router  = require("express").Router();
const bcrypt  = require("bcryptjs");
const jwt     = require("jsonwebtoken");
const crypto  = require("crypto");
const rateLimit = require("express-rate-limit");
const prisma = require("../lib/prisma");
const { authMiddleware } = require("../middleware/auth");

const SECRET  = process.env.JWT_SECRET;
if (!SECRET) throw new Error("JWT_SECRET no está definido");
const EXPIRES = process.env.JWT_EXPIRES_IN || "8h";

// Rechaza antes de tocar los limiters de abajo: un email no-string o
// gigante no debe convertirse en la key de un rate limiter (costo de
// memoria/CPU no acotado) ni llegar a bcrypt.compare.
function validateLoginBody(req, res, next) {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || email.length === 0 || email.length > 254 ||
      typeof password !== "string" || password.length === 0 || password.length > 256) {
    return res.status(400).json({ error: "Email y contraseña requeridos" });
  }
  next();
}

// Email ya validado (tamaño acotado) -> key de tamaño fijo, no el string
// crudo del cliente.
const emailKey = (req) =>
  crypto.createHash("sha256").update(req.body.email.toLowerCase().trim()).digest("hex");

// Un ISP suele asignar un /64 completo a un solo cliente IPv6: sin truncar,
// esa persona (o un atacante) tiene miles de millones de direcciones para
// rotar y esquivar el límite por IP. Se trunca a los primeros 4 grupos.
function ipKey(ip) {
  if (!ip) return "sin-ip";
  if (ip.includes(":")) return ip.split(":").slice(0, 4).join(":");
  return ip;
}

// Estricto, por cuenta+IP: frena fuerza bruta concentrada desde un mismo
// origen. No cuenta logins exitosos, así que un usuario real tecleando
// mal un par de veces no se traba a sí mismo.
const loginPerAccountIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  keyGenerator: (req) => `${emailKey(req)}:${ipKey(req.ip)}`,
  skipSuccessfulRequests: true,
  validate: false,
  message: { error: "Demasiados intentos. Espera 15 minutos." },
});

// Laxo, solo por cuenta (sin IP): frena fuerza bruta distribuida (muchas
// IPs contra una sola cuenta) sin poder usarse para bloquear al dueño
// real — el umbral es alto a propósito, es un respaldo, no el filtro
// principal.
const loginAccountWideLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 50,
  keyGenerator: emailKey,
  skipSuccessfulRequests: true,
  validate: false,
  message: { error: "Demasiados intentos para esta cuenta. Intenta más tarde." },
});

// POST /api/auth/login
// Orden importa: el de cuenta+IP va PRIMERO para que corte a una IP en su
// propio tope de 10 antes de que esos intentos tiñan el contador laxo de
// cuenta (50). Al revés, una sola IP podría agotar sola el presupuesto de
// 50 del respaldo "distribuido" y de paso bloquear al dueño real.
router.post("/login", validateLoginBody, loginPerAccountIpLimiter, loginAccountWideLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const user = await prisma.user.findFirst({
      where: { email: email.toLowerCase(), activo: true },
    });
    if (!user || !(await bcrypt.compare(password, user.password)))
      return res.status(401).json({ error: "Credenciales incorrectas" });

    const token = jwt.sign(
      {
        id: user.id, email: user.email, rol: user.rol,
        roles_adicionales: user.roles_adicionales, nombre: user.nombre,
      },
      SECRET, { expiresIn: EXPIRES }
    );
    const { password: _, ...safe } = user;
    res.json({ token, user: safe });
  } catch (e) { next(e); }
});

// GET /api/auth/me
router.get("/me", authMiddleware, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true, nombre: true, apellido: true, email: true,
        cargo: true, area: true, telefono: true, telefono_whatsapp: true,
        avatar: true, rol: true, roles_adicionales: true, created_at: true,
      },
    });
    if (!user) return res.status(404).json({ error: "Usuario no encontrado" });
    res.json(user);
  } catch (e) { next(e); }
});

// POST /api/auth/change-password
router.post("/change-password", authMiddleware, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!(await bcrypt.compare(currentPassword, user.password)))
      return res.status(400).json({ error: "Contraseña actual incorrecta" });
    await prisma.user.update({
      where: { id: req.user.id },
      data: { password: await bcrypt.hash(newPassword, 10) },
    });
    res.json({ message: "Contraseña actualizada" });
  } catch (e) { next(e); }
});

module.exports = router;
