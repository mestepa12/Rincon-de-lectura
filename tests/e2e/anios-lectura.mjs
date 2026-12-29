// «¿Cuándo los leíste?»: poner el año a varios libros terminados de golpe.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/anios-lectura.mjs [carpeta-de-capturas]
//
// SOLO=flujo|deshacer|cerrar|buscar|aviso|borrado|sinred|muchos|teclado|amiga|fotos para un caso suelto.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { TEMAS, periodoTema } from '../../tema-estacional.js';
const require = createRequire(new URL('../../package.json', import.meta.url));
const motor = require('@playwright/test')[process.env.NAVEGADOR || 'chromium'];

const APP = process.env.RINCON_APP || 'http://localhost:5173';
const DOCS = 'http://127.0.0.1:8080/v1/projects/mi-rincon-de-lectura/databases/(default)/documents';
const COMO_DUENO = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const CAPTURAS = process.argv[2] || null;
const MARCA = `a${Date.now()}${process.pid}`;
const ANIO = new Date().getFullYear();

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
const uidDe = async (id) => (await pedir(`/books/${id}`)).fields?.userId.stringValue;
const [ana, bea] = await Promise.all([uidDe('seed-anaprueba-0'), uidDe('seed-beaprueba-3')]);
if (!ana || !bea) { console.log('  ✗ faltan los datos de prueba (npm run emu:semilla)'); process.exit(1); }

let creados = [];
/** Crea libros terminados; `que` es [id, título, autor, otros campos]. */
const crear = async (que, duena = ana) => {
    const nuevos = que.map(([id, title, author, extra = {}]) => ({ id: `${MARCA}-${id}`, campos: {
        userId: duena, title, author, cover: '', section: 'libros-terminados', totalPages: 200, currentPage: 200,
        notes: '', genre: 'Ficción', rating: 4, ...extra } }));
    for (let i = 0; i < nuevos.length; i += 20) {
        await Promise.all(nuevos.slice(i, i + 20).map((n) =>
            pedir(`/books/${n.id}`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos(n.campos) }) })));
    }
    creados.push(...nuevos.map((n) => n.id));
};
const borrar = async () => {
    for (let i = 0; i < creados.length; i += 20) {
        await Promise.all(creados.slice(i, i + 20).map((id) => pedir(`/books/${id}`, { method: 'DELETE' })));
    }
    creados = [];
};
const fechas = async (ids) => Promise.all(ids.map(async (id) =>
    (await pedir(`/books/${MARCA}-${id}`)).fields?.fechaFin?.stringValue ?? null));
/** Espera a que Firestore tenga esas fechas. */
const quedan = async (ids, esperado, texto) => {
    let hay;
    for (let i = 0; i < 60; i++) {
        hay = JSON.stringify(await fechas(ids));
        if (hay === JSON.stringify(esperado)) break;
        await new Promise((r) => setTimeout(r, 150));
    }
    comprobar(hay === JSON.stringify(esperado), `${texto} (${hay.slice(0, 120)})`);
};
/** Los terminados sin fecha de Ana, contando los de la semilla. */
const pendientes = async () => (await pedir(':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'books' }],
    where: { fieldFilter: { field: { fieldPath: 'userId' }, op: 'EQUAL', value: { stringValue: ana } } } } }) }))
    .filter((x) => x.document?.fields.section.stringValue === 'libros-terminados' && !x.document.fields.fechaFin).length;

