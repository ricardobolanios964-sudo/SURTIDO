/**
 * APPS SCRIPT - SURTIDO (Farmacia Bolaños)  v0.9.2
 *
 * Lee los productos de UBICACIONES_MC y guarda lo que llenan las sucursales en SURTIDO.
 *
 *  GET  ?accion=cargar&site=MC    -> productos + lo ya llenado
 *  GET  ?accion=llenados&site=MC  -> lo ya llenado + códigos apartados por otros
 *  GET  ?accion=apartar&site=MC&codigo=X&usuario=Dani&token=T  -> aparta el código (candado)
 *  GET  ?accion=liberar&site=MC&codigo=X&token=T               -> lo suelta
 *  POST {accion:'guardar', id, site, codigo, solicitados, espacio, noManeja}
 *       noManeja = true  -> guarda N/A en Solicitado y Espacio
 *
 * Reglas:
 *  - Un código solo se guarda UNA vez en SURTIDO. Si ya existe, responde yaExiste.
 *  - Candado: si varias personas guardan a la vez, se escriben una por una.
 *  - Si la app reintenta el mismo envío (mismo id), no se duplica.
 */

// ===== AJUSTES =====
// ID del libro (lo que va entre /d/ y /edit en el link de la hoja)
const ID_LIBRO = '1vXzOoiC9pi73W9GfpNxLr9dTcE79vAVvwH_4d_vmqsA';

// Sucursales: hoja de productos y hoja donde se guarda
const SITES = {
  MC: { nombre: 'Mercado Colón', productos: 'UBICACIONES_MC', destino: 'SURTIDO' },
};

// Columnas de la hoja de PRODUCTOS (1 = A, 2 = B, ...)
const COL_PROD = { codigo: 1, nombre: 2, categoria: 4, marca: 5, barras: 0 }; // barras: 0 = no existe

// Columnas de la hoja DESTINO (SURTIDO), en orden A..G:
// A Codigo Producto | B Nombre Producto | C Marca | D Solicitado | E Espacio | F Fecha | G Hora
const ANCHO_DESTINO = 7;

const ESPERA_CANDADO_MS = 30000;
const APARTADO_TTL_S = 120;
const CACHE_PRODUCTOS_S = 300;    // catálogo en memoria 5 min (productos nuevos aparecen en máx. 5 min)
const CACHE_LLENADOS_S = 20;      // llenados en memoria 20 s (cambios hechos a mano en la hoja aparecen en máx. 20 s)
const TROZO_CACHE = 90000;        // CacheService acepta máx. 100 KB por clave       // un código apartado se libera solo si la persona deja de dar señal 2 min
const ID_MEMORIA_S = 6 * 60 * 60; // recuerda envíos ya guardados por 6 horas


// ================================================
// LECTURA
// ================================================
function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    if (!p.accion) return json_({ success: true, mensaje: 'SURTIDO Apps Script activo', version: '0.9.2' });
    const site = sitePorCodigo_(p.site);
    if (!site) return json_({ success: false, mensaje: 'Sucursal no válida: ' + (p.site || '(vacía)') });

    const codSite = String(p.site).trim().toUpperCase();
    const token = String(p.token || '');

    if (p.accion === 'apartar') return json_(apartar_(codSite, site, p.codigo, p.usuario, token));
    if (p.accion === 'liberar') return json_(liberar_(codSite, p.codigo, token));

    const libro = libro_();
    if (p.accion === 'llenados') {
      return json_({ success: true, llenados: llenadosRapido_(libro, site, codSite), apartados: apartadosDeOtros_(codSite, token) });
    }
    if (p.accion === 'cargar') {
      return json_({ success: true, productos: productosRapido_(libro, site, codSite), llenados: llenadosRapido_(libro, site, codSite), apartados: apartadosDeOtros_(codSite, token) });
    }
    return json_({ success: true, mensaje: 'SURTIDO Apps Script activo', version: '0.9.2' });
  } catch (err) {
    return json_({ success: false, mensaje: String(err && err.message || err) });
  }
}


