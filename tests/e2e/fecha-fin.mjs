// Cuándo se empezó y se terminó un libro: las fechas se ponen solas, se cambian
// en la ficha y la de fin se ve en la biblioteca.
//
// Con los emuladores y el dev server en marcha:
//   npm run dev:emu          (en otra terminal)
//   npm run emu:semilla      (la primera vez)
//   node tests/e2e/fecha-fin.mjs [carpeta-de-capturas]
//
// SOLO=ficha|mover|ultima|anadir|importar|copia|fallo|amiga|inicio|empezar|terminar|orden|pendiente|recomendar|fotos
// para un caso suelto.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { fechaLocal } from '../../fecha-local.js';
import { fechaCorta, fraseEmpezado, fraseLeido } from '../../fecha-fin.js';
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
/** Espera a que Firestore tenga ese inicio, y devuelve si lo tiene. */
const quedaInicio = async (id, esperado, texto) => {
    let hay;
    for (let i = 0; i < 40; i++) {
        hay = (await pedir(`/books/${id}`)).fields?.fechaInicio?.stringValue;
        if (hay === esperado) break;
        await new Promise((r) => setTimeout(r, 150));
    }
    comprobar(hay === esperado, `${texto} (${hay})`);
};
const deMarca = async () => (await pedir(':runQuery', { method: 'POST', body: JSON.stringify({ structuredQuery: {
    from: [{ collectionId: 'books' }],
    where: { fieldFilter: { field: { fieldPath: 'author' }, op: 'EQUAL', value: { stringValue: MARCA } } } } }) }))
    .filter((x) => x.document).map((x) => x.document);

