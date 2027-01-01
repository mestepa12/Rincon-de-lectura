// Apuntar la página desde la tarjeta, sin abrir la ficha, y al añadir un libro.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/pagina-tarjeta.mjs
//
// NAVEGADOR=webkit para probarlo en Safari; CASO='parte del nombre' para uno solo.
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
const perfil = async (uid) => Object.fromEntries(Object.entries((await json(`${DOCS}/users/${uid}`)).fields)
    .map(([k, v]) => [k, v.stringValue ?? Number(v.integerValue ?? NaN)]));
const pagina = async (id) => Number((await json(`${DOCS}/books/${id}`)).fields.currentPage.integerValue);
const quedaEn = (id, n) => cuando(async () => await pagina(id) === n);
const tarjeta = (page, titulo) => page.locator('.book', { hasText: titulo });
const boton = (page, titulo) => tarjeta(page, titulo).locator('.book-pagina');
const campo = (page) => page.locator('dialog.app-dialog[open] .app-dialog-input');
const escribir = async (page, n) => { await campo(page).fill(String(n)); await campo(page).press('Enter'); };
/** Cuenta con un libro de 200 páginas y la app abierta. */
async function conLibro(nombre, mas = {}) {
    const { email, uid } = await cuenta(nombre);
    const id = `${nombre}${marca}`;
    await ponerLibro(id, uid, 'El de prueba');
    if (mas.pagina) await json(`${DOCS}/books/${id}?updateMask.fieldPaths=currentPage`, { method: 'PATCH', body: JSON.stringify({ fields: { currentPage: { integerValue: mas.pagina } } }) });
    const page = await entrar(await contexto(), email);
    await boton(page, 'El de prueba').waitFor();
    return { page, uid, id, email };
}

const preguntaHoy = (page) => page.locator('dialog.app-dialog[open]', { hasText: '¿Las has leído hoy?' });
const decirNo = (page) => page.getByRole('button', { name: 'No, me pongo al día' }).click();
/** Apunta la 150 en un libro a 0 y contesta que no es de hoy: no cuenta para el día. */
async function alDia(nombre, desde, responder) {
    const { page, uid, id } = await conLibro(nombre);
    if (desde === 'ficha') {
        await tarjeta(page, 'El de prueba').locator('h3').click();
        await page.fill('#current-page', '150');
        await page.click('#save-details-btn');
    } else {
        await boton(page, 'El de prueba').click();
        await escribir(page, 150);
    }
    await preguntaHoy(page).waitFor();
    comprobar(await pagina(id) === 150, `${nombre}: pregunta con la 150 ya guardada`);
    await responder(page);
    comprobar(await cuando(async () => (await perfil(uid)).totalPaginasLeidas === 150), `${nombre}: cuenta en el total`);
    await page.waitForTimeout(1200);
    const fin = await perfil(uid);
    comprobar(!fin.paginasLeidasHoy && !fin.paginasLeidasSemana && !fin.rachaActual, `${nombre}: ni hoy, ni semana, ni racha`);
    return { page, uid, id };
}

