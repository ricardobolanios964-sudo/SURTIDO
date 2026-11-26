/**
 * API - SURTIDO
 * Todo lo que habla con los datos pasa por aquí.
 *  - MODO_DEMO: productos de prueba guardados en este navegador (localStorage).
 *  - Modo real: Apps Script (se conecta cuando tengamos la hoja).
 *
 * Formato que usa la app:
 *   producto  = { codigo, nombre, marca, categoria, barras }
 *   llenados  = { "PUT-0001": { solicitados: 30, espacio: 20 }, ... }
 */
const Api = {

    // Identificador único de esta pestaña (para saber qué candados son míos)
    token: (() => {
        try {
            let t = sessionStorage.getItem('surtido_token');
            if (!t) { t = Date.now().toString(36) + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('surtido_token', t); }
            return t;
        } catch (e) { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
    })(),

    // Carga catálogo + lo ya llenado + códigos apartados por otros
    async cargar(site) {
        if (CONFIG.MODO_DEMO) return Demo.cargar(site, this.token);
        const data = await this._get({ accion: 'cargar', site, token: this.token });
        return { productos: data.productos || [], llenados: data.llenados || {}, apartados: data.apartados || {} };
    },

    // Lo ya llenado + apartados (para refrescar sin volver a bajar el catálogo)
    async llenados(site) {
        if (CONFIG.MODO_DEMO) { const d = Demo.cargar(site, this.token); return { llenados: d.llenados, apartados: d.apartados }; }
        const data = await this._get({ accion: 'llenados', site, token: this.token });
        return { llenados: data.llenados || {}, apartados: data.apartados || {} };
    },

    // Aparta un código para que nadie más lo abra. Responde { ok } o { bloqueado, usuario }
    async apartar(site, codigo, usuario) {
        if (CONFIG.MODO_DEMO) return Demo.apartar(site, codigo, usuario, this.token);
        return await this._get({ accion: 'apartar', site, codigo, usuario, token: this.token });
    },

    // Suelta el código (al cerrar el formulario o la página)
    liberar(site, codigo) {
        if (CONFIG.MODO_DEMO) return Demo.liberar(site, codigo, this.token);
        if (!CONFIG.WEBAPP_URL) return;
        const qs = new URLSearchParams({ accion: 'liberar', site, codigo, token: this.token, cb: Date.now() });
        try { fetch(`${CONFIG.WEBAPP_URL}?${qs}`, { keepalive: true, cache: 'no-store' }).catch(() => {}); } catch (e) {}
    },

    /**
     * Guarda un producto. Responde:
     *   { success: true }                     guardado
     *   { success: false, yaExiste: true }    otra persona ya lo había llenado
     *   { success: false, mensaje }           no se pudo guardar
     * Reintenta con el MISMO id para que nunca se duplique.
     */
    async guardar(registro, alReintentar) {
        if (CONFIG.MODO_DEMO) return Demo.guardar(registro);

        const payload = Object.assign({ accion: 'guardar', id: this._nuevoId(registro), token: this.token }, registro);
        const ESPERAS = [0, 2000, 4000];
        let ultimoError = 'No se pudo conectar con el servidor.';

        for (let i = 0; i < ESPERAS.length; i++) {
            if (i > 0) {
                if (alReintentar) alReintentar(i + 1, ESPERAS.length);
                await new Promise(r => setTimeout(r, ESPERAS[i]));
            }
            try {
                const data = await this._post(payload);
                if (data.success || data.yaExiste || data.bloqueado) return data;
                ultimoError = data.mensaje || ultimoError;
                if (data.noReintentar) break;
            } catch (e) {
                ultimoError = navigator.onLine === false ? 'Sin conexión a internet.' : 'El servidor no respondió.';
                if (navigator.onLine === false) break;
            }
        }
        return { success: false, mensaje: ultimoError };
    },

    _nuevoId(r) {
        const d = new Date();
        const p = n => String(n).padStart(2, '0');
        return `${r.site}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${r.codigo}-${Math.floor(Math.random() * 1000)}`;
    },

    async _get(params) {
        if (!CONFIG.WEBAPP_URL) throw new Error('Falta WEBAPP_URL en config.js');
        const qs = new URLSearchParams(Object.assign({ cb: Date.now() }, params));
        // Nunca dejar una consulta colgada: se corta a los 20 s
        const control = new AbortController();
        const t = setTimeout(() => control.abort(), 20000);
        let data;
        try {
            const r = await fetch(`${CONFIG.WEBAPP_URL}?${qs}`, { cache: 'no-store', signal: control.signal });
            data = await r.json();
        } finally {
            clearTimeout(t);
        }
        if (data.success === false) throw new Error(data.mensaje || 'Error del servidor');
        return data;
    },

    async _post(payload) {
        if (!CONFIG.WEBAPP_URL) throw new Error('Falta WEBAPP_URL en config.js');
        const control = new AbortController();
        const t = setTimeout(() => control.abort(), 30000);
        try {
            // text/plain evita el bloqueo de CORS con Apps Script
            const r = await fetch(CONFIG.WEBAPP_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: JSON.stringify(payload),
                signal: control.signal,
            });
            return await r.json();
        } finally {
            clearTimeout(t);
        }
    },
};


/* ================================================
   MODO DEMO: productos de prueba (de la hoja UBICACIONES_MC)
   ================================================ */
