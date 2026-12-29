// El dibujo de «sin portada»: el mismo, y en crema, en la ficha, la biblioteca,
// las recomendaciones y el chat.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/ficha-sin-portada.mjs [carpeta-de-capturas]
//
// Antes salía el icono de imagen rota, tanto sin portada como con una que no
// carga, y en el resto de sitios el fondo era negro en vez de crema. Con
// carpeta de capturas, los cuatro sitios en claro y oscuro, móvil y escritorio.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const APP = process.env.RINCON_APP || 'http://localhost:5173';
const CUENTA = { email: 'ana@prueba.test', password: 'prueba1234' };
const DOCS = 'http://127.0.0.1:8080/v1/projects/mi-rincon-de-lectura/databases/(default)/documents';
const COMO_DUENO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const CAPTURAS = process.argv[2] || null;
const MARCA = `g${Date.now()}${process.pid}`;

const fallos = [];
const comprobar = (ok, texto) => {
    console.log(`  ${ok ? '✓' : '✗'} ${texto}`);
    if (!ok) fallos.push(texto);
};

const pedir = async (ruta, opciones = {}) => {
    const r = await fetch(`${DOCS}${ruta}`, { headers: COMO_DUENO, ...opciones });
    if (!r.ok && r.status !== 404) throw new Error(`${r.status}: ${await r.text()}`);
    return r.json();
};
const aCampos = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k,
    typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v }]));
const portadaGuardada = async (id) => (await pedir(`/books/${id}`)).fields.cover.stringValue;

const usuaria = (await pedir('/books/seed-anaprueba-0')).fields?.userId.stringValue;
if (!usuaria) { console.log('  ✗ faltan los datos de prueba (npm run emu:semilla)'); process.exit(1); }
const creados = [];
const crearLibro = async (sufijo, cover, extra = {}) => {
    const id = `${MARCA}-${sufijo}`;
    await pedir(`/books/${id}`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({
        userId: usuaria, title: 'La ciudad de cristal', author: 'Paul Auster', cover, section: 'libros-terminados',
        totalPages: 200, currentPage: 200, notes: '', genre: 'Ficción', ...extra }) }) });
    creados.push(id);
    return id;
};
const BUENA = 'https://portadas.prueba/buena.svg';
const ROTA = 'https://portadas.prueba/rota.jpg';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="teal"/></svg>';

const browser = await chromium.launch();
const abrir = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil,
        deviceScaleFactor: movil ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light', serviceWorkers: 'block' });
    ctx.setDefaultTimeout(10000);
    await ctx.addInitScript((t) => {
        localStorage.setItem('theme', t);
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    }, oscuro ? 'dark' : 'light');
    await ctx.route(/portadas\.prueba/, (r) => (r.request().url() === BUENA
        ? r.fulfill({ contentType: 'image/svg+xml', body: SVG }) : r.fulfill({ status: 404 })));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => fallos.push(`pageerror: ${e.message}`));
    await page.goto(`${APP}/login.html`);
    await page.fill('#email', CUENTA.email);
    await page.fill('#password', CUENTA.password);
    await page.click('#login-form button[type=submit]');
    // El login encadena dos navegaciones: la primera puede quedar abortada.
    await page.waitForURL(/biblioteca/, { timeout: 25000, waitUntil: 'commit' }).catch(() => {});
    await page.waitForSelector('.book', { timeout: 25000 });
    return { ctx, page };
};
const abrirFicha = async (page, id) => {
    await page.waitForSelector(`.book[data-id="${id}"]`, { state: 'attached' });
    await page.evaluate((x) => document.querySelector(`.book[data-id="${x}"]`).click(), id);
    await page.waitForSelector('#book-detail-modal[open]');
};
const cerrarFicha = (page) => page.evaluate(() => document.getElementById('book-detail-modal').close());
const srcFicha = (page) => page.locator('#detail-cover').getAttribute('src');
/** Espera a que la ficha enseñe esa imagen y a que esté cargada de verdad. */
const ensena = async (page, src) => {
    try {
        await page.waitForFunction((s) => {
            const i = document.getElementById('detail-cover');
            return i.getAttribute('src') === s && i.complete && i.naturalWidth > 0;
        }, src, { timeout: 5000 });
        return true;
    } catch { return false; }
};

const ids = { vacia: await crearLibro('vacia', ''), rota: await crearLibro('rota', ROTA),
    pagina: await crearLibro('pagina', `${APP}/biblioteca.html`), buena: await crearLibro('buena', BUENA) };
// Bea es amiga de Ana y le ha mandado un libro sin portada.
const amiga = (await pedir('/books/seed-beaprueba-3')).fields.userId.stringValue;
const chat = `/chats/${[usuaria, amiga].sort().join('_')}`;
const deApoyo = [];
const crearDoc = async (ruta, fields) => {
    if ((await pedir(ruta)).fields) return; // ya estaba: ni se pisa ni se borra
    await pedir(ruta, { method: 'PATCH', body: JSON.stringify({ fields }) });
    deApoyo.push(ruta);
};
const ahora = { timestampValue: new Date().toISOString() };
await crearDoc(`/users/${usuaria}/friends/${amiga}`, { ...aCampos({ friendUid: amiga, friendUsername: 'BeaPrueba' }), since: ahora });
await crearDoc(`/users/${amiga}/friends/${usuaria}`, { ...aCampos({ friendUid: usuaria, friendUsername: 'AnaPrueba' }), since: ahora });
await crearDoc(`${chat}/messages/${MARCA}`, { ...aCampos({ from: amiga, to: usuaria, type: 'book' }), timestamp: ahora,
    book: { mapValue: { fields: aCampos({ title: 'La ciudad de cristal', author: 'Paul Auster', cover: '', totalPages: 200 }) } } });
