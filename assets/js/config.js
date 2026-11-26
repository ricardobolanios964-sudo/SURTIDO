/**
 * CONFIGURACIÓN - SURTIDO (Farmacia Bolaños)
 */
const CONFIG = {
    VERSION: '0.9.3',

    // true  = usa productos de prueba y guarda solo en este navegador
    // false = usa tu hoja de Google Sheets (UBICACIONES_MC → SURTIDO)
    MODO_DEMO: false,

    // PEGA AQUÍ el link del Apps Script publicado (termina en /exec)
    // y cambia MODO_DEMO a false.
    WEBAPP_URL: 'https://script.google.com/macros/s/AKfycbzDYVPYq3hxSWgSIO7XZ8nbOB96MM_z8530XDohTjO6mmKRtsEe_HBlgaNhQ6SjCH9p/exec',

    // Sucursales. Cada una entra con su propio link:  index.html?site=MC
    // (deben coincidir con SITES en apps-script/Code.gs)
    SITES: {
        MC: 'Mercado Colón',
    },
    SITE_POR_DEFECTO: 'MC',

    // Cada cuántos segundos revisa si otra persona ya llenó productos
    REFRESCO_SEGUNDOS: 10,

    // Tarjetas que se dibujan por tanda. Al bajar en la lista se cargan las siguientes,
    // hasta mostrar TODOS los productos.
    LOTE: 80,
};