const browser = await motor.launch();
const MOVIL = { ancho: 390, alto: 844, movil: true };
const abrir = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false, navidad = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil,
        deviceScaleFactor: movil ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light', serviceWorkers: 'block' });
    ctx.setDefaultTimeout(Number(process.env.TIEMPO) || 15000);
    const guardado = { theme: oscuro ? 'dark' : 'light',
        rincon_consentimiento: JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }) };
    // Los colores de siempre, aunque la prueba se pase en temporada.
    if (!navidad) for (const t of TEMAS) guardado[t.claveApagado] = periodoTema(t, new Date()) ?? '';
    await ctx.addInitScript((g) => { for (const [k, v] of Object.entries(g)) localStorage.setItem(k, v); }, guardado);
    const page = await ctx.newPage();
    // WebKit da por error las conexiones que corta al recargar.
    page.on('pageerror', (e) => { if (!/due to access control checks/.test(e.message)) fallos.push(`pageerror: ${e.message}`); });
    // Un lote rechazado se reintenta solo: sin esto no se sabría que ha pasado.
    page.on('console', (m) => { if (/lotes sin guardar/.test(m.text())) console.log(`  · ${m.text().slice(0, 300)}`); });
    await page.goto(`${APP}/login.html`);
    await page.fill('#email', 'ana@prueba.test');
    await page.fill('#password', 'prueba1234');
    await page.click('#login-form button[type=submit]');
    // El login encadena dos navegaciones: la primera puede quedar abortada.
    await page.waitForURL(/biblioteca/, { timeout: 25000, waitUntil: 'commit' }).catch(() => {});
    await page.waitForSelector('.book', { timeout: Number(process.env.TIEMPO) || 25000 });
    return { ctx, page };
};
/** Los mandos de la pantalla. En móvil toca con el dedo de verdad. */
const mandos = (page, movil) => {
    const pulsar = (l) => (movil ? l.tap() : l.click());
    const m = page.locator('#anios-modal');
    const casilla = (id) => m.locator(`input[value="${MARCA}-${id}"]`);
    return {
        m, casilla,
        abrir: async () => { await pulsar(page.locator('#anios-linea-abrir')); await page.waitForSelector('#anios-modal[open]'); },
        fila: (id) => pulsar(m.locator('.anios-fila', { has: page.locator(`input[value="${MARCA}-${id}"]`) }).locator('.anios-titulo')),
        grupo: (autor) => pulsar(m.locator('.anios-grupo', { hasText: autor }).locator('.anios-grupo-btn')),
        boton: (nombre) => pulsar(m.getByRole('button', { name: String(nombre), exact: true })),
        elegidos: () => m.locator('#anios-elegidos').innerText(),
        ultimo: async () => ((await m.locator('#anios-ultimo').isVisible()) ? m.locator('#anios-ultimo-texto').innerText() : null),
        faltan: async () => Number((await m.locator('#anios-quedan').innerText()).match(/\d+/)?.[0] ?? 0),
        salen: (ids) => page.waitForFunction((x) => x.every((id) => !document.querySelector(`#anios-modal input[value="${id}"]`)), ids.map((i) => `${MARCA}-${i}`)),
        vuelven: (ids) => page.waitForFunction((x) => x.every((id) => document.querySelector(`#anios-modal input[value="${id}"]`)), ids.map((i) => `${MARCA}-${i}`)),
    };
};
const caso = async (nombre, titulo, libros, opciones, prueba) => {
    if (process.env.SOLO && process.env.SOLO !== nombre) return;
    console.log(`\n▶ ${titulo}\n`);
    let ctx;
    try {
        await crear(libros);
        const abierto = await abrir(opciones);
        ctx = abierto.ctx;
        await prueba(abierto.page, mandos(abierto.page, opciones.movil), ctx);
    } catch (e) { comprobar(false, `${titulo}: ${e.message.split('\n').slice(0, 4).join(' ')}`); }
    await ctx?.close();
    await borrar();
};
const SAGA = [['s1', 'La resistencia', 'Laura Gallego'], ['s2', 'Tríada', 'Laura Gallego'], ['s3', 'Panteón', 'Laura Gallego']];
const OTROS = [['b1', 'El imperio final', 'Brandon Sanderson'], ['b2', 'El pozo de la ascensión', 'Brandon Sanderson'],
    ['e1', 'Momo', 'Michael Ende'], ['n1', 'Beowulf', '']];
const RELLENO = Array.from({ length: 8 }, (_, i) => [`r${i}`, `Relleno ${i}`, `Autora ${i}`]);
const DOCE = [...SAGA, ...OTROS, ...RELLENO];