// ================================================
// GUARDADO
// ================================================
function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.accion !== 'guardar') return json_({ success: false, noReintentar: true, mensaje: 'Acción no válida' });

    const site = sitePorCodigo_(d.site);
    if (!site) return json_({ success: false, noReintentar: true, mensaje: 'Sucursal no válida' });

    const codigo = String(d.codigo || '').trim();
    const solicitados = Number(d.solicitados);
    const espacio = Number(d.espacio);
    const id = String(d.id || '').trim();

    if (!codigo) return json_({ success: false, noReintentar: true, mensaje: 'Falta el código' });
    // "No se maneja en esta sucursal": se guarda N/A
    const noManeja = d.noManeja === true || String(d.solicitados).trim().toUpperCase() === 'N/A';
    if (!noManeja && (!esEnteroValido_(d.solicitados) || !esEnteroValido_(d.espacio)))
      return json_({ success: false, noReintentar: true, mensaje: 'Solicitados y Espacio deben ser números enteros, 0 o más' });

    const cache = CacheService.getScriptCache();
    if (id && cache.get('id_' + id)) return json_({ success: true, repetido: true });

    const libro = libro_();
    const producto = productosRapido_(libro, site, String(d.site).trim().toUpperCase()).find(x => x.codigo.toUpperCase() === codigo.toUpperCase());
    if (!producto) return json_({ success: false, noReintentar: true, mensaje: 'El código ' + codigo + ' no está en ' + site.productos });

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(ESPERA_CANDADO_MS)) return json_({ success: false, mensaje: 'Servidor ocupado, intenta de nuevo' });
    try {
      // ¿El mismo envío ya se guardó mientras esperaba el turno?
      if (id && cache.get('id_' + id)) return json_({ success: true, repetido: true });

      const codSite = String(d.site).trim().toUpperCase();
      const apartados = leerApartados_(codSite);
      const ap = apartados[codigo.toUpperCase()];
      if (ap && ap.token !== String(d.token || '')) {
        return json_({ success: false, noReintentar: true, bloqueado: true, usuario: ap.usuario,
                       mensaje: ap.usuario + ' está llenando este código' });
      }

      const destino = hoja_(libro, site.destino);
      if (codigosGuardados_(destino).has(codigo.toUpperCase())) {
        return json_({ success: false, yaExiste: true, mensaje: 'Este producto ya fue llenado' });
      }

      const zona = Session.getScriptTimeZone();
      const ahora = new Date();
      const fila = [
        producto.codigo,
        producto.nombre,
        producto.marca,
        noManeja ? 'N/A' : solicitados,
        noManeja ? 'N/A' : espacio,
        Utilities.formatDate(ahora, zona, 'dd/MM/yyyy'),
        Utilities.formatDate(ahora, zona, 'HH:mm:ss'),
      ];
      const siguiente = ultimaFilaConCodigo_(destino) + 1;
      destino.getRange(siguiente, 1, 1, ANCHO_DESTINO).setValues([fila]);
      SpreadsheetApp.flush();

      if (id) cache.put('id_' + id, '1', ID_MEMORIA_S);
      if (ap) { delete apartados[codigo.toUpperCase()]; guardarApartados_(codSite, apartados); }
      // Actualizar la memoria de llenados al instante (sin volver a leer la hoja)
      const mem = llenadosRapido_(libro, site, codSite);
      mem[producto.codigo.toUpperCase()] = { solicitados: fila[3], espacio: fila[4] };
      guardarGrande_('llenados_' + codSite, mem, CACHE_LLENADOS_S);
      return json_({ success: true });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ success: false, mensaje: String(err && err.message || err) });
  }
}


// ================================================
// AYUDANTES
// ================================================
function libro_() {
  return ID_LIBRO ? SpreadsheetApp.openById(ID_LIBRO) : SpreadsheetApp.getActive();
}

function hoja_(libro, nombre) {
  const h = libro.getSheetByName(nombre);
  if (!h) throw new Error('No existe la pestaña ' + nombre);
  return h;
}

function sitePorCodigo_(codigo) {
  return SITES[String(codigo || '').trim().toUpperCase()] || null;
}

function esEnteroValido_(v) {
  if (v === '' || v === null || v === undefined) return false;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0;
}

function productos_(libro, site) {
  const h = hoja_(libro, site.productos);
  const ultima = h.getLastRow();
  if (ultima < 2) return [];
  const ancho = Math.max(COL_PROD.codigo, COL_PROD.nombre, COL_PROD.categoria, COL_PROD.marca, COL_PROD.barras);
  const datos = h.getRange(2, 1, ultima - 1, ancho).getDisplayValues();
  const vistos = {};
  const lista = [];
  datos.forEach(r => {
    const codigo = String(r[COL_PROD.codigo - 1]).trim();
    if (!codigo || vistos[codigo.toUpperCase()]) return;
    vistos[codigo.toUpperCase()] = true;
    lista.push({
      codigo: codigo,
      nombre: String(r[COL_PROD.nombre - 1]).trim(),
      categoria: String(r[COL_PROD.categoria - 1]).trim(),
      marca: String(r[COL_PROD.marca - 1]).trim(),
      barras: COL_PROD.barras ? String(r[COL_PROD.barras - 1]).trim() : '',
    });
  });
  return lista;
}

// Lo ya llenado: { CODIGO: { solicitados, espacio } }
function llenados_(libro, site) {
  const h = hoja_(libro, site.destino);
  const ultima = ultimaFilaConCodigo_(h);
  const out = {};
  if (ultima < 2) return out;
  h.getRange(2, 1, ultima - 1, 5).getValues().forEach(r => {
    const codigo = String(r[0]).trim().toUpperCase();
    if (codigo && !out[codigo]) out[codigo] = { solicitados: r[3], espacio: r[4] };
  });
  return out;
}

function codigosGuardados_(h) {
  const ultima = ultimaFilaConCodigo_(h);
  const set = new Set();
  if (ultima < 2) return set;
  h.getRange(2, 1, ultima - 1, 1).getValues().forEach(r => {
    const c = String(r[0]).trim().toUpperCase();
    if (c) set.add(c);
  });
  return set;
}

