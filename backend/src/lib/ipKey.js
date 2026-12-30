// backend/src/lib/ipKey.js
// Key de rate-limit a partir de una IP, pensada para que no se pueda
// esquivar por IPv6: un ISP suele asignar un /64 completo (2^64
// direcciones) a un solo cliente, así que agrupamos por /64 en vez de
// usar la dirección completa. Usa ipaddr.js (ya probado, no es un
// split(":") a mano) para expandir "::" y normalizar direcciones IPv4
// mapeadas (::ffff:a.b.c.d) antes de truncar.
const ipaddr = require("ipaddr.js");

function ipKey(ip) {
  if (!ip) return "sin-ip";
  try {
    const addr = ipaddr.process(ip); // normaliza, incluye ::ffff:a.b.c.d -> IPv4
    if (addr.kind() === "ipv6") {
      return addr.toByteArray().slice(0, 8).join("."); // primeros 64 bits
    }
    return addr.toString();
  } catch {
    return "ip-invalida";
  }
}

module.exports = { ipKey };