await caso('flujo', 'Una saga en dos toques, en móvil', DOCE, MOVIL, async (page, p) => {
    const total = await pendientes();
    comprobar(await page.locator('#anios-linea-texto').innerText() === `${total} sin fecha de lectura`, `la línea dice cuántos (${total})`);
    await p.abrir();
    comprobar(await p.faltan() === total && !(await p.m.locator('#anios-barra').isVisible()), 'sin elegir nada no hay barra');
    comprobar(!(await p.m.locator('#anios-buscar').isVisible()), 'con pocos no sale el buscador');
    comprobar((await p.m.locator('.anios-grupo-autor').allInnerTexts()).at(-1) === 'Sin autor', 'los que no tienen autor, al final');
    await p.grupo('Laura Gallego');
    comprobar(await p.elegidos() === '3 elegidos', 'un toque elige la saga');
    await p.fila('s2');
    comprobar(await p.elegidos() === '2 elegidos' && !(await p.casilla('s2').isChecked()), 'tocar la fila quita uno');
    await p.fila('s2');
    await p.boton(ANIO - 3);
    await quedan(['s1', 's2', 's3', 'b1', 'e1'], [...Array(3).fill(String(ANIO - 3)), null, null], 'tocar el año guarda esos y ninguno más');
    await p.salen(['s1', 's2', 's3']);
    comprobar(await p.faltan() === total - 3, 'salen de la lista');
    comprobar(await p.ultimo() === `Último cambio: 3 libros en ${ANIO - 3}`, `dice que es el último (${await p.ultimo()})`);
    comprobar((await p.m.locator('#anios-resumen').innerText()).includes(`${ANIO - 3}: 3`), 'y el resumen los cuenta');
    await p.fila('e1');
    await p.boton('Otro');
    await p.boton(1999);
    await quedan(['e1'], ['1999'], 'un año antiguo, desde «Otro»');
    comprobar(!(await p.m.locator('#anios-otros').isVisible()), 'los años antiguos se recogen');
    await p.boton('Cerrar');
    comprobar(await page.locator(`.book[data-id="${MARCA}-s1"] .book-fecha`).textContent() === `Leído: ${ANIO - 3}`, 'y se ve en la biblioteca');
});

await caso('deshacer', 'Deshacer solo lo último', DOCE, MOVIL, async (page, p) => {
    await p.abrir();
    await p.grupo('Laura Gallego');
    await p.boton(ANIO - 1);
    await p.boton('Deshacer');
    await quedan(['s1', 's2', 's3'], [null, null, null], 'recién puesto, se quita');
    await p.vuelven(['s1', 's2', 's3']);
    await page.waitForFunction(() => document.getElementById('anios-elegidos').textContent === '3 elegidos').catch(() => {});
    comprobar(await p.elegidos() === '3 elegidos' && await p.ultimo() === null, 'vuelven elegidos para corregir el año');
    await p.boton(ANIO - 2);
    await quedan(['s1', 's2', 's3'], Array(3).fill(String(ANIO - 2)), 'y se les pone el bueno');
    await p.grupo('Brandon Sanderson');
    comprobar(await p.ultimo() === `Último cambio: 3 libros en ${ANIO - 2}`, 'al elegir otro grupo aún se puede deshacer');
    await p.boton('Deshacer');
    await quedan(['s1', 's2', 's3'], [null, null, null], 'y se quita el anterior');
    await p.vuelven(['s1', 's2', 's3']);
    await page.waitForTimeout(400);
    comprobar(await p.elegidos() === '2 elegidos', 'sin mezclarse con lo que se estaba eligiendo');
    await p.boton(ANIO);
    await p.salen(['b1', 'b2']);
    await p.grupo('Laura Gallego');
    await p.boton(ANIO - 4);
    comprobar(await p.ultimo() === `Último cambio: 3 libros en ${ANIO - 4}`, 'al poner otro año, el último es ese');
    await p.boton('Deshacer');
    await quedan(['s1', 's2', 's3', 'b1', 'b2'], [null, null, null, String(ANIO), String(ANIO)], 'y el grupo de antes se queda como estaba');
    comprobar(await p.ultimo() === null, 'no hay un segundo deshacer');
    await p.vuelven(['s1']);
    await p.boton('Quitar selección');
    await p.fila('e1');
    await p.boton(ANIO);
    await p.salen(['e1']);
    // Entre medias cambia en otro dispositivo: deshacer no lo pisa.
    await pedir(`/books/${MARCA}-e1?updateMask.fieldPaths=fechaFin`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({ fechaFin: '2015-05' }) }) });
    await page.waitForFunction((id) => document.querySelector(`.book[data-id="${id}"] .book-fecha`)?.textContent === 'Leído: may 2015', `${MARCA}-e1`);
    await p.boton('Deshacer');
    await page.waitForTimeout(600);
    await quedan(['e1'], ['2015-05'], 'lo cambiado en otro sitio no se toca');
});