const browser = await motor.launch();
const abrir = async ({ ancho = 1280, alto = 800, oscuro = false, movil = false, sabotaje = null, tema = null } = {}) => {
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
    if (tema) {
        await page.goto(`${APP}/biblioteca.html?fecha-tema=${tema}`);
        await page.waitForSelector('.book');
    }
    return { ctx, page };
};
const abrirFicha = async (page, id) => {
    await page.waitForSelector(`.book[data-id="${id}"]`, { state: 'attached' });
    await page.evaluate((x) => document.querySelector(`.book[data-id="${x}"]`).click(), id);
    await page.waitForSelector('#book-detail-modal[open]');
};
const cerrarFicha = (page) => page.evaluate(() => document.getElementById('book-detail-modal').close());
/** Los mandos de un selector de fecha. */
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
    // El inicio: en los que entran empezados o terminados.
    const i = selector(page, '#add-inicio');
    const conInicio = async (titulo, seccion, cambio) => {
        await page.evaluate(() => { document.getElementById('add-book-modal').showModal(); document.getElementById('manual-data-details').open = true; });
        const deEntrada = await page.locator('#section').inputValue() === 'leyendo-ahora' && await i.texto() === '¿Cuándo lo empezaste?' && await i.visible();
        await page.fill('#title', titulo);
        await page.fill('#author', MARCA);
        await page.fill('#total-pages', '100');
        await page.selectOption('#section', seccion);
        await i.elegir('Año', 2014);
        if (cambio) await page.selectOption('#section', cambio);
        return deEntrada;
    };
    const enviar = async () => { await page.click('#add-book-form button[type=submit]'); await page.waitForSelector('#add-book-modal', { state: 'hidden' }); };
    await conInicio('Empezado', 'leyendo-ahora');
    await enviar();
    await page.getByRole('button', { name: 'Ahora no' }).click(); // ¿por qué página vas?
    comprobar(await conInicio('Los dos', 'libros-terminados'), 'el siguiente vuelve a preguntar el inicio, vacío');
    await f.elegir('Año', 2013);
    await page.click('#add-book-form button[type=submit]');
    await page.getByText('Corrige una de las dos').first().waitFor();
    comprobar(await page.locator('#add-book-modal').isVisible(), 'si no cuadran, no lo añade');
    await f.elegir('Año', 2016);
    await enviar();
    await conInicio('Al final no', 'leyendo-ahora', 'lista-deseos');
    comprobar(!(await i.visible()), 'en Deseos no se pregunta el inicio');
    await enviar();
    const inicios = Object.fromEntries((await deMarca()).map((d) => [d.fields.title.stringValue, d.fields.fechaInicio?.stringValue ?? null]));
    comprobar(inicios.Empezado === '2014' && inicios['Los dos'] === '2014' && inicios['Al final no'] === null && inicios['Con año'] === null, `y se guarda donde toca (${JSON.stringify(inicios)})`);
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
    const id = await crearLibro('copia', { fechaInicio: '2022-07-15', fechaFin: '2022-08', fechasAnteriores: ['2010', '2015-03-02'] });
    await page.waitForSelector(`.book[data-id="${id}"]`, { state: 'attached' });
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('export-csv-btn').click())]);
    const csv = readFileSync(await descarga.path(), 'utf8');
    comprobar(csv.split('\r\n')[0].endsWith('Fecha de inicio,Fecha de fin,Fechas anteriores') && csv.includes('2022-07-15,2022-08,2010; 2015-03-02'), 'la copia lleva las fechas');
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
    comprobar(borrado?.fechaInicio?.stringValue === '2022-07-15', 'con el inicio');
    await pedir(`/papelera/${id}`, { method: 'DELETE' });
    await page.waitForTimeout(800);
    // Solo su fila: el CSV lleva la biblioteca entera.
    const lineas = csv.split('\r\n');
    await importar(page, [lineas[0], lineas.find((l) => l.startsWith('Libro copia,'))].join('\r\n'), 'Añadir 1 libros');
    await page.getByText('Restaurados 1 libro').waitFor();
    const vuelto = (await deMarca()).find((d) => d.fields.title.stringValue === 'Libro copia');
    comprobar(JSON.stringify(leerFechas(vuelto?.fields)) === '["libros-terminados","2022-08",["2010","2015-03-02"]]', 'y al restaurar la copia vuelven');
    comprobar(vuelto?.fields.fechaInicio?.stringValue === '2022-07-15', 'el inicio también');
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
    const [con, sin, suyo] = await Promise.all([crearLibro('con', { fechaInicio: '2023-04-01', fechaFin: '2023-04-10', fechasAnteriores: ['2011'] }, bea), crearLibro('sin', {}, bea),
        crearLibro('suyo', { section: 'leyendo-ahora', currentPage: 9 }, bea)]);
    // Buscar y pulsar de una vez: la lista de amigas se repinta al cargar.
    await page.waitForFunction(() => { const b = document.querySelector('.btn-view'); b?.click(); return Boolean(b); });
    await abrirFicha(page, con);
    const f = selector(page, '#detail-fecha');
    comprobar(await f.texto() === 'Leído el 10 de abril de 2023', 've cuándo lo leyó');
    comprobar(await selector(page, '#detail-inicio').texto() === 'Empezado el 1 de abril de 2023', 'y cuándo lo empezó');
    comprobar(await page.locator('#detail-fecha-section button').filter({ visible: true }).count() === 0, 'sin poder cambiarlo');
    comprobar(/También: 2011/.test(await page.locator('#detail-fechas-anteriores').innerText()), 'y las relecturas');
    await cerrarFicha(page);
    await abrirFicha(page, sin);
    comprobar(!(await page.locator('#detail-fecha-section').isVisible()), 'si no hay fecha, no se le pregunta');
    await cerrarFicha(page);
    await abrirFicha(page, suyo);
    comprobar(!(await page.locator('#detail-fecha-section').isVisible()), 'ni cuándo empezó el que está leyendo');
    for (const ruta of puestas) await pedir(ruta, { method: 'DELETE' });
});

await caso('inicio', 'El inicio, en la ficha', async (page) => {
    const [leyendo, terminado, pendiente] = await Promise.all([
        crearLibro('i1', { section: 'leyendo-ahora', currentPage: 20, fechaFin: '2020' }),
        crearLibro('i2'), crearLibro('i3', { section: 'proximas-lecturas', currentPage: 0 })]);
    const i = selector(page, '#detail-inicio');
    await abrirFicha(page, leyendo);
    comprobar(await i.texto() === '¿Cuándo lo empezaste?' && !(await selector(page, '#detail-fecha').visible()), 'leyéndolo, solo se pregunta el inicio');
    await i.elegir('Año', HOY.slice(0, 4));
    await quedaInicio(leyendo, HOY.slice(0, 4), 'se guarda al elegirlo, aunque lo leyera antes en 2020');
    comprobar(!(await page.locator('#detail-fecha-section .fecha-fin-aviso').isVisible()), 'sin avisar de nada');
    await i.atajo('Hoy');
    await quedaInicio(leyendo, HOY, '«Hoy»');
    comprobar(await i.texto() === fraseEmpezado(HOY), 'la ficha lo dice');
    await i.atajo('Quitar fecha');
    await quedaInicio(leyendo, undefined, 'quitarlo borra el campo');
    await queda(leyendo, ['leyendo-ahora', '2020', undefined], 'y no toca lo demás');
    await cerrarFicha(page);
    await abrirFicha(page, terminado);
    await i.elegir('Año', 2015);
    await quedaInicio(terminado, '2015', 'en un terminado también');
    await verTarjeta(page, terminado, null, 'y no sale en la tarjeta');
    await cerrarFicha(page);
    await abrirFicha(page, pendiente);
    comprobar(!(await page.locator('#detail-fecha-section').isVisible()), 'sin empezar no se pregunta');
});

