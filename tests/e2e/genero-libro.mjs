// El género se puede elegir siempre: al añadir, en la ficha y en el lápiz.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/genero-libro.mjs [carpeta-de-capturas]
//
// Casos que lo originaron: el buscador rellenaba el género en inglés y la
// lista de sugerencias salía vacía; el lápiz no tenía género; guardar la
// ficha de un libro sin portada escribía la dirección de la página como
// portada; y los fallos al guardar no se veían.
//
// Con carpeta de capturas saca los tres sitios en claro y oscuro, móvil y
// escritorio. La lista desplegada la pinta el sistema y no sale en ellas.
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
const valor = (campos, k) => campos?.[k]?.stringValue;
const campos = async (id) => (await pedir(`/books/${id}`)).fields;
const porTitulo = async (titulo) => (await pedir(':runQuery', { method: 'POST', body: JSON.stringify({
    structuredQuery: { from: [{ collectionId: 'books' }], where: { fieldFilter: {
        field: { fieldPath: 'title' }, op: 'EQUAL', value: { stringValue: titulo } } } },
}) })).filter((x) => x.document).map((x) => x.document);

const usuaria = valor((await pedir('/books/seed-anaprueba-0')).fields, 'userId');
if (!usuaria) { console.log('  ✗ faltan los datos de prueba (npm run emu:semilla)'); process.exit(1); }
const creados = [];
/** Crea un libro de Ana directamente en el emulador. */
const crearLibro = async (sufijo, extra = {}) => {
    const id = `${MARCA}-${sufijo}`;
    await pedir(`/books/${id}`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({
        userId: usuaria, title: `Libro ${id}`, author: 'Autora', cover: '', section: 'libros-terminados',
        totalPages: 200, currentPage: 200, notes: '', genre: 'Fantasía', ...extra }) }) });
    creados.push(id);
    return id;
};

const browser = await chromium.launch();
let categoria = 'Fiction'; // lo que devuelve el Google Books simulado
let tituloGoogle = '';
const abrir = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false, logrosColgados = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil,
        deviceScaleFactor: movil ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light', serviceWorkers: 'block' });
    ctx.setDefaultTimeout(10000);
    await ctx.addInitScript((t) => {
        localStorage.setItem('theme', t);
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    }, oscuro ? 'dark' : 'light');
    await ctx.route(/openlibrary\.org\/search/, (r) => r.fulfill({ json: { docs: [] } }));
    await ctx.route(/googleapis\.com\/books/, (r) => r.fulfill({ json: { items: [{ volumeInfo: {
        title: tituloGoogle, authors: ['Autora'], pageCount: 200, categories: [categoria] } }] } }));
    if (logrosColgados) {
        await ctx.route(/\/script\.js/, async (r) => {
            const original = await r.fetch();
            const texto = await original.text();
            const inicio = 'const evaluarLogros = async () => {';
            if (!texto.includes(inicio)) throw new Error('no se encuentra evaluarLogros');
            await r.fulfill({ response: original, body: texto.replace(inicio, `${inicio} await new Promise(() => {});`) });
        });
    }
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
const seCierra = async (page, dialogo, ms = 6000) => {
    try { await page.waitForFunction((d) => !document.getElementById(d).open, dialogo, { timeout: ms }); return true; } catch { return false; }
};
const guardarFicha = async (page) => { await page.click('#save-details-btn'); return seCierra(page, 'book-detail-modal'); };
const elegido = (page, id) => page.inputValue(`#${id}`);
const hayAviso = async (page, texto) => {
    try { await page.getByText(texto).first().waitFor({ timeout: 6000 }); return true; } catch { return false; }
};
const abrirAnadir = async (page) => { await page.evaluate(() => document.getElementById('add-book-modal').showModal()); };
const buscarYElegir = async (page, titulo, cat) => {
    tituloGoogle = titulo; categoria = cat;
    await page.fill('#book-search', titulo);
    await page.locator('.result-item', { hasText: titulo }).first().click();
};

const { ctx, page } = await abrir();

console.log('\n▶ Añadir\n');
await abrirAnadir(page);
comprobar(await page.locator('#book-genre').isVisible(), 'el género se ve sin abrir «datos manualmente»');
comprobar(await page.locator('#book-genre option').count() === 56, '54 géneros, Sin género y Otro…');
await buscarYElegir(page, `${MARCA} fiction`, 'Fiction');
comprobar(await elegido(page, 'book-genre') === 'Ficción', `Google dice «Fiction» → ${await elegido(page, 'book-genre')}`);
comprobar(await page.locator('#book-genre option').count() === 56, 'y siguen estando todas las opciones');
await page.click('#add-book-form button[type=submit]');
comprobar(await seCierra(page, 'add-book-modal'), 'se añade');
await page.getByRole('button', { name: 'Ahora no' }).click(); // ¿por qué página vas?
let [doc] = await porTitulo(`${MARCA} fiction`);
comprobar(valor(doc?.fields, 'genre') === 'Ficción', 'guardado como Ficción');

