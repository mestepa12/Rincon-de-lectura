// La página de la ficha no retrocede por estar desfasada.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/pagina-desfasada.mjs [carpeta-de-capturas]
//
// El "otro dispositivo" es una escritura por REST en el emulador: para la
// ficha abierta es lo mismo, le llega como un snapshot.
//
// Caso que lo originó: ficha abierta en el ordenador en la 80, en el móvil se
// guarda la 120, en el ordenador se cambia una nota y se pulsa Guardar → se
// escribía el 80 del campo y la página retrocedía en todas partes.
//
// Con carpeta de capturas, saca el diálogo de confirmación en claro y oscuro,
// móvil y escritorio. El tema de Navidad entra solo del 1 de diciembre al 6
// de enero: fuera de esas fechas las capturas salen sin él (se avisa).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const APP = process.env.RINCON_APP || 'http://localhost:5173';
const CUENTA = { email: 'ana@prueba.test', password: 'prueba1234' };
const PROYECTO = 'mi-rincon-de-lectura';
const FIRESTORE = 'http://127.0.0.1:8080';
const COMO_DUENO = { Authorization: 'Bearer owner' };
const DOCS = `${FIRESTORE}/v1/projects/${PROYECTO}/databases/(default)/documents`;
const CAPTURAS = process.argv[2] || null;

const fallos = [];
const comprobar = (ok, texto) => {
    console.log(`  ${ok ? '✓' : '✗'} ${texto}`);
    if (!ok) fallos.push(texto);
};

/** Escribe currentPage como lo haría otro dispositivo. */
const paginaDesdeOtroDispositivo = async (bookId, pagina) => {
    const r = await fetch(`${DOCS}/books/${bookId}?updateMask.fieldPaths=currentPage`, {
        method: 'PATCH',
        headers: { ...COMO_DUENO, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { currentPage: { integerValue: String(pagina) } } }),
    });
    if (!r.ok) throw new Error(`PATCH ${r.status}: ${await r.text()}`);
};

/** @return {Promise<{pagina: number, notas: string}>} Lo que hay en Firestore. */
const libroEnFirestore = async (bookId) => {
    const r = await fetch(`${DOCS}/books/${bookId}`, { headers: COMO_DUENO });
    const { fields = {} } = await r.json();
    return {
        pagina: Number(fields.currentPage?.integerValue ?? fields.currentPage?.doubleValue ?? 0),
        notas: fields.notes?.stringValue ?? '',
    };
};

/** Espera a que una condición de la página se cumpla, o devuelve false. */
const esperar = async (page, fn, arg, ms = 8000) => {
    try { await page.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; }
};

const campo = (page) => page.inputValue('#current-page');

const browser = await chromium.launch();

/**
 * Abre una "pestaña de dispositivo" ya dentro de la cuenta.
 * @param {object} opciones Viewport, tema y si es móvil.
 * @return {Promise<{ctx: object, page: object}>}
 */
const abrirDispositivo = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false } = {}) => {
    const ctx = await browser.newContext({
        viewport: { width: ancho, height: alto },
        isMobile: movil, hasTouch: movil, deviceScaleFactor: movil ? 2 : 1,
        colorScheme: oscuro ? 'dark' : 'light',
    });
    await ctx.addInitScript((t) => {
        localStorage.setItem('theme', t);
        // Sin el banner de cookies tapando la captura.
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    }, oscuro ? 'dark' : 'light');
    const page = await ctx.newPage();
    page.on('pageerror', (e) => fallos.push(`pageerror: ${e.message}`));
    await page.goto(`${APP}/login.html`);
    await page.fill('#email', CUENTA.email);
    await page.fill('#password', CUENTA.password);
    await page.click('#login-form button[type=submit]');
    await page.waitForURL(/biblioteca/, { timeout: 20000 });
    await page.waitForSelector('.book', { timeout: 20000 });
    return { ctx, page };
};

const abrirFicha = async (page, bookId) => {
    await page.evaluate((id) => document.querySelector(`.book[data-id="${id}"]`).click(), bookId);
    await page.waitForSelector('#book-detail-modal[open]', { timeout: 10000 });
};

const dialogo = (page) => page.evaluate(() => {
    const d = [...document.querySelectorAll('dialog.app-dialog[open]')].pop();
    if (!d) return null;
    return {
        titulo: d.querySelector('.app-dialog-title')?.textContent || '',
        texto: d.querySelector('.app-dialog-text')?.textContent || d.textContent || '',
        confirmar: d.querySelector('.app-dialog-confirm')?.textContent || '',
        cancelar: d.querySelector('.app-dialog-cancel')?.textContent || '',
    };
});

// ---------------------------------------------------------------------------
const { ctx, page } = await abrirDispositivo();
const libro = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.book')].find((b) => /Dune/i.test(b.textContent || ''));
    return el ? el.dataset.id : null;
});
if (!libro) { console.log('  ✗ falta "Dune" en Leyendo ahora (npm run emu:semilla)'); process.exit(1); }

const navidad = await page.evaluate(() => [...document.body.classList].some((c) => /navidad/.test(c)));
console.log(`\n(tema de Navidad ${navidad ? 'activo' : 'NO activo: las capturas saldrán sin él'})`);

// 1 ---------------------------------------------------------------------------
console.log('\n▶ Campo intacto: llega un snapshot y se refresca\n');
await paginaDesdeOtroDispositivo(libro, 80);
await page.waitForTimeout(800);
await abrirFicha(page, libro);
comprobar(await campo(page) === '80', `el campo abre en la 80 (marca ${await campo(page)})`);
await paginaDesdeOtroDispositivo(libro, 120);
comprobar(await esperar(page, () => document.getElementById('current-page').value === '120'),
    `el campo pasa solo a la 120 (marca ${await campo(page)})`);

