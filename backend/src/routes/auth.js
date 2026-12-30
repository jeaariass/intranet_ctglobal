const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const prisma = require("../lib/prisma");
const { authMiddleware } = require("../middleware/auth");

const SECRET  = process.env.JWT_SECRET;
if (!SECRET) throw new Error("JWT_SECRET no está definido");
const EXPIRES = process.env.JWT_EXPIRES_IN || "8h";

// Límite por cuenta además del límite por IP (server.js): el de IP solo
// sirve si TRUST_PROXY_HOPS está bien configurado para la topología real;
// este no depende de la IP en absoluto, así que sigue protegiendo aunque
// alguien falsifique X-Forwarded-For o entre por una IP compartida (NAT).
const loginPerAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  keyGenerator: (req) => (req.body?.email || "").toLowerCase().trim() || req.ip,
  validate: false, // la key es un email, no una IP; no aplica la validación default
  message: { error: "Demasiados intentos para esta cuenta. Espera 15 minutos." },
});

// POST /api/auth/login
router.post("/login", loginPerAccountLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ error: "Email y contraseña requeridos" });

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
