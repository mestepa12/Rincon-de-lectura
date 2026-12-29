// Importar de Goodreads cuando algo falla: se ve cuántos libros han entrado y
// cuántos no, y se reintentan solo los que faltan.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/importar-goodreads-fallos.mjs [carpeta-de-capturas]
//
// Los rechazos son de las reglas de verdad: se sirve csv-formato.js sin el
// recorte del título, y uno de 301 caracteres tumba su lote.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const motor = require('@playwright/test')[process.env.NAVEGADOR || 'chromium'];

const APP = process.env.RINCON_APP || 'http://localhost:5173';
const CUENTA = { email: process.env.CUENTA || 'ana@prueba.test', password: 'prueba1234' };
const DOCS = 'http://127.0.0.1:8080/v1/projects/mi-rincon-de-lectura/databases/(default)/documents';
const COMO_DUENO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const CAPTURAS = process.argv[2] || null;
// SOLO=malo|pasajero|corte|fotos para lanzar un caso suelto.
const toca = (caso) => !process.env.SOLO || process.env.SOLO === caso;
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

const usuaria = (await pedir('/books/seed-anaprueba-0')).fields?.userId.stringValue;
if (!usuaria) { console.log('  ✗ faltan los datos de prueba (npm run emu:semilla)'); process.exit(1); }
/** Libros de esta prueba que hay de verdad en Firestore. */
const enFirestore = async (serie) => (await pedir(':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'books' }], select: { fields: [{ fieldPath: 'title' }, { fieldPath: 'author' }] },
    where: { fieldFilter: { field: { fieldPath: 'author' }, op: 'EQUAL', value: { stringValue: `${MARCA}-${serie}` } } } } }) }))
    .filter((x) => x.document).map((x) => x.document);
const titulos = async (serie) => (await enFirestore(serie)).map((d) => d.fields.title.stringValue);
const LARGO = 'L'.repeat(301);
const csv = (serie, n, malo = -1) => ({ name: 'goodreads.csv', mimeType: 'text/csv', buffer: Buffer.from(
    ['Title,Author,ISBN13,My Rating,Number of Pages,Exclusive Shelf', ...Array.from({ length: n }, (_, i) =>
        `"${i === malo ? LARGO : `Libro ${i}`}","${MARCA}-${serie}","=""${9780000000000 + i}""",0,200,read`)].join('\r\n')) });

const browser = await motor.launch();
const abrir = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil,
        deviceScaleFactor: movil ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light', serviceWorkers: 'block' });
    ctx.setDefaultTimeout(Number(process.env.TIEMPO) || 15000);
    await ctx.addInitScript((t) => {
        localStorage.setItem('theme', t);
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: true, fecha: Date.now() }));
    }, oscuro ? 'dark' : 'light');
    await ctx.route(/covers\.openlibrary\.org|googletagmanager|google-analytics|analytics\.google/, (r) => r.abort());
    // Cambia un trozo de un módulo servido; si ya no está, la prueba no vale.
    const cambiar = (fichero, antes, despues) => ctx.route(new RegExp(`/${fichero.replace('.', '\\.')}(\\?|$)`), async (r) => {
        const original = await r.fetch();
        const texto = await original.text();
        if (!texto.includes(antes)) fallos.push(`no se encuentra «${antes}» en ${fichero}`);
        await r.fulfill({ response: original, body: texto.replace(antes, despues) });
    });
    await cambiar('csv-formato.js', "recortar(texto('Title'), LIMITES_LIBRO.title)", "texto('Title')");
    // Solo se acorta la espera donde se prueba el corte: en los demás casos una
    // máquina lenta sacaría el aviso de conexión antes de tiempo.
    await cambiar('importacion-lotes.js', 'espera = ESPERA_SIN_NOTICIAS_MS', 'espera = window.__espera || ESPERA_SIN_NOTICIAS_MS');
    await cambiar('analitica.js', 'const activa = analiticaPermitida(', 'const activa = true || analiticaPermitida(');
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
const elegirArchivo = async (page, archivo) => {
    await page.setInputFiles('#import-csv', archivo);
    await page.locator('dialog.app-dialog[open] .app-dialog-confirm', { hasText: 'Añadir' }).click();
};
const pulsarImportar = (page) => page.evaluate(() => document.getElementById('import-goodreads-btn').click());
const dialogo = async (page, titulo) => {
    const d = page.locator('dialog.app-dialog[open]', { hasText: titulo }).last();
    await d.waitFor();
    return { texto: (await d.innerText()).replace(/\s+/g, ' '), pulsar: (que) => d.locator(`.app-dialog-${que}`).click(),
        cancelar: await d.locator('.app-dialog-cancel').count() };
};
const libre = (page) => page.waitForFunction(() => !document.getElementById('import-goodreads-btn').disabled);
const eventos = (page) => page.evaluate(() => (window.dataLayer || []).map((a) => [...(a.length ? a : [])])
    .filter((a) => a[0] === 'event' && a[1] === 'goodreads_import_complete').map((a) => a[2].book_count));