await abrirAnadir(page);
comprobar(await elegido(page, 'book-genre') === 'Sin género', 'el siguiente libro empieza en Sin género');
await buscarYElegir(page, `${MARCA} raro`, 'Mothers and sons');
comprobar(await elegido(page, 'book-genre') === 'Mothers and sons', 'una categoría desconocida se conserva');
await page.selectOption('#book-genre', '__otro__');
comprobar(await page.locator('#book-genre-otro').isVisible(), '«Otro…» enseña el campo');
await page.click('#add-book-form button[type=submit]');
comprobar(await hayAviso(page, 'Escribe el género o elige'), 'sin escribirlo, avisa y no guarda');
comprobar((await porTitulo(`${MARCA} raro`)).length === 0, 'no se ha guardado nada');
await page.fill('#book-genre-otro', 'Romantasy');
await page.click('#add-book-form button[type=submit]');
await seCierra(page, 'add-book-modal');
await page.getByRole('button', { name: 'Ahora no' }).click();
[doc] = await porTitulo(`${MARCA} raro`);
comprobar(valor(doc?.fields, 'genre') === 'Romantasy', 'guarda el género escrito');
await abrirAnadir(page);
comprobar(!(await page.locator('#book-genre-otro').isVisible())
    && await page.locator('#book-genre option').count() === 56, 'el formulario se queda limpio');

await buscarYElegir(page, `${MARCA} falla`, 'Fiction');
await page.evaluate(() => { document.getElementById('cover').value = `https://x.es/${'a'.repeat(1001)}`; });
await page.click('#add-book-form button[type=submit]');
comprobar(await hayAviso(page, 'No se pudo añadir el libro'), 'si las reglas lo rechazan, avisa');
comprobar(await page.evaluate(() => document.getElementById('add-book-modal').open), 'y el formulario sigue abierto');
await page.evaluate(() => document.getElementById('add-book-modal').close());

console.log('\n▶ Ficha\n');
const ficha = await crearLibro('ficha', { genre: 'Juvenile Fiction' });
await abrirFicha(page, ficha);
comprobar(await elegido(page, 'detail-genre') === 'Juvenile Fiction', 'un género antiguo en inglés sale como está');
comprobar(await page.locator('#detail-genre option').count() === 57, 'junto a toda la lista');
comprobar(await guardarFicha(page), 'guardar sin tocar cierra la ficha');
let f = await campos(ficha);
comprobar(valor(f, 'genre') === 'Juvenile Fiction', 'y no cambia el género');
comprobar(valor(f, 'cover') === '', `ni escribe portada (tiene "${valor(f, 'cover')}")`);
await abrirFicha(page, ficha);
await page.selectOption('#detail-genre', 'Juvenil');
await guardarFicha(page);
comprobar(valor(await campos(ficha), 'genre') === 'Juvenil', 'se cambia a uno de la lista');
await abrirFicha(page, ficha);
await page.selectOption('#detail-genre', 'Sin género');
await guardarFicha(page);
comprobar(valor(await campos(ficha), 'genre') === 'Sin género', 'se puede quitar');

const ajeno = await crearLibro('ajeno');
await abrirFicha(page, ajeno);
await pedir(`/books/${ajeno}?updateMask.fieldPaths=genre`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({ genre: 'Humor' }) }) });
await page.waitForTimeout(800);
await guardarFicha(page);
comprobar(valor(await campos(ajeno), 'genre') === 'Humor', 'el cambio de otro dispositivo no se pisa');

await abrirFicha(page, ficha);
await page.evaluate(() => { document.getElementById('detail-notes').value = 'x'.repeat(5001); });
await page.click('#save-details-btn');
comprobar(await hayAviso(page, 'No se pudieron guardar los cambios. Revisa'), 'si falla al guardar, avisa');
comprobar(await page.evaluate(() => document.getElementById('book-detail-modal').open), 'y la ficha sigue abierta');
await page.evaluate(() => document.getElementById('book-detail-modal').close());

console.log('\n▶ Estadísticas\n');
const antiguo = await crearLibro('antiguo', { genre: 'Fiction' });
await page.waitForSelector(`.book[data-id="${antiguo}"]`, { state: 'attached' });
const guardados = (await pedir(':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'books' }],
    where: { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: usuaria } } } } }) }))
    .map((x) => valor(x.document?.fields, 'genre'));