await caso('empezar', 'Al pasarlo a Leyendo ahora', async (page) => {
    const [nuevo, dejado, releido, vuelto, quitado] = await Promise.all([
        crearLibro('e1', { section: 'proximas-lecturas', currentPage: 0 }),
        crearLibro('e2', { section: 'libros-abandonados', currentPage: 40, fechaInicio: '2024-03' }),
        crearLibro('e3', { fechaInicio: '2020-01', fechaFin: '2020-02' }),
        crearLibro('e4', { fechaInicio: '2021-05-06', fechaFin: HOY }),
        crearLibro('e5', { fechaInicio: '2020-01', fechaFin: '2020-02' })]);
    const i = selector(page, '#mover-inicio');
    await mover(page, nuevo, 'leyendo-ahora');
    comprobar(await i.texto() === fraseEmpezado(HOY) && !(await selector(page, '#mover-fecha').visible()), 'propone hoy, y el fin no se pregunta');
    await guardarFicha(page);
    await quedaInicio(nuevo, HOY, 'y lo guarda');
    await mover(page, dejado, 'leyendo-ahora');
    comprobar(await i.texto() === 'Empezado en marzo de 2024', 'uno abandonado conserva el suyo');
    await guardarFicha(page);
    await queda(dejado, ['leyendo-ahora', undefined, undefined], 'al retomarlo');
    await quedaInicio(dejado, '2024-03', 'y no cambia');
    await mover(page, releido, 'leyendo-ahora');
    await guardarFicha(page);
    await quedaInicio(releido, HOY, 'al releer, el inicio es el nuevo');
    await queda(releido, ['leyendo-ahora', '2020-02', undefined], 'y el fin de antes sigue');
    await mover(page, vuelto, 'leyendo-ahora');
    await guardarFicha(page);
    await queda(vuelto, ['leyendo-ahora', HOY, undefined], 'devolver uno recién terminado');
    await quedaInicio(vuelto, '2021-05-06', 'conserva su inicio');
    await mover(page, quitado, 'leyendo-ahora');
    await i.atajo('Quitar fecha');
    await guardarFicha(page);
    await quedaInicio(quitado, undefined, 'si se quita al releer, no se queda el viejo');
});

await caso('terminar', 'Al terminarlo', async (page) => {
    const [a, b, c] = await Promise.all([1, 2, 3].map((n) =>
        crearLibro(`t${n}`, { section: 'leyendo-ahora', currentPage: 190, ...(n < 3 ? { fechaInicio: '2024-03' } : {}) })));
    await mover(page, a, 'libros-terminados');
    comprobar(await selector(page, '#mover-inicio').texto() === 'Empezado en marzo de 2024', 'al moverlo salen las dos');
    // Cambiar el de arriba con el destino ya elegido: el de abajo no puede devolver el viejo.
    await selector(page, '#detail-inicio').elegir('Año', 2023);
    await quedaInicio(a, '2023', 'el de la ficha se guarda');
    await guardarFicha(page);
    await queda(a, ['libros-terminados', HOY, undefined], 'pasa a Terminados');
    await quedaInicio(a, '2023', 'con el inicio que se acaba de poner');
    const acabar = async (id) => {
        await abrirFicha(page, id);
        await page.fill('#current-page', '200');
        await guardarFicha(page);
        await page.waitForSelector('#finish-book-modal[open]');
    };
    const [i, f] = ['#finish-inicio', '#finish-fecha'].map((x) => selector(page, x));
    await acabar(b);
    comprobar(await i.texto() === 'Empezado en marzo de 2024', 'en la última página también');
    await f.elegir('Año', 2022);
    await page.click('#finish-confirm-btn');
    comprobar(await page.locator('#finish-book-modal').isVisible() && await page.locator('#finish-book-modal .fecha-fin-aviso').isVisible(), 'si no cuadran, no lo mueve y lo dice');
    await i.elegir('Año', 2022);
    await page.click('#finish-confirm-btn');
    await queda(b, ['libros-terminados', '2022', undefined], 'corregidas, sí');
    await quedaInicio(b, '2022', 'con las dos');
    await acabar(c);
    await page.click('#finish-confirm-btn');
    await queda(c, ['libros-terminados', HOY, undefined], 'sin inicio también se termina');
    await quedaInicio(c, undefined, 'y no se inventa');
});

