/**
 * APP - SURTIDO (Farmacia Bolaños)
 */
const App = {
    site: null,
    productos: [],
    llenados: {},
    apartados: {},          // { CODIGO: 'Nombre' } códigos que otra persona está llenando
    apartadoActual: null,   // código que YO tengo apartado
    usuario: '',
    filtro: 'pendientes',
    seleccionado: null,
    enviando: false,
    scannerActivo: false,

    $(id) { return document.getElementById(id); },

    // ================================================
    // INICIO
    // ================================================
    async init() {
        const param = (new URLSearchParams(location.search).get('site') || CONFIG.SITE_POR_DEFECTO).toUpperCase();
        if (!CONFIG.SITES[param]) {
            this.mostrarEstado(`La sucursal "${param}" no existe. Revisa el link.`);
            this.$('site-nombre').textContent = 'Sin sucursal';
            return;
        }
        this.site = param;
        const nombreSite = CONFIG.SITES[param];
        this.$('site-nombre').textContent = nombreSite;
        document.title = `SURTIDO · ${nombreSite}`;

        this.eventos();
        this.usuario = this.leerUsuario();
        if (!this.usuario) this.pedirNombre();
        this.pintarPie();

        try {
            const datos = await Api.cargar(this.site);
            this.productos = (datos.productos || []).filter(p => p.codigo);
            this.llenados = this.normalizar(datos.llenados);
            this.apartados = this.normalizar(datos.apartados);
            this.pintar();
            this.iniciarRefresco();
        } catch (e) {
            console.error(e);
            const sinUrl = !CONFIG.MODO_DEMO && !CONFIG.WEBAPP_URL;
            this.mostrarEstado(sinUrl
                ? 'Falta pegar el link del Apps Script en assets/js/config.js (WEBAPP_URL).'
                : 'No se pudieron cargar los productos.\n' + (e.message || '') + '\nRevisa tu conexión y vuelve a abrir la página.');
        }
    },

    normalizar(obj) {
        const out = {};
        Object.keys(obj || {}).forEach(k => { out[String(k).trim().toUpperCase()] = obj[k]; });
        return out;
    },

    esLleno(p) { return !!this.llenados[String(p.codigo).trim().toUpperCase()]; },

    // ================================================
    // EVENTOS
    // ================================================
    eventos() {
        this.observador = new IntersectionObserver(entradas => {
            entradas.forEach(e => {
                if (e.isIntersecting) { this.observador.unobserve(e.target); this.dibujarMas(); }
            });
        }, { rootMargin: '800px 0px' });

        const buscar = this.$('buscar');
        let espera = null;
        buscar.addEventListener('input', () => {
            this.$('btn-limpiar').hidden = buscar.value === '';
            clearTimeout(espera);
            espera = setTimeout(() => { window.scrollTo(0, 0); this.pintar(); }, 150);
        });
        this.$('btn-limpiar').addEventListener('click', () => {
            buscar.value = '';
            this.$('btn-limpiar').hidden = true;
            this.pintar();
            buscar.focus();
        });

        document.querySelectorAll('.filtro').forEach(btn => {
            btn.addEventListener('click', () => {
                this.filtro = btn.dataset.filtro;
                window.scrollTo(0, 0);
                document.querySelectorAll('.filtro').forEach(b => {
                    const activo = b === btn;
                    b.classList.toggle('activo', activo);
                    b.setAttribute('aria-pressed', activo);
                });
                this.pintar();
            });
        });

        // Formulario
        this.$('btn-cerrar-hoja').addEventListener('click', () => this.cerrarHoja());
        this.$('btn-cancelar').addEventListener('click', () => this.cerrarHoja());
        this.$('hoja').addEventListener('click', e => { if (e.target.id === 'hoja') this.cerrarHoja(); });
        this.$('f-solicitados').addEventListener('input', () => this.validar());
        // Un toque: "No es de esta sucursal" envía N/A directo
        this.$('btn-no-es').addEventListener('click', () => {
            if (this.enviando) return;
            this._forzarNA = true;
            this.guardar();
        });
        this.$('f-espacio').addEventListener('input', () => this.validar());
        document.querySelectorAll('.btn-paso').forEach(btn => {
            btn.addEventListener('click', () => {
                const input = this.$(btn.dataset.campo);
                const n = Math.max(0, (parseInt(input.value, 10) || 0) + parseInt(btn.dataset.paso, 10));
                input.value = n;
                this.validar();
            });
        });
        this.$('btn-guardar').addEventListener('click', () => this.guardar());

        // Modales
        this.$('btn-continuar').addEventListener('click', () => { this.$('modal-exito').hidden = true; });
        this.$('btn-error-cerrar').addEventListener('click', () => { this.$('modal-error').hidden = true; });
        this.$('btn-bloqueado-cerrar').addEventListener('click', () => { this.$('modal-bloqueado').hidden = true; });
        this.$('form-nombre').addEventListener('submit', e => { e.preventDefault(); this.guardarNombre(); });
        this.$('btn-nombre-cancelar').addEventListener('click', () => { this.$('modal-nombre').hidden = true; });
        // Si cierran la página con el formulario abierto, soltar el código
        window.addEventListener('pagehide', () => this.soltarApartado());

        // Escáner
        this.$('btn-scanner').addEventListener('click', () => this.abrirScanner());
        this.$('btn-cerrar-scanner').addEventListener('click', () => this.cerrarScanner());

        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if (!this.$('modal-bloqueado').hidden) this.$('modal-bloqueado').hidden = true;
            else if (!this.$('modal-exito').hidden) this.$('modal-exito').hidden = true;
            else if (!this.$('modal-error').hidden) this.$('modal-error').hidden = true;
            else if (this.scannerActivo) this.cerrarScanner();
            else if (!this.$('hoja').hidden) this.cerrarHoja();
        });
    },

    // ================================================
    // LISTA
    // ================================================
    filtrados() {
        const q = this.$('buscar').value.trim().toUpperCase();
        return this.productos.filter(p => {
            const lleno = this.esLleno(p);
            if (this.filtro === 'pendientes' && lleno) return false;
            if (this.filtro === 'llenados' && !lleno) return false;
            if (!q) return true;
            return [p.codigo, p.nombre, p.marca, p.barras].join(' ').toUpperCase().includes(q);
        });
    },

    pintar(mantener = false) {
        const previos = this.dibujados || 0;
        const scrollY = window.scrollY;
        const total = this.productos.length;
        const nLlenos = this.productos.filter(p => this.esLleno(p)).length;
        this.$('num-pendientes').textContent = total - nLlenos;
        this.$('num-llenados').textContent = nLlenos;
        this.$('progreso-num').textContent = `${nLlenos} de ${total}`;
        const pct = total ? (nLlenos / total * 100) : 0;
        let pctTxt;
        if (pct === 0) pctTxt = '0%';
        else if (pct < 0.1) pctTxt = '<0.1%';
        else if (pct < 10) pctTxt = (Math.floor(pct * 10) / 10) + '%';
        else pctTxt = Math.floor(pct) + '%';
        this.$('progreso-pct').textContent = pctTxt;
        this.$('anillo').style.setProperty('--pct', Math.max(pct, pct > 0 ? 1.5 : 0));

        const lista = this.$('lista');
        lista.innerHTML = '';
        const vis = this.filtrados();

        if (vis.length === 0) {
            const q = this.$('buscar').value.trim();
            let txt = 'No se encontró ese producto.';
            if (!q && this.filtro === 'pendientes') txt = '¡Listo! Ya se llenaron todos los productos.';
            if (!q && this.filtro === 'llenados') txt = 'Todavía no se ha llenado ningún producto.';
            if (q && this.filtro === 'pendientes' && this.productos.some(p => this.esLleno(p) && [p.codigo, p.nombre, p.marca].join(' ').toUpperCase().includes(q.toUpperCase())))
                txt = 'Ese producto ya fue llenado. Búscalo en "Llenados".';
            this.vis = []; this.dibujados = 0;
            this.mostrarEstado(txt);
            return;
        }

        this.vis = vis;
        this.dibujados = 0;
        const objetivo = mantener ? Math.max(previos, CONFIG.LOTE) : CONFIG.LOTE;
        this.dibujarMas(objetivo);
        if (mantener) window.scrollTo(0, scrollY);
    },

    // Dibuja el siguiente lote de tarjetas. Al bajar en la lista se cargan solas las demás.
    dibujarMas(cuantas = CONFIG.LOTE) {
        const lista = this.$('lista');
        const vis = this.vis || [];
        const viejo = lista.querySelector('.nota-lista');
        if (viejo) viejo.remove();

        const frag = document.createDocumentFragment();
        vis.slice(this.dibujados, this.dibujados + cuantas).forEach(p => frag.appendChild(this.tarjeta(p)));
        this.dibujados = Math.min(vis.length, this.dibujados + cuantas);
        lista.appendChild(frag);

        const nota = document.createElement('div');
        nota.className = 'nota-lista';
        if (this.dibujados < vis.length) {
            nota.textContent = `Mostrando ${this.dibujados} de ${vis.length} · baja para ver más`;
            lista.appendChild(nota);
            this.observador.observe(nota);
        } else {
            nota.textContent = `${vis.length} producto${vis.length === 1 ? '' : 's'} en total`;
            lista.appendChild(nota);
        }
    },

    tarjeta(p) {
        const lleno = this.llenados[String(p.codigo).trim().toUpperCase()];
        const el = document.createElement(lleno ? 'div' : 'button');
        el.className = 'tarjeta' + (lleno ? ' llena' : '');
        const marca = this.span('tarjeta-marca', p.marca || 'Sin marca');
        const codigo = this.span('tarjeta-codigo', p.codigo);
        const nombre = this.span('tarjeta-nombre', p.nombre);

        if (lleno) {
            const noManeja = String(lleno.solicitados).trim().toUpperCase() === 'N/A';
            if (noManeja) el.classList.add('na');
            const fila = document.createElement('div');
            fila.className = 'tarjeta-fila';
            const badge = document.createElement('span');
            badge.className = 'badge-lleno' + (noManeja ? ' na' : '');
            badge.innerHTML = (noManeja ? this.ICONOS.prohibido : this.ICONOS.check) +
                '<span>' + (noManeja ? 'No es de esta sucursal' : 'Llenado') + '</span>';
            fila.append(marca, badge);

            const datos = document.createElement('div');
            datos.className = 'tarjeta-datos';
            if (noManeja) {
                datos.append(this.dato(this.ICONOS.caja, 'Solicitado', 'N/A'), this.dato(this.ICONOS.estante, 'Espacio', 'N/A'));
            } else {
                datos.append(
                    this.dato(this.ICONOS.caja, 'Solicitados', lleno.solicitados),
                    this.dato(this.ICONOS.estante, 'Le cabe', lleno.espacio)
                );
            }
            el.append(fila, codigo, nombre, datos);
        } else {
            el.type = 'button';
            const info = document.createElement('div');
            info.className = 'tarjeta-info';
            info.append(marca, codigo, nombre);
            el.append(info);
            const quien = this.apartados[String(p.codigo).trim().toUpperCase()];
            if (quien) {
                el.classList.add('apartada');
                el.setAttribute('aria-label', `${p.codigo}: ${quien} lo está llenando`);
                const aviso = document.createElement('span');
                aviso.className = 'tarjeta-apartada';
                aviso.innerHTML = this.ICONOS.candado;
                aviso.append(this.span('', `${quien} lo está llenando`));
                info.append(aviso);
                el.insertAdjacentHTML('beforeend',
                    '<span class="tarjeta-candado" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>');
            } else {
                el.insertAdjacentHTML('beforeend',
                    '<svg class="tarjeta-flecha" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0D7377" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>');
            }
            el.addEventListener('click', () => this.abrirHoja(p));
        }
        return el;
    },

    ICONOS: {
        check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
        caja: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
        estante: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3v18M20 3v18M4 9h16M4 15h16M4 21h16"/></svg>',
        prohibido: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
        candado: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    },

    dato(icono, etiqueta, valor) {
        const d = document.createElement('div');
        d.className = 'dato';
        d.innerHTML = icono;
        const txt = document.createElement('div');
        txt.className = 'dato-txt';
        txt.append(this.span('dato-label', etiqueta), this.span('dato-valor', valor));
        d.append(txt);
        return d;
    },

    span(clase, texto) {
        const s = document.createElement('span');
        s.className = clase;
        s.textContent = texto == null ? '' : texto;
        return s;
    },

    mostrarEstado(texto) {
        const lista = this.$('lista');
        lista.innerHTML = '';
        const div = document.createElement('div');
        div.className = 'estado';
        div.style.whiteSpace = 'pre-line';
        div.textContent = texto;
        lista.appendChild(div);
    },

    pintarPie() {
        const pie = this.$('pie');
        pie.innerHTML = '';
        if (this.usuario) {
            pie.append(`Usuario: ${this.usuario} · `);
            const cambiar = document.createElement('button');
            cambiar.type = 'button';
            cambiar.textContent = 'Cambiar nombre';
            cambiar.addEventListener('click', () => this.pedirNombre(true));
            pie.append(cambiar, document.createElement('br'));
        }
        pie.append(`SURTIDO v${CONFIG.VERSION}`);
        if (CONFIG.MODO_DEMO) {
            pie.append(' · Modo demo');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = 'Reiniciar datos de prueba';
            btn.addEventListener('click', () => {
                Demo.reiniciar(this.site);
                this.llenados = {};
                this.pintar(true);
            });
            pie.append(document.createElement('br'), btn);
        }
    },

    // ================================================
    // FORMULARIO
    // ================================================
    async abrirHoja(p) {
        if (this.esLleno(p) || this.abriendo || this.enviando) return;
        if (!this.usuario) { this.pedirNombre(); return; }
        const clave = String(p.codigo).trim().toUpperCase();
        if (this.apartados[clave]) { this.mostrarBloqueado(this.apartados[clave], p.codigo); return; }

        // Apartar el código en el servidor antes de abrir
        this.abriendo = true;
        this.$('enviando-titulo').textContent = 'Abriendo...';
        this.$('enviando-texto').textContent = 'Verificando que nadie más lo esté llenando';
        this.$('modal-enviando').hidden = false;
        let r = null;
        try { r = await Api.apartar(this.site, p.codigo, this.usuario); } catch (e) { r = null; }
        this.$('modal-enviando').hidden = true;
        this.$('enviando-titulo').textContent = 'Enviando...';
        this.abriendo = false;

        if (r && r.bloqueado) {
            this.apartados[clave] = r.usuario;
            this.pintar(true);
            this.mostrarBloqueado(r.usuario, p.codigo);
            return;
        }
        if (r && r.yaLlenado) {
            await this.refrescar(true, false);
            this.error('Ya fue llenado', `${p.codigo} ya fue llenado por otra persona.\nLo encuentras en "Llenados".`);
            return;
        }
        // Si no hubo respuesta del servidor se deja abrir: al guardar igual se revisa que no exista.

        this.apartadoActual = p.codigo;
        clearInterval(this._latido);
        this._latido = setInterval(() => {
            if (this.apartadoActual) Api.apartar(this.site, this.apartadoActual, this.usuario).catch(() => {});
        }, 45000);

        this.seleccionado = p;
        this.$('f-marca').textContent = p.marca || 'Sin marca';
        this.$('f-nombre').textContent = p.nombre;
        this.$('f-codigo').textContent = p.codigo;
        this.$('f-categoria').textContent = p.categoria || '—';
        this.$('f-solicitados').value = '';
        this.$('f-espacio').value = '';
        this._forzarNA = false;
        this.validar();
        this.$('hoja').hidden = false;
        document.body.style.overflow = 'hidden';
        setTimeout(() => this.$('f-solicitados').focus(), 250);
    },

    cerrarHoja() {
        if (this.enviando) return;
        this.soltarApartado();
        this.$('hoja').hidden = true;
        document.body.style.overflow = '';
        this.seleccionado = null;
    },

    // Mientras se envía, ningún botón del formulario responde (evita dobles envíos)
    bloquearBotones(si) {
        ['btn-guardar', 'btn-no-es', 'btn-cancelar', 'btn-cerrar-hoja'].forEach(id => { this.$(id).disabled = si; });
        if (!si) this.validar();
    },

    soltarApartado() {
        clearInterval(this._latido);
        if (this.apartadoActual) Api.liberar(this.site, this.apartadoActual);
        this.apartadoActual = null;
    },

    mostrarBloqueado(usuario, codigo) {
        this.$('bloqueado-usuario').textContent = usuario;
        this.$('bloqueado-codigo').textContent = codigo;
        this.$('modal-bloqueado').hidden = false;
    },

    // ================================================
    // NOMBRE DE QUIEN USA LA APP
    // ================================================
    leerUsuario() {
        try { return (localStorage.getItem('surtido_usuario') || '').trim(); } catch (e) { return ''; }
    },

    pedirNombre(cambiar = false) {
        const input = this.$('nombre-input');
        input.value = cambiar ? this.usuario : '';
        this.$('btn-nombre-cancelar').hidden = !cambiar;
        this.$('modal-nombre').hidden = false;
        setTimeout(() => input.focus(), 50);
    },

    guardarNombre() {
        const nombre = this.$('nombre-input').value.trim().replace(/\s+/g, ' ').slice(0, 30);
        if (nombre.length < 2) { this.$('nombre-input').focus(); return; }
        this.usuario = nombre;
        try { localStorage.setItem('surtido_usuario', nombre); } catch (e) {}
        this.$('modal-nombre').hidden = true;
        this.pintarPie();
    },

    valores() {
        const sol = this.$('f-solicitados').value.trim();
        const esp = this.$('f-espacio').value.trim();
        const ok = v => v !== '' && /^\d+$/.test(v);
        const noManeja = this._forzarNA === true;
        if (noManeja) return { listo: true, noManeja: true, sol: 'N/A', esp: 'N/A' };
        return { listo: ok(sol) && ok(esp), noManeja: false, sol: parseInt(sol, 10), esp: parseInt(esp, 10) };
    },

    validar() {
        const v = this.valores();
        this.$('btn-guardar').disabled = !v.listo;
        const aviso = this.$('aviso-tope');
        if (v.listo && !v.noManeja && v.sol > v.esp) {
            aviso.textContent = `Piden ${v.sol} pero solo caben ${v.esp}. El sistema enviará máximo ${v.esp}.`;
            aviso.hidden = false;
        } else {
            aviso.hidden = true;
        }
    },

    async guardar() {
        if (this.enviando || !this.seleccionado) return;
        const v = this.valores();
        if (!v.listo) return;

        const p = this.seleccionado;
        const registro = {
            site: this.site,
            codigo: p.codigo,
            nombre: p.nombre,
            marca: p.marca,
            solicitados: v.sol,
            espacio: v.esp,
            noManeja: v.noManeja,
        };

        this.enviando = true;
        this.bloquearBotones(true);
        this.$('enviando-texto').textContent = 'Un momento por favor';
        this.$('modal-enviando').hidden = false;

        let r;
        try {
            r = await Api.guardar(registro, (n, total) => {
                this.$('enviando-texto').textContent = `Reintentando (${n} de ${total})...`;
            });
        } catch (e) {
            r = { success: false, mensaje: 'No se pudo conectar con el servidor.' };
        }

        this.$('modal-enviando').hidden = true;
        this.enviando = false;
        this._forzarNA = false;
        this.bloquearBotones(false);
        const clave = String(p.codigo).trim().toUpperCase();

        if (r.success) {
            this.llenados[clave] = { solicitados: v.sol, espacio: v.esp };
            this.cerrarHoja();
            this.pintar(true);
            this.$('exito-texto').textContent = v.noManeja
                ? `${p.codigo}\nNo es de esta sucursal (N/A)`
                : `${p.codigo}\nSolicitados ${v.sol} · Le cabe ${v.esp}`;
            this.$('modal-exito').hidden = false;
        } else if (r.bloqueado) {
            this.apartadoActual = null;
            this.cerrarHoja();
            this.mostrarBloqueado(r.usuario, p.codigo);
            this.refrescar(true);
        } else if (r.yaExiste) {
            this.cerrarHoja();
            this.refrescar(true);
            this.error('Ya estaba llenado', `${p.codigo} ya fue llenado por otra persona.\nNo se guardó de nuevo.`);
        } else {
            this.validar();
            this.error('No enviado', `${r.mensaje || ''}\n\nTus datos siguen en el formulario: pulsa "Guardar" otra vez.`);
        }
    },

    codigoOriginal(clave) {
        const p = this.productos.find(x => String(x.codigo).trim().toUpperCase() === clave);
        return p ? p.codigo : clave;
    },

    // Aviso corto abajo de la pantalla
    toast(texto) {
        const t = this.$('toast');
        this.$('toast-texto').textContent = texto;
        t.hidden = false;
        t.classList.remove('visible');
        void t.offsetWidth;
        t.classList.add('visible');
        clearTimeout(this._toastT);
        this._toastT = setTimeout(() => { t.classList.remove('visible'); setTimeout(() => { t.hidden = true; }, 250); }, 3500);
    },

    error(titulo, texto) {
        this.$('error-titulo').textContent = titulo;
        this.$('error-texto').textContent = texto;
        this.$('modal-error').hidden = false;
    },

    // ================================================
    // ACTUALIZACIÓN EN VIVO (otra persona llenó productos)
    // ================================================
    // Revisión periódica escalonada: cada celular consulta en un momento distinto
    // y, si el servidor falla, espera cada vez más (10 s, 20 s, 40 s... máx. 2 min).
    iniciarRefresco() {
        this._fallos = 0;
        const programar = () => {
            const base = CONFIG.REFRESCO_SEGUNDOS * 1000 * Math.pow(2, Math.min(this._fallos, 4));
            const espera = Math.min(base, 120000) + Math.floor(Math.random() * 3000);
            clearTimeout(this._ciclo);
            this._ciclo = setTimeout(async () => {
                if (!document.hidden) await this.refrescar();
                programar();
            }, espera);
        };
        programar();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) this.refrescar(); });
        window.addEventListener('online', () => { this._fallos = 0; this.refrescar(); });
    },

    async refrescar(forzar = false, avisar = true) {
        if (this.enviando || this._refrescando) return;
        this._refrescando = true;
        try {
            const r = await Api.llenados(this.site);
            this._fallos = 0;
            const nuevos = this.normalizar(r.llenados);
            const apartados = this.normalizar(r.apartados);
            if (forzar || JSON.stringify(nuevos) !== JSON.stringify(this.llenados) ||
                JSON.stringify(apartados) !== JSON.stringify(this.apartados)) {
                // Códigos que otras personas acaban de llenar (los míos ya estaban marcados al guardar)
                const deOtros = Object.keys(nuevos).filter(k => !this.llenados[k]);
                this.llenados = nuevos;
                this.apartados = apartados;
                if (avisar && deOtros.length) {
                    this.toast(deOtros.length === 1
                        ? `${this.codigoOriginal(deOtros[0])} fue llenado por otra persona`
                        : `${deOtros.length} productos fueron llenados por otras personas`);
                }
                // Si alguien llenó el producto que este usuario tiene abierto, avisar
                if (this.seleccionado && this.esLleno(this.seleccionado) && !this.$('hoja').hidden) {
                    const cod = this.seleccionado.codigo;
                    this.cerrarHoja();
                    this.error('Ya estaba llenado', `${cod} acaba de ser llenado por otra persona.`);
                }
                this.pintar(true);
            }
        } catch (e) {
            this._fallos = (this._fallos || 0) + 1;
            console.warn('Refresco falló:', e.message);
        } finally {
            this._refrescando = false;
        }
    },

    // ================================================
    // ESCÁNER (cámara)
    // ================================================
    abrirScanner() {
        const ayuda = this.$('scanner-ayuda');
        ayuda.classList.remove('error');
        ayuda.textContent = 'Apunta la cámara al código de barras del producto';
        this.$('scanner').hidden = false;
        this.scannerActivo = true;

        if (typeof Quagga === 'undefined' || !navigator.mediaDevices) {
            this.errorScanner('Este navegador no permite usar la cámara aquí. Usa el buscador.');
            return;
        }

        Quagga.init({
            inputStream: {
                type: 'LiveStream',
                target: this.$('scanner-visor'),
                constraints: { facingMode: 'environment' },
            },
            decoder: { readers: ['ean_reader', 'ean_8_reader', 'code_128_reader', 'upc_reader', 'code_39_reader'] },
            locate: true,
        }, err => {
            if (err) {
                console.warn(err);
                this.errorScanner('No se pudo abrir la cámara. Revisa el permiso de cámara (requiere https o localhost).');
                return;
            }
            Quagga.start();
        });

        this._alDetectar = res => {
            const codigo = res && res.codeResult && res.codeResult.code;
            if (!codigo) return;
            this.cerrarScanner();
            this.buscarPorScanner(codigo);
        };
        Quagga.onDetected(this._alDetectar);
    },

    errorScanner(texto) {
        const ayuda = this.$('scanner-ayuda');
        ayuda.textContent = texto;
        ayuda.classList.add('error');
    },

    cerrarScanner() {
        if (typeof Quagga !== 'undefined') {
            try {
                if (this._alDetectar) Quagga.offDetected(this._alDetectar);
                Quagga.stop();
            } catch (e) {}
        }
        this._alDetectar = null;
        this.$('scanner-visor').innerHTML = '';
        this.$('scanner').hidden = true;
        this.scannerActivo = false;
    },

    buscarPorScanner(codigo) {
        const c = String(codigo).trim().toUpperCase();
        const p = this.productos.find(x =>
            String(x.barras || '').trim().toUpperCase() === c || String(x.codigo).trim().toUpperCase() === c);
        this.$('buscar').value = codigo;
        this.$('btn-limpiar').hidden = false;

        if (p && this.esLleno(p)) {
            this.pintar();
            this.error('Ya estaba llenado', `${p.codigo} ya fue llenado.`);
        } else if (p) {
            this.pintar();
            this.abrirHoja(p);
        } else {
            this.pintar();
        }
    },
};

document.addEventListener('DOMContentLoaded', () => App.init());
