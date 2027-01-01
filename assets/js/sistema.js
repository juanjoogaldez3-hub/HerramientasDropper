/* ============================================================
   Dropper · "Traer del sistema"
   Agrega, junto a cada zona para subir el Excel de entregas, una barra
   para traer ese mismo Excel directo de app.droppergt.com (función
   dropper-sistema en Supabase). El archivo se entrega a la herramienta
   como si lo hubieran subido, así que cada herramienta lo procesa igual.
   Requiere supabaseClient.js antes.
   ============================================================ */
(function () {
  const CSS = `
.sis-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0 4px;padding:12px 14px;border:1px solid #dcebe0;background:#f4faf5;border-radius:14px;font-size:.88rem}
.sis-bar b{color:#13261a}
.sis-bar .sis-dot{width:8px;height:8px;border-radius:50%;background:#41AC3A;box-shadow:0 0 0 3px rgba(65,172,58,.18)}
.sis-bar label{display:inline-flex;align-items:center;gap:6px;color:#4b5b50}
.sis-bar input[type=date]{font:inherit;padding:6px 8px;border:1px solid #cfdcd2;border-radius:9px;background:#fff}
.sis-bar button{font:inherit;font-weight:700;padding:8px 14px;border-radius:10px;border:0;background:#1F7A3D;color:#fff;cursor:pointer}
.sis-bar button:disabled{opacity:.6;cursor:wait}
.sis-bar .sis-q{display:flex;gap:6px;flex-wrap:wrap;flex-basis:100%}
.sis-bar .sis-q button{background:#fff;color:#1F7A3D;border:1px solid #cfe3d4;font-weight:600;padding:6px 10px;font-size:.82rem}
.sis-bar .sis-q button.on{background:#1F7A3D;color:#fff;border-color:#1F7A3D}
.sis-bar .sis-msg{flex-basis:100%;font-size:.82rem;color:#4b5b50}
.sis-bar .sis-msg.err{color:#b42318}
.sis-bar .sis-msg.ok{color:#1F7A3D}`;

  // Fechas en hora de Guatemala, con los mismos atajos que el Tablero Temu
  const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());
  const addDays = (f, n) => new Date(Date.parse(f + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const lunes = (f) => { const wd = new Date(f + "T12:00:00Z").getUTCDay(); return addDays(f, -((wd + 6) % 7)); };
  const finMes = (f) => addDays(addDays(f.slice(0, 8) + "28", 4).slice(0, 8) + "01", -1);
  const PRESETS = [
    ["hoy", "Hoy"], ["ayer", "Ayer"], ["semana", "Esta semana"], ["pasada", "Semana pasada"],
    ["estaq", "Esta quincena"], ["quincena", "Quincena anterior"], ["mes", "Este mes"], ["mesant", "Mes anterior"], ["30", "Últimos 30 días"],
  ];
  function preset(p) {
    const h = hoy(), mesAnt = addDays(h.slice(0, 8) + "01", -1), dia = Number(h.slice(8, 10));
    if (p === "hoy") return [h, h];
    if (p === "ayer") return [addDays(h, -1), addDays(h, -1)];
    if (p === "semana") return [lunes(h), h];
    if (p === "pasada") { const l = lunes(h); return [addDays(l, -7), addDays(l, -1)]; }
    if (p === "estaq") return [h.slice(0, 8) + (dia <= 15 ? "01" : "16"), h];
    if (p === "quincena") return dia <= 15 ? [mesAnt.slice(0, 8) + "16", finMes(mesAnt)] : [h.slice(0, 8) + "01", h.slice(0, 8) + "15"];
    if (p === "mes") return [h.slice(0, 8) + "01", h];
    if (p === "mesant") return [mesAnt.slice(0, 8) + "01", mesAnt];
    return [addDays(h, -29), h];
  }

  function b64aFile(b64, nombre) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new File([u], nombre, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  function montar(input) {
    if (input.dataset.sis) return;
    input.dataset.sis = "1";
    const zona = input.closest(".drop, .dz, .upload") || input.parentElement;
    const bar = document.createElement("div");
    bar.className = "sis-bar";
    bar.innerHTML = `<span class="sis-dot"></span><b>Traer del sistema</b>
      <span class="sis-q">${PRESETS.map(([k, t]) => `<button type="button" data-p="${k}">${t}</button>`).join("")}</span>
      <label>Del <input type="date" class="sis-desde"></label>
      <label>al <input type="date" class="sis-hasta"></label>
      <button type="button" class="sis-go">Traer Excel</button>
      <span class="sis-msg">Baja el Excel de entregas directo de app.droppergt.com, sin descargarlo ni subirlo.</span>`;
    zona.insertAdjacentElement("afterend", bar);
    const $ = (s) => bar.querySelector(s), msg = $(".sis-msg");
    const ini = input.dataset.sistema || "ayer";
    [$(".sis-desde").value, $(".sis-hasta").value] = preset(ini);
    bar.querySelector(`.sis-q button[data-p="${ini}"]`)?.classList.add("on");
    const decir = (cls, t) => { msg.className = "sis-msg " + cls; msg.textContent = t; };

    async function traer() {
      const desde = $(".sis-desde").value, hasta = $(".sis-hasta").value || desde;
      if (!desde) return decir("err", "Elegí la fecha.");
      if (!window.sb) return decir("err", "Iniciá sesión para traer datos del sistema.");
      const go = $(".sis-go");
      go.disabled = true; decir("", "Trayendo el Excel del sistema…");
      try {
        const { data, error } = await window.sb.functions.invoke("dropper-sistema", { body: { accion: "excel", desde, hasta } });
        if (error) throw new Error(error.message || "No se pudo conectar con el sistema.");
        if (!data?.ok) throw new Error(data?.error || "El sistema no respondió.");
        const f = b64aFile(data.b64, data.nombre);
        const dt = new DataTransfer(); dt.items.add(f);
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        decir("ok", `✓ Cargado ${data.nombre} del sistema.`);
      } catch (e) {
        const t = String(e.message || e);
        decir("err", /not found|404|Failed to send/i.test(t)
          ? "La conexión con el sistema todavía no está activada (falta desplegar la función dropper-sistema)."
          : t);
      } finally { go.disabled = false; }
    }
    $(".sis-go").addEventListener("click", traer);
    bar.querySelectorAll(".sis-q button").forEach((b) => b.addEventListener("click", () => {
      bar.querySelectorAll(".sis-q button").forEach((x) => x.classList.toggle("on", x === b));
      [$(".sis-desde").value, $(".sis-hasta").value] = preset(b.dataset.p); traer();
    }));
    ["sis-desde", "sis-hasta"].forEach((c) => $("." + c).addEventListener("change", () => bar.querySelectorAll(".sis-q button.on").forEach((x) => x.classList.remove("on"))));
  }

  function init() {
    if (!document.getElementById("sis-css")) {
      const st = document.createElement("style"); st.id = "sis-css"; st.textContent = CSS; document.head.appendChild(st);
    }
    document.querySelectorAll('input[type=file][data-sistema]').forEach(montar);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