await caso('orden', 'Un inicio posterior al fin', async (page) => {
    const [id, otro] = await Promise.all([crearLibro('o1', { fechaInicio: '2022-03', fechaFin: '2022-04-10' }),
        crearLibro('o2', { section: 'leyendo-ahora', currentPage: 9, fechaInicio: '2024-03' })]);
    await abrirFicha(page, id);
    const [i, f] = ['#detail-inicio', '#detail-fecha'].map((x) => selector(page, x));
    const aviso = page.locator('#detail-fecha-section .fecha-fin-aviso');
    await f.elegir('Año', 2018);
    comprobar(await aviso.isVisible(), 'avisa');
    await page.waitForTimeout(700);
    comprobar(JSON.stringify(await guardado(id)) === '["libros-terminados","2022-04-10",null]', 'y no guarda');
    await i.elegir('Año', 2017);
    comprobar(!(await aviso.isVisible()), 'al corregir la otra se quita');
    await queda(id, ['libros-terminados', '2018', undefined], 'y se guarda el fin');
    await quedaInicio(id, '2017', 'y el inicio');
    await cerrarFicha(page);
    await mover(page, otro, 'libros-terminados');
    await selector(page, '#mover-fecha').elegir('Año', 2021);
    await page.click('#save-details-btn');
    await page.getByText('Corrige una de las dos').first().waitFor();
    await page.waitForTimeout(700);
    comprobar(await page.locator('#book-detail-modal').isVisible() && (await guardado(otro))[0] === 'leyendo-ahora', 'al mover tampoco se guarda');
    await page.selectOption('#move-book-select', 'leyendo-ahora');
    await guardarFicha(page);
    await quedaInicio(otro, '2024-03', 'y si se deja donde estaba, no pasa nada');
});

await caso('pendiente', 'Al devolverlo a Próximas', async (page) => {
    const [viejo, deHoy] = await Promise.all([
        crearLibro('p1', { section: 'leyendo-ahora', currentPage: 0, fechaInicio: '2024-03' }),
        crearLibro('p2', { section: 'leyendo-ahora', currentPage: 0, fechaInicio: HOY })]);
    const dialogo = page.locator('dialog.app-dialog[open]');
    await mover(page, viejo, 'proximas-lecturas');
    await page.click('#save-details-btn');
    comprobar((await dialogo.innerText()).includes('marzo de 2024'), 'avisa de que se borra el inicio');
    await dialogo.getByRole('button', { name: 'Cancelar' }).click();
    await page.waitForFunction(() => document.getElementById('move-book-select').value === 'leyendo-ahora');
    comprobar((await guardado(viejo))[0] === 'leyendo-ahora', 'se puede cancelar');
    await page.selectOption('#move-book-select', 'proximas-lecturas');
    await page.click('#save-details-btn');
    await dialogo.locator('.app-dialog-confirm').click();
    await queda(viejo, ['proximas-lecturas', undefined, undefined], 'al aceptar se mueve');
    await quedaInicio(viejo, undefined, 'sin inicio');
    await page.waitForFunction(() => !document.getElementById('book-detail-modal').open);
    await mover(page, deHoy, 'proximas-lecturas');
    await guardarFicha(page);
    await queda(deHoy, ['proximas-lecturas', undefined, undefined], 'el de hoy, sin preguntar');
    await quedaInicio(deHoy, undefined, 'y también se borra');
});

