// @ts-nocheck
// ============================================================
// Dropper · Documentos SAT (recibidos y emitidos)
// ------------------------------------------------------------
//   POST { accion: "estado" }                               -> empresas y su conexión (sin claves)
//   POST { accion: "conectar", empresa, usuario, clave }    -> prueba en la SAT y, si entra, guarda (cifrada)
//   POST { accion: "desconectar", empresa }                 -> quita la empresa (sus documentos quedan)
//   POST { accion: "importar", empresa, desde, hasta }      -> lee la SAT y guarda en sat_documentos
//   POST { accion: "detalle", empresa, tipo_op, uuid }       -> conceptos de la factura (XML); se guarda
// Cada empresa (una por NIT) tiene su propia conexión y sus propios documentos.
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
import xml2js from "npm:xml2js@0.6.2";

// ================= Lectura de la SAT (antes sat.ts) =================
// =============================================================
// sat.ts — Lectura de documentos FEL desde la Agencia Virtual SAT (Dropper)
// =============================================================
// Adaptado de sat.js del backend de SEFE (misma lógica, probada con la SAT
// real). Entra con el usuario y la contraseña de la Agencia Virtual y consulta
// los DTE recibidos y emitidos. SOLO LEE: no emite, no anula, no presenta nada.
//
// No es una conexión oficial: usa las mismas páginas que una persona. Si la
// SAT las cambia, hay que ajustar este archivo. Reglas que se respetan:
//   · Si la SAT pide captcha o código de verificación, se DETIENE y avisa.
//     Nunca se intenta resolver ni saltar.
//   · Una contraseña rechazada no se reintenta sola (la SAT bloquea usuarios).
//   · La contraseña viaja únicamente a https://*.sat.gob.gt y no se escribe
//     en logs, errores ni diagnósticos.
// =============================================================

// Cliente HTTP con la misma forma que usaba axios en SEFE (sin seguir
// redirecciones: la Sesion las sigue a mano, siempre dentro de sat.gob.gt).
const fetchHttp = {
  async request({ method, url, data, headers, timeout }) {
    const r = await fetch(url, { method, body: data, headers, redirect: 'manual', signal: AbortSignal.timeout(timeout || 30000) });
    const text = await r.text();
    const sc = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : (r.headers.get('set-cookie') ? [r.headers.get('set-cookie')] : []);
    return { status: r.status, headers: { 'set-cookie': sc, location: r.headers.get('location') }, data: text };
  },
};

const URL_LOGIN = 'https://farm3.sat.gob.gt/menu/login.jsf';
const URL_CONSULTA = 'https://felcons.c.sat.gob.gt/dte-agencia-virtual/api/consulta-dte';
const TIMEOUT = 30000;

// tipo: captcha | codigo | bloqueado | rechazada | cambio | red | datos
//   'cambio' = la página no se reconoce (la SAT la cambió)
class ErrorSAT extends Error {
  constructor(tipo, mensaje, diagnostico) {
    super(mensaje);
    this.tipo = tipo;
    this.diagnostico = diagnostico || null;
  }
}


const limpiarUsuario = u => String(u || '').replace(/[^a-z0-9_]/gi, '').toUpperCase();

// ── HTML mínimo (sin librerías) ──────────────────────────────
const _desescapar = s => String(s || '')
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const _texto = h => _desescapar(String(h || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
function _atributos(etiqueta) {
  const o = {};
  const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(etiqueta))) o[m[1].toLowerCase()] = _desescapar(m[3] !== undefined ? m[3] : m[4]);
  return o;
}
const _etiquetas = (html, nombre) => (html.match(new RegExp('<' + nombre + '\\b(?:"[^"]*"|\'[^\']*\'|[^>"\'])*>', 'gi')) || []).map(_atributos);
const _porId = (html, id) => {
  const m = html.match(new RegExp('<[a-z]+\\b[^>]*\\bid="' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*>', 'i'));
  return m ? _atributos(m[0]) : null;
};
const _oculto = a => /display\s*:\s*none/i.test((a && a.style) || '');
const _viewState = html => {
  const campo = _etiquetas(html, 'input').find(a => a.name === 'javax.faces.ViewState');
  if (campo) return campo.value;
  const m = html.match(/<update id="[^"]*ViewState[^"]*"><!\[CDATA\[([\s\S]*?)\]\]>/i);
  return m ? m[1] : null;
};
// ¿Hay un captcha puesto en la página? (no basta con que exista el campo vacío)
function _pideCaptcha(html) {
  if (/class="[^"]*\b(h-captcha|g-recaptcha)\b|data-sitekey=/i.test(html)) return true;
  const m = html.match(/captchaTecnologia\s*=\s*(\d+)/);
  const panel = _porId(html, 'formContent:captchaPanel');
  return !!(m && Number(m[1]) !== 0 && panel && !_oculto(panel));
}

// ── Navegación ───────────────────────────────────────────────
function _hostSAT(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !(u.hostname === 'sat.gob.gt' || u.hostname.endsWith('.sat.gob.gt'))) {
    throw new ErrorSAT('cambio', 'La SAT redirigió a un sitio que no es suyo; por seguridad no se siguió.', { host: u.hostname });
  }
  return u;
}