// Última fila con algo escrito en la columna A (ignora filas vacías con formato de tabla)
function ultimaFilaConCodigo_(h) {
  const ultima = h.getLastRow();
  if (ultima < 2) return 1;
  const col = h.getRange(1, 1, ultima, 1).getValues();
  for (let i = col.length - 1; i >= 1; i--) {
    if (String(col[i][0]).trim() !== '') return i + 1;
  }
  return 1;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


// ================================================
// CÓDIGOS APARTADOS (candado mientras alguien llena)
// Se guardan en la memoria del script, nunca en la hoja.
// ================================================
function leerApartados_(codSite) {
  let mapa = {};
  try { mapa = JSON.parse(CacheService.getScriptCache().get('apartados_' + codSite) || '{}'); } catch (e) {}
  const ahora = Date.now();
  Object.keys(mapa).forEach(k => { if (!mapa[k] || mapa[k].exp < ahora) delete mapa[k]; });
  return mapa;
}

function guardarApartados_(codSite, mapa) {
  CacheService.getScriptCache().put('apartados_' + codSite, JSON.stringify(mapa), 21600);
}

function apartar_(codSite, site, codigo, usuario, token) {
  codigo = String(codigo || '').trim().toUpperCase();
  usuario = String(usuario || 'Alguien').trim().slice(0, 40);
  if (!codigo || !token) return { success: false, mensaje: 'Faltan datos para apartar' };

  // ¿Ya está en SURTIDO? Entonces no se abre: pasa directo a Llenados.
  if (llenadosRapido_(libro_(), site, codSite)[codigo]) {
    return { success: true, ok: false, yaLlenado: true };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { success: true, ok: true, sinCandado: true }; // si el servidor está ocupado, no bloquear el trabajo
  try {
    const mapa = leerApartados_(codSite);
    const actual = mapa[codigo];
    if (actual && actual.token !== token) {
      return { success: true, ok: false, bloqueado: true, usuario: actual.usuario };
    }
    mapa[codigo] = { usuario: usuario, token: token, exp: Date.now() + APARTADO_TTL_S * 1000 };
    guardarApartados_(codSite, mapa);
    return { success: true, ok: true };
  } finally {
    lock.releaseLock();
  }
}

function liberar_(codSite, codigo, token) {
  codigo = String(codigo || '').trim().toUpperCase();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { success: true };
  try {
    const mapa = leerApartados_(codSite);
    if (mapa[codigo] && mapa[codigo].token === token) {
      delete mapa[codigo];
      guardarApartados_(codSite, mapa);
    }
    return { success: true };
  } finally {
    lock.releaseLock();
  }
}

// { CODIGO: 'Dani' } sin incluir los de quien pregunta
function apartadosDeOtros_(codSite, token) {
  const mapa = leerApartados_(codSite);
  const out = {};
  Object.keys(mapa).forEach(k => { if (mapa[k].token !== token) out[k] = mapa[k].usuario; });
  return out;
}


// ================================================
// MEMORIA RÁPIDA (caché) para no leer la hoja en cada consulta
// ================================================
function productosRapido_(libro, site, codSite) {
  const clave = 'productos_' + codSite;
  const mem = leerGrande_(clave);
  if (mem) return mem;
  const lista = productos_(libro, site);
  guardarGrande_(clave, lista, CACHE_PRODUCTOS_S);
  return lista;
}

function llenadosRapido_(libro, site, codSite) {
  const clave = 'llenados_' + codSite;
  const mem = leerGrande_(clave);
  if (mem) return mem;
  const mapa = llenados_(libro, site);
  guardarGrande_(clave, mapa, CACHE_LLENADOS_S);
  return mapa;
}

// Guarda un valor grande partido en trozos
function guardarGrande_(clave, valor, ttl) {
  try {
    const cache = CacheService.getScriptCache();
    const texto = JSON.stringify(valor);
    const n = Math.ceil(texto.length / TROZO_CACHE) || 1;
    const datos = {};
    for (let i = 0; i < n; i++) datos[clave + '_' + i] = texto.substr(i * TROZO_CACHE, TROZO_CACHE);
    datos[clave + '_n'] = String(n);
    cache.putAll(datos, ttl);
  } catch (e) { /* si la memoria falla, se sigue leyendo la hoja */ }
}

function leerGrande_(clave) {
  try {
    const cache = CacheService.getScriptCache();
    const n = parseInt(cache.get(clave + '_n'), 10);
    if (!n) return null;
    const claves = [];
    for (let i = 0; i < n; i++) claves.push(clave + '_' + i);
    const trozos = cache.getAll(claves);
    let texto = '';
    for (let i = 0; i < n; i++) {
      const t = trozos[clave + '_' + i];
      if (t === undefined || t === null) return null;
      texto += t;
    }
    return JSON.parse(texto);
  } catch (e) { return null; }
}