await crearLibro('pendiente', '', { title: 'Leviatán', section: 'proximas-lecturas', currentPage: 0 });

const abrirRecomendaciones = async (page) => {
    await page.evaluate(() => document.getElementById('recommend-btn').click());
    await page.waitForSelector('#recommend-modal[open] .recommend-cover');
};
const abrirChat = async (page) => {
    await page.goto(`${APP}/biblioteca.html?chat=${amiga}`);
    await page.waitForSelector('#chat-modal[open] .chat-book-card img');
};
/** Color del fondo del dibujo, leído de la imagen ya pintada. */
const fondo = (page, sel) => page.locator(sel).first().evaluate(async (img) => {
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 120; c.height = 180;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 120, 180);
    return [...g.getImageData(15, 40, 1, 1).data].join();
});
const CREMA = '244,237,231,255'; // #f4ede7

const { ctx, page } = await abrir();
await page.waitForSelector(`.book[data-id="${ids.vacia}"]`, { state: 'attached' });
const DIBUJO = await page.locator(`.book[data-id="${ids.vacia}"] .book-cover`).getAttribute('src');

console.log('\n▶ Al abrir la ficha\n');
comprobar(DIBUJO.startsWith('data:image/svg+xml'), 'la biblioteca pinta su dibujo');
await abrirFicha(page, ids.vacia);
comprobar(await ensena(page, DIBUJO), 'sin portada: la ficha enseña el mismo dibujo');
await page.click('#save-details-btn');
await page.waitForFunction(() => !document.getElementById('book-detail-modal').open);
comprobar(await portadaGuardada(ids.vacia) === '', 'guardar la ficha no escribe el dibujo como portada');
for (const [id, que] of [['rota', 'una portada que no carga'], ['pagina', 'la dirección de la página']]) {
    await abrirFicha(page, ids[id]);
    comprobar(await ensena(page, DIBUJO), `${que}: también el dibujo`);
    await cerrarFicha(page);
}
await abrirFicha(page, ids.buena);
comprobar(await ensena(page, BUENA), 'una portada buena se ve como siempre, también después de una rota');

console.log('\n▶ Al cambiarla\n');
const cambiar = async (url) => {
    await page.click('#detail-cover-container');
    await page.fill('dialog.app-dialog[open] input', url);
    await page.click('dialog.app-dialog[open] .app-dialog-confirm');
    // Hasta que se guarda y la imagen ha tenido tiempo de fallar: si no, se
    // miraría la de antes.
    for (let i = 0; i < 40 && await portadaGuardada(ids.buena) !== url; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(500);
};
await cambiar('');
comprobar(await ensena(page, DIBUJO), 'quitarla desde la ficha deja el dibujo');
comprobar(await portadaGuardada(ids.buena) === '', 'y se guarda sin portada');
await cambiar(ROTA);
comprobar(await ensena(page, DIBUJO), 'poner una que no carga deja el dibujo');
await page.click('#edit-book-btn');
await page.fill('#edit-cover', BUENA);
await page.click('#edit-book-form button[type=submit]');
comprobar(await ensena(page, BUENA), 'ponerla con el lápiz la enseña');
await page.waitForFunction(() => !document.getElementById('edit-book-modal').open);
await page.click('#edit-book-btn');
await page.fill('#edit-cover', '');
await page.click('#edit-book-form button[type=submit]');
comprobar(await ensena(page, DIBUJO), `quitarla con el lápiz deja el dibujo (${(await srcFicha(page))?.slice(0, 20)})`);

console.log('\n▶ En crema, en los cuatro sitios\n');
const comprobarFondo = async (sitio, sel) => {
    const color = await fondo(page, sel);
    comprobar(await page.locator(sel).first().getAttribute('src') === DIBUJO && color === CREMA, `${sitio}: ${color}`);
};
await comprobarFondo('ficha', '#detail-cover');
await cerrarFicha(page);
await comprobarFondo('biblioteca', `.book[data-id="${ids.vacia}"] .book-cover`);
await abrirRecomendaciones(page);
await comprobarFondo('recomendaciones', '#recommend-modal .recommend-cover');
await abrirChat(page);
await comprobarFondo('chat', '#chat-modal .chat-book-card img');
await ctx.close();

if (CAPTURAS) {
    mkdirSync(CAPTURAS, { recursive: true });
    await Promise.all([
        { n: 'escritorio-claro' }, { n: 'escritorio-oscuro', oscuro: true },
        { n: 'movil-claro', ancho: 390, alto: 844, movil: true },
        { n: 'movil-oscuro', ancho: 390, alto: 844, movil: true, oscuro: true },
    ].map(async (v) => {
        const { ctx: c, page: p } = await abrir(v);
        const foto = async (sitio) => {
            await p.waitForTimeout(800);
            await p.screenshot({ path: `${CAPTURAS}/${sitio}-${v.n}.png` });
        };
        await p.locator(`.book[data-id="${ids.vacia}"]`).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await foto('biblioteca');
        await abrirFicha(p, ids.vacia);
        await foto('ficha');
        await cerrarFicha(p);
        await abrirRecomendaciones(p);
        await foto('recomendaciones');
        await abrirChat(p);
        await foto('chat');
        await c.close();
    }));
    console.log(`\n  Capturas en ${CAPTURAS}`);
}

for (const id of creados) await pedir(`/books/${id}`, { method: 'DELETE' });
for (const ruta of deApoyo) await pedir(ruta, { method: 'DELETE' });
await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