const FALTAN = /Han faltado libros|No ha entrado/;

let d, hay;

if (toca('malo')) {
    const { ctx, page } = await abrir();

    console.log('\n▶ Un libro imposible entre 450\n');
    await elegirArchivo(page, csv('malo', 450, 10));
    d = await dialogo(page, FALTAN);
    comprobar(/Han entrado: 50 No han entrado: 400 /.test(d.texto), `el segundo lote entra aunque falle el primero (${d.texto.slice(0, 80)})`);
    comprobar((await enFirestore('malo')).length === 50, 'y es lo que hay en Firestore');
    await d.pulsar('confirm');
    d = await dialogo(page, 'No han entrado: 25');
    comprobar(/Han entrado: 425 /.test(d.texto), 'al reintentar entran 375 más');
    await d.pulsar('cancel');
    await libre(page);
    comprobar((await eventos(page)).length === 0, 'mientras falten no se cuenta como completada');
    await pulsarImportar(page);
    d = await dialogo(page, 'Tienes una importación a medias');
    comprobar(/Faltan 25 libros/.test(d.texto), 'si lo deja para luego, el botón se lo recuerda');
    let selectores = 0;
    page.on('filechooser', () => { selectores++; });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    comprobar(selectores === 0, 'Escape solo cierra');
    await pulsarImportar(page);
    d = await dialogo(page, 'Tienes una importación a medias');
    await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => {}), d.pulsar('cancel')]);
    comprobar(selectores === 1, '«Elegir otro archivo» abre el selector');
    await pulsarImportar(page);
    d = await dialogo(page, 'Tienes una importación a medias');
    await d.pulsar('confirm');
    d = await dialogo(page, 'No han entrado: 1 ');
    comprobar(/Han entrado: 449 /.test(d.texto) && d.texto.includes('LLLL') && d.texto.includes('Reintentar ese libro'),
        'al final solo falta el malo, y dice cuál es');
    await d.pulsar('cancel');
    hay = await titulos('malo');
    comprobar(hay.length === 449 && new Set(hay).size === 449, `449 en Firestore, ninguno repetido (${hay.length})`);
    await ctx.close();
}

if (toca('pasajero')) {
    console.log('\n▶ Un fallo pasajero\n');
    const pasajero = await abrir();
    await pasajero.ctx.route(/\/script\.js(\?|$)/, async (r) => {
        const original = await r.fetch();
        const texto = await original.text();
        const antes = 'lote.forEach(({ ref, datos }) => batch.set(ref, datos));';
        if (!texto.includes(antes)) fallos.push('no se encuentra el envío del lote');
        await r.fulfill({ response: original, body: texto.replace(antes, `if (window.__fallar-- > 0) return Promise.reject(new Error('pasajero')); ${antes}`) });
    });
    await pasajero.page.reload();
    await pasajero.page.waitForSelector('.book');
    await pasajero.page.evaluate(() => { window.__fallar = 1; });
    await elegirArchivo(pasajero.page, csv('pasajero', 30));
    d = await dialogo(pasajero.page, 'No ha entrado ningún libro');
    comprobar(/Han entrado: 0 No han entrado: 30 /.test(d.texto), 'dice que no ha entrado ninguno');
    await d.pulsar('confirm');
    await pasajero.page.getByText('30 libros importados desde Goodreads').waitFor();
    hay = await titulos('pasajero');
    comprobar(hay.length === 30 && new Set(hay).size === 30, 'el reintento los mete todos, sin repetir');
    comprobar(JSON.stringify(await eventos(pasajero.page)) === '[30]', 'y cuenta una importación de 30');
    await pasajero.ctx.close();
}