class Sesion {
  constructor(http) { this.http = http || fetchHttp; this.galletas = []; }

  _guardarGalletas(u, lista) {
    for (const linea of [].concat(lista || [])) {
      const [par, ...attrs] = String(linea).split(';');
      const i = par.indexOf('=');
      if (i < 1) continue;
      const g = { nombre: par.slice(0, i).trim(), valor: par.slice(i + 1).trim(), dominio: u.hostname, exacto: true, ruta: '/' };
      let vencida = false;
      for (const a of attrs) {
        const j = a.indexOf('=');
        const k = (j < 0 ? a : a.slice(0, j)).trim().toLowerCase(), v = j < 0 ? '' : a.slice(j + 1).trim();
        if (k === 'domain' && v) {
          const d = v.replace(/^\./, '').toLowerCase();
          if (u.hostname === d || u.hostname.endsWith('.' + d)) { g.dominio = d; g.exacto = false; }
        }
        if (k === 'path' && v.startsWith('/')) g.ruta = v;
        if (k === 'max-age' && Number(v) <= 0) vencida = true;
        if (k === 'expires' && Date.parse(v) < Date.now()) vencida = true;
      }
      this.galletas = this.galletas.filter(x => !(x.nombre === g.nombre && x.dominio === g.dominio && x.ruta === g.ruta));
      if (!vencida) this.galletas.push(g);
    }
  }
  _paraUrl(u) {
    return this.galletas.filter(g =>
      (g.exacto ? u.hostname === g.dominio : (u.hostname === g.dominio || u.hostname.endsWith('.' + g.dominio))) &&
      (u.pathname === g.ruta || u.pathname.startsWith(g.ruta.endsWith('/') ? g.ruta : g.ruta + '/')));
  }
  galleta(nombre) { const g = this.galletas.find(x => x.nombre === nombre); return g ? g.valor : null; }

  // Pide una página siguiendo redirecciones, siempre dentro de sat.gob.gt.
  async pedir(metodo, url, { datos, cabeceras } = {}) {
    let actual = url;
    for (let salto = 0; salto < 10; salto++) {
      const u = _hostSAT(actual);
      let r;
      try {
        r = await this.http.request({
          method: metodo, url: u.href, data: datos, timeout: TIMEOUT, maxRedirects: 0,
          validateStatus: () => true, responseType: 'text', transformResponse: x => x,
          maxContentLength: 30 * 1024 * 1024,
          headers: {
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)', 'Accept-Language': 'es-GT,es;q=0.9',
            ...(datos ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' } : {}),
            ...(cabeceras || {}),
            Cookie: this._paraUrl(u).map(g => g.nombre + '=' + g.valor).join('; '),
          },
        });
      } catch (e) {
        // El error de axios trae adentro lo que se envió (la contraseña):
        // se descarta y solo sale el código.
        throw new ErrorSAT('red', 'La SAT no respondió (' + (e.code || 'sin conexión') + '). Probá más tarde.');
      }
      this._guardarGalletas(u, r.headers && r.headers['set-cookie']);
      const destino = r.headers && r.headers.location;
      if (r.status >= 300 && r.status < 400 && destino) {
        actual = new URL(destino, u).href;
        metodo = 'GET'; datos = undefined; cabeceras = undefined;
        continue;
      }
      return { estado: r.status, url: u.href, html: String(r.data == null ? '' : r.data) };
    }
    throw new ErrorSAT('cambio', 'La SAT redirigió demasiadas veces.');
  }

