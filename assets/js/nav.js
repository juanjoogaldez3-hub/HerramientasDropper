/* ============================================================
   Dropper · Reportería — Barra de navegación
   Arma el menú (agrupado) en todas las páginas, coloca el logo y la
   inicial del usuario. Requiere brand.js antes.
   Para agregar una herramienta nueva, sumala a MENU acá abajo y su
   tarjeta en inicio.html.
   ============================================================ */
(function () {
  // Menú único para todas las páginas: grupos de Dropper y Temu aparte.
  const MENU = [
    { label: "Inicio", href: "inicio.html" },
    { label: "Reportes", items: [
      { label: "Generador de reportes", href: "generador.html", desc: "Reportes por cliente en Excel y PDF" },
      { label: "Recolectas del día", href: "recolectas.html", desc: "Guías generadas por cliente" },
      { label: "Historial de reportes", href: "historial.html", desc: "Sesiones generadas y totales" },
      { label: "Distribución por área", href: "distribucion.html", desc: "Envíos por municipio y localidad" },
      { label: "Entregas por método", href: "metodos.html", desc: "Express y Estándar por mensajero" },
      { label: "Mapa de cobertura", href: "cobertura.html", desc: "Dónde sí y dónde no entregamos" },
    ]},
    { label: "Dinero", items: [
      { label: "Cuadres de depósitos", href: "cuadres.html", desc: "Motoristas, clientes y transferencias" },
      { label: "Pagos a mensajeros", href: "pagos.html", desc: "Cuánto pagarle a cada mensajero" },
      { label: "Comisiones de cobro", href: "comisiones.html", desc: "% por gestionar el cobro" },
      { label: "Documentos SAT", href: "sat.html", desc: "Facturas recibidas y emitidas (solo admin)" },
    ]},
    { label: "Equipo", items: [
      { label: "Control de motoristas", href: "motoristas.html", desc: "Registro diario, métricas y pago" },
      { label: "Productividad", href: "productividad.html", desc: "Entregas por hora de cada mensajero" },
      { label: "Asistencia de oficina", href: "asistencia.html", desc: "Entradas, salidas y tardanzas" },
      { label: "Marcaje con foto", href: "marcaje.html", desc: "Reloj de puncheo" },
    ]},
    { label: "Clientes", items: [
      { label: "Carga MPS Nutrition", href: "mps.html", desc: "Excel de Odoo a plantilla de Dropper" },
      { label: "WhatsApp", href: "whatsapp.html", desc: "Mensajes con clientes" },
    ]},
    { label: "Temu", href: "temu.html", temu: true },
  ];

  const CSS = `
.topbar .nav-links{display:flex;align-items:center;gap:3px;flex-wrap:wrap}
.nav-grp{position:relative}
.nav-grp>button{font:inherit;font-size:.875rem;font-weight:600;color:#cfe6d3;background:none;border:0;padding:7px 11px 7px 13px;border-radius:9px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;transition:.15s ease}
.nav-grp>button:hover,.nav-grp.open>button{background:rgba(255,255,255,.08);color:#fff}
.nav-grp.active>button{background:rgba(65,172,58,.20);color:#fff}
.nav-grp>button svg{width:13px;height:13px;opacity:.7;transition:transform .15s ease}
.nav-grp.open>button svg{transform:rotate(180deg)}
.nav-pan{display:none;position:absolute;top:calc(100% + 8px);left:0;z-index:60;min-width:270px;background:#fff;border:1px solid #e2e8e3;border-radius:14px;box-shadow:0 18px 40px -12px rgba(0,0,0,.35);padding:6px}
.nav-grp.open .nav-pan{display:block}
.topbar .nav-links .nav-pan a{display:block;color:#13261a;padding:9px 12px;border-radius:9px;font-size:.88rem;font-weight:600;text-decoration:none;white-space:nowrap}
.topbar .nav-links .nav-pan a small{display:block;font-size:.75rem;font-weight:500;color:#6b7a70;margin-top:1px}
.topbar .nav-links .nav-pan a:hover{background:#f1f6f2;color:#13261a}
.topbar .nav-links .nav-pan a.active{background:#e6f4ea;color:#1F7A3D}
.topbar .nav-links a.nav-temu{color:#ffd9b0}
.topbar .nav-links a.nav-temu:hover{background:rgba(232,130,12,.18);color:#fff}
.topbar .nav-links a.nav-temu.active{background:rgba(232,130,12,.28);color:#fff}
.topbar .nav-links a.nav-temu i{display:inline-block;width:7px;height:7px;border-radius:50%;background:#E8820C;margin-right:6px;vertical-align:1px}
@media (max-width:760px){
  .topbar{flex-wrap:wrap!important;gap:8px 10px!important;padding:10px 12px!important;margin-bottom:16px!important}
  .topbar .brand img{height:24px!important}
  .topbar .nav{flex:1 1 100%!important;min-width:0!important;flex-wrap:nowrap!important;gap:8px!important}
  .topbar .nav-links{flex-wrap:nowrap!important;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;flex:1;min-width:0;-webkit-overflow-scrolling:touch}
  .topbar .nav-links::-webkit-scrollbar{display:none}
  .topbar .nav-links>a,.nav-grp>button{white-space:nowrap;padding:6px 10px!important;font-size:.82rem!important}
  .topbar .nav-sep,.topbar .nav-av{display:none!important}
  .topbar .nav-logout{padding:5px 9px;font-size:.75rem;flex:none}
  .nav-grp{position:static}
  .nav-pan{left:10px;right:10px;top:calc(100% + 6px);min-width:0}
  .topbar .nav-links .nav-pan a{white-space:normal}
}`;

  const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function pagina() {
    const f = (location.pathname.split("/").pop() || "inicio.html").toLowerCase();
    return f === "" || f === "index.html" ? "inicio.html" : f;
  }

  function armarMenu() {
    const box = document.querySelector(".topbar .nav-links");
    if (!box) return;
    if (!document.getElementById("nav-css")) {
      const st = document.createElement("style"); st.id = "nav-css"; st.textContent = CSS; document.head.appendChild(st);
    }
    const aqui = pagina();
    box.innerHTML = MENU.map((m, i) => {
      if (!m.items) {
        const act = m.href === aqui ? " active" : "";
        return m.temu
          ? `<a href="${m.href}" class="nav-temu${act}"><i></i>${esc(m.label)}</a>`
          : `<a href="${m.href}" class="${act.trim()}">${esc(m.label)}</a>`;
      }
      const act = m.items.some((x) => x.href === aqui);
      return `<div class="nav-grp${act ? " active" : ""}"><button type="button" aria-expanded="false" aria-controls="nav-pan-${i}">${esc(m.label)}${CHEV}</button>
        <div class="nav-pan" id="nav-pan-${i}" role="menu">${m.items.map((x) => `<a href="${x.href}" role="menuitem" class="${x.href === aqui ? "active" : ""}">${esc(x.label)}<small>${esc(x.desc)}</small></a>`).join("")}</div></div>`;
    }).join("");

    const cerrar = (salvo) => box.querySelectorAll(".nav-grp.open").forEach((g) => {
      if (g !== salvo) { g.classList.remove("open"); g.querySelector("button").setAttribute("aria-expanded", "false"); }
    });
    box.addEventListener("click", (e) => {
      const b = e.target.closest(".nav-grp>button"); if (!b) return;
      const g = b.parentElement; cerrar(g);
      const abre = !g.classList.contains("open");
      g.classList.toggle("open", abre); b.setAttribute("aria-expanded", String(abre));
    });
    document.addEventListener("click", (e) => { if (!e.target.closest(".nav-grp")) cerrar(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") cerrar(); });
  }

  function initials(email) {
    if (!email) return "";
    const local = email.split("@")[0];
    const parts = local.split(/[._\-+]+/).filter(Boolean);
    const s = parts.length >= 2 ? parts[0][0] + parts[1][0] : local.slice(0, 2);
    return s.toUpperCase();
  }
  window.dropperNav = {
    menu: MENU,
    setLogo() {
      const img = document.getElementById("brand-logo");
      if (img && window.DROPPER_LOGO) img.src = window.DROPPER_LOGO;
    },
    setUser(email) {
      const av = document.getElementById("nav-av");
      if (av && email) {
        av.textContent = initials(email);
        av.title = email;
        av.classList.add("show");
      }
      // Asistencia es solo para el administrador: esconder el enlace y la tarjeta a los demás.
      if (window.sb && email) {
        window.sb.rpc("is_asis_admin").then(({ data }) => {
          if (data) return;
          document.querySelectorAll('a[href="asistencia.html"], #card-asistencia, a[href="sat.html"], #card-sat').forEach((el) => (el.style.display = "none"));
        }).catch(() => {});
      }
    },
  };
  function init() { armarMenu(); window.dropperNav.setLogo(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