if (toca('corte')) {
    const { ctx, page } = await abrir();
    console.log('\n▶ Sin conexión\n');
    await page.evaluate(() => { window.__espera = 1500; });
    await ctx.setOffline(true);
    await elegirArchivo(page, csv('corte', 30));
    d = await dialogo(page, 'Está tardando más de lo normal');
    comprobar(/Han entrado: 0 Guardándose todavía: 30 /.test(d.texto) && d.cancelar === 0, 'dice cuántos esperan, con un solo botón');
    await d.pulsar('confirm');
    await libre(page);
    await pulsarImportar(page);
    comprobar(await page.getByText('sigue en marcha. Te').first().waitFor().then(() => true, () => false), 'no deja importar otra vez mientras tanto');
    await ctx.setOffline(false);
    await page.getByText('30 libros importados desde Goodreads').waitFor({ timeout: 40000 }).catch(() => {});
    hay = await titulos('corte');
    comprobar(hay.length === 30 && new Set(hay).size === 30, `al volver la conexión entran solos, sin repetir (${hay.length})`);
    comprobar(JSON.stringify(await eventos(page)) === '[30]', 'y entonces se cuenta y se avisa');
    await ctx.setOffline(true);
    await elegirArchivo(page, csv('corte2', 5));
    await dialogo(page, 'Está tardando más de lo normal');
    await ctx.setOffline(false);
    comprobar(await page.locator('dialog.app-dialog[open]').waitFor({ state: 'detached', timeout: 40000 }).then(() => true, () => false),
        'si el aviso sigue abierto al volver la conexión, se cierra solo');
    await ctx.close();
}

const limpiar = async (...series) => {
    for (const serie of series) {
        const writes = (await enFirestore(serie)).map((x) => ({ delete: x.name }));
        if (writes.length) await pedir(':commit', { method: 'POST', body: JSON.stringify({ writes }) });
    }
};
await limpiar('malo', 'pasajero', 'corte', 'corte2');

if (CAPTURAS && toca('fotos')) {
    mkdirSync(CAPTURAS, { recursive: true });
    // De una en una y limpiando: cada una importa 400 libros en la misma cuenta.
    for (const v of [
        { n: 'escritorio-claro' }, { n: 'escritorio-oscuro', oscuro: true },
        { n: 'movil-claro', ancho: 390, alto: 844, movil: true },
        { n: 'movil-oscuro', ancho: 390, alto: 844, movil: true, oscuro: true },
    ]) {
        const { ctx: c, page: p } = await abrir(v);
        await elegirArchivo(p, csv('foto', 402, 401));
        const aviso = await dialogo(p, FALTAN);
        await p.waitForTimeout(700);
        await p.screenshot({ path: `${CAPTURAS}/faltan-${v.n}.png` });
        await aviso.pulsar('cancel');
        await libre(p);
        await p.evaluate(() => { window.__espera = 1500; });
        await c.setOffline(true);
        await elegirArchivo(p, csv('foto', 30));
        await dialogo(p, 'Está tardando más de lo normal');
        await p.waitForTimeout(700);
        await p.screenshot({ path: `${CAPTURAS}/conexion-${v.n}.png` });
        await c.close();
        await limpiar('foto');
    }
    console.log(`\n  Capturas en ${CAPTURAS}`);
}

await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
