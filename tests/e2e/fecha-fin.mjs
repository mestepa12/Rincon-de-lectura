// Cuándo se terminó un libro: la fecha se pone sola al acabarlo, se cambia en
// la ficha y se ve en la biblioteca.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/fecha-fin.mjs [carpeta-de-capturas]
//
// SOLO=ficha|mover|ultima|anadir|importar|copia|fallo|amiga|fotos para un caso suelto.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { fechaLocal } from '../../fecha-local.js';
import { fechaCorta, fraseLeido } from '../../fecha-fin.js';
const require = createRequire(new URL('../../package.json', import.meta.url));
const motor = require('@playwright/test')[process.env.NAVEGADOR || 'chromium'];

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
const toca = (caso) => !process.env.SOLO || process.env.SOLO === caso;
const HOY = fechaLocal();

const usuaria = (await pedir('/books/seed-anaprueba-0')).fields?.userId.stringValue;
if (!usuaria) { console.log('  ✗ faltan los datos de prueba (npm run emu:semilla)'); process.exit(1); }
const creados = [];
const crearLibro = async (sufijo, extra = {}, dueña = usuaria) => {
    const id = `${MARCA}-${sufijo}`;
    const { fechasAnteriores, ...resto } = extra;
    const fields = aCampos({ userId: dueña, title: `Libro ${sufijo}`, author: MARCA, cover: '', section: 'libros-terminados',
        totalPages: 200, currentPage: 200, notes: '', genre: 'Ficción', rating: 4, ...resto });
    if (fechasAnteriores) fields.fechasAnteriores = { arrayValue: { values: fechasAnteriores.map((f) => ({ stringValue: f })) } };
    await pedir(`/books/${id}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
    creados.push(id);
    return id;
};
const leerFechas = (f = {}) => [f.section?.stringValue, f.fechaFin?.stringValue,
    f.fechasAnteriores?.arrayValue.values?.map((v) => v.stringValue)];
const guardado = async (id) => leerFechas((await pedir(`/books/${id}`)).fields);
/** Espera a que Firestore tenga [sección, fecha, anteriores]. */
const queda = async (id, esperado, texto) => {
    let hay;
    for (let i = 0; i < 40; i++) {
        hay = JSON.stringify(await guardado(id));
        if (hay === JSON.stringify(esperado)) break;
        await new Promise((r) => setTimeout(r, 150));
    }
    comprobar(hay === JSON.stringify(esperado), `${texto} (${hay})`);
};
const deMarca = async () => (await pedir(':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'books' }],
    where: { fieldFilter: { field: { fieldPath: 'author' }, op: 'EQUAL', value: { stringValue: MARCA } } } } }) }))
    .filter((x) => x.document).map((x) => x.document);

const browser = await motor.launch();
const abrir = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false, sabotaje = null } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil,
        deviceScaleFactor: movil ? 2 : 1, colorScheme: oscuro ? 'dark' : 'light', serviceWorkers: 'block' });
    ctx.setDefaultTimeout(Number(process.env.TIEMPO) || 15000);
    await ctx.addInitScript((t) => {
        localStorage.setItem('theme', t);
        localStorage.setItem('rincon_consentimiento', JSON.stringify({ v: 1, analitica: false, fecha: Date.now() }));
    }, oscuro ? 'dark' : 'light');
    if (sabotaje) {
        await ctx.route(/\/script\.js(\?|$)/, async (r) => {
            const original = await r.fetch();
            const texto = await original.text();
            if (!texto.includes(sabotaje[0])) fallos.push('no se encuentra lo que hay que sabotear');
            await r.fulfill({ response: original, body: texto.replace(...sabotaje) });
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
const cerrarFicha = (page) => page.evaluate(() => document.getElementById('book-detail-modal').close());
/** Los mandos de uno de los cuatro selectores de fecha. */
const selector = (page, caja) => {
    const c = page.locator(caja);
    const boton = c.locator('.fecha-fin-fila button');
    return {
        texto: () => c.locator('.fecha-fin-texto').innerText(),
        boton,
        visible: () => c.isVisible(),
        elegir: async (nombre, valor) => {
            if (!(await c.locator('.fecha-fin-editor').isVisible())) await boton.click();
            await c.getByLabel(nombre, { exact: true }).selectOption(String(valor));
        },
        opciones: (nombre) => c.getByLabel(nombre, { exact: true }).locator('option').allInnerTexts(),
        atajo: async (nombre) => {
            if (!(await c.locator('.fecha-fin-editor').isVisible())) await boton.click();
            await c.getByRole('button', { name: nombre, exact: true }).click();
        },
    };
};
const enTarjeta = (page, id) => page.evaluate((x) =>
    document.querySelector(`.book[data-id="${x}"] .book-fecha`)?.textContent ?? null, id);
const verTarjeta = async (page, id, esperado, texto) => {
    const ok = await page.waitForFunction(([x, e]) =>
        (document.querySelector(`.book[data-id="${x}"] .book-fecha`)?.textContent ?? null) === e, [id, esperado], { timeout: 6000 })
        .then(() => true, () => false);
    comprobar(ok, `${texto} (${await enTarjeta(page, id)})`);
};
const mover = async (page, id, seccion) => {
    await abrirFicha(page, id);
    await page.selectOption('#move-book-select', seccion);
};
const guardarFicha = async (page) => {
    await page.click('#save-details-btn');
    // La ficha se cierra al acabar de guardar: abrir otra antes la cerraría.
    await page.waitForFunction(() => !document.getElementById('book-detail-modal').open);
};
const caso = async (nombre, titulo, prueba, opciones) => {
    if (!toca(nombre)) return;
    console.log(`\n▶ ${titulo}\n`);
    const { ctx, page } = await abrir(opciones);
    try { await prueba(page, ctx); } catch (e) { comprobar(false, `${titulo}: ${e.message.split('\n').slice(0, 4).join(' ')}`); }
    await ctx.close();
};

await caso('ficha', 'En la ficha', async (page) => {
    const id = await crearLibro('ficha');
    await abrirFicha(page, id);
    const f = selector(page, '#detail-fecha');
    comprobar(await f.texto() === '¿Cuándo lo leíste?' && await f.boton.innerText() === 'Poner fecha', 'sin fecha, la pregunta');
    comprobar(await enTarjeta(page, id) === null, 'y nada en la tarjeta');
    await f.elegir('Año', 2019);
    await queda(id, ['libros-terminados', '2019', undefined], 'basta con el año');
    await verTarjeta(page, id, 'Leído: 2019', 'la tarjeta enseña el año');
    await f.elegir('Mes', 2);
    comprobar((await f.opciones('Día')).length === 29, 'febrero de 2019 tiene 28 días');
    await f.elegir('Día', 5);
    await queda(id, ['libros-terminados', '2019-02-05', undefined], 'y se puede afinar hasta el día');
    comprobar(await f.texto() === 'Leído el 5 de febrero de 2019', 'la ficha lo dice');
    await verTarjeta(page, id, 'Leído: feb 2019', 'la tarjeta, abreviado');
    await f.elegir('Año', 2018);
    await queda(id, ['libros-terminados', '2018', undefined], 'cambiar el año olvida el mes y el día');
    const [a, m, dia] = HOY.split('-').map(Number);
    await f.atajo('Hoy');
    await queda(id, ['libros-terminados', HOY, undefined], '«Hoy»');
    await f.boton.click();
    comprobar((await f.opciones('Año'))[1] === String(a) && (await f.opciones('Mes')).length === m + 1 &&
        (await f.opciones('Día')).length === dia + 1, 'no ofrece fechas futuras');
    await f.atajo('Quitar fecha');
    await queda(id, ['libros-terminados', undefined, undefined], 'quitarla borra el campo');
    await cerrarFicha(page);
    const leyendo = await crearLibro('leyendo', { section: 'leyendo-ahora', currentPage: 20, fechaFin: '2020' });
    await abrirFicha(page, leyendo);
    comprobar(!(await f.visible()), 'fuera de Terminados no sale');
    comprobar(await enTarjeta(page, leyendo) === null, 'ni en la tarjeta');
});

await caso('mover', 'Al moverlo desde la ficha', async (page) => {
    const [leyendo, pendiente, viejo, releido] = await Promise.all([
        crearLibro('m1', { section: 'leyendo-ahora', currentPage: 50 }),
        crearLibro('m2', { section: 'proximas-lecturas', currentPage: 0 }),
        crearLibro('m3', { section: 'lista-deseos', currentPage: 0 }),
        crearLibro('m4', { section: 'leyendo-ahora', currentPage: 50, fechaFin: '2024-05', fechasAnteriores: ['2019'] })]);
    const f = selector(page, '#mover-fecha');
    await mover(page, leyendo, 'libros-abandonados');
    comprobar(!(await f.visible()), 'a otra sección no se pregunta');
    await page.selectOption('#move-book-select', 'libros-terminados');
    comprobar(await f.texto() === fraseLeido(HOY), 'desde Leyendo ahora propone hoy');
    await guardarFicha(page);
    await queda(leyendo, ['libros-terminados', HOY, undefined], 'y lo guarda');
    await verTarjeta(page, leyendo, `Leído: ${fechaCorta(HOY)}`, 'se ve en la tarjeta');
    await mover(page, pendiente, 'libros-terminados');
    comprobar(await f.texto() === '¿Cuándo lo leíste?', 'desde otra sección no se inventa nada');
    await guardarFicha(page);
    await queda(pendiente, ['libros-terminados', undefined, undefined], 'y entra sin fecha');
    await mover(page, viejo, 'libros-terminados');
    await f.elegir('Año', 2015);
    comprobar((await guardado(viejo))[0] === 'lista-deseos', 'elegir la fecha no guarda hasta pulsar Guardar');
    await guardarFicha(page);
    await queda(viejo, ['libros-terminados', '2015', undefined], 'se puede poner antes de guardar');
    await mover(page, releido, 'libros-terminados');
    await guardarFicha(page);
    await queda(releido, ['libros-terminados', HOY, ['2019', '2024-05']], 'una relectura conserva las otras');
    await abrirFicha(page, releido);
    const lista = page.locator('#detail-fechas-anteriores li');
    comprobar((await lista.allTextContents()).join('|') === 'También: 2019Quitar|También: mayo de 2024Quitar', 'y la ficha las enseña');
    await lista.first().getByRole('button').click();
    await queda(releido, ['libros-terminados', HOY, ['2024-05']], 'se puede quitar una');
    await lista.first().getByRole('button').click();
    await queda(releido, ['libros-terminados', HOY, undefined], 'y la última borra el campo');
    comprobar(await lista.count() === 0, 'la lista desaparece');
});

await caso('ultima', 'Al llegar a la última página', async (page) => {
    const [a, b] = await Promise.all([1, 2].map((n) => crearLibro(`u${n}`, { section: 'leyendo-ahora', currentPage: 190 })));
    const f = selector(page, '#finish-fecha');
    const acabar = async (id) => {
        await abrirFicha(page, id);
        await page.fill('#current-page', '200');
        await guardarFicha(page);
        await page.waitForSelector('#finish-book-modal[open]');
    };
    await acabar(a);
    comprobar(await f.texto() === fraseLeido(HOY), 'propone hoy');
    await page.click('#finish-confirm-btn');
    await queda(a, ['libros-terminados', HOY, undefined], 'y lo guarda');
    await acabar(b);
    await f.elegir('Año', 2023);
    await page.click('#finish-confirm-btn');
    await queda(b, ['libros-terminados', '2023', undefined], 'se puede cambiar en el mismo aviso');
});

await caso('anadir', 'Al añadir un libro', async (page) => {
    const f = selector(page, '#add-fecha');
    const anadir = async (titulo, seccion, anio, cambio) => {
        await page.evaluate(() => { document.getElementById('add-book-modal').showModal(); document.getElementById('manual-data-details').open = true; });
        await page.fill('#title', titulo);
        await page.fill('#author', MARCA);
        await page.fill('#total-pages', '100');
        await page.selectOption('#section', seccion);
        if (anio) await f.elegir('Año', anio);
        if (cambio) await page.selectOption('#section', cambio);
        const visible = await f.visible();
        const texto = visible ? await f.texto() : null;
        await page.click('#add-book-form button[type=submit]');
        await page.waitForSelector('#add-book-modal', { state: 'hidden' });
        return texto;
    };
    comprobar(await anadir('Con año', 'libros-terminados', 2012) === 'Leído en 2012', 'se pregunta si entra terminado');
    comprobar(!(await page.evaluate(() => { const c = document.getElementById('add-fecha'); return !c.hidden; })), 'al acabar se esconde');
    comprobar(await anadir('Sin año', 'libros-terminados') === '¿Cuándo lo leíste?', 'el siguiente no hereda la fecha');
    comprobar(await anadir('Deseo', 'lista-deseos') === null, 'en otra sección no se pregunta');
    await anadir('Arrepentida', 'libros-terminados', 2012, 'lista-deseos');
    const hay = Object.fromEntries((await deMarca()).map((d) => [d.fields.title.stringValue, d.fields.fechaFin?.stringValue ?? null]));
    comprobar(hay['Con año'] === '2012' && hay['Sin año'] === null && hay.Deseo === null && hay.Arrepentida === null, `y se guarda solo en los terminados (${JSON.stringify(hay)})`);
});

const importar = async (page, csv, boton) => {
    await page.setInputFiles('#import-csv', { name: 'libros.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.locator('dialog.app-dialog[open] .app-dialog-confirm', { hasText: boton }).click();
};
await caso('importar', 'Al importar de Goodreads', async (page) => {
    await importar(page, ['Title,Author,ISBN13,My Rating,Number of Pages,Date Read,Exclusive Shelf',
        `Con fecha,${MARCA},9780000000001,5,100,2021/07/04,read`, `Sin fecha,${MARCA},9780000000002,5,100,,read`,
        `Futura,${MARCA},9780000000003,5,100,2099/01/01,read`].join('\n'), 'Añadir');
    await page.getByText('3 libros importados').waitFor();
    const hay = Object.fromEntries((await deMarca()).map((d) => [d.fields.title.stringValue, d.fields.fechaFin?.stringValue ?? null]));
    comprobar(hay['Con fecha'] === '2021-07-04' && hay['Sin fecha'] === null && hay.Futura === null, `entra la fecha del CSV (${JSON.stringify(hay)})`);
});

await caso('copia', 'Papelera y copia en CSV', async (page) => {
    const id = await crearLibro('copia', { fechaFin: '2022-08', fechasAnteriores: ['2010', '2015-03-02'] });
    await page.waitForSelector(`.book[data-id="${id}"]`, { state: 'attached' });
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('export-csv-btn').click())]);
    const csv = readFileSync(await descarga.path(), 'utf8');
    comprobar(csv.split('\r\n')[0].endsWith('Fecha de fin,Fechas anteriores') && csv.includes('2022-08,2010; 2015-03-02'), 'la copia lleva las fechas');
    await abrirFicha(page, id);
    await page.click('#delete-book-modal-btn');
    // Pide teclear el título (o una palabra genérica): se copia de lo que diga.
    const dialogo = page.locator('dialog.app-dialog[open]');
    const palabra = (await dialogo.innerText()).includes('Libro copia') ? 'Libro copia' : 'borrar';
    await dialogo.locator('input').fill(palabra);
    await dialogo.locator('.app-dialog-confirm').click();
    let borrado;
    for (let i = 0; i < 40 && !borrado; i++) { borrado = (await pedir(`/papelera/${id}`)).fields; await page.waitForTimeout(150); }
    comprobar(JSON.stringify(leerFechas(borrado).slice(1)) === '["2022-08",["2010","2015-03-02"]]', 'la papelera también');
    await pedir(`/papelera/${id}`, { method: 'DELETE' });
    await page.waitForTimeout(800);
    // Solo su fila: el CSV lleva la biblioteca entera.
    const lineas = csv.split('\r\n');
    await importar(page, [lineas[0], lineas.find((l) => l.startsWith('Libro copia,'))].join('\r\n'), 'Añadir 1 libros');
    await page.getByText('Restaurados 1 libro').waitFor();
    const vuelto = (await deMarca()).find((d) => d.fields.title.stringValue === 'Libro copia');
    comprobar(JSON.stringify(leerFechas(vuelto?.fields)) === '["libros-terminados","2022-08",["2010","2015-03-02"]]', 'y al restaurar la copia vuelven');
});

await caso('fallo', 'Si no se puede guardar', async (page) => {
    const id = await crearLibro('fallo', { fechaFin: '2018' });
    await abrirFicha(page, id);
    const f = selector(page, '#detail-fecha');
    await f.elegir('Año', 2020);
    await page.getByText('No se pudo guardar la fecha').waitFor();
    comprobar(await f.texto() === 'Leído en 2018', 'avisa y la ficha vuelve a la de antes');
}, { sabotaje: ["await updateDoc(doc(db, 'books', bookId), cambios);", "throw new Error('sabotaje');"] });

await caso('amiga', 'En la biblioteca de una amiga', async (page) => {
    const bea = (await pedir('/books/seed-beaprueba-3')).fields.userId.stringValue;
    const puestas = [];
    for (const [de, a, nombre] of [[usuaria, bea, 'BeaPrueba'], [bea, usuaria, 'AnaPrueba']]) {
        const ruta = `/users/${de}/friends/${a}`;
        if ((await pedir(ruta)).fields) continue;
        await pedir(ruta, { method: 'PATCH', body: JSON.stringify({ fields: { ...aCampos({ friendUid: a, friendUsername: nombre }), since: { timestampValue: new Date().toISOString() } } }) });
        puestas.push(ruta);
    }
    const [con, sin] = await Promise.all([crearLibro('con', { fechaFin: '2023-04-10', fechasAnteriores: ['2011'] }, bea), crearLibro('sin', {}, bea)]);
    await page.waitForFunction(() => document.querySelector('.btn-view'));
    await page.evaluate(() => document.querySelector('.btn-view').click());
    await abrirFicha(page, con);
    const f = selector(page, '#detail-fecha');
    comprobar(await f.texto() === 'Leído el 10 de abril de 2023', 've cuándo lo leyó');
    comprobar(await page.locator('#detail-fecha-section button').filter({ visible: true }).count() === 0, 'sin poder cambiarlo');
    comprobar(/También: 2011/.test(await page.locator('#detail-fechas-anteriores').innerText()), 'y las relecturas');
    await cerrarFicha(page);
    await abrirFicha(page, sin);
    comprobar(!(await page.locator('#detail-fecha-section').isVisible()), 'si no hay fecha, no se le pregunta');
    for (const ruta of puestas) await pedir(ruta, { method: 'DELETE' });
});

if (CAPTURAS && toca('fotos')) {
    mkdirSync(CAPTURAS, { recursive: true });
    const [a, b, c] = await Promise.all([crearLibro('Leviatán', { fechaFin: '2026-11-08', fechasAnteriores: ['2019'] }),
        crearLibro('La noche', { fechaFin: '2019' }), crearLibro('Brooklyn', { section: 'leyendo-ahora', currentPage: 190 })]);
    for (const v of [{ n: 'escritorio-claro' }, { n: 'escritorio-oscuro', oscuro: true },
        { n: 'movil-claro', ancho: 390, alto: 844, movil: true }, { n: 'movil-oscuro', ancho: 390, alto: 844, movil: true, oscuro: true }]) {
        const { ctx, page } = await abrir(v);
        const foto = async (n) => { await page.waitForTimeout(500); await page.screenshot({ path: `${CAPTURAS}/${n}-${v.n}.png` }); };
        await page.locator(`.book[data-id="${b}"]`).evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
        await foto('biblioteca');
        await abrirFicha(page, a);
        await selector(page, '#detail-fecha').boton.click();
        await page.locator('#detail-fecha-section').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await foto('ficha');
        await cerrarFicha(page);
        await mover(page, c, 'libros-terminados');
        await page.locator('#mover-fecha').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await foto('mover');
        await page.selectOption('#move-book-select', 'leyendo-ahora');
        await page.fill('#current-page', '200');
        await guardarFicha(page);
        await page.waitForSelector('#finish-book-modal[open]');
        await foto('ultima');
        await page.click('#finish-cancel-btn');
        await page.evaluate(() => document.getElementById('add-book-modal').showModal());
        await page.selectOption('#section', 'libros-terminados');
        await selector(page, '#add-fecha').boton.click();
        await page.locator('#add-fecha').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await foto('anadir');
        await ctx.close();
        await pedir(`/books/${c}?updateMask.fieldPaths=currentPage`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({ currentPage: 190 }) }) });
    }
    console.log(`\n  Capturas en ${CAPTURAS}`);
}

for (const id of new Set([...creados, ...(await deMarca()).map((d) => d.name.split('/').pop())])) await pedir(`/books/${id}`, { method: 'DELETE' });
await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