// 2 ---------------------------------------------------------------------------
console.log('\n▶ El caso de producción: cambiar una nota con el campo intacto no baja la página\n');
const nota = `nota ${Date.now()}`;
await page.evaluate((t) => { document.getElementById('detail-notes').value = t; }, nota); // va en una sección plegada
await page.click('#save-details-btn');
await page.waitForTimeout(1500);
comprobar(await dialogo(page) === null, 'no sale ningún diálogo');
let fs = await libroEnFirestore(libro);
comprobar(fs.pagina === 120, `Firestore sigue en la 120 (tiene ${fs.pagina})`);
comprobar(fs.notas === nota, 'y la nota se ha guardado');

// 3 ---------------------------------------------------------------------------
console.log('\n▶ Campo tocado: el snapshot no lo pisa y al guardar se pregunta\n');
await abrirFicha(page, libro);
await page.fill('#current-page', '110');
await paginaDesdeOtroDispositivo(libro, 150);
await page.waitForTimeout(1500);
comprobar(await campo(page) === '110', `el campo conserva lo que escribió (marca ${await campo(page)})`);
await page.click('#save-details-btn');
comprobar(await esperar(page, () => !!document.querySelector('dialog.app-dialog[open]')), 'sale el diálogo');
let d = await dialogo(page);
comprobar(/110/.test(d?.titulo || ''), `el título dice la página nueva ("${d?.titulo}")`);
comprobar(/150/.test(d?.texto || '') && /otro dispositivo/.test(d?.texto || ''),
    'el texto da la guardada y dice que viene de otro dispositivo');
comprobar(d?.cancelar === 'Mantener la 150', `cancelar = "${d?.cancelar}"`);
await page.click('dialog.app-dialog[open] .app-dialog-cancel');
await page.waitForTimeout(1500);
fs = await libroEnFirestore(libro);
comprobar(fs.pagina === 150, `al mantener, Firestore sigue en la 150 (tiene ${fs.pagina})`);

// 4 ---------------------------------------------------------------------------
console.log('\n▶ Corrección a propósito: confirma y baja\n');
await abrirFicha(page, libro);
comprobar(await campo(page) === '150', `la ficha abre en la 150 (marca ${await campo(page)})`);
await page.fill('#current-page', '140');
await page.click('#save-details-btn');
comprobar(await esperar(page, () => !!document.querySelector('dialog.app-dialog[open]')), 'sale el diálogo');
d = await dialogo(page);
comprobar(!/otro dispositivo/.test(d?.texto || ''), 'sin hablar de otro dispositivo (no lo hubo)');
await page.click('dialog.app-dialog[open] .app-dialog-confirm');
await page.waitForTimeout(1500);
fs = await libroEnFirestore(libro);
comprobar(fs.pagina === 140, `Firestore baja a la 140 (tiene ${fs.pagina})`);

// 5 ---------------------------------------------------------------------------
console.log('\n▶ Formulario de terminar sesión: propone la página fresca\n');
await page.evaluate((id) => localStorage.setItem('rincon_session_v1',
    JSON.stringify({ bookId: id, startAt: Date.now() - 20 * 60000, startPage: 140 })), libro);
await page.reload();
await page.waitForSelector('.book', { timeout: 20000 });
await abrirFicha(page, libro);
await paginaDesdeOtroDispositivo(libro, 170);
await esperar(page, () => document.getElementById('current-page').value === '170');
await page.click('#session-toggle-btn');
await page.waitForTimeout(500);
const fin = await page.inputValue('#session-end-page');
comprobar(fin === '170', `propone la 170 (propone ${fin})`);
await page.evaluate(() => localStorage.removeItem('rincon_session_v1'));
await ctx.close();

// Capturas --------------------------------------------------------------------
if (CAPTURAS) {
    mkdirSync(CAPTURAS, { recursive: true });
    console.log(`\n▶ Capturas en ${CAPTURAS}\n`);
    const variantes = [
        { nombre: 'escritorio-claro', ancho: 1280, alto: 800 },
        { nombre: 'escritorio-oscuro', ancho: 1280, alto: 800, oscuro: true },
        { nombre: 'movil-claro', ancho: 390, alto: 844, movil: true },
        { nombre: 'movil-oscuro', ancho: 390, alto: 844, movil: true, oscuro: true },
    ];
    for (const v of variantes) {
        await paginaDesdeOtroDispositivo(libro, 245);
        const { ctx: c, page: p } = await abrirDispositivo(v);
        await abrirFicha(p, libro);
        await p.fill('#current-page', '120');
        await paginaDesdeOtroDispositivo(libro, 260);
        await p.waitForTimeout(1200);
        await p.click('#save-details-btn');
        await p.waitForSelector('dialog.app-dialog[open]', { timeout: 10000 });
        await p.waitForTimeout(500); // animación de entrada
        const tema = await p.evaluate(() => document.body.className);
        await p.screenshot({ path: `${CAPTURAS}/${v.nombre}.png` });
        console.log(`  · ${v.nombre}.png (body: ${tema})`);
        await p.click('dialog.app-dialog[open] .app-dialog-cancel');
        await p.waitForTimeout(800);
        await c.close();
    }
    await paginaDesdeOtroDispositivo(libro, 245);
}

await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