const casos = {
    'Desde la tarjeta': async () => {
        const { page, uid, id } = await conLibro('toca');
        comprobar(await boton(page, 'El de prueba').textContent() === '¿Por qué página vas?', 'sin página, la tarjeta pregunta');
        await boton(page, 'El de prueba').click();
        comprobar(await campo(page).inputValue() === '' && !(await page.evaluate(() => document.getElementById('book-detail-modal').open)), 'un toque abre la pregunta, no la ficha');
        await escribir(page, 60);
        await page.getByRole('button', { name: 'Sí, hoy' }).click();
        comprobar(await quedaEn(id, 60), 'queda en la 60');
        comprobar(await espera(page.locator('.book-pagina', { hasText: 'Página 60 de 200' }).waitFor()), 'y la tarjeta lo dice');
        const p = await cuando(async () => { const x = await perfil(uid); return x.totalPaginasLeidas === 60 && x.paginasLeidasHoy && x; });
        comprobar(p?.paginasLeidasHoy === 60 && p.rachaActual === 1, 'cuenta para hoy y para la racha');

        await boton(page, 'El de prueba').click();
        comprobar(await campo(page).evaluate((c) => c.value === '60' && c.selectionStart === 0 && c.selectionEnd === 2), 'la siguiente vez sale la 60, seleccionada');
        await escribir(page, 75);
        await quedaEn(id, 75);
        comprobar(await cuando(async () => (await perfil(uid)).paginasLeidasHoy === 75), 'hoy suma 75, no 135');

        await page.locator('.book-pagina').click();
        await page.getByRole('button', { name: 'Ahora no' }).click();
        await page.waitForTimeout(600);
        comprobar(await pagina(id) === 75, '«Ahora no» no toca nada');
        await tarjeta(page, 'El de prueba').locator('h3').click();
        comprobar(await espera(page.waitForSelector('#book-detail-modal[open]')), 'tocar el título sigue abriendo la ficha');
        await page.fill('#current-page', '90');
        await page.click('#save-details-btn');
        comprobar(await quedaEn(id, 90) && await cuando(async () => { const x = await perfil(uid); return x.paginasLeidasHoy === 90 && x.totalPaginasLeidas === 90; }), 'y guardar desde la ficha sigue igual');
    },
    'Al día desde la tarjeta': async () => {
        const { page, uid } = await alDia('alt', 'tarjeta', decirNo);
        await boton(page, 'El de prueba').click();
        await escribir(page, 180);
        comprobar(await cuando(async () => (await perfil(uid)).paginasLeidasHoy === 30) && await preguntaHoy(page).count() === 0, 'la siguiente vez no pregunta y cuenta las 30');
    },
    'Al día desde la ficha': async () => {
        const { page } = await alDia('alf', 'ficha', decirNo);
        comprobar(await espera(page.waitForSelector('#book-detail-modal', { state: 'hidden' })), 'la ficha se cierra al contestar');
    },
    'Al día, cerrando sin contestar': async () => { await alDia('alc', 'tarjeta', (page) => page.keyboard.press('Escape')); },
    'Hasta 50 no pregunta': async () => {
        const { page, uid } = await conLibro('poco');
        await boton(page, 'El de prueba').click();
        await escribir(page, 50);
        comprobar(await cuando(async () => (await perfil(uid)).paginasLeidasHoy === 50), 'las 50 cuentan para hoy');
        comprobar(await page.locator('dialog.app-dialog[open]').count() === 0, 'sin preguntar');
    },
    'Bajar de página': async () => {
        const { page, uid, id } = await conLibro('baja', { pagina: 120 });
        await boton(page, 'El de prueba').click();
        await escribir(page, 12);
        const d = page.locator('dialog.app-dialog[open]', { hasText: '¿Bajar a la página 12?' });
        comprobar(await espera(d.waitFor()), 'pregunta antes');
        await d.getByRole('button', { name: 'Mantener la 120' }).click();
        await page.waitForTimeout(600);
        comprobar(await pagina(id) === 120, 'mantener la deja');
        await boton(page, 'El de prueba').click();
        await escribir(page, 100);
        await page.getByRole('button', { name: 'Bajar a la 100' }).click();
        comprobar(await quedaEn(id, 100), 'bajar, baja');
        await page.waitForTimeout(800);
        comprobar(!(await perfil(uid)).rachaActual, 'sin contar racha');
    },
    'Cambió en otro dispositivo mientras escribía': async () => {
        const { page, id } = await conLibro('otro', { pagina: 50 });
        await boton(page, 'El de prueba').click();
        await json(`${DOCS}/books/${id}?updateMask.fieldPaths=currentPage`, { method: 'PATCH', body: JSON.stringify({ fields: { currentPage: { integerValue: 150 } } }) });
        await page.locator('.book-pagina', { hasText: 'Página 150' }).waitFor({ state: 'attached' });
        await escribir(page, 60);
        comprobar(await espera(page.locator('dialog.app-dialog[open]', { hasText: 'otro dispositivo' }).waitFor()), 'lo avisa en vez de pisarlo');
    },
    'Última página': async () => {
        const { page, id } = await conLibro('fin', { pagina: 190 });
        await boton(page, 'El de prueba').click();
        await escribir(page, 200);
        comprobar(await espera(page.waitForSelector('#finish-book-modal[open]')), 'ofrece pasarlo a Terminados');
        await page.click('#finish-confirm-btn');
        comprobar(await cuando(async () => (await json(`${DOCS}/books/${id}`)).fields.section.stringValue === 'libros-terminados'), 'y lo pasa');
    },
    'Con el buscador puesto': async () => {
        const { page, uid, id } = await conLibro('filtra');
        await ponerLibro(`z${id}`, uid, 'Otro distinto');
        await tarjeta(page, 'Otro distinto').waitFor();
        await page.fill('#search-bar', 'el de prueba');
        await boton(page, 'El de prueba').click();
        await escribir(page, 20);
        await quedaEn(id, 20);
        await page.locator('.book-pagina', { hasText: 'Página 20' }).waitFor();
        comprobar(!(await tarjeta(page, 'Otro distinto').isVisible()), 'el filtro no se pierde');
    },
    'Al añadir un libro': async () => {
        const { page, uid } = await conLibro('suma');
        const anadir = async (titulo, seccion) => {
            await page.click('#add-book-btn');
            await page.evaluate(() => { document.getElementById('manual-data-details').open = true; });
            await page.fill('#title', titulo); await page.fill('#author', 'A'); await page.fill('#total-pages', '300');
            await page.selectOption('#section', seccion);
            await page.click('#add-book-form button[type=submit]');
            await page.waitForSelector('#add-book-modal', { state: 'hidden' });
        };
        await anadir('Empezado ya', 'leyendo-ahora');
        await escribir(page, 140);
        comprobar(await cuando(async () => (await libros(uid)).find((l) => l.title === 'Empezado ya')?.currentPage === 140), 'pregunta y guarda la 140');
        await page.waitForTimeout(600);
        comprobar(!(await perfil(uid)).paginasLeidasHoy, 'que no son páginas de hoy');
        await anadir('Para luego', 'proximas-lecturas');
        await page.waitForTimeout(800);
        comprobar(await campo(page).count() === 0, 'en Próximas Lecturas no pregunta');
    },
    'La biblioteca de una amiga': async () => {
        const { page, uid } = await conLibro('mira');
        const ella = await cuenta('amiga');
        await ponerLibro(`a${marca}`, ella.uid, 'El de ella');
        for (const [a, b, n] of [[uid, ella.uid, 'amiga'], [ella.uid, uid, 'mira']]) await poner(`users/${a}/friends/${b}`, { friendUid: s(b), friendUsername: s(n), since: { timestampValue: new Date().toISOString() } });
        await page.click('#toggle-friends-btn');
        await page.locator('#friends-sidebar .btn-view').click();
        await tarjeta(page, 'El de ella').waitFor();
        comprobar(await page.locator('.book-pagina').count() === 0 && (await tarjeta(page, 'El de ella').textContent()).includes('Página 0 de 200'), 'se ve su página, sin botón');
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