await caso('cerrar', 'Al cerrar se acaba el deshacer', DOCE, {}, async (page, p) => {
    await p.abrir();
    await p.fila('e1');
    await p.boton(ANIO);
    await p.salen(['e1']);
    await p.fila('b1');
    await page.keyboard.press('Escape');
    await p.abrir();
    comprobar(await p.ultimo() === null && !(await p.m.locator('#anios-barra').isVisible()), 'ni deshacer ni selección al volver');
    await quedan(['e1', 'b1'], [String(ANIO), null], 'lo guardado sigue y lo elegido no se ha guardado');
});

await caso('buscar', 'Buscar sin perder lo elegido', [...DOCE, ...Array.from({ length: 10 }, (_, i) => [`x${i}`, `Extra ${i}`, 'Varias'])], MOVIL, async (page, p) => {
    await p.abrir();
    await p.fila('e1');
    await p.m.locator('#anios-buscar').fill('triada');
    comprobar(await p.m.locator('.anios-fila').count() === 1, 'encuentra «Tríada» sin acento');
    await p.fila('s2');
    comprobar(await p.elegidos() === '2 elegidos, 1 fuera de la búsqueda', `avisa de lo que no se ve (${await p.elegidos()})`);
    await p.boton(ANIO);
    await quedan(['e1', 's2', 's1'], [String(ANIO), String(ANIO), null], 'y guarda los dos');
    await p.m.locator('#anios-buscar').fill('zzzz');
    comprobar(await p.m.locator('.anios-vacio').isVisible(), 'si no hay ninguno lo dice');
});

await caso('aviso', 'La línea: desde 10, y se quita para siempre', [], {}, async (page) => {
    const poner = async (n) => {
        await crear(Array.from({ length: n - await pendientes() }, (_, i) => [`p${n}-${i}`, `Libro ${n} ${i}`, 'Alguien']));
        await page.waitForFunction((t) => document.getElementById('anios-linea-texto').textContent.startsWith(`${t} `), n);
    };
    const linea = page.locator('#anios-linea');
    await poner(9);
    comprobar(!(await linea.isVisible()), 'con 9 no sale');
    comprobar(!(await page.locator('#anios-btn').evaluate((b) => b.hidden)), 'pero está en Más');
    await poner(10);
    comprobar(await linea.isVisible(), 'con 10 sí');
    await page.evaluate(() => document.getElementById('vista-toggle').click());
    comprobar(await linea.isVisible(), 'también en la estantería');
    await page.evaluate(() => document.getElementById('vista-toggle').click());
    await page.click('#anios-linea-quitar');
    comprobar(!(await linea.isVisible()), 'la ✕ la quita');
    await page.reload();
    await page.waitForFunction(() => document.getElementById('anios-linea-texto').textContent.startsWith('10 '));
    comprobar(!(await linea.isVisible()), 'y no vuelve al recargar');
    await page.click('#menu-btn').catch(() => {});
    await page.click('#anios-btn');
    comprobar(await page.locator('#anios-modal').isVisible(), 'desde Más se sigue abriendo');
});