await caso('recomendar', 'Empezar uno recomendado', async (page) => {
    const id = await crearLibro('recomendado', { section: 'proximas-lecturas', currentPage: 0 });
    await page.waitForSelector(`.book[data-id="${id}"]`, { state: 'attached' });
    await page.evaluate(() => document.getElementById('recommend-btn').click());
    const suyo = page.locator('#recommend-list > *', { hasText: 'Libro recomendado' }).getByRole('button', { name: /Empezar a leerlo/ });
    for (let n = 0; n < 40 && !(await suyo.count()); n++) {
        await page.waitForTimeout(150);
        if (await page.locator('.recommend-action').count() && !(await suyo.count())) await page.click('#reshuffle-recommend-btn');
    }
    await suyo.click();
    await queda(id, ['leyendo-ahora', undefined, undefined], 'pasa a Leyendo ahora');
    await quedaInicio(id, HOY, 'empezado hoy');
});

if (CAPTURAS && toca('fotos')) {
    mkdirSync(CAPTURAS, { recursive: true });
    const [a, c, d] = await Promise.all([crearLibro('Leviatán', { fechaInicio: '2026-10-20', fechaFin: '2026-11-08', fechasAnteriores: ['2019'] }),
        crearLibro('Brooklyn', { section: 'leyendo-ahora', currentPage: 190, fechaInicio: '2026-12-03' }),
        crearLibro('Solaris', { section: 'proximas-lecturas', currentPage: 0 })]);
    const MOVIL = { ancho: 390, alto: 844, movil: true };
    // Siempre con fecha: en diciembre, el tema normal saldría de Navidad.
    const [NORMAL, NAVIDAD, HALLOWEEN] = ['2026-11-15', '2026-12-20', '2026-10-25'];
    const centrar = (page, caja) => page.locator(caja).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const vistas = [{ n: 'escritorio-claro' }, { n: 'escritorio-oscuro', oscuro: true },
        { n: 'movil-claro', ...MOVIL }, { n: 'movil-oscuro', ...MOVIL, oscuro: true },
        { n: 'movil-halloween-claro', ...MOVIL, tema: HALLOWEEN }, { n: 'movil-halloween-oscuro', ...MOVIL, tema: HALLOWEEN, oscuro: true },
        { n: 'movil-navidad-claro', ...MOVIL, tema: NAVIDAD }, { n: 'movil-navidad-oscuro', ...MOVIL, tema: NAVIDAD, oscuro: true }];
    for (const v of vistas) {
        const { ctx, page } = await abrir({ tema: NORMAL, ...v });
        const foto = async (n) => { await page.waitForTimeout(500); await page.screenshot({ path: `${CAPTURAS}/${n}-${v.n}.png` }); };
        await abrirFicha(page, c);
        await centrar(page, '#detail-fecha-section');
        await foto('1-leyendo');
        await cerrarFicha(page);
        await mover(page, d, 'leyendo-ahora');
        await centrar(page, '#mover-inicio');
        await foto('2-empezar');
        await cerrarFicha(page);
        await abrirFicha(page, a);
        await selector(page, '#detail-inicio').boton.click();
        await centrar(page, '#detail-fecha-section');
        await foto('3-terminado');
        await selector(page, '#detail-inicio').elegir('Mes', 12);
        await foto('4-no-cuadran');
        await cerrarFicha(page);
        await mover(page, c, 'libros-terminados');
        await centrar(page, '#mover-fecha');
        await foto('5-mover');
        await page.selectOption('#move-book-select', 'leyendo-ahora');
        await page.fill('#current-page', '200');
        await guardarFicha(page);
        await page.waitForSelector('#finish-book-modal[open]');
        await foto('6-ultima');
        await page.click('#finish-cancel-btn');
        await page.evaluate(() => document.getElementById('add-book-modal').showModal());
        await page.selectOption('#section', 'libros-terminados');
        await centrar(page, '#add-inicio');
        await foto('7-anadir');
        await ctx.close();
        await pedir(`/books/${c}?updateMask.fieldPaths=currentPage`, { method: 'PATCH', body: JSON.stringify({ fields: aCampos({ currentPage: 190 }) }) });
    }
    console.log(`\n  Capturas en ${CAPTURAS}`);
}

for (const id of new Set([...creados, ...(await deMarca()).map((d) => d.name.split('/').pop())])) await pedir(`/books/${id}`, { method: 'DELETE' });
await browser.close();
console.log(fallos.length ? `\n✗ ${fallos.length} fallos:\n  - ${fallos.join('\n  - ')}` : '\n✓ todo bien');
process.exitCode = fallos.length ? 1 : 0;
