// «Añadir a mi Biblioteca» sin haber elegido un libro: tiene que decir qué falta.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/anadir-sin-datos.mjs
//
// NAVEGADOR=webkit para probarlo en Safari.
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const motor = require('@playwright/test')[process.env.NAVEGADOR || 'chromium'];

const APP = process.env.RINCON_APP || 'http://localhost:5173';
const DOCS = 'http://127.0.0.1:8080/v1/projects/mi-rincon-de-lectura/databases/(default)/documents';
const COMO_DUENO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const TITULO = `Sin datos ${Date.now()}${process.pid}`;

const fallos = [];
const comprobar = (ok, texto) => {
    console.log(`  ${ok ? '✓' : '✗'} ${texto}`);
    if (!ok) fallos.push(texto);
};
const guardados = async () => (await (await fetch(`${DOCS}:runQuery`, {
    method: 'POST',
    headers: COMO_DUENO,
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'books' }],
        where: { fieldFilter: { field: { fieldPath: 'title' }, op: 'EQUAL', value: { stringValue: TITULO } } } } }),
})).json()).filter((x) => x.document).map((x) => x.document);

const browser = await motor.launch();
try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    ctx.setDefaultTimeout(15000);
    await ctx.addInitScript(() => localStorage.setItem('rincon_consentimiento',
        JSON.stringify({ v: 1, analitica: false, fecha: Date.now() })));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => fallos.push(`pageerror: ${e.message}`));
    await page.goto(`${APP}/login.html`);
    await page.fill('#email', 'ana@prueba.test');
    await page.fill('#password', 'prueba1234');
    await page.click('#login-form button[type=submit]');
    // El login encadena dos navegaciones: la primera puede quedar abortada.
    await page.waitForURL(/biblioteca/, { waitUntil: 'commit' }).catch(() => {});
    await page.waitForSelector('.book');

    const enviar = () => page.click('#add-book-form button[type=submit]');
    const abierto = () => page.evaluate(() => document.getElementById('manual-data-details').open);
    const conFoco = (id) => page.waitForFunction((x) => document.activeElement?.id === x, id, { timeout: 3000 })
        .then(() => true, () => false);
    const avisos = page.locator('.notify-toast', { hasText: 'Falta el libro' });

    await page.click('#add-book-btn');
    comprobar(!(await abierto()), 'los datos manuales nacen cerrados');
    await enviar();
    await avisos.first().waitFor({ timeout: 4000 }).catch(() => {});
    comprobar(await avisos.count() === 1, 'avisa de que falta el libro, una vez');
    comprobar(await abierto(), 'abre los datos manuales');
    comprobar(await conFoco('title'), 'y lleva al título');
    const caja = await page.locator('#title').boundingBox();
    comprobar(Boolean(caja) && caja.y >= 0 && caja.y + caja.height <= 844, 'que queda a la vista');
    comprobar(await page.evaluate(() => document.getElementById('add-book-modal').open), 'sin cerrar el formulario');

    // Con el título y el autor puestos y los datos cerrados a mano, faltan las páginas.
    await page.fill('#title', TITULO);
    await page.fill('#author', 'Alguien');
    await page.click('#manual-data-details summary');
    await enviar();
    comprobar(await abierto() && await conFoco('total-pages'), 'si solo faltan las páginas, lleva a las páginas');
    comprobar((await guardados()).length === 0, 'no se ha guardado nada a medias');

    await page.fill('#total-pages', '120');
    await enviar();
    await page.waitForFunction(() => !document.getElementById('add-book-modal').open).catch(() => {});
    const docs = await guardados();
    comprobar(docs.length === 1, 'con todo puesto, se añade');
    comprobar(await page.locator('dialog.app-dialog[open]', { hasText: '¿Por qué página vas?' }).waitFor().then(() => true, () => false), 'y pregunta por qué página va');
    for (const d of docs) await fetch(`http://127.0.0.1:8080/v1/${d.name}`, { method: 'DELETE', headers: COMO_DUENO });
} catch (e) {
    comprobar(false, e.message.split('\n').slice(0, 3).join(' '));
} finally {
    await browser.close();
}
console.log(fallos.length ? `\n✗ ${fallos.length} fallo(s)\n` : '\n✓ Todo bien\n');
process.exit(fallos.length ? 1 : 0);
