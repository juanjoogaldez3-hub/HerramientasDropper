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
.sis-bar .sis-q{display:inline-flex;gap:6px}
.sis-bar .sis-q button{background:#fff;color:#1F7A3D;border:1px solid #cfe3d4;font-weight:600;padding:6px 10px}
.sis-bar .sis-msg{flex-basis:100%;font-size:.82rem;color:#4b5b50}
.sis-bar .sis-msg.err{color:#b42318}
.sis-bar .sis-msg.ok{color:#1F7A3D}`;

  // Fecha de hoy en Guatemala (UTC-6)
  const hoyGT = (dd = 0) => new Date(Date.now() - 6 * 3600e3 + dd * 86400e3).toISOString().slice(0, 10);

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
      <span class="sis-q"><button type="button" data-d="-1">Ayer</button><button type="button" data-d="0">Hoy</button></span>
      <label>Del <input type="date" class="sis-desde"></label>
      <label>al <input type="date" class="sis-hasta"></label>
      <button type="button" class="sis-go">Traer Excel</button>
      <span class="sis-msg">Baja el Excel de entregas directo de app.droppergt.com, sin descargarlo ni subirlo.</span>`;
    zona.insertAdjacentElement("afterend", bar);
    const $ = (s) => bar.querySelector(s), msg = $(".sis-msg");
    $(".sis-desde").value = $(".sis-hasta").value = hoyGT(-1);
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
      $(".sis-desde").value = $(".sis-hasta").value = hoyGT(+b.dataset.d); traer();
    }));
  }

  function init() {
    if (!document.getElementById("sis-css")) {
      const st = document.createElement("style"); st.id = "sis-css"; st.textContent = CSS; document.head.appendChild(st);
    }
    document.querySelectorAll('input[type=file][data-sistema]').forEach(montar);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