const Demo = {
    _clave(site) { return 'surtido_demo_' + site; },

    _productos() {
        const P = (codigo, nombre, categoria, marca) => ({ codigo, nombre, categoria, marca, barras: '' });
        return [
            P('EUR-0034', 'KIT ATENUA X 1 AMPOLLA + 2 COMPRIMIDOS', 'VARIOS', 'EUROFARMA'),
            P('PUT-0001', '# 1 AZUL CELESTE SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0002', '# 11 NARANJA SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('VAR-0006', '# 12 VERDE ACEITUNA SIN FIJADOR - CAJA X 12 SOBRES', 'VARIOS', 'PUTNAM'),
            P('PUT-0003', '# 12 VERDE ACEITUNA SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0004', '# 19 VERDE BOSQUE SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0027', '# 32 NARANJA ESPAÑOLA CON FIJADOR CAJ X 12 SOB PUTNAM', 'VARIOS', 'PUTNAM'),
            P('PUT-0005', '# 33 AMARILLO LUMINOSO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0028', '# 34 DEKOLOR CAJ X 12 SOB PUTNAM', 'VARIOS', 'PUTNAM'),
            P('PUT-0006', '# 38 VIOLETA INTENSO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0007', '# 7 AMARILLO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0008', '# 9 CAFE OSCURO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0009', '#10 NEGRO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0010', '#15 AZUL MARINO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0011', '#17 AZUL OSCURO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0012', '#23 AZUL MEZCLILLA CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0013', '#24 NEGRO ELEGANTE CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0014', '#25 GRIS OXFORD CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0015', '#26 AZUL MARINO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0016', '#27 VERDE ESMERALDA CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0017', '#28 VERDE MILITAR(OLIVO) CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0018', '#29 CAFÉ TABACO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0019', '#3 GRIS SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0029', '#30 ROJO GRANADA CAJ X 12 SOB PUTNAM', 'VARIOS', 'PUTNAM'),
            P('PUT-0020', '#31 ROSA MEXICANO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0021', '#35 AZUL PROFUNDO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0022', '#37 NEGRO MEZCLILLA CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0023', '#39 AZUL CIELO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0024', '#40 AZUL INDIGO CON FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0025', '#5 VERDE VIVO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PUT-0026', '#6 ROJO TURCO SIN FIJADOR CAJ X 12 SOB PUTNAM', 'CUIDADO PERSONAL', 'PUTNAM'),
            P('PRO-0067', '2PACK BACAOLINITA FCO X 240 ML PROCAPS', 'MEDICAMENTO', 'PROCAPS'),
            P('MAN-0026', '7 AZAHARES CAJ X 25 SOB MANZA TE', 'ALIMENTOS Y BEBIDAS', 'MANZA TE'),
            P('SAI-0002', '9PM SILDENAFIL 100 MG CAJ X 100 CAP SAIMED', 'MEDICAMENTO', 'SAIMED'),
            P('LET-0001', 'ABRILAR EA 575 FCO X 100 ML LETERAGO', 'MEDICAMENTO', 'LETERAGO'),
            P('PRO-0068', 'ACAR KLEAN ANTIACAROS FCO X 400ML PROCAPS', 'VARIOS', 'PROCAPS'),
        ];
    },

    _leer(site) {
        try { return JSON.parse(localStorage.getItem(this._clave(site))) || {}; }
        catch (e) { return {}; }
    },

    cargar(site, token) {
        const ap = this._apartados(site), otros = {};
        Object.keys(ap).forEach(k => { if (ap[k].token !== token) otros[k] = ap[k].usuario; });
        return { productos: this._productos(), llenados: this._leer(site), apartados: otros };
    },

    // Candados en este navegador (se pueden probar abriendo 2 pestañas)
    _apartados(site) {
        let m = {};
        try { m = JSON.parse(localStorage.getItem('surtido_demo_apartados_' + site)) || {}; } catch (e) {}
        const ahora = Date.now();
        Object.keys(m).forEach(k => { if (m[k].exp < ahora) delete m[k]; });
        return m;
    },
    _guardarApartados(site, m) { localStorage.setItem('surtido_demo_apartados_' + site, JSON.stringify(m)); },

    apartar(site, codigo, usuario, token) {
        const m = this._apartados(site), k = String(codigo).toUpperCase();
        if (this._leer(site)[codigo] || this._leer(site)[k]) return { success: true, ok: false, yaLlenado: true };
        if (m[k] && m[k].token !== token) return { success: true, ok: false, bloqueado: true, usuario: m[k].usuario };
        m[k] = { usuario, token, exp: Date.now() + 120000 };
        this._guardarApartados(site, m);
        return { success: true, ok: true };
    },

    liberar(site, codigo, token) {
        const m = this._apartados(site), k = String(codigo).toUpperCase();
        if (m[k] && m[k].token === token) { delete m[k]; this._guardarApartados(site, m); }
    },

    async guardar(r) {
        await new Promise(ok => setTimeout(ok, 900)); // simula el tiempo del servidor
        const llenados = this._leer(r.site);
        if (llenados[r.codigo]) return { success: false, yaExiste: true };
        llenados[r.codigo] = r.noManeja ? { solicitados: 'N/A', espacio: 'N/A' } : { solicitados: r.solicitados, espacio: r.espacio };
        localStorage.setItem(this._clave(r.site), JSON.stringify(llenados));
        return { success: true };
    },

    reiniciar(site) { localStorage.removeItem(this._clave(site)); },
};
