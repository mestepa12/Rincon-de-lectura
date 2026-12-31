// Registrarse entra directo en la biblioteca; el correo se confirma después.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/entrar-sin-confirmar.mjs
//
// NAVEGADOR=webkit para probarlo en Safari. Las cuentas que crea se quedan en
// el emulador (nombres con la hora, no chocan entre sí).
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const motor = require('@playwright/test')[process.env.NAVEGADOR || 'chromium'];

const APP = process.env.RINCON_APP || 'http://localhost:5173';
const PROY = 'mi-rincon-de-lectura';
const AUTH = 'http://127.0.0.1:9099';
const DOCS = `http://127.0.0.1:8080/v1/projects/${PROY}/databases/(default)/documents`;
const COMO_DUENO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const CLAVE = 'prueba1234';
const marca = `${Date.now().toString(36)}${process.pid.toString(36)}`;

const fallos = [];
const comprobar = (ok, texto) => {
    console.log(`  ${ok ? '✓' : '✗'} ${texto}`);
    if (!ok) fallos.push(texto);
};
const json = async (url, opciones) => (await fetch(url, opciones)).json();
const enlaces = async (correo) => (await json(`${AUTH}/emulator/v1/projects/${PROY}/oobCodes`)).oobCodes
    .filter((o) => o.email === correo && o.requestType === 'VERIFY_EMAIL');
