// ============================================================
// Dropper · Documentos SAT (recibidos y emitidos)
// ------------------------------------------------------------
//   POST { accion: "estado" }                         -> estado de la conexión (sin claves)
//   POST { accion: "importar", desde, hasta }         -> lee la SAT y guarda en sat_documentos
//
// Solo administradores (public.is_asis_admin()). Las credenciales de la
// Agencia Virtual viven en los secretos de Supabase, nunca en la base ni en
// el navegador:  SAT_USUARIO, SAT_CLAVE
// Si la SAT rechaza la contraseña o bloquea el usuario, no se vuelve a
// intentar hasta que cambien el secreto (la SAT bloquea usuarios).
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import { documentosSAT, ErrorSAT, limpiarUsuario } from "./sat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const USUARIO = limpiarUsuario(Deno.env.get("SAT_USUARIO") ?? "");
const CLAVE = Deno.env.get("SAT_CLAVE") ?? "";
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

// Huella de las credenciales: para saber si cambiaron después de un rechazo.
async function huella(): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(USUARIO + "\n" + CLAVE));
  return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function leerEstado() {
  const { data } = await admin.from("sat_estado").select("*").eq("id", 1).maybeSingle();
  return data ?? {};
}
async function guardarEstado(fila: Record<string, unknown>) {
  await admin.from("sat_estado").upsert({ id: 1, ...fila, actualizado: new Date().toISOString() }, { onConflict: "id" });
}

async function importar(desde: string, hasta: string, quien: string) {
  if (!USUARIO || !CLAVE) throw new Error("Faltan los secretos SAT_USUARIO y SAT_CLAVE en Supabase.");
  if (!esFecha(desde) || !esFecha(hasta) || desde > hasta) throw new Error("Revisá las fechas.");
  if (dias(desde, hasta) > 31) throw new Error("Pedí como máximo un mes a la vez.");
  const h = await huella();
  const previo = await leerEstado();
  if (DETENIDOS.includes(previo.estado) && previo.huella === h) {
    throw new Error((previo.mensaje || "La SAT no dejó entrar.") + " Cambiá el usuario o la contraseña en los secretos de Supabase antes de volver a intentar.");
  }
  const ahora = new Date().toISOString();
  try {
    const r = await documentosSAT({ usuario: USUARIO, clave: CLAVE, desde, hasta });
    const filas = (["R", "E"] as const).flatMap((t) => (r[t] || []).map((d: any) => ({ ...d, tipo_op: t, leida: ahora })));
    for (let i = 0; i < filas.length; i += 500) {
      const { error } = await admin.from("sat_documentos").upsert(filas.slice(i, i + 500), { onConflict: "tipo_op,uuid" });
      if (error) throw new Error("No se pudieron guardar los documentos: " + error.message);
    }
    await guardarEstado({ estado: "conectada", mensaje: null, huella: h, diagnostico: null, ultimo_intento: ahora, ultimo_ok: ahora, por: quien });
    return { recibidos: (r.R || []).length, emitidos: (r.E || []).length, desde, hasta };
  } catch (e) {
    if (e instanceof ErrorSAT) {
      await guardarEstado({ estado: e.tipo, mensaje: e.message, huella: h, diagnostico: e.diagnostico, ultimo_intento: ahora, por: quien });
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
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  try {
    if (body.accion === "estado") {
      const e = await leerEstado();
      return json({
        ok: true, configurada: !!(USUARIO && CLAVE), estado: e.estado ?? null, mensaje: e.mensaje ?? null,
        ultimo_intento: e.ultimo_intento ?? null, ultimo_ok: e.ultimo_ok ?? null,
        detenida: DETENIDOS.includes(e.estado) && e.huella === (USUARIO && CLAVE ? await huella() : null),
      });
    }
    if (body.accion === "importar") return json({ ok: true, ...(await importar(body.desde, body.hasta, u.user.email ?? "")) });
    return json({ error: "accion_desconocida" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 200);
  }
});
