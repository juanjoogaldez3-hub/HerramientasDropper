// ============================================================
// Dropper · Conexión directa con el sistema (app.droppergt.com / Sendabox)
// ------------------------------------------------------------
// Descarga el mismo Excel de entregas que baja la página, para que las
// herramientas lo carguen sin que nadie lo suba a mano.
//
//   POST { accion: "excel", desde: "YYYY-MM-DD", hasta: "YYYY-MM-DD" }
//   -> { ok: true, nombre, b64 }   (el .xlsx en base64)
//
// Solo usuarios con sesión en el tablero. Las credenciales viven en
// los secretos de Supabase (nunca en el navegador):
//   DROPPER_EMAIL, DROPPER_PASSWORD        usuario de app.droppergt.com
//   DROPPER_TENANT_ID   (opcional, 3)      empresa dentro de Sendabox
//   DROPPER_API_URL     (opcional)         https://api.sendabox.app
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const API = (Deno.env.get("DROPPER_API_URL") ?? "https://api.sendabox.app").replace(/\/$/, "");
const TENANT = Deno.env.get("DROPPER_TENANT_ID") ?? "3";
const EMAIL = Deno.env.get("DROPPER_EMAIL") ?? "";
const PASSWORD = Deno.env.get("DROPPER_PASSWORD") ?? "";
const MAX_DIAS = 62;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "content-type": "application/json" } });

// Token en memoria mientras la función siga viva; se renueva antes de vencer.
let TOKEN: { valor: string; vence: number } | null = null;

function venceDe(jwt: string): number {
  try {
    const p = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (typeof p.exp === "number") return p.exp * 1000;
  } catch { /* sin exp: se usa un plazo corto */ }
  return Date.now() + 30 * 60 * 1000;
}

async function login(): Promise<string> {
  if (TOKEN && TOKEN.vence - Date.now() > 5 * 60 * 1000) return TOKEN.valor;
  if (!EMAIL || !PASSWORD) throw new Error("Faltan los secretos DROPPER_EMAIL y DROPPER_PASSWORD en Supabase.");
  const r = await fetch(`${API}/v1/auth/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "X-Tenant-Id": TENANT },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, source: "web" }),
  });
  const txt = await r.text();
  let d: any = null;
  try { d = JSON.parse(txt); } catch { /* respuesta no JSON */ }
  const tok = d?.token ?? d?.accessToken ?? d?.data?.token ?? d?.data?.accessToken;
  if (!r.ok || typeof tok !== "string") {
    throw new Error(r.status === 401 || r.status === 400
      ? "El sistema rechazó el usuario o la contraseña guardados en Supabase."
      : `No se pudo iniciar sesión en el sistema (HTTP ${r.status}).`);
  }
  TOKEN = { valor: tok, vence: venceDe(tok) };
  return tok;
}

const esFecha = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

function b64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function excel(desde: string, hasta: string) {
  if (!esFecha(desde) || !esFecha(hasta)) throw new Error("Fechas inválidas.");
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  const dias = (Date.parse(hasta) - Date.parse(desde)) / 86400000 + 1;
  if (dias > MAX_DIAS) throw new Error(`El rango máximo es de ${MAX_DIAS} días.`);
  const url = `${API}/v1/deliveries/export/excel?startDate=${desde}&endDate=${hasta}`;
  for (let intento = 0; intento < 2; intento++) {
    const tok = await login();
    const r = await fetch(url, {
      headers: { authorization: `Bearer ${tok}`, "X-Tenant-Id": TENANT, accept: "application/json, text/plain, */*" },
    });
    if ((r.status === 401 || r.status === 403) && intento === 0) { TOKEN = null; continue; }
    if (!r.ok) throw new Error(`El sistema no entregó el Excel (HTTP ${r.status}).`);
    const buf = await r.arrayBuffer();
    const sig = new Uint8Array(buf.slice(0, 2));
    if (sig[0] !== 0x50 || sig[1] !== 0x4b) throw new Error("El sistema respondió algo que no es un Excel.");
    const nombre = desde === hasta ? `Ruta_${desde}.xlsx` : `Ruta_${desde}_a_${hasta}.xlsx`;
    return { nombre, b64: b64(buf), bytes: buf.byteLength };
  }
  throw new Error("El sistema no aceptó la sesión.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u, error: ue } = await userClient.auth.getUser();
  if (ue || !u?.user) return json({ error: "no_autorizado" }, 401);
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  try {
    if (body.accion === "excel") return json({ ok: true, ...(await excel(body.desde, body.hasta)) });
    return json({ error: "accion_desconocida" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 200);
  }
});
