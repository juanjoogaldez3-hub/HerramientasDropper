// Pruebas de la conversión de envíos de CPS.  Correr con:  deno test supabase/functions/temu-sync/cps_test.ts
import { aFila, eventos, contarZonas, contarZonasPendientes, limpiarNombre, finUTC, inicioUTC, md5hex, sumarDias, unicos, zonaDe } from "./cps.ts";

function igual(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: esperaba ${JSON.stringify(b)}, salió ${JSON.stringify(a)}`);
}

const piloto = { id: 602, nombre: "Mario Chapas" };

// Forma real de un envío de CPS: lo rechazaron un día y lo entregaron al siguiente.
const entregadoTrasRechazo = {
  ID_ENVIO: 1257278, CORRELATIVO: "ENV26/0709070", ID_ESTADO: 2,
  FECHA_REGISTRO: "2026-10-28T21:26:20.273+0000", CODIGO_SIZE: "S",
  COSTO_ENVIO: 11.0, GANANCIA_PILOTO: 8.24, PAGOS: "625844", RECHAZOS: null,
  ID_ENVIO_DETALLE: 1481600, NOMBRE_COMPLETO: "Mario Chapas", MOTIVO_RECHAZO: null, IDENTIFICADOR_DETALLE: "94648814", BILLING_NAME: "CPX S.A.",
  LIST_PAGO_RECHAZO: [
    { TIPO_PAGO: " (  )", MOTIVO: "NO HAY PASO", FECHA_REGISTRO_RECHAZO: "2026-10-27T23:39:34.580+0000" },
    { TIPO_PAGO: "NO APLICA (  )", MOTIVO: null, FECHA_REGISTRO_PAGO: "2026-10-28T21:26:20.270+0000", FECHA_REGISTRO_RECHAZO: null },
  ],
};

const soloRechazo = {
  ID_ENVIO: 1, ID_ENVIO_DETALLE: 2, ID_ESTADO: 2,
  FECHA_REGISTRO: "2026-10-28T03:10:00.000+0000",   // 9:10 p. m. del 27 en Guatemala
  PAGOS: null, RECHAZOS: "77", MOTIVO_RECHAZO: null, NOMBRE_COMPLETO: "Mario Chapas",
  LIST_PAGO_RECHAZO: [{ MOTIVO: "NO ESTABA EL DESTINATARIO", FECHA_REGISTRO_RECHAZO: "2026-10-28T03:10:00.000+0000" }],
};

Deno.test("rango de fechas igual al que manda la página de CPS", () => {
  igual(inicioUTC("2026-10-22"), "2026-10-22T06:00:00.000Z", "inicio");
  igual(finUTC("2026-10-28"), "2026-10-29T05:59:00.000Z", "fin");
  igual(sumarDias("2026-10-01", -2), "2026-09-29", "restar días cruzando mes");
});

Deno.test("entregado después de un rechazo cuenta como entregado y sin motivo", () => {
  const f = aFila(entregadoTrasRechazo, piloto)!;
  igual(f.estado, "entregado", "estado");
  igual(f.fecha, "2026-10-28", "fecha");
  igual(f.motivo, null, "motivo");
  igual(f.id_envio_detalle, 1481600, "id");
  igual(f.ganancia_cps, 8.24, "ganancia");
  igual(f.guia, "94648814", "guía");
  igual(f.billing_name, "CPX S.A.", "factura a");
});

Deno.test("rechazo de noche cae en el día de Guatemala, con su motivo", () => {
  const f = aFila(soloRechazo, piloto)!;
  igual(f.estado, "rechazo", "estado");
  igual(f.fecha, "2026-10-27", "fecha local");
  igual(f.motivo, "NO ESTABA EL DESTINATARIO", "motivo");
});

Deno.test("sin fecha o sin id no se guarda", () => {
  igual(aFila({ ...soloRechazo, FECHA_REGISTRO: null }, piloto), null, "sin fecha");
  igual(aFila({ ...soloRechazo, ID_ENVIO_DETALLE: undefined }, piloto), null, "sin id");
});

Deno.test("contraseña en MD5 como la manda la página de CPS", () => {
  igual(md5hex("abc"), "900150983cd24fb0d6963f7d28e17f72", "md5 abc");
  igual(md5hex("contraseña"), "4c882dcb24bcb1bc225391a602feca7c", "md5 con ñ (utf-8)");
});

Deno.test("paquete repetido en la lista de un piloto queda una sola vez, entregado gana", () => {
  const a = aFila({ ...soloRechazo, ID_ENVIO_DETALLE: 9 }, piloto)!;
  const b = aFila({ ...entregadoTrasRechazo, ID_ENVIO_DETALLE: 9 }, piloto)!;
  const c = aFila({ ...soloRechazo, ID_ENVIO_DETALLE: 10 }, piloto)!;
  const u = unicos([b, a, c, a]);
  igual(u.length, 2, "cantidad");
  igual(u.find((f) => f.id_envio_detalle === 9)!.estado, "entregado", "estado del repetido");
});

Deno.test("zona sacada de la dirección, aunque venga pegada", () => {
  igual(zonaDe("9na Avenida A 4-67zona3MixcoNueva Monserrat,MIXCO,GUATEMALA"), 3, "pegada");
  igual(zonaDe("4ta Calle 2-35 zona 7de Mixco,MIXCO,GUATEMALA"), 7, "7de");
  igual(zonaDe("colonia belen z7mixco,MIXCO,GUATEMALA"), 7, "z7");
  igual(zonaDe("6 avenida Zona 10 de Mixco"), 10, "Zona 10");
  igual(zonaDe("Calzada Mateo Flores 8-23 zona 3 De Mixco"), 3, "calzada no confunde");
  igual(zonaDe("Belencito 1ra ave B 4-28,MIXCO,GUATEMALA"), null, "sin zona");
});

Deno.test("conteo por zona y estado", () => {
  const c = contarZonas([
    { DIRECCION_DESTINO: "zona 10", ID_ESTADO: 1 }, { DIRECCION_DESTINO: "zona 10", ID_ESTADO: 2 },
    { DIRECCION_DESTINO: "zona 9", ID_ESTADO: 3 }, { DIRECCION_DESTINO: "Belencito", ID_ESTADO: 1 },
  ]);
  igual(c.find((x) => x.zona === "10"), { zona: "10", en_camino: 1, entregados: 1, rechazados: 0, total: 2 }, "zona 10");
  igual(c.find((x) => x.zona === "?")?.en_camino, 1, "sin zona");
});

Deno.test("lo que viene mañana por ruta y zona", () => {
  const c = contarZonasPendientes([
    { RUTA_FINAL: "MIXCO Z9", DIRECCION: "zona 10 de Mixco", ID_ESTADO_OBJETO: 11 },
    { RUTA_FINAL: "MIXCO Z9", DIRECCION: "zona10", ID_ESTADO_OBJETO: 1 },
    { RUTA_FINAL: "MIXCO Z9", DIRECCION: "zona 9de mixco", ID_ESTADO_OBJETO: 11 },
  ]);
  igual(c.find((x) => x.zona === "10"), { ruta: "MIXCO Z9", zona: "10", por_llegar: 1, en_bodega: 1 }, "z10");
  igual(c.find((x) => x.zona === "9")?.por_llegar, 1, "z9");
});

Deno.test("nombre sin el Dropper que agrega CPS", () => {
  igual(limpiarNombre("Carlos Zacarias Dropper"), "Carlos Zacarias", "dropper");
  igual(limpiarNombre("Fredy  Alonzo "), "Fredy Alonzo", "espacios");
});

Deno.test("guarda cada intento: rechazo y después entrega", () => {
  const ev = eventos(entregadoTrasRechazo, piloto);
  igual(ev.map((e) => e.tipo), ["rechazo", "entregado"], "tipos");
  igual(ev[0].motivo, "NO HAY PASO", "motivo del rechazo");
  igual(ev[0].fecha, "2026-10-27", "fecha local del rechazo");
  igual(ev[1].motivo, null, "la entrega no lleva motivo");
  igual(ev[1].tipo_pago, "NO APLICA", "tipo de pago sin paréntesis vacíos");
});

Deno.test("sin lista de intentos usa el estado final", () => {
  const ev = eventos({ ...soloRechazo, LIST_PAGO_RECHAZO: [] }, piloto);
  igual(ev.length, 1, "un evento");
  igual(ev[0].tipo, "rechazo", "tipo");
});