await caso('borrado', 'Un libro borrado en otro dispositivo', DOCE, {}, async (page, p, ctx) => {
    await p.abrir();
    // Con fecha puesta en otro dispositivo deja de estar elegido: no se pisa.
    await p.fila('b1');
    await pedir(`/books/${MARCA}-b1?updateMask.fieldPaths=fechaFin`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({ fechaFin: '2015' }) }) });
    await p.salen(['b1']);
    comprobar(!(await p.m.locator('#anios-elegir').isVisible()), 'lo fechado en otro dispositivo deja de estar elegido');
    await p.grupo('Laura Gallego');
    await p.fila('e1');
    await ctx.setOffline(true);
    await pedir(`/books/${MARCA}-e1`, { method: 'DELETE' });
    await p.boton(ANIO);
    await ctx.setOffline(false);
    await page.getByText('1 libro no se ha podido guardar').waitFor({ timeout: 60000 });
    await quedan(['s1', 's2', 's3', 'e1'], [...Array(3).fill(String(ANIO)), null], 'los demás entran, y avisa del que no');
    comprobar(await p.ultimo() === `Último cambio: 3 libros en ${ANIO}`, 'deshacer cuenta solo los guardados');
});

await caso('sinred', 'Sin conexión', DOCE, {}, async (page, p, ctx) => {
    await p.abrir();
    await ctx.setOffline(true);
    await p.grupo('Laura Gallego');
    await p.boton(ANIO);
    await p.salen(['s1', 's2', 's3']);
    comprobar(true, 'salen de la lista al momento');
    await ctx.setOffline(false);
    let ok;
    for (let i = 0; i < 200 && !ok; i++) { ok = (await fechas(['s1', 's2', 's3'])).every((f) => f === String(ANIO)); await page.waitForTimeout(200); }
    comprobar(ok, 'y se guardan al volver la conexión');
});