const existe = async (ruta) => (await fetch(`${DOCS}/${ruta}`, { headers: COMO_DUENO })).ok;
const acabaExistiendo = async (ruta) => {
    for (let i = 0; i < 160; i++) {
        if (await existe(ruta)) return true;
        await new Promise((r) => setTimeout(r, 250));
    }
    return false;
};
const uidDe = async (correo) => (await json(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROY}/accounts:query`,
    { method: 'POST', headers: COMO_DUENO, body: '{}' })).userInfo.find((u) => u.email === correo)?.localId;
const espera = (promesa) => promesa.then(() => true, () => false);

const browser = await motor.launch();
const contexto = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    ctx.setDefaultTimeout(20000);
    // En la página de error de una navegación cortada no hay almacén.
    await ctx.addInitScript(() => { try {
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    } catch { /* da igual */ } });
    // WebKit cuenta como error las peticiones a Firestore que corta una navegación.
    ctx.on('page', (p) => p.on('pageerror', (e) => {
        if (!/Firestore\/(Write|Listen)\/channel.*access control checks/.test(e.message)) fallos.push(`pageerror: ${e.message}`);
    }));
    return ctx;
};
const tira = (page) => page.locator('.tira-correo');
const enBiblioteca = (page) => espera(page.waitForURL(/biblioteca/, { waitUntil: 'commit' }))
    .then(() => espera(page.waitForSelector('#main-content', { state: 'visible' })));

async function registrar(page, nombre) {
    await page.goto(`${APP}/register.html`);
    await page.waitForLoadState('networkidle');
    await page.fill('#register-email', `${nombre}@prueba.test`);
    await page.fill('#register-username', nombre);
    await page.fill('#register-password', CLAVE);
    await page.fill('#register-password-confirm', CLAVE);
    await page.click('#register-form button[type=submit]');
}
async function entrar(page, correo) {
    await page.goto(`${APP}/login.html`);
    await page.waitForLoadState('networkidle');
    await page.fill('#email', correo);
    await page.fill('#password', CLAVE);
    await page.click('#login-form button[type=submit]');
}
/** Una cuenta de las de antes: con perfil, sin confirmar y sin marca. */
async function cuentaVieja(nombre) {
    const correo = `${nombre}@prueba.test`;
    const { localId } = await json(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: correo, password: CLAVE }) });
    const s = (stringValue) => ({ stringValue });
    await fetch(`${DOCS}/users/${localId}`, { method: 'PATCH', headers: COMO_DUENO,
        body: JSON.stringify({ fields: { uid: s(localId), username: s(nombre), searchKey: s(nombre) } }) });
    return { correo, uid: localId };
}
async function pedirAmistad(page, a) {
    await page.evaluate(() => { const b = document.getElementById('friends-sidebar'); if (b.inert) document.getElementById('toggle-friends-btn')?.click(); });
    await page.fill('#friend-search-input', a);
    await page.click('#friend-search-btn');
    // WebKit contra el emulador tarda a veces 30-40 s en una lectura suelta
    // (también antes de este cambio); en Chromium son 80 ms.
    await page.locator('#friend-search-results .btn-add-friend').click({ timeout: 90000 });
}

const casos = {
    'Alta con correo, tira, reenvío y confirmación': async (ctx) => {
        const page = await ctx.newPage();
        const nombre = `alta${marca}`;
        const correo = `${nombre}@prueba.test`;
        await registrar(page, nombre);
        comprobar(await enBiblioteca(page), 'el alta entra directa en la biblioteca');
        await tira(page).waitFor();
        comprobar((await tira(page).textContent()).includes(`Te enviamos un enlace a ${correo}`), 'la tira enseña el correo');
        const uid = await uidDe(correo);
        comprobar(await acabaExistiendo(`users/${uid}/privado/apertura`), 'queda apuntada la primera apertura');
        comprobar(await existe(`users/${uid}`), 'con su perfil');

        await page.reload();
        comprobar(await espera(tira(page).waitFor()), 'al recargar, la tira sigue');

        await tira(page).getByRole('button', { name: 'Reenviar' }).click();
        await page.locator('.notify-toast', { hasText: 'Enviado a' }).waitFor();
        comprobar((await enlaces(correo)).length === 2, 'Reenviar manda otro correo');
        await tira(page).getByRole('button', { name: 'Reenviar' }).click();
        comprobar(await espera(page.locator('.notify-toast', { hasText: 'Espera un minuto' }).waitFor())
            && (await enlaces(correo)).length === 2, 'dos veces seguidas, no');

        const otra = await cuentaVieja(`destino${marca}`);
        await fetch(`${DOCS}/usernames/destino${marca}`, { method: 'PATCH', headers: COMO_DUENO,
            body: JSON.stringify({ fields: { uid: { stringValue: otra.uid } } }) });
        await pedirAmistad(page, `destino${marca}`);
        const dialogo = page.locator('dialog[open]', { hasText: 'Confirma tu correo primero' });
        comprobar(await espera(dialogo.waitFor()), 'pedir amistad explica que falta confirmar');
        await dialogo.getByRole('button', { name: 'Cerrar' }).click();
        comprobar(!(await existe(`users/${otra.uid}/friend_requests/${uid}`)), 'y no la manda');

        // El enlace, en otra pestaña del mismo navegador: vuelve a la app.
        const [enlace] = (await enlaces(correo)).slice(-1);
        const pestana = await ctx.newPage();
        await pestana.goto(enlace.oobLink).catch(() => {});
        comprobar(await enBiblioteca(pestana), 'el enlace termina en la biblioteca, sin contraseña');
        comprobar(await espera(pestana.waitForFunction(() => !document.querySelector('.tira-correo'))), 'ya sin tira');
        await pestana.close();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        comprobar(await espera(tira(page).waitFor({ state: 'detached' })), 'en la pestaña de antes, la tira se quita sola');
        await pedirAmistad(page, `destino${marca}`);
        comprobar(await acabaExistiendo(`users/${otra.uid}/friend_requests/${uid}`), 'y la solicitud sale sin recargar');
    },
    'El enlace abierto en otro navegador': async (ctx) => {
        const page = await ctx.newPage();
        await registrar(page, `otro${marca}`);
        await enBiblioteca(page);
        const [enlace] = await enlaces(`otro${marca}@prueba.test`);
        const fuera = await (await contexto()).newPage();
        await fuera.goto(enlace.oobLink).catch(() => {});
        comprobar(await espera(fuera.locator('#correo-confirmado').waitFor()), 'dice «Correo confirmado»');
        await fuera.goto(`${APP}/login.html`);
        await fuera.waitForTimeout(1500);
        comprobar(!(await fuera.isVisible('#correo-confirmado')), 'y el login normal no lo dice');
    },
    'El correo no llega a salir': async (ctx) => {
        const page = await ctx.newPage();
        await page.route('**/accounts:sendOobCode**', (r) => r.abort());
        await registrar(page, `sinenvio${marca}`);
        comprobar(await enBiblioteca(page), 'entra igual');
        await tira(page).waitFor();
        comprobar((await tira(page).textContent()).includes('No pudimos enviar el enlace'), 'y la tira lo dice');
    },
    'Desde el muro del test': async (ctx) => {
        const page = await ctx.newPage();
        await page.goto(`${APP}/register.html`);
        await page.evaluate(() => sessionStorage.setItem('quiz_retorno', '1'));
        await registrar(page, `test${marca}`);
        comprobar(await espera(page.waitForURL(/quiz/, { waitUntil: 'commit' })), 'vuelve a su resultado');
    },
    'Cuenta vieja sin confirmar: sesión viva': async (ctx) => {
        const page = await ctx.newPage();
        const { correo, uid } = await cuentaVieja(`viva${marca}`);
        await entrar(page, correo);
        comprobar(await enBiblioteca(page), 'con su contraseña entra');
        comprobar(await espera(tira(page).waitFor()), 've la tira');
        for (const ruta of ['/', '/login.html', '/register.html', '/biblioteca.html']) {
            // Como estaban: con sesión de Firebase y sin la marca de la app.
            await page.goto(`${APP}/privacidad.html`);
            await page.evaluate(() => localStorage.removeItem('rincon_logged_in'));
            await page.goto(APP + ruta).catch(() => {});
            comprobar(await enBiblioteca(page) && await espera(tira(page).waitFor()), `abre ${ruta} y acaba en su biblioteca`);
        }
        await tira(page).getByRole('button', { name: 'Reenviar' }).click();
        await page.locator('.notify-toast', { hasText: 'Enviado a' }).waitFor();
        comprobar((await enlaces(correo)).length === 1, 'puede pedir el correo otra vez');
        comprobar(await acabaExistiendo(`users/${uid}/privado/apertura`), 'y queda apuntada su primera apertura');
    },
    'Cuenta vieja sin confirmar: volvía del test': async (ctx) => {
        const page = await ctx.newPage();
        const { correo } = await cuentaVieja(`vtest${marca}`);
        await page.goto(`${APP}/login.html`);
        await page.evaluate(() => sessionStorage.setItem('quiz_retorno', '1'));
        await entrar(page, correo);
        comprobar(await espera(page.waitForURL(/quiz/, { waitUntil: 'commit' })), 'va a su resultado');
    },
    'Portada': async (ctx) => {
        const page = await ctx.newPage();
        const firebase = [];
        page.on('request', (r) => { if (/\/auth\.js|identitytoolkit/.test(r.url())) firebase.push(r.url()); });
        await page.goto(`${APP}/`);
        await page.waitForTimeout(4000);
        comprobar(!page.url().includes('biblioteca') && firebase.length === 0, 'sin sesión: se queda y no carga Firebase');
    },
    'Cuenta confirmada': async (ctx) => {
        const page = await ctx.newPage();
        await entrar(page, 'ana@prueba.test');
        await enBiblioteca(page);
        await page.waitForSelector('.book');
        comprobar(await tira(page).count() === 0, 'no ve la tira');
        await page.goto(`${APP}/privacidad.html`);
        await page.evaluate(() => localStorage.removeItem('rincon_logged_in'));
        await page.goto(`${APP}/`).catch(() => {});
        comprobar(await enBiblioteca(page), 'la portada la reconoce sin la marca');
    },
};

try {
    for (const [nombre, caso] of Object.entries(casos)) {
        console.log(`\n▶ ${nombre}\n`);
        const ctx = await contexto();
        try { await caso(ctx); } catch (e) { comprobar(false, `${nombre}: ${e.message.split('\n').slice(0, 6).join(' | ')}`); }
        await ctx.close();
    }
} finally {
    await browser.close();
}
console.log(`\n  ${fallos.length === 0 ? 'TODO OK' : `${fallos.length} FALLOS:\n    ${fallos.join('\n    ')}`}\n`);
process.exit(fallos.length === 0 ? 0 : 1);
