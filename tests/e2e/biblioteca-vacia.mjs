// La biblioteca sin libros pregunta qué estás leyendo y añade con un toque.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/biblioteca-vacia.mjs
//
// NAVEGADOR=webkit para probarlo en Safari; CASO='parte del nombre' para uno solo. El buscador de libros va simulado.
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const motor = require('@playwright/test')[process.env.NAVEGADOR || 'chromium'];

// WebKit reparte 6 conexiones por servidor entre todas las páginas del proceso y
// el emulador gasta varias en cada una: con todos los casos a la vez se atasca.
// Ahí, mejor un proceso por CASO.
const TOPE = process.env.NAVEGADOR === 'webkit' ? 120000 : 20000;
const APP = process.env.RINCON_APP || 'http://localhost:5173';
const PROY = 'mi-rincon-de-lectura';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const DOCS = `http://127.0.0.1:8080/v1/projects/${PROY}/databases/(default)/documents`;
const COMO_DUENO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const marca = `${Date.now().toString(36)}${process.pid.toString(36)}`;

const fallos = [];
const comprobar = (ok, texto) => { console.log(`  ${ok ? '✓' : '✗'} ${texto}`); if (!ok) fallos.push(texto); };
const espera = (promesa) => promesa.then(() => true, () => false);
const json = async (url, opciones) => (await fetch(url, { headers: COMO_DUENO, ...opciones })).json();
const s = (stringValue) => ({ stringValue });
const poner = (ruta, fields) => json(`${DOCS}/${ruta}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
const libros = async (uid) => (await json(`${DOCS}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'books' }], where: { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: s(uid) } } } }) }))
    .filter((x) => x.document).map((x) => ({ ref: x.document.name.split('/documents/')[1],
        ...Object.fromEntries(Object.entries(x.document.fields).map(([k, v]) => [k, v.stringValue ?? Number(v.integerValue ?? NaN)])) }));
const cuando = async (fn) => {
    for (let i = 0; i < TOPE / 250; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); }
    return null;
};

/** Cuenta con el correo confirmado, su perfil y ningún libro. */
async function cuenta(nombre) {
    const email = `${nombre}${marca}@prueba.test`;
    const { localId: uid } = await json(`${AUTH}/accounts:signUp?key=x`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'prueba1234' }) });
    await json(`${AUTH}/projects/${PROY}/accounts:update`, { method: 'POST', body: JSON.stringify({ localId: uid, emailVerified: true }) });
    await poner(`users/${uid}`, { uid: s(uid), username: s(nombre), searchKey: s(nombre) });
    return { email, uid };
}
const ponerLibro = (id, uid, title) => poner(`books/${id}`, { userId: s(uid), title: s(title), author: s('Autora'), section: s('leyendo-ahora'),
    totalPages: { integerValue: 200 }, currentPage: { integerValue: 0 } });

const browser = await motor.launch();
async function contexto({ antes, caido } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true });
    ctx.setDefaultTimeout(TOPE);
    await ctx.addInitScript(() => { try {
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    } catch { /* página de error */ } });
    if (antes) await ctx.addInitScript(antes);
    await ctx.route(/googleapis\.com\/books|buscar-libros|buscarLibros/, (r) => (caido ? r.fulfill({ status: 500, body: '' }) : r.fulfill({ json: { items: [
        { volumeInfo: { title: 'Las <b>hijas</b> del frío', authors: ['Ana Ruiz'], pageCount: 320, categories: ['Fiction / Fantasy'], infoLink: `https://x.es/${'a'.repeat(600)}` } },
        { volumeInfo: { title: 'L'.repeat(400), authors: ['B'.repeat(300)] } }] } })));
    await ctx.route(/openlibrary\.org/, (r) => r.fulfill({ json: { docs: [] } }));
    return ctx;
}
async function entrar(ctx, email) {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { if (!/access control checks/.test(e.message)) fallos.push(`pageerror: ${e.message}`); });
    await page.goto(`${APP}/login.html`);
    await page.waitForLoadState('networkidle');
    await page.fill('#email', email);
    await page.fill('#password', 'prueba1234');
    await page.click('#login-form button[type=submit]');
    await page.waitForURL(/biblioteca/, { waitUntil: 'commit' }).catch(() => {});
    return page;
}
const bloque = (page) => page.locator('#biblioteca-vacia');
const sale = (page) => espera(bloque(page).waitFor({ state: 'visible' }));
const buscar = async (page, texto = 'las hijas') => { await page.fill('#vacia-buscar', texto); await page.locator('.vacia-resultado').first().waitFor(); };
const dialogo = (page) => page.locator('dialog.app-dialog[open]');
/** Apunta si el bloque llega a enseñarse, aunque sea un instante. */
const vigilar = () => document.addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('biblioteca-vacia');
    if (b) new MutationObserver(() => { if (!b.hidden) window.seVio = true; }).observe(b, { attributes: true });
});