await caso('muchos', 'Con más de 200', Array.from({ length: 210 }, (_, i) => [`m${i}`, `Tomo ${i}`, `Autor ${String(i % 40).padStart(2, '0')}`]), MOVIL, async (page, p) => {
    let envios = 0;
    // Solo los de libros: un logro recién ganado manda el suyo.
    page.on('request', (r) => {
        const cuerpo = decodeURIComponent((r.postData() ?? '').replace(/\+/g, ' '));
        if (/Write\/channel/.test(r.url()) && /"writes":\[\{/.test(cuerpo) && /documents\/books\//.test(cuerpo)) envios++;
    });
    const t = await page.evaluate(async () => {
        const inicio = performance.now();
        document.getElementById('anios-linea-abrir').click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const abierta = performance.now();
        document.querySelector('#anios-modal .anios-casilla').click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return [abierta - inicio, performance.now() - abierta].map(Math.round);
    });
    console.log(`  · abrir ${t[0]} ms, marcar uno ${t[1]} ms`);
    await p.boton('Quitar selección');
    await page.waitForFunction(() => document.querySelector('#anios-lista').scrollHeight > 9000);
    // Uno de arriba y otro de más abajo: al guardar, lo que se mira no salta.
    await p.grupo('Autor 00');
    const alto = (id) => p.casilla(id).evaluate((c) => Math.round(c.getBoundingClientRect().top));
    await p.casilla('m20').evaluate((c) => c.scrollIntoView({ block: 'center' }));
    const antes = await alto('m20');
    await p.boton(ANIO);
    await p.salen(['m0', 'm40']);
    await page.waitForTimeout(300);
    const despues = await alto('m20');
    comprobar(Math.abs(despues - antes) <= 2, `lo que se estaba mirando no salta (${antes} → ${despues})`);
    comprobar(envios === 1, `el grupo va en un solo envío (${envios})`);
    // Todos a la vez, con la búsqueda vacía: el peor caso de una cuenta grande.
    await page.evaluate(() => document.querySelectorAll('.anios-grupo-btn').forEach((b) => b.click()));
    const inicio = Date.now();
    await p.boton(ANIO - 2);
    await p.salen(['m1', 'm209']);
    console.log(`  · guardar el resto de golpe: ${Date.now() - inicio} ms`);
    await quedan(['m1', 'm99', 'm209', 'm0'], [...Array(3).fill(String(ANIO - 2)), String(ANIO)], 'entran todos');
});

await caso('teclado', 'Solo con teclado', DOCE, {}, async (page, p) => {
    await page.focus('#anios-linea-abrir');
    await page.keyboard.press('Enter');
    await p.casilla('e1').focus();
    await page.keyboard.press('Space');
    comprobar(await p.elegidos() === '1 elegido', 'espacio elige');
    await p.m.getByRole('button', { name: String(ANIO), exact: true }).focus();
    await page.keyboard.press('Enter');
    await quedan(['e1'], [String(ANIO)], 'intro guarda');
    comprobar(await page.evaluate(() => document.activeElement.id) === 'anios-deshacer', 'el foco pasa a Deshacer');
    await page.keyboard.press('Escape');
    comprobar(!(await p.m.isVisible()), 'Escape cierra');
});

await caso('amiga', 'En la biblioteca de una amiga no sale', DOCE, {}, async (page) => {
    await crear(Array.from({ length: 12 }, (_, i) => [`bea${i}`, `De Bea ${i}`, 'Alguien']), bea);
    const puestas = [];
    for (const [de, a, nombre] of [[ana, bea, 'BeaPrueba'], [bea, ana, 'AnaPrueba']]) {
        const ruta = `/users/${de}/friends/${a}`;
        if ((await pedir(ruta)).fields) continue;
        await pedir(ruta, { method: 'PATCH', body: JSON.stringify({ fields: { ...aCampos({ friendUid: a, friendUsername: nombre }), since: { timestampValue: new Date().toISOString() } } }) });
        puestas.push(ruta);
    }
    comprobar(await page.locator('#anios-linea').isVisible(), 'en la propia sí');
    await page.waitForFunction(() => document.querySelector('.btn-view'));
    await page.evaluate(() => document.querySelector('.btn-view').click());
    comprobar(!(await page.locator('#anios-linea').isVisible()), 'se quita al entrar, sin esperar a sus libros');
    await page.waitForSelector(`.book[data-id="${MARCA}-bea0"]`, { state: 'attached' });
    comprobar(!(await page.locator('#anios-linea').isVisible()) && await page.locator('#anios-btn').evaluate((b) => b.hidden), 'ni la línea ni la opción de Más');
    for (const ruta of puestas) await pedir(ruta, { method: 'DELETE' });
});

if (CAPTURAS && (!process.env.SOLO || process.env.SOLO === 'fotos')) {
    mkdirSync(CAPTURAS, { recursive: true });
    await crear([...DOCE, ...Array.from({ length: 12 }, (_, i) => [`f${i}`, `Con fecha ${i}`, 'Autora', { fechaFin: String(ANIO - (i % 3)) }]),
        ...Array.from({ length: 8 }, (_, i) => [`y${i}`, i ? `Otro libro ${i}` : 'Un título larguísimo que no cabe de ninguna manera en una sola línea', 'Zoe Autora'])]);
    for (const v of [{ n: 'escritorio-claro' }, { n: 'escritorio-oscuro', oscuro: true }, { n: 'movil-claro', ...MOVIL },
        { n: 'movil-oscuro', ...MOVIL, oscuro: true }, { n: 'movil-claro-navidad', ...MOVIL, navidad: true }]) {
        const { ctx, page } = await abrir(v);
        const p = mandos(page, v.movil);
        const foto = async (n) => { await page.waitForTimeout(500); await page.screenshot({ path: `${CAPTURAS}/${n}-${v.n}.png` }); };
        await page.waitForTimeout(1200);
        await page.locator('#libros-terminados').evaluate((el) => scrollTo({ top: el.offsetTop - 150, behavior: 'instant' }));
        await foto('1-biblioteca');
        await p.abrir();
        await foto('2-lista');
        await p.grupo('Brandon Sanderson');
        await p.fila('r0');
        await foto('3-elegir');
        await p.boton('Otro');
        await foto('4-otro');
        await p.boton(ANIO - 1);
        await p.salen(['b1', 'b2', 'r0']);
        await foto('5-guardado');
        await p.grupo('Laura Gallego');
        await foto('6-otro-grupo');
        await p.boton('Deshacer');
        await quedan(['b1'], [null], `capturas ${v.n}`);
        await ctx.close();
    }
    await borrar();
}

await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
