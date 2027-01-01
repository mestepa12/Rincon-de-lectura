// El resultado del test ofrece guardar en la biblioteca el libro que recomienda.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/libro-del-test.mjs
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
async function contexto({ antes, banner, viewport = { width: 390, height: 844 } } = {}) {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', hasTouch: true });
    ctx.setDefaultTimeout(TOPE);
    if (!banner) await ctx.addInitScript(() => { try {
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    } catch { /* página de error */ } });
    if (antes) await ctx.addInitScript(antes);
    await ctx.route(/covers\.openlibrary\.org/, (r) => r.fulfill({ status: 404, body: '' }));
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
const guardar = (page) => page.locator('#guardar-libro');
const ir = (page) => page.locator('#ir-biblioteca');
const estado = (page) => page.locator('#guardar-estado');
/** Contesta siempre la primera opción: sale Enemies to Lovers y, sumando 0, su primer libro. */
async function responder(page) {
    for (let i = 1; i <= 8; i++) {
        await page.locator('#quiz-contador', { hasText: `Pregunta ${i} de 8` }).waitFor();
        await page.locator('.quiz-opcion').first().click();
    }
}
async function hacerTest(page) {
    await page.goto(`${APP}/quiz.html`);
    await page.click('#quiz-empezar');
    await responder(page);
    await page.locator('#quiz-resultado').waitFor();
    return page.textContent('#rc-libro-titulo');
}
const LIBRO = { title: 'Orgullo y Prejuicio', author: 'Jane Austen' };
const ponerOrgullo = (uid, mas = {}) => poner(`books/q${uid}`, { userId: s(uid), title: s(LIBRO.title), author: s('Austen, Jane'), section: s('libros-terminados'),
    totalPages: { integerValue: 400 }, currentPage: { integerValue: 400 }, ...mas });

const casos = {
    'Empezar antes de que cargue': async () => {
        const ctx = await contexto();
        // Firestore tarda: el botón ya se ve y se puede pulsar.
        let soltar;
        const cerrado = new Promise((r) => { soltar = r; });
        await ctx.route(/127\.0\.0\.1:8080/, async (r) => { await cerrado; await r.continue().catch(() => {}); });
        const page = await ctx.newPage();
        await page.goto(`${APP}/quiz.html`);
        await page.click('#quiz-empezar');
        comprobar(await page.textContent('#quiz-empezar') === 'Un momento…', 'el toque se nota');
        soltar();
        comprobar(await espera(page.locator('#quiz-contador', { hasText: 'Pregunta 1 de 8' }).waitFor()), 'y empieza en cuanto carga');
    },
    'Cuenta nueva desde el test': async () => {
        const page = await (await contexto()).newPage();
        page.on('pageerror', (e) => { if (!/access control checks/.test(e.message)) fallos.push(`pageerror: ${e.message}`); });
        await page.goto(`${APP}/quiz.html`);
        await page.click('#quiz-empezar');
        await responder(page);
        await page.locator('#quiz-gate').waitFor();
        await page.goto(`${APP}/register.html`);
        const nombre = `t${marca}`.slice(0, 18);
        await page.fill('#register-email', `${nombre}@prueba.test`);
        await page.fill('#register-username', nombre);
        await page.fill('#register-password', 'prueba1234');
        await page.fill('#register-password-confirm', 'prueba1234');
        await page.click('#register-form button[type=submit]');
        comprobar(await espera(page.locator('#quiz-resultado').waitFor()), 'vuelve a su resultado');
        comprobar(await page.textContent('#rc-libro-titulo') === `${LIBRO.title}, de ${LIBRO.author}`, 'con su libro');
        comprobar(await page.locator('#quiz-resultado .cta-btn').first().textContent() === 'Guardar este libro en mi biblioteca'
            && await page.locator('#quiz-resultado .cta-primary:visible').count() === 1, 'guardarlo es lo primero, y lo único destacado');
        // Doble toque: uno solo.
        await guardar(page).evaluate((b) => { b.click(); b.click(); });
        await page.waitForURL(/biblioteca/, { waitUntil: 'commit' });
        comprobar(await espera(page.locator('#proximas-lecturas .book', { hasText: LIBRO.title }).waitFor()), 'abre la biblioteca con el libro en Próximas Lecturas');
        comprobar(await espera(page.getByText(`«${LIBRO.title}» ya está en Próximas Lecturas.`).waitFor()), 'y lo dice');
        comprobar(!(await page.isVisible('#biblioteca-vacia')), 'sin la pregunta de la biblioteca vacía');
        const uid = (await json(`${DOCS}/usernames/${nombre}`)).fields.uid.stringValue;
        const suyos = await libros(uid);
        comprobar(suyos.length === 1, 'una sola vez');
        comprobar(suyos[0]?.author === LIBRO.author && suyos[0].totalPages > 50 && /covers\.openlibrary/.test(suyos[0].cover) && suyos[0].currentPage === 0, 'con autora, páginas y portada');
        await page.waitForTimeout(1500);
        comprobar(await page.locator('.aviso-encuesta').count() === 0 && !(await page.isVisible('#push-banner')), 'ni encuesta ni avisos el primer día');
        await page.reload();
        await page.locator('#proximas-lecturas .book').waitFor();
        await page.waitForTimeout(800);
        comprobar(await page.getByText('ya está en Próximas Lecturas').count() === 0, 'al recargar no lo repite');
        await page.goto(`${APP}/quiz.html`);
        comprobar(await espera(estado(page).getByText('Ya tienes este libro').waitFor()) && !(await guardar(page).isVisible()), 'de vuelta en el resultado, ya no ofrece guardarlo');
    },
    'Primer libro con el correo confirmado': async () => {
        const { email } = await cuenta('estrena');
        const page = await entrar(await contexto(), email);
        await page.locator('#biblioteca-vacia').waitFor();
        await hacerTest(page);
        // En desarrollo los eventos no salen: se escriben en la consola.
        const eventos = [];
        page.on('console', (m) => eventos.push(m.text()));
        await guardar(page).click();
        await page.waitForURL(/biblioteca/, { waitUntil: 'commit' });
        await page.locator('#proximas-lecturas .book').waitFor();
        comprobar(await cuando(() => eventos.some((e) => e.includes('add_first_book'))), 'se mide como primer libro');
        comprobar(await page.locator('.aviso-encuesta').count() === 0, 'sin la encuesta el primer día');
        // Vuelve a su resultado: mientras carga, no se puede empezar otro encima.
        // El título se reescribe al cargar el test: se pulsa justo después.
        await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
            new MutationObserver(() => document.getElementById('quiz-empezar').click())
                .observe(document.getElementById('quiz-titulo'), { childList: true });
        }));
        await page.goto(`${APP}/quiz.html`);
        comprobar(await espera(page.locator('#quiz-resultado').waitFor()), 'de vuelta, sale el resultado');
        await page.waitForTimeout(800);
        // Sin respuestas saldría el mismo perfil y el mismo libro, pero todo al 0 %.
        comprobar(!/^0%/.test(await page.locator('.rc-afinidad-pct').first().textContent()) && !(await page.isVisible('#quiz-pregunta')), 'el suyo, aunque pulse «Empezar» mientras carga');
    },
    'Ya lo tiene': async () => {
        const { email, uid } = await cuenta('tiene');
        await ponerOrgullo(uid);
        const page = await entrar(await contexto(), email);
        await page.locator('.book').first().waitFor();
        await hacerTest(page);
        comprobar(await espera(estado(page).getByText('Ya tienes este libro').waitFor()), 'lo dice');
        comprobar(!(await guardar(page).isVisible()) && (await ir(page).getAttribute('class')).includes('cta-primary'), 'y el botón principal es ir a la biblioteca');
        // Al repetirlo sale otro libro y se vuelve a ofrecer.
        await page.click('#quiz-repetir');
        for (let i = 1; i <= 8; i++) {
            await page.locator('#quiz-contador', { hasText: `Pregunta ${i} de 8` }).waitFor();
            await page.locator('.quiz-opcion').nth(i === 8 ? 1 : 0).click();
        }
        await page.locator('#quiz-resultado').waitFor();
        comprobar(!(await page.textContent('#rc-libro-titulo')).startsWith(LIBRO.title) && await guardar(page).isVisible()
            && await estado(page).textContent() === '' && (await ir(page).getAttribute('class')).includes('cta-secondary'), 'al repetir y salir otro, se ofrece');
        await guardar(page).click();
        await page.waitForURL(/biblioteca/, { waitUntil: 'commit' });
        comprobar(await cuando(async () => (await libros(uid)).length === 2), 'y se guarda');
        comprobar(await espera(page.locator('#proximas-lecturas .book').waitFor())
            && !(await page.evaluate(() => document.body.classList.contains('estreno'))), 'con más libros no es un estreno');
    },
    'Pulsa antes de saber si lo tiene': async () => {
        const { email, uid } = await cuenta('corre');
        await ponerOrgullo(uid);
        const ctx = await contexto();
        const page = await entrar(ctx, email);
        await page.locator('.book').first().waitFor();
        // La consulta de libros, lenta: el botón se pulsa antes de que conteste.
        await page.addInitScript(() => { const p = window.setInterval(() => {
            const b = document.getElementById('guardar-libro');
            if (b && !b.hidden && !document.getElementById('quiz-resultado').hidden) { clearInterval(p); b.click(); }
        }, 1); });
        await page.goto(`${APP}/quiz.html`);
        await page.click('#quiz-empezar');
        await responder(page);
        await page.waitForURL(/biblioteca/, { waitUntil: 'commit' });
        await page.locator('.book').first().waitFor();
        await page.waitForTimeout(1000);
        comprobar((await libros(uid)).length === 1, 'va a la biblioteca sin duplicarlo');
        comprobar(await page.getByText('ya está en Próximas Lecturas').count() === 0, 'ni decir que lo ha guardado');
    },
    'No se sabe si lo tiene': async () => {
        const { email, uid } = await cuenta('cuelga');
        const page = await entrar(await contexto(), email);
        await page.locator('#biblioteca-vacia').waitFor();
        // La consulta de sus libros no contesta nunca; lo demás, sí.
        await page.route(/Listen\/channel/, (r) => (/structuredQuery/.test(decodeURIComponent(r.request().postData() || '')) ? null : r.continue()));
        await hacerTest(page);
        await guardar(page).click();
        comprobar(await espera(page.waitForURL(/biblioteca/, { waitUntil: 'commit', timeout: 15000 })), 'no se queda en «Guardando…»');
        comprobar(await cuando(async () => (await libros(uid)).length === 1), 'y se guarda');
    },
    // Quien llega por primera vez es quien ve el banner de cookies.
    'Con el banner de cookies': async () => {
        const { email, uid } = await cuenta('banner');
        const ctx = await contexto({ banner: true, viewport: { width: 390, height: 664 } }); // lo que deja ver Safari en un iPhone
        const page = await entrar(ctx, email);
        await page.locator('#biblioteca-vacia').waitFor();
        await hacerTest(page);
        // ¿Entero a la vista y sin nada encima, sin desplazar la página?
        const aLaVista = (sel) => page.evaluate((q) => {
            const el = document.querySelector(q), r = el.getBoundingClientRect();
            return r.height > 0 && [[r.left + 12, r.top + 4], [r.right - 12, r.top + 4], [r.left + 12, r.bottom - 4], [r.right - 12, r.bottom - 4]]
                .every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
        }, sel);
        for (const [width, height] of [[390, 844], [360, 640], [320, 568], [740, 360], [1280, 800], [390, 664]]) {
            await page.setViewportSize({ width, height });
            await page.waitForTimeout(150);
            await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
            comprobar(await aLaVista('#guardar-libro') && await aLaVista('[data-consentimiento=aceptar]') && await aLaVista('[data-consentimiento=rechazar]'),
                `${width}×${height}: se ven enteros guardar, rechazar y aceptar`);
        }
        await page.evaluate(() => scrollTo({ top: document.getElementById('resultado-card').offsetHeight, behavior: 'instant' }));
        comprobar(await aLaVista('#guardar-libro') && await aLaVista('#ir-biblioteca'), 'al bajar, cada botón en su sitio');
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        const hueco = () => page.evaluate(() => innerHeight - document.getElementById('guardar-libro').getBoundingClientRect().bottom);
        const antes = await hueco();
        await page.locator('[data-consentimiento=rechazar]').tap();
        await page.waitForTimeout(150);
        comprobar(antes > 100 && await hueco() < 30 && await aLaVista('#guardar-libro'), 'al contestar, baja al borde');
        await page.evaluate(() => { localStorage.removeItem('rincon_consentimiento'); document.documentElement.classList.add('consentimiento-pendiente'); });
        await page.waitForTimeout(150);
        await guardar(page).tap();
        await page.waitForURL(/biblioteca/, { waitUntil: 'commit' });
        comprobar(await cuando(async () => (await libros(uid)).length === 1), 'se guarda con el banner puesto');
    },
    'No se puede guardar': async () => {
        const { email, uid } = await cuenta('falla');
        const page = await entrar(await contexto(), email);
        await page.locator('#biblioteca-vacia').waitFor();
        await hacerTest(page);
        await page.evaluate(() => { window.__sigue = true; });
        // Con un uid que no es el de la sesión, las reglas lo rechazan.
        await page.evaluate(async () => { const { auth } = await import('/firebase-init.js'); Object.defineProperty(auth.currentUser, 'uid', { value: 'otra-persona' }); });
        await guardar(page).click();
        comprobar(await espera(estado(page).getByText('No se pudo guardar').waitFor()), 'lo dice');
        comprobar(await guardar(page).isEnabled() && await page.evaluate(() => window.__sigue === true), 'sigue en el resultado y puede reintentar');
        comprobar((await libros(uid)).length === 0, 'no hay nada a medias');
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