const FIRESTORE = /127\.0\.0\.1:8080/;
/** Otra visita con Firestore inalcanzable: a los 10 s tira de la copia del navegador. */
async function volverSinRed(ctx) {
    await ctx.route(FIRESTORE, (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(`${APP}/biblioteca.html`);
    await page.waitForTimeout(12000);
    return page;
}
const conRed = (ctx) => ctx.unroute(FIRESTORE);

const casos = {
    'Leyendo ahora, con la página': async () => {
        const { email, uid } = await cuenta('lee');
        const page = await entrar(await contexto(), email);
        comprobar(await sale(page), 'sale la pregunta');
        comprobar(await page.locator('#vacia-titulo').textContent() === '¿Qué estás leyendo?', '«¿Qué estás leyendo?»');
        comprobar(!(await page.isVisible('#leyendo-ahora')) && !(await page.isVisible('#libros-abandonados')), 'sin las secciones vacías');
        comprobar(!(await page.isVisible('#search-bar')) && !(await page.isVisible('#streak-counter')), 'ni el buscador de arriba ni la racha a 0');
        comprobar(await page.locator('.aviso-encuesta').count() === 0, 'ni la encuesta');
        await buscar(page);
        comprobar(await page.locator('.vacia-resultado').count() === 2 && await page.locator('.vacia-resultados b').count() === 0, 'los resultados, como texto');
        // Doble toque: el segundo no puede añadir otro.
        await page.locator('.vacia-resultado').first().evaluate((b) => { b.click(); b.click(); });
        comprobar(await espera(dialogo(page).waitFor()), 'un toque lo añade y pregunta la página');
        const campo = page.locator('.app-dialog-input');
        comprobar(await campo.evaluate((c) => c === document.activeElement && c.inputMode === 'numeric'), 'con el teclado de números');
        await campo.fill('321');
        await page.getByRole('button', { name: 'Guardar', exact: true }).click();
        comprobar((await page.textContent('.app-dialog-error')).includes('320'), 'más páginas de las que tiene: lo dice y no cierra');
        await campo.fill('120');
        await campo.press('Enter');
        const [libro] = await cuando(async () => { const l = await libros(uid); return l[0]?.currentPage === 120 && l; }) || [];
        comprobar(libro?.section === 'leyendo-ahora' && libro.totalPages === 320 && libro.genre === 'Fantasía', 'guardado en Leyendo ahora, por la 120');
        comprobar(libro?.googleLink === '', 'sin el enlace que no cabía');
        comprobar((await libros(uid)).length === 1, 'una sola vez');
        comprobar(await espera(page.locator('.book', { hasText: 'hijas' }).waitFor()) && !(await page.isVisible('#biblioteca-vacia')), 'se ve en su sección y la pregunta se va');
        comprobar(await page.locator('.seccion-vacia').count() === 4, 'las otras cuatro dicen para qué sirven');
        const perfil = (await json(`${DOCS}/users/${uid}`)).fields;
        comprobar(!perfil.paginasLeidasHoy && !perfil.rachaActual, 'no cuenta como 120 páginas leídas hoy');
        comprobar(await cuando(async () => (await json(`${DOCS}/users/${uid}`)).fields.totalPaginasLeidas?.integerValue === '120'), 'sí en el total');
        comprobar(await page.locator('.aviso-encuesta').count() === 0, 'la encuesta, otro día');

        await fetch(`${DOCS}/${libro.ref}`, { method: 'DELETE', headers: COMO_DUENO });
        comprobar(await sale(page), 'al quedarse sin libros, vuelve la pregunta');
    },
    'Sin decir la página': async () => {
        const { email, uid } = await cuenta('calla');
        const page = await entrar(await contexto(), email);
        await sale(page);
        await buscar(page);
        await page.locator('.vacia-resultado').nth(1).click();
        await page.getByRole('button', { name: 'Ahora no' }).click();
        const l = await cuando(async () => { const x = await libros(uid); return x.length && x; });
        comprobar(l?.length === 1 && l[0].currentPage === 0 && l[0].title.length === 300 && l[0].author.length === 200, 'se añade igual, con el título y el autor recortados');
    },
    'No estoy leyendo nada': async () => {
        const { email, uid } = await cuenta('luego');
        const ctx = await contexto();
        let page = await entrar(ctx, email);
        await sale(page);
        // Vuelve otro día: la copia del navegador ya dice «vacía».
        await page.waitForTimeout(1500);
        await page.close();
        page = await volverSinRed(ctx);
        comprobar(!(await page.isVisible('#biblioteca-vacia')), 'al volver sin red: no lo da por hecho');
        await conRed(ctx);
        comprobar(await sale(page), 'y con red, la pregunta sigue ahí');
        await page.reload();
        await sale(page);
        await page.getByRole('button', { name: 'No estoy leyendo nada ahora' }).click();
        await buscar(page);
        await page.locator('.vacia-resultado').first().click();
        const l = await cuando(async () => { const x = await libros(uid); return x.length && x; });
        comprobar(l?.[0].section === 'proximas-lecturas', 'guarda en Próximas Lecturas');
        comprobar(await dialogo(page).count() === 0, 'y no pregunta la página');
    },
    'El buscador no va': async () => {
        const { email } = await cuenta('caido');
        const page = await entrar(await contexto({ caido: true }), email);
        await sale(page);
        await page.fill('#vacia-buscar', 'Nada de esto');
        comprobar(await espera(page.locator('.vacia-estado', { hasText: 'saturado' }).waitFor()), 'lo dice');
        await page.getByRole('button', { name: 'escribirlo a mano' }).click();
        comprobar(await page.inputValue('#title') === 'Nada de esto' && await page.isVisible('#author'), 'y abre el formulario con el título puesto');
    },
    'Con libros no se ve ni un instante': async () => {
        const ana = await contexto({ antes: vigilar });
        const page = await entrar(ana, 'ana@prueba.test');
        await page.locator('.book').first().waitFor();
        await page.reload();
        await page.locator('.book').first().waitFor();
        await page.waitForTimeout(1500);
        comprobar(!(await page.evaluate(() => window.seVio)), 'Ana, al entrar y al recargar');
        comprobar(await page.isVisible('#search-bar') && await page.isVisible('#streak-counter'), 'Ana, con su buscador y su racha');

        const { email, uid } = await cuenta('vieja');
        const ctx = await contexto({ antes: vigilar });
        let p = await entrar(ctx, email);
        await sale(p);
        await p.waitForTimeout(1500);
        await p.close();
        await ponerLibro(`v${marca}`, uid, 'Desde el móvil');
        p = await volverSinRed(ctx);
        await conRed(ctx);
        comprobar(await espera(p.locator('.book', { hasText: 'Desde el móvil' }).waitFor()) && !(await p.evaluate(() => window.seVio)),
            'libro añadido en otro dispositivo: la copia vieja no engaña');
    },
    'La biblioteca de una amiga sin libros': async () => {
        const [yo, ella] = [await cuenta('yo'), await cuenta('ella')];
        await ponerLibro(`y${marca}`, yo.uid, 'El mío');
        for (const [a, b, n] of [[yo, ella, 'ella'], [ella, yo, 'yo']]) await poner(`users/${a.uid}/friends/${b.uid}`, { friendUid: s(b.uid), friendUsername: s(n), since: { timestampValue: new Date().toISOString() } });
        const page = await entrar(await contexto(), yo.email);
        await page.locator('.book').first().waitFor();
        await page.click('#toggle-friends-btn');
        await page.locator('#friends-sidebar .btn-view').click();
        comprobar(await espera(page.locator('#vacia-titulo', { hasText: '@ella todavía no tiene libros' }).waitFor()), 'lo dice con su nombre');
        comprobar(!(await page.isVisible('#vacia-buscar')), 'y no ofrece añadir nada');
    },
};

try {
    // Cada caso tiene sus cuentas: a la vez. El nombre va en cada línea.
    await Promise.all(Object.entries(casos).filter(([n]) => n.includes(process.env.CASO || '')).map(async ([nombre, caso]) => {
        try { await caso(); } catch (e) { comprobar(false, `${nombre}: ${e.message.split('\n').slice(0, 5).join(' | ')}`); }
    }));
} finally {
    await browser.close();
}
console.log(`\n  ${fallos.length === 0 ? 'TODO OK' : `${fallos.length} FALLOS:\n    ${fallos.join('\n    ')}`}\n`);
process.exit(fallos.length === 0 ? 0 : 1);