const cuantos = guardados.filter((x) => x === 'Fiction' || x === 'Ficción').length;
comprobar(guardados.includes('Fiction') && guardados.includes('Ficción'), `hay de los dos (${cuantos} en total)`);
await page.evaluate(() => document.getElementById('stats-btn').click());
const grafica = () => page.waitForFunction(() => {
    const g = window.Chart?.getChart('genreChart');
    return g && Object.fromEntries(g.data.labels.map((l, i) => [l, g.data.datasets[0].data[i]]));
}).then((h) => h.jsonValue());
let g = await grafica();
comprobar(g['Ficción'] === cuantos && !('Fiction' in g), `la gráfica junta «Fiction» y «Ficción» (${JSON.stringify(g)})`);
const filtros = await page.locator('#stats-genre-filter option').allTextContents();
comprobar(filtros.filter((x) => /^fic/i.test(x)).join() === 'Ficción', 'el filtro ofrece solo Ficción');
await page.selectOption('#stats-genre-filter', 'Ficción');
await page.waitForFunction(() => window.Chart?.getChart('genreChart')?.data.labels.length === 1).catch(() => {});
g = await grafica();
comprobar(JSON.stringify(g) === JSON.stringify({ Ficción: cuantos }), `y al filtrar salen los dos (${JSON.stringify(g)})`);
await page.click('#share-stats-btn');
await page.waitForFunction(() => document.getElementById('esc-genre').textContent !== '').catch(() => {});
comprobar(await page.locator('#esc-total').textContent() === String(cuantos)
    && /Ficción$/.test(await page.locator('#esc-genre').textContent()), 'la imagen para compartir también');
comprobar(valor(await campos(antiguo), 'genre') === 'Fiction', 'el libro guardado no cambia');
await page.waitForTimeout(3000); // deja terminar la captura
await page.reload();
await page.waitForSelector('.book');

console.log('\n▶ Lápiz\n');
const lapiz = await crearLibro('lapiz');
await abrirFicha(page, lapiz);
await page.click('#edit-book-btn');
comprobar(await elegido(page, 'edit-genre') === 'Fantasía', 'enseña el género del libro');
await page.selectOption('#edit-genre', '__otro__');
await page.fill('#edit-genre-otro', 'distopia');
await page.click('#edit-book-form button[type=submit]');
comprobar(await seCierra(page, 'edit-book-modal'), 'guarda y se cierra');
comprobar(valor(await campos(lapiz), 'genre') === 'Distopía', '«distopia» se guarda como Distopía');
comprobar(await elegido(page, 'detail-genre') === 'Distopía', 'la ficha de debajo se entera');
await guardarFicha(page);
comprobar(valor(await campos(lapiz), 'genre') === 'Distopía', 'y guardar la ficha después no lo deshace');
await ctx.close();

console.log('\n▶ Los logros tardan o no responden\n');
const colgado = await abrir({ logrosColgados: true });
await abrirFicha(colgado.page, lapiz);
await colgado.page.selectOption('#detail-genre', 'Drama');
comprobar(await guardarFicha(colgado.page), 'la ficha se cierra igual');
comprobar(valor(await campos(lapiz), 'genre') === 'Drama', 'con el género guardado');
const fin = await crearLibro('fin', { section: 'leyendo-ahora', currentPage: 190 });
await abrirFicha(colgado.page, fin);
await colgado.page.fill('#current-page', '200');
await colgado.page.click('#save-details-btn');
await colgado.page.waitForSelector('#finish-book-modal[open]').catch(() => {});
comprobar(await colgado.page.locator('#finish-book-modal').isVisible(), 'y sigue ofreciendo pasarlo a Terminados');
await colgado.page.click('#finish-confirm-btn').catch(() => {});
await colgado.page.waitForTimeout(800);
comprobar(valor(await campos(fin), 'section') === 'libros-terminados', 'al aceptar, pasa a Terminados');
await colgado.ctx.close();

if (CAPTURAS) {
    mkdirSync(CAPTURAS, { recursive: true });
    const id = await crearLibro('captura', { title: 'La ciudad de cristal', author: 'Paul Auster' });
    await Promise.all([
        { n: 'escritorio-claro' }, { n: 'escritorio-oscuro', oscuro: true },
        { n: 'movil-claro', ancho: 390, alto: 844, movil: true },
        { n: 'movil-oscuro', ancho: 390, alto: 844, movil: true, oscuro: true },
    ].map(async (v) => {
        const { ctx: c, page: p } = await abrir(v);
        const foto = async (sitio, campo) => {
            await p.locator(campo).evaluate((el) => el.scrollIntoView({ block: 'center' }));
            await p.waitForTimeout(500);
            await p.screenshot({ path: `${CAPTURAS}/${sitio}-${v.n}.png` });
        };
        await abrirAnadir(p);
        await p.selectOption('#book-genre', 'Fantasía');
        await foto('anadir', '#book-genre');
        await p.selectOption('#book-genre', '__otro__');
        await p.fill('#book-genre-otro', 'Romantasy');
        await foto('anadir-otro', '#book-genre');
        await p.evaluate(() => document.getElementById('add-book-modal').close());
        await p.waitForTimeout(400);
        await abrirFicha(p, id);
        await foto('ficha', '#detail-genre');
        await p.click('#edit-book-btn');
        await foto('lapiz', '#edit-genre');
        await c.close();
    }));
    console.log(`\n  Capturas en ${CAPTURAS}`);
}

for (const id of creados) await pedir(`/books/${id}`, { method: 'DELETE' });
for (const t of ['fiction', 'raro', 'falla']) {
    for (const d of await porTitulo(`${MARCA} ${t}`)) await pedir(`/books/${d.name.split('/').pop()}`, { method: 'DELETE' });
}
await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
