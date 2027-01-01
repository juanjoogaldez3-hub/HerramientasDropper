// ============================================================
// Dropper · Documentos SAT (recibidos y emitidos)
// ------------------------------------------------------------
//   POST { accion: "estado" }                      -> estado de la conexión (sin la clave)
//   POST { accion: "conectar", usuario, clave }    -> prueba en la SAT y, si entra, guarda (cifrada)
//   POST { accion: "desconectar" }                 -> borra usuario y clave guardados
//   POST { accion: "importar", desde, hasta }      -> lee la SAT y guarda en sat_documentos
//
// Solo administradores (public.is_asis_admin()). Igual que en SEFE, el usuario
// y la contraseña de la Agencia Virtual los pone un administrador en la
// página; la contraseña se guarda CIFRADA (AES-256-GCM, llave derivada de una
// variable que solo tiene el servidor) en sat_estado, que el navegador no
// puede leer. Nunca vuelve al navegador ni sale en logs.
// Si la SAT rechaza la contraseña o bloquea el usuario, no se reintenta hasta
// que un administrador vuelva a conectar (la SAT bloquea usuarios).
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import { documentosSAT, ErrorSAT, limpiarUsuario } from "./sat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BASE_LLAVE = Deno.env.get("SAT_CLAVE_CIFRADO") || SERVICE_KEY;
const DETENIDOS = ["rechazada", "bloqueado", "codigo"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "content-type": "application/json" } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY);

const esFecha = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const dias = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const hoyGT = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
const masDias = (f: string, n: number) => new Date(Date.parse(f + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// ---------- Cifrado (AES-256-GCM, llave por HKDF) ----------
const te = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function llave(uso: string) {
  const base = await crypto.subtle.importKey("raw", te.encode(BASE_LLAVE), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: te.encode("dropper-sat"), info: te.encode(uso) },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function cifrar(texto: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode("dropper") }, await llave("cifrado"), te.encode(texto)));
  return "v1." + b64(iv) + "." + b64(c);
}
async function descifrar(s: string) {
  const [v, iv, c] = String(s || "").split(".");
  if (v !== "v1") throw new Error("formato");
  const p = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(iv), additionalData: te.encode("dropper") }, await llave("cifrado"), deB64(c));
  return new TextDecoder().decode(p);
}

async function leerEstado() {
  const { data } = await admin.from("sat_estado").select("*").eq("id", 1).maybeSingle();
  return data ?? {};
}
async function guardarEstado(fila: Record<string, unknown>) {
  const { error } = await admin.from("sat_estado").upsert({ id: 1, ...fila, actualizado: new Date().toISOString() }, { onConflict: "id" });
  if (error) throw new Error(/relation|does not exist|column/i.test(error.message) ? "Falta correr el SQL de Documentos SAT en Supabase." : error.message);
}

// Lee la SAT y guarda. Si es una conexión nueva, la clave se guarda solo
// cuando la SAT la aceptó.
async function leer(usuario: string, clave: string, desde: string, hasta: string, quien: string, nueva = false) {
  const ahora = new Date().toISOString();
  let entro = false;
  try {
    const r = await documentosSAT({
      usuario, clave, desde, hasta,
      alEntrar: async () => {
        entro = true;
        if (nueva) await guardarEstado({ usuario, clave_cifrada: await cifrar(clave), estado: "conectada", mensaje: null, diagnostico: null, por: quien, ultimo_intento: ahora });
      },
    });
    const filas = (["R", "E"] as const).flatMap((t) => (r[t] || []).map((d: any) => ({ ...d, tipo_op: t, leida: ahora })));
    for (let i = 0; i < filas.length; i += 500) {
      const { error } = await admin.from("sat_documentos").upsert(filas.slice(i, i + 500), { onConflict: "tipo_op,uuid" });
      if (error) throw new Error("No se pudieron guardar los documentos: " + error.message);
    }
    await guardarEstado({ estado: "conectada", mensaje: null, diagnostico: null, ultimo_intento: ahora, ultimo_ok: ahora, por: quien });
    return { recibidos: (r.R || []).length, emitidos: (r.E || []).length, desde, hasta };
  } catch (e) {
    // Una contraseña nueva que la SAT rechazó no se guarda; lo demás queda anotado.
    if (e instanceof ErrorSAT && (entro || !nueva)) {
      await guardarEstado({ estado: e.tipo, mensaje: e.message, diagnostico: e.diagnostico, ultimo_intento: ahora, por: quien });
    }
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u, error: ue } = await userClient.auth.getUser();
  if (ue || !u?.user) return json({ error: "no_autorizado" }, 401);
  const { data: esAdmin } = await userClient.rpc("is_asis_admin");
  if (!esAdmin) return json({ error: "Solo un administrador puede consultar la SAT." }, 403);
  const quien = u.user.email ?? "";
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  try {
    if (body.accion === "estado") {
      const e = await leerEstado();
      return json({
        ok: true, conectada: !!e.clave_cifrada, usuario: e.usuario ?? null, estado: e.estado ?? null, mensaje: e.mensaje ?? null,
        por: e.por ?? null, ultimo_intento: e.ultimo_intento ?? null, ultimo_ok: e.ultimo_ok ?? null,
        detenida: !!e.clave_cifrada && DETENIDOS.includes(e.estado),
      });
    }
    if (body.accion === "conectar") {
      const usuario = limpiarUsuario(body.usuario), clave = String(body.clave ?? "");
      if (!usuario || !clave) throw new Error("Poné el usuario y la contraseña de la Agencia Virtual.");
      const hasta = hoyGT();
      return json({ ok: true, ...(await leer(usuario, clave, masDias(hasta, -30), hasta, quien, true)) });
    }
    if (body.accion === "desconectar") {
      await guardarEstado({ usuario: null, clave_cifrada: null, estado: null, mensaje: null, diagnostico: null, por: quien });
      return json({ ok: true });
    }
    if (body.accion === "importar") {
      const { desde, hasta } = body;
      if (!esFecha(desde) || !esFecha(hasta) || desde > hasta) throw new Error("Revisá las fechas.");
      if (dias(desde, hasta) > 31) throw new Error("Pedí como máximo un mes a la vez.");
      const e = await leerEstado();
      if (!e.clave_cifrada) throw new Error("Primero conectá la SAT con el usuario y la contraseña de la Agencia Virtual.");
      if (DETENIDOS.includes(e.estado)) throw new Error((e.mensaje || "La SAT no dejó entrar.") + " Volvé a conectar con el usuario y la contraseña correctos.");
      let clave = "";
      try { clave = await descifrar(e.clave_cifrada); }
      catch { throw new Error("La contraseña guardada ya no se puede leer. Volvé a conectar la SAT."); }
      return json({ ok: true, ...(await leer(e.usuario, clave, desde, hasta, quien)) });
    }
    return json({ error: "accion_desconocida" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 200);
  }
});