  // Envía un formulario JSF como lo hace el botón de la página: por ajax o,
  // con `completo`, como un envío normal (el menú de la SAT usa los dos).
  async enviarBoton(pagina, formulario, boton, extra, completo) {
    const form = _etiquetas(pagina.html, 'form').find(f => f.id === formulario || f.name === formulario);
    const campos = new URLSearchParams();
    if (!completo) {
      campos.set('javax.faces.partial.ajax', 'true');
      campos.set('javax.faces.source', boton);
      campos.set('javax.faces.partial.execute', formulario === 'formContent' ? formulario : '@all');
      if (formulario === 'formContent') campos.set('javax.faces.partial.render', formulario);
    }
    if (boton) campos.set(boton, boton);
    campos.set(formulario, formulario);
    for (const [k, v] of Object.entries(extra || {})) campos.set(k, v);
    const vs = _viewState(pagina.html);
    if (vs) campos.set('javax.faces.ViewState', vs);
    const destino = new URL((form && form.action) || pagina.url, pagina.url).href;
    if (completo) return this.pedir('POST', destino, { datos: campos.toString(), cabeceras: { Referer: pagina.url } });
    const r = await this.pedir('POST', destino, {
      datos: campos.toString(),
      cabeceras: { 'Faces-Request': 'partial/ajax', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/xml, text/xml, */*' },
    });
    const m = r.html.match(/<redirect\b[^>]*\burl="([^"]+)"/i);
    if (m) return this.pedir('GET', new URL(_desescapar(m[1]), r.url).href);
    return r;
  }
}

// Opciones del menú que hablan de facturas, primero las que dicen DTE.
function _opcionesFEL(html) {
  const peso = s => (/consult\w*[^a-z]+(?:\w+[^a-z]+){0,3}(?:dte|fel|factura)/i.test(s) ? 0 : /\bDTE\b/i.test(s) ? 1 : 2);
  return (html.match(/<(a|button)\b[\s\S]*?<\/\1>/gi) || [])
    .map(h => ({ at: _atributos(h.slice(0, h.search(/>(?=(?:[^"]*"[^"]*")*[^"]*$)/) + 1) || h), texto: _texto(h) }))
    .filter(o => /\b(FEL|DTE)\b|factura|documentos? tributarios?/i.test(o.texto) && !/anula|emisi[oó]n|emitir|certificador|habilita/i.test(o.texto))
    .sort((a, b) => peso(a.texto) - peso(b.texto));
}
// Solo se abren opciones de CONSULTA; las demás apenas se anotan en el detalle.
const _seAbre = o => !/boleta|solicitud|revers|rechazo/i.test(o.texto)
  && (/^consult\w*\s+(?:de\s+)?(?:DTE|FEL|facturas?)\b/i.test(o.texto) || /^factura electr\S+ en l\S+(\s*\(?FEL\)?)?$/i.test(o.texto));
const _sinLlaves = (s, secretos) => {
  let t = String(s || '');
  for (const x of secretos || []) if (x) t = t.split(x).join('***');
  return t.replace(/\?[^'"\s)]*/g, '?…').replace(/\d{5,}/g, '#').slice(0, 400) || null;
};
// Direcciones de la SAT que una respuesta abre: ventana, redirección o marco.
function _salidas(html) {
  const s = _desescapar(html).replace(/\\([\/-])/g, '$1').replace(/\\(?:x|u00)(26|3d|2f|2d|3f|25|2b)/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const re = /(?:window\.open\(|location(?:\.href)?\s*=|location\.(?:assign|replace)\(|<iframe\b[^>]*?\bsrc\s*=|<redirect\b[^>]*?\burl=)\s*["'](https:\/\/[^"']+|\/[^"'/][^"']*)["']/gi;
  const lista = [];
  let m;
  while ((m = re.exec(s))) if (!/youtube|login\.jsf|logout|salir|portada\.jsf/i.test(m[1])) lista.push(m[1]);
  return [...new Set(lista)];
}
// Qué hace el clic de una opción del menú.
function _accion(o) {
  const c = o.at.onclick || '';
  const pares = s => Object.fromEntries([...String(s || '').matchAll(/['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]/g)].map(m => [m[1], m[2]]));
  let m = c.match(/PrimeFaces\.addSubmitParam\(\s*['"]([^'"]+)['"]\s*,\s*\{([^}]*)\}/) || c.match(/jsfcljs\(\s*document\.getElementById\(\s*['"]([^'"]+)['"]\s*\)\s*,\s*\{([^}]*)\}/);
  if (m) return { form: m[1], extra: pares(m[2]), completo: true };
  if (/PrimeFaces\.ab\(/.test(c)) {
    const fuente = (c.match(/\bs(?:ource)?:\s*["']([^"']+)["']/) || [])[1] || o.at.id;
    const form = (c.match(/\bf(?:ormId)?:\s*["']([^"']+)["']/) || [])[1] || String(fuente || '').split(':')[0];
    const extra = Object.fromEntries([...c.matchAll(/name:\s*["']([^"']+)["']\s*,\s*value:\s*["']([^"']*)["']/g)].map(x => [x[1], x[2]]));
    if (fuente && form) return { form, fuente, extra, completo: false };
  }
  const url = _salidas(c)[0] || (o.at.href && !/^(#|javascript:)/i.test(o.at.href) ? o.at.href : null);
  return url ? { url } : null;
}

// Resumen de una página para poder ajustar el código si la SAT la cambia.
// Sin parámetros de URL, sin números largos (NIT) y sin lo que se envió.
function _diagnostico(paso, pagina, secretos) {
  const html = pagina.html || '';
  const limpiar = s => {
    let t = String(s || '');
    for (const x of secretos || []) if (x) t = t.split(x).join('***');
    return t.replace(/\d{5,}/g, '#').slice(0, 140);
  };
  const ruta = h => { try { const u = new URL(h, pagina.url); return u.hostname + u.pathname.replace(/;.*$/, ''); } catch (_) { return ''; } };
  const enlaces = (html.match(/<a\b[\s\S]*?<\/a>/gi) || []).filter(a => !/Notificaci|id="contrib/i.test(a)).slice(0, 40).map(a => {
    const at = _atributos(a.slice(0, a.indexOf('>') + 1));
    return { id: at.id || null, texto: limpiar(_texto(a)), ruta: at.href && at.href !== '#' ? limpiar(ruta(at.href)) : null };
  });
  const botones = (html.match(/<button\b[\s\S]*?<\/button>/gi) || []).slice(0, 40).map(b => {
    const at = _atributos(b.slice(0, b.indexOf('>') + 1));
    return { id: at.id || null, texto: limpiar(_texto(b)) };
  });
  return {
    paso, estado: pagina.estado, ruta: limpiar(ruta(pagina.url)), largo: html.length,
    titulo: limpiar(_texto((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1])),
    // Opciones de facturas y cómo se abren; lo de después de ? se quita (puede llevar llaves).
    opciones: _opcionesFEL(html).slice(0, 25).map(o => ({ texto: limpiar(o.texto), id: o.at.id || null, ruta: o.at.href && o.at.href !== '#' ? limpiar(ruta(o.at.href)) : null, clic: _sinLlaves(o.at.onclick, secretos) })),
    salidas: _salidas(html).slice(0, 10).map(x => limpiar(ruta(x))),
    formularios: _etiquetas(html, 'form').map(f => limpiar(f.id || f.name)).slice(0, 10),
    enlaces, botones,
  };
}

// ── Ingreso ──────────────────────────────────────────────────
async function ingresar(sesion, usuario, clave) {
  const pagina = await sesion.pedir('GET', URL_LOGIN);
  if (pagina.estado >= 500) throw new ErrorSAT('red', 'La Agencia Virtual no está disponible (' + pagina.estado + '). Probá más tarde.');
  const campos = _etiquetas(pagina.html, 'input').map(a => a.name);
  if (!campos.includes('formContent:username') || !campos.includes('formContent:password')) {
    throw new ErrorSAT('cambio', 'La SAT cambió su página de ingreso.', _diagnostico('login', pagina));
  }
  if (_pideCaptcha(pagina.html)) throw new ErrorSAT('captcha', 'La SAT está pidiendo captcha para entrar.');

  const r = await sesion.enviarBoton(pagina, 'formContent', 'formContent:cmdbtnIngresar', {
    'formContent:captchaResponse': '',
    'formContent:username': usuario,
    'formContent:password': clave,
    'formContent:inMaskVerifyCode': '',
  });
  const sigueEnLogin = _etiquetas(r.html, 'input').some(a => a.name === 'formContent:password');
  if (!sigueEnLogin) {
    // Redirección hecha con JavaScript en vez de <redirect>
    const js = /<partial-response/i.test(r.html) && r.html.match(/location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i);
    const dentro = js ? await sesion.pedir('GET', new URL(js[1], r.url).href) : r;
    if (dentro.estado >= 400 || /<partial-response/i.test(dentro.html)) {
      throw new ErrorSAT('cambio', 'No se reconoció la respuesta de la SAT al entrar.', _diagnostico('despues-login', dentro, [usuario, clave]));
    }
    return dentro;
  }
  const tarjetaCodigo = _porId(r.html, 'formContent:cardCode');
  if (tarjetaCodigo && !_oculto(tarjetaCodigo)) {
    throw new ErrorSAT('codigo', 'La SAT pide un código de verificación (Authenticator) para este usuario.');
  }
  const m = r.html.match(/<span id="formContent:otMensaje"([^>]*)>([\s\S]*?)<\/span>/i);
  const aviso = m ? _texto(m[2]) : '';
  if (/bloque/i.test(aviso)) throw new ErrorSAT('bloqueado', 'La SAT tiene bloqueado este usuario: ' + aviso);
  if (/captcha/i.test(aviso)) throw new ErrorSAT('captcha', 'La SAT está pidiendo captcha para entrar.');
  if (aviso) throw new ErrorSAT('rechazada', 'La SAT no aceptó el ingreso: ' + aviso);
  if (_pideCaptcha(r.html)) throw new ErrorSAT('captcha', 'La SAT está pidiendo captcha para entrar.');
  throw new ErrorSAT('cambio', 'La SAT no dejó entrar y no dijo por qué.', _diagnostico('login-sin-mensaje', r, [usuario, clave]));
}

// ── Del menú a la consulta de facturas ───────────────────────
const _esConsulta = h => /dte-consulta|dte-agencia-virtual|\/\/felcons\./i.test(h || '');
const _enlaceConsulta = html => {
  const a = _etiquetas(html, 'a').find(x => _esConsulta(x.href));
  if (a) return a.href;
  const m = _desescapar(html).replace(/\\\//g, '/').match(/https:\/\/[a-z0-9.-]*sat\.gob\.gt\/[^\s'"<>]*(?:dte-consulta|dte-agencia-virtual)[^\s'"<>]*/i);
  return m ? m[0] : null;
};

// Devuelve el permiso para consultar. La opción "Consultar DTE" abre una
// dirección con una llave temporal (Nit y Clave); la página de la SAT la cambia
// por el permiso en `datosIniciales` y lo usa en cada consulta.
async function abrirConsulta(sesion, inicio, secretos) {
  const intentos = [];
  const anotar = (texto, pagina, extra) => {
    const n = _diagnostico('intento', pagina, secretos);
    intentos.push({ texto, estado: n.estado, ruta: n.ruta, largo: n.largo, titulo: n.titulo, salidas: n.salidas, ...extra });
  };
  const conLlave = url => {
    const u = new URL(url);
    return u.origin === new URL(URL_CONSULTA).origin && u.searchParams.get('Nit') && u.searchParams.get('Clave') ? u : null;
  };
  async function permiso(u) {
    const nit = u.searchParams.get('Nit'), llave = u.searchParams.get('Clave');
    secretos.push(llave, nit);
    await sesion.pedir('GET', u.href);
    const r = await sesion.pedir('GET', URL_CONSULTA + '/datosIniciales', { cabeceras: { pNit: nit, pClave: llave, Accept: 'application/json', Referer: u.origin + u.pathname } });
    let d = null;
    try { d = JSON.parse(r.html); } catch (_) { /* se anota abajo */ }
    if (r.estado === 200 && d && d.valido && d.token) { secretos.push(String(d.token)); return String(d.token); }
    anotar('permiso', r, { campos: d ? Object.keys(d) : null, valido: d ? !!d.valido : null });
    return null;
  }
  // Sigue lo que abrió una respuesta, un paso más si hace falta.
  async function seguir(pagina, texto, paso = 0) {
    const urls = [...new Set([pagina.url, _enlaceConsulta(pagina.html), ..._salidas(pagina.html)].filter(Boolean).map(x => new URL(x, pagina.url).href))];
    const u = urls.map(conLlave).find(Boolean);
    anotar(texto, pagina, { parametros: urls.slice(1, 4).map(x => [...new URL(x).searchParams.keys()]) });
    if (u) return permiso(u);
    if (paso) return null;
    for (const url of urls.slice(1, 4)) {
      const t = await seguir(await sesion.pedir('GET', url), '→', 1);
      if (t) return t;
    }
    return null;
  }

  const enlace = _enlaceConsulta(inicio.html);
  if (enlace) {
    const u = conLlave(new URL(enlace, inicio.url).href);
    const t = u ? await permiso(u) : await seguir(await sesion.pedir('GET', new URL(enlace, inicio.url).href), 'enlace directo');
    if (t) return t;
  }
  for (const o of _opcionesFEL(inicio.html).filter(_seAbre).map(x => ({ ...x, accion: _accion(x) })).filter(x => x.accion).slice(0, 3)) {
    const a = o.accion;
    const u = a.url && conLlave(new URL(a.url, inicio.url).href);
    const t = u ? await permiso(u)
      : await seguir(a.url ? await sesion.pedir('GET', new URL(a.url, inicio.url).href)
        : await sesion.enviarBoton(inicio, a.form, a.fuente, a.extra, a.completo), o.texto.slice(0, 80));
    if (t) return t;
  }
  throw new ErrorSAT('cambio', 'Se pudo entrar a la SAT, pero no se logró abrir la consulta de facturas.',
    { ..._diagnostico('menu', inicio, secretos), enlaces: undefined, botones: undefined, intentos, galletas: sesion.galletas.map(g => g.nombre + '@' + g.dominio) });
}

// ── Consulta ─────────────────────────────────────────────────
const _ddmmaaaa = f => f.split('-').reverse().join('-'); // 2026-12-31 → 31-12-2026
const _primero = (o, ...ks) => { for (const k of ks) if (o[k] != null && o[k] !== '') return o[k]; return null; };
function _fechaISO(v) {
  if (v == null) return null;
  if (typeof v === 'number') return new Date(v - 6 * 3600000).toISOString().slice(0, 10); // hora de Guatemala
  let m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  m = String(v).match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : null;
}
// De lo que manda la SAT a nuestra fila. Lo original se guarda en `crudo`.
function normalizar(f) {
  const uuid = String(_primero(f, 'numeroUuid', 'uuid', 'autorizacion') || '').toUpperCase();
  if (!uuid) return null;
  // La serie y el número salen del UUID: los primeros 8 caracteres, y los 8
  // siguientes (hexadecimal) como número; así coinciden con compras.doc_prov.
  const hex = uuid.replace(/-/g, '');
  const esUuid = /^[0-9A-F]{32}$/.test(hex);
  const estado = String(_primero(f, 'estadoDte', 'estado') || '').toUpperCase();
  const monto = parseFloat(String(_primero(f, 'granTotal', 'montoTotal', 'total')).replace(/,/g, ''));
  return {
    uuid,
    serie: String(esUuid ? hex.slice(0, 8) : _primero(f, 'serie', 'numeroSerie') || '').toUpperCase() || null,
    numero: String(esUuid ? parseInt(hex.slice(8, 16), 16) : _primero(f, 'numeroDocumento', 'numeroDte', 'numero') || '') || null,
    tipo_dte: _primero(f, 'tipoDte', 'tipoDocumento', 'tipo'),
    fecha: _fechaISO(_primero(f, 'fechaEmision', 'fechaHoraEmision', 'fecha')),
    nit_emisor: _primero(f, 'nitEmisor'),
    nombre_emisor: _primero(f, 'nombreEmisor', 'nombreCompletoEmisor', 'nombreComercial', 'razonSocialEmisor'),
    nit_receptor: _primero(f, 'nitReceptor', 'idReceptor'),
    nombre_receptor: _primero(f, 'nombreReceptor', 'nombreCompletoReceptor', 'razonSocialReceptor'),
    moneda: _primero(f, 'moneda', 'codigoMoneda') || 'GTQ',
    total: Number.isFinite(monto) ? monto : null,
    anulada: /^(I|A|ANULAD[OA]|INVALID[OA])$/.test(estado) || (!/^V/.test(estado) && !!f.fechaAnulacion),
    crudo: f,
  };
}


// Entra una vez y trae los DTE entre dos fechas (AAAA-MM-DD) para cada tipo de
// operación: 'R' = recibidos (lo que le facturan a Dropper), 'E' = emitidos.
// `alEntrar` se llama en cuanto la SAT aceptó la contraseña.
async function documentosSAT({ usuario, clave, desde, hasta, tipos = ['R', 'E'], alEntrar }) {
  const sesion = new Sesion();
  const secretos = [clave, usuario];
  const inicio = await ingresar(sesion, usuario, clave);
  if (alEntrar) await alEntrar();
  const token = await abrirConsulta(sesion, inicio, secretos);
  const salida = {};
  for (const tipo of tipos) {
    // Los mismos datos que manda la página de la SAT, con los filtros vacíos.
    const q = new URLSearchParams({
      tipoOperacion: tipo, establecimiento: '', tipoDte: '', noAutorizacion: '', nitIdReceptor: '', estadoDte: '',
      serie: '', numero: '', moneda: '', montoTotalRangoIni: '', montoTotalRangoFinal: '', impuesto: '',
      nitCertificador: '', resultado: '', fechaEmisionIni: _ddmmaaaa(desde), fechaEmisionFinal: _ddmmaaaa(hasta),
    });
    // La página consulta sin captcha (X-Capt vacío) y lo pide solo cuando se pasa
    // el límite: la SAT responde 400 o 403. Ahí se detiene; no se reintenta.
    const r = await sesion.pedir('GET', URL_CONSULTA + '?' + q, { cabeceras: { Authorization: token, 'X-Capt': '', Accept: 'application/json' } });
    if (r.estado === 400 || r.estado === 403) {
      throw new ErrorSAT('captcha', 'La SAT está pidiendo captcha para consultar. Se detuvo; probá más tarde.', _diagnostico('lista-' + tipo, r, secretos));
    }
    let cuerpo = null, datos = null;
    try { cuerpo = JSON.parse(r.html); datos = cuerpo.detalle && cuerpo.detalle.data; } catch (_) { /* se avisa abajo */ }
    if (cuerpo && !datos && (/no se encontr/i.test(cuerpo.descripcion || '') || (cuerpo.detalle && cuerpo.detalle.total === 0))) datos = [];
    if (r.estado !== 200 || !Array.isArray(datos)) {
      throw new ErrorSAT('datos', 'Se pudo entrar a la SAT, pero la consulta no respondió bien (' + r.estado + ').',
        { ..._diagnostico('lista-' + tipo, r, secretos), campos: cuerpo ? Object.keys(cuerpo) : null, descripcion: cuerpo ? String(cuerpo.descripcion || '').replace(/\d{5,}/g, '#').slice(0, 200) : null });
    }
    const docs = datos.map(normalizar).filter(Boolean);
    if (datos.length && !docs.length) {
      throw new ErrorSAT('datos', 'La SAT mandó los documentos en un formato distinto.', { paso: 'formato-' + tipo, campos: Object.keys(datos[0] || {}) });
    }
    salida[tipo] = docs;
  }
  return salida;
}


// ── Detalle de una factura (XML) ─────────────────────────────
// Adaptado de SEFE (sat.js → leerXML / detalleFactura).
const _nodo = (o, ...ruta) => ruta.reduce((x, k) => (x && typeof x === 'object' ? [].concat(x[k])[0] : undefined), o);
const _valor = v => { const x = [].concat(v)[0]; return x == null ? '' : String(typeof x === 'object' ? x._ || '' : x).trim(); };
const _num = v => { const n = parseFloat(_valor(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };

// Del XML FEL a renglones: qué cobraron, cuánto y a qué precio (con IVA).
async function leerXML(xml, uuid) {
  let d;
  try { d = await xml2js.parseStringPromise(String(xml).replace(/^\uFEFF/, '').trim(), { tagNameProcessors: [xml2js.processors.stripPrefix], explicitArray: false }); }
  catch (_) { return null; }
  const dte = _nodo(d, 'GTDocumento', 'SAT', 'DTE');
  const emision = _nodo(dte, 'DatosEmision');
  const items = [].concat(_nodo(emision, 'Items') ? _nodo(emision, 'Items').Item || [] : []);
  if (!items.length) return null;
  // Que sea la factura que se pidió y no otra.
  const aut = _valor(_nodo(dte, 'Certificacion', 'NumeroAutorizacion')).toUpperCase();
  if (uuid && aut && aut !== String(uuid).toUpperCase()) return null;
  const adenda = _nodo(d, 'GTDocumento', 'SAT', 'Adenda');
  return {
    items: items.map((i, n) => ({
      linea: Number(i.$ && i.$.NumeroLinea) || n + 1,
      servicio: !!(i.$ && i.$.BienOServicio === 'S'),
      cantidad: _num(i.Cantidad), unidad: _valor(i.UnidadMedida) || null, descripcion: _valor(i.Descripcion),
      precio: _num(i.PrecioUnitario), descuento: _num(i.Descuento) || 0, total: _num(i.Total),
    })),
    direccion_emisor: _valor(_nodo(emision, 'Emisor', 'DireccionEmisor', 'Direccion')) || null,
    nombre_comercial: (_nodo(emision, 'Emisor', '$') || {}).NombreComercial || null,
    adenda: adenda && typeof adenda === 'object'
      ? Object.entries(adenda).filter(([k]) => k !== '$').map(([k, v]) => k + ': ' + _valor(v)).filter(x => !/:\s*$/.test(x)).slice(0, 10)
      : [],
  };
}

// Entra y baja el XML de UN documento, como el botón "Archivo XML" de la
// página de la SAT. `factura` es la fila original de la lista (`crudo`),
// `tipo` 'R' (recibido) o 'E' (emitido). Si la SAT no lo entrega, no se reintenta.
async function detalleDTE({ usuario, clave, factura, tipo }) {
  const sesion = new Sesion();
  const secretos = [clave, usuario];
  const inicio = await ingresar(sesion, usuario, clave);
  const token = await abrirConsulta(sesion, inicio, secretos);
  secretos.push(token);
  const { columnCount, receptorTipoEspecial, ...fila } = factura || {}; // la página no manda estos dos
  const dia = _ddmmaaaa(_fechaISO(fila.fechaEmision) || '');
  const q = new URLSearchParams({
    tipoOperacion: tipo === 'E' ? 'E' : 'R', establecimiento: '', tipoDte: '', noAutorizacion: '', nitIdReceptor: '', estadoDte: '',
    serie: '', numero: '', moneda: '', montoTotalRangoIni: '', montoTotalRangoFinal: '', impuesto: '',
    nitCertificador: '', resultado: '', fechaEmisionIni: dia, fechaEmisionFinal: dia,
  });
  const r = await sesion.pedir('POST', URL_CONSULTA + '/xml?' + q, {
    datos: JSON.stringify([fila]),
    cabeceras: { Authorization: token, 'X-Capt': '', 'Content-Type': 'application/json', Accept: 'application/json, text/plain, */*' },
  });
  const detalle = r.estado === 200 ? await leerXML(r.html, fila.numeroUuid || fila.uuid) : null;
  if (!detalle) {
    const limite = r.estado === 400 || r.estado === 403;
    throw new ErrorSAT('detalle', limite ? 'La SAT no entregó el detalle (' + r.estado + '). Puede que esté pidiendo captcha; se detuvo. Probá más tarde.'
      : 'Se pudo entrar a la SAT, pero no entregó el detalle de este documento (' + r.estado + ').',
    { ..._diagnostico('xml', r, secretos), empieza: String(r.html).slice(0, 5).replace(/[^\x20-\x7e]/g, '.') });
  }
  return detalle;
}

// ================= Función =================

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

const SQL_FALTA = "Falta correr el SQL de Documentos SAT (varias empresas) en Supabase.";
const sqlMsg = (m: string) => (/relation|does not exist|column|constraint|empresa/i.test(m) ? SQL_FALTA : m);
// Nombre de la empresa (sección): texto corto, sin caracteres raros.
function nombreEmpresa(v: unknown) {
  const s = String(v ?? "").replace(/[^\p{L}\p{N} .,&()-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!s) throw new Error("Poné el nombre de la empresa.");
  return s;
}

async function leerEstado(empresa: string) {
  const { data, error } = await admin.from("sat_estado").select("*").eq("empresa", empresa).maybeSingle();
  if (error) throw new Error(sqlMsg(error.message));
  return data ?? {};
}
async function guardarEstado(empresa: string, fila: Record<string, unknown>) {
  const { error } = await admin.from("sat_estado").upsert({ empresa, ...fila, actualizado: new Date().toISOString() }, { onConflict: "empresa" });
  if (error) throw new Error(sqlMsg(error.message));
}
const resumen = (e: any) => ({
  empresa: e.empresa, conectada: !!e.clave_cifrada, usuario: e.usuario ?? null, estado: e.estado ?? null, mensaje: e.mensaje ?? null,
  por: e.por ?? null, ultimo_intento: e.ultimo_intento ?? null, ultimo_ok: e.ultimo_ok ?? null,
  detenida: !!e.clave_cifrada && DETENIDOS.includes(e.estado),
});

// Lee la SAT y guarda. Si es una conexión nueva, la clave se guarda solo
// cuando la SAT la aceptó.
async function leer(empresa: string, usuario: string, clave: string, desde: string, hasta: string, quien: string, nueva = false) {
  const ahora = new Date().toISOString();
  let entro = false;
  try {
    const r = await documentosSAT({
      usuario, clave, desde, hasta,
      alEntrar: async () => {
        entro = true;
        if (nueva) await guardarEstado(empresa, { usuario, clave_cifrada: await cifrar(clave), estado: "conectada", mensaje: null, diagnostico: null, por: quien, ultimo_intento: ahora });
      },
    });
    const filas = (["R", "E"] as const).flatMap((t) => (r[t] || []).map((d: any) => ({ ...d, empresa, tipo_op: t, leida: ahora })));
    for (let i = 0; i < filas.length; i += 500) {
      const { error } = await admin.from("sat_documentos").upsert(filas.slice(i, i + 500), { onConflict: "empresa,tipo_op,uuid" });
      if (error) throw new Error(/constraint|empresa|column/i.test(error.message) ? SQL_FALTA : "No se pudieron guardar los documentos: " + error.message);
    }
    await guardarEstado(empresa, { estado: "conectada", mensaje: null, diagnostico: null, ultimo_intento: ahora, ultimo_ok: ahora, por: quien });
    return { empresa, recibidos: (r.R || []).length, emitidos: (r.E || []).length, desde, hasta };
  } catch (e) {
    // Una contraseña nueva que la SAT rechazó no se guarda; lo demás queda anotado.
    if (e instanceof ErrorSAT && (entro || !nueva)) {
      await guardarEstado(empresa, { estado: e.tipo, mensaje: e.message, diagnostico: e.diagnostico, ultimo_intento: ahora, por: quien });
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
    // Todas las empresas (secciones) y cómo está su conexión, sin claves.
    if (body.accion === "estado") {
      const { data, error } = await admin.from("sat_estado").select("*").order("empresa");
      if (error) throw new Error(sqlMsg(error.message));
      return json({ ok: true, empresas: (data || []).map(resumen) });
    }
    const empresa = nombreEmpresa(body.empresa);
    if (body.accion === "conectar") {
      const usuario = limpiarUsuario(body.usuario), clave = String(body.clave ?? "");
      if (!usuario || !clave) throw new Error("Poné el usuario y la contraseña de la Agencia Virtual.");
      const hasta = hoyGT();
      return json({ ok: true, ...(await leer(empresa, usuario, clave, masDias(hasta, -30), hasta, quien, true)) });
    }
    if (body.accion === "desconectar") {
      // Quita la empresa de la lista y borra su usuario y contraseña; sus documentos se quedan.
      const { error } = await admin.from("sat_estado").delete().eq("empresa", empresa);
      if (error) throw new Error(sqlMsg(error.message));
      return json({ ok: true });
    }
    if (body.accion === "detalle") {
      const tipo = body.tipo_op === "E" ? "E" : "R", uuid = String(body.uuid ?? "").toUpperCase();
      if (!uuid) throw new Error("Documento no válido.");
      const { data: doc, error: de } = await admin.from("sat_documentos").select("crudo,detalle").eq("empresa", empresa).eq("tipo_op", tipo).eq("uuid", uuid).maybeSingle();
      if (de) throw new Error(/detalle/i.test(de.message) ? SQL_FALTA : de.message);
      if (!doc) throw new Error("Ese documento no está guardado.");
      if (doc.detalle) return json({ ok: true, detalle: doc.detalle });
      const e = await leerEstado(empresa);
      if (!e.clave_cifrada) throw new Error("Primero conectá la SAT de " + empresa + ".");
      if (DETENIDOS.includes(e.estado)) throw new Error((e.mensaje || "La SAT no dejó entrar.") + " Volvé a conectar con el usuario y la contraseña correctos.");
      if (e.pausa_hasta && Date.parse(e.pausa_hasta) > Date.now()) throw new Error("La SAT no entregó el último detalle. Esperá unos 10 minutos antes de probar otra vez, para que no pida captcha.");
      let clave = "";
      try { clave = await descifrar(e.clave_cifrada); }
      catch { throw new Error("La contraseña guardada ya no se puede leer. Volvé a conectar la SAT."); }
      try {
        const detalle = await detalleDTE({ usuario: e.usuario, clave, factura: doc.crudo, tipo });
        const { error: ge } = await admin.from("sat_documentos").update({ detalle }).eq("empresa", empresa).eq("tipo_op", tipo).eq("uuid", uuid);
        if (ge) throw new Error("No se pudo guardar el detalle: " + ge.message);
        return json({ ok: true, detalle });
      } catch (err) {
        if (!(err instanceof ErrorSAT)) throw err;
        // Solo un problema para ENTRAR detiene la conexión; si falla el XML, la lista sigue.
        const paro = DETENIDOS.includes(err.tipo);
        await guardarEstado(empresa, {
          pausa_hasta: new Date(Date.now() + 10 * 60000).toISOString(), diagnostico: err.diagnostico,
          ...(paro ? { estado: err.tipo, mensaje: err.message } : {}),
        });
        throw err;
      }
    }
    if (body.accion === "importar") {
      const { desde, hasta } = body;
      if (!esFecha(desde) || !esFecha(hasta) || desde > hasta) throw new Error("Revisá las fechas.");
      if (dias(desde, hasta) > 31) throw new Error("Pedí como máximo un mes a la vez.");
      const e = await leerEstado(empresa);
      if (!e.clave_cifrada) throw new Error("Primero conectá la SAT de " + empresa + " con su usuario y contraseña.");
      if (DETENIDOS.includes(e.estado)) throw new Error((e.mensaje || "La SAT no dejó entrar.") + " Volvé a conectar con el usuario y la contraseña correctos.");
      let clave = "";
      try { clave = await descifrar(e.clave_cifrada); }
      catch { throw new Error("La contraseña guardada ya no se puede leer. Volvé a conectar la SAT."); }
      return json({ ok: true, ...(await leer(empresa, e.usuario, clave, desde, hasta, quien)) });
    }
    return json({ error: "accion_desconocida" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 200);
  }
});
