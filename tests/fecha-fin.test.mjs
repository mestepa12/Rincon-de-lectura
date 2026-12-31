// Fechas de inicio y fin de un libro: precisión variable, textos, relecturas, CSV y que
// el formato sea el mismo que exigen las reglas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    FORMATO_FECHA_FIN, MAX_FECHAS_ANTERIORES, partesDeFecha, esFechaFin, componerFecha, topesDeFecha,
    fechaEnTexto, fraseLeido, fechaCorta, propuestaAlTerminar, fechasAlTerminar, limpiarAnteriores, fechaDeGoodreads,
    cambioDeInicio, enOrden, fraseEmpezado, propuestaAlEmpezar,
} from '../fecha-fin.js';
import { COLUMNAS_EXPORTACION, filaGoodreadsALibro, filaPropiaALibro } from '../csv-formato.js';
import { soloCamposDeLibro } from '../papelera.js';

const HOY = '2027-01-15';
const MALAS = ['', '27', '2027-1', '2027-13', '2027-00', '2027-02-30', '2025-02-29', '2027-01-32', '2027-01-15T10:00',
    '15/01/2027', '0000', null, undefined, 2027, {}, '<b>2027</b>'];

test('admite día, mes o solo año, y nada más', () => {
    assert.deepEqual(partesDeFecha('2026-12-29'), { anio: 2026, mes: 12, dia: 29 });
    assert.deepEqual(partesDeFecha('2026-12'), { anio: 2026, mes: 12, dia: 0 });
    assert.deepEqual(partesDeFecha('2019'), { anio: 2019, mes: 0, dia: 0 });
    assert.ok(partesDeFecha('2024-02-29'));
    for (const f of MALAS) assert.equal(partesDeFecha(f), null, String(f));
});

test('no puede ser futura; el año y el mes en curso sí valen', () => {
    for (const f of ['2027', '2027-01', '2027-01-15', '1960']) assert.equal(esFechaFin(f, HOY), true, f);
    for (const f of ['2028', '2027-02', '2027-01-16', ...MALAS]) assert.equal(esFechaFin(f, HOY), false, String(f));
});

test('componer: sin año no hay fecha y sin mes no hay día', () => {
    assert.equal(componerFecha({ anio: 2024, mes: 3, dia: 5 }), '2024-03-05');
    assert.equal(componerFecha({ anio: 2024, mes: 3, dia: 0 }), '2024-03');
    assert.equal(componerFecha({ anio: 2024, mes: 0, dia: 5 }), '2024');
    assert.equal(componerFecha({ anio: 0, mes: 3, dia: 5 }), '');
    assert.equal(componerFecha({ anio: 2024, mes: 2, dia: 31 }), '2024-02');
});

test('los desplegables no llegan más allá de hoy', () => {
    assert.deepEqual(topesDeFecha(2027, 1, HOY), { meses: 1, dias: 15 });
    assert.deepEqual(topesDeFecha(2026, 1, HOY), { meses: 12, dias: 31 });
    assert.deepEqual(topesDeFecha(2024, 2, HOY), { meses: 12, dias: 29 });
    assert.equal(topesDeFecha(2027, 1, '2027-02-03').dias, 31);
});

test('textos según lo que se sepa; lo que no es una fecha no se enseña', () => {
    assert.equal(fechaEnTexto('2026-12-09'), '9 de diciembre de 2026');
    assert.equal(fraseLeido('2026-12-09'), 'Leído el 9 de diciembre de 2026');
    assert.equal(fraseLeido('2026-12'), 'Leído en diciembre de 2026');
    assert.equal(fraseLeido('2019'), 'Leído en 2019');
    assert.deepEqual(['2026-12-09', '2026-12', '2019'].map(fechaCorta), ['dic 2026', 'dic 2026', '2019']);
    assert.deepEqual(['2026-12-09', '2026-12', '2019'].map(fraseEmpezado),
        ['Empezado el 9 de diciembre de 2026', 'Empezado en diciembre de 2026', 'Empezado en 2019']);
    for (const f of MALAS) assert.equal(`${fechaEnTexto(f)}${fraseLeido(f)}${fraseEmpezado(f)}${fechaCorta(f)}`, '');
});

test('propone hoy solo si se estaba leyendo', () => {
    assert.equal(propuestaAlTerminar({ section: 'leyendo-ahora' }, HOY), HOY);
    assert.equal(propuestaAlTerminar({ section: 'leyendo-ahora', fechaFin: '2024' }, HOY), HOY);
    for (const section of ['proximas-lecturas', 'lista-deseos', 'libros-abandonados']) {
        assert.equal(propuestaAlTerminar({ section }, HOY), '');
        assert.equal(propuestaAlTerminar({ section, fechaFin: '2024' }, HOY), '2024');
    }
});

test('sacarlo de Terminados y devolverlo el mismo mes no es una relectura', () => {
    assert.equal(propuestaAlTerminar({ section: 'leyendo-ahora', fechaFin: '2027-01' }, HOY), '2027-01');
    assert.equal(propuestaAlTerminar({ section: 'leyendo-ahora', fechaFin: HOY }, HOY), HOY);
    // Con solo el año no se sabe: se trata como otra lectura.
    assert.equal(propuestaAlTerminar({ section: 'leyendo-ahora', fechaFin: '2027' }, HOY), HOY);
});

test('inicio: hoy al empezar o releer; si ya estaba empezado, el que tuviera', () => {
    for (const section of ['proximas-lecturas', 'lista-deseos', 'libros-terminados']) {
        assert.equal(propuestaAlEmpezar({ section }, HOY), HOY, section);
        assert.equal(propuestaAlEmpezar({ section, fechaInicio: '2024-01', fechaFin: '2024-02' }, HOY), HOY, section);
    }
    assert.equal(propuestaAlEmpezar({ section: 'libros-abandonados' }, HOY), '');
    assert.equal(propuestaAlEmpezar({ section: 'libros-abandonados', fechaInicio: '2024-01' }, HOY), '2024-01');
    assert.equal(propuestaAlEmpezar({ section: 'libros-abandonados', fechaInicio: 'ayer' }, HOY), '');
});

test('inicio: devolver a Leyendo ahora lo que se acaba de terminar no es releer', () => {
    const terminado = { section: 'libros-terminados', fechaInicio: '2026-12-20' };
    for (const fechaFin of [HOY, '2027-01']) assert.equal(propuestaAlEmpezar({ ...terminado, fechaFin }, HOY), '2026-12-20', fechaFin);
    for (const fechaFin of ['2027', '2026-12', '2027-01-14']) assert.equal(propuestaAlEmpezar({ ...terminado, fechaFin }, HOY), HOY, fechaFin);
});

test('inicio: solo se escribe si cambia, y quitarlo borra el campo', () => {
    assert.deepEqual(cambioDeInicio({}, HOY), { fechaInicio: HOY });
    assert.deepEqual(cambioDeInicio({ fechaInicio: '2024' }, HOY), { fechaInicio: HOY });
    assert.deepEqual(cambioDeInicio({ fechaInicio: '2024' }, ''), { fechaInicio: null });
    assert.deepEqual([cambioDeInicio({}, ''), cambioDeInicio({ fechaInicio: HOY }, HOY)], [{}, {}]);
});

test('el inicio no va después del fin, comparando solo lo que se sepa de los dos', () => {
    for (const [i, f] of [['2024-05-03', '2024-05-03'], ['2024-05-03', '2024-05'], ['2024-05-03', '2024'], ['2024', '2024-01-01'],
        ['2023-12-31', '2024-01-01'], ['', '2024'], ['2024', ''], [undefined, undefined], ['x', '2024']]) {
        assert.equal(enOrden(i, f), true, `${i} → ${f}`);
    }
    for (const [i, f] of [['2024-05-04', '2024-05-03'], ['2024-06', '2024-05-30'], ['2024-06-01', '2024-05'], ['2025-01-01', '2024'], ['2025', '2024']]) {
        assert.equal(enOrden(i, f), false, `${i} → ${f}`);
    }
});

test('una relectura guarda la fecha vieja; corregirla desde otra sección, no', () => {
    const leyendo = { section: 'leyendo-ahora' };
    assert.deepEqual(fechasAlTerminar(leyendo, HOY), { fechaFin: HOY });
    assert.deepEqual(fechasAlTerminar({ ...leyendo, fechaFin: '2024-05' }, HOY),
        { fechaFin: HOY, fechasAnteriores: ['2024-05'] });
    assert.deepEqual(fechasAlTerminar({ ...leyendo, fechaFin: '2024-05', fechasAnteriores: ['2019'] }, HOY),
        { fechaFin: HOY, fechasAnteriores: ['2019', '2024-05'] });
    assert.deepEqual(fechasAlTerminar({ section: 'lista-deseos', fechaFin: '2024' }, '2023'), { fechaFin: '2023' });
});

test('sin fecha elegida, o con la misma, no se escribe nada', () => {
    assert.deepEqual(fechasAlTerminar({ section: 'leyendo-ahora', fechaFin: '2024' }, ''), {});
    assert.deepEqual(fechasAlTerminar({ section: 'leyendo-ahora', fechaFin: HOY }, HOY), {});
});

test('las anteriores: válidas, sin repetir, ordenadas y las últimas 20', () => {
    assert.deepEqual(limpiarAnteriores(['2024', 'x', '2019-05', '2024', null]), ['2019-05', '2024']);
    assert.deepEqual(limpiarAnteriores('2024'), []);
    const muchas = limpiarAnteriores(Array.from({ length: 25 }, (_, i) => String(1990 + i)));
    assert.deepEqual([muchas.length, muchas[0], muchas.at(-1)], [MAX_FECHAS_ANTERIORES, '1995', '2014']);
});

test('Goodreads: AAAA/MM/DD; lo ambiguo, lo futuro y lo vacío se ignoran', () => {
    assert.equal(fechaDeGoodreads('2024/03/05', HOY), '2024-03-05');
    assert.equal(fechaDeGoodreads(' 2024-3-5 ', HOY), '2024-03-05');
    for (const f of ['', undefined, '05/03/2024', '2030/01/01', '2024/02/31', 'Mar 5, 2024']) {
        assert.equal(fechaDeGoodreads(f, HOY), '', String(f));
    }
});

test('importar de Goodreads: solo los leídos llevan fecha, y sin fecha no va el campo', () => {
    const libro = (extra) => filaGoodreadsALibro({ Title: 'T', 'Exclusive Shelf': 'read', 'Date Read': '2024/03/05', ...extra }).libro;
    assert.equal(libro().fechaFin, '2024-03-05');
    assert.ok(!('fechaFin' in libro({ 'Date Read': '' })));
    assert.ok(!('fechaFin' in libro({ 'Exclusive Shelf': 'currently-reading' })));
});

test('CSV propio: ida y vuelta, y las copias antiguas siguen valiendo', () => {
    assert.ok(COLUMNAS_EXPORTACION.includes('Fecha de fin') && COLUMNAS_EXPORTACION.includes('Fechas anteriores'));
    const leer = (extra) => filaPropiaALibro({ Título: 'T', Estado: 'Terminados', ...extra }).libro;
    const l = leer({ 'Fecha de fin': '2024-03', 'Fechas anteriores': '2019; 2021-05-01' });
    assert.equal(l.fechaFin, '2024-03');
    assert.deepEqual(l.fechasAnteriores, ['2019', '2021-05-01']);
    for (const vieja of [leer(), leer({ 'Fecha de fin': 'mar-24', 'Fechas anteriores': '' })]) {
        assert.ok(!('fechaFin' in vieja) && !('fechasAnteriores' in vieja));
    }
});

test('CSV propio: el inicio también vuelve, salvo si contradice al fin', () => {
    assert.ok(COLUMNAS_EXPORTACION.includes('Fecha de inicio'));
    const inicio = (Estado, i, f) => filaPropiaALibro({ Título: 'T', Estado, 'Fecha de inicio': i, 'Fecha de fin': f }).libro.fechaInicio;
    assert.equal(inicio('Terminados', '2024-03', '2024-04-01'), '2024-03');
    assert.equal(inicio('Terminados', '2024-03', ''), '2024-03');
    assert.equal(inicio('Terminados', '2024-05', '2024-04-01'), undefined);
    // Releyéndolo: el fin es de la vez anterior.
    assert.equal(inicio('Leyendo ahora', '2024-05', '2024-04-01'), '2024-05');
    for (const mala of ['', 'mar-24', undefined]) assert.ok(!('fechaInicio' in filaPropiaALibro({ Título: 'T', 'Fecha de inicio': mala }).libro));
});

test('la papelera se lleva las fechas', () => {
    const fechas = { fechaInicio: '2023', fechaFin: '2024', fechasAnteriores: ['2019'] };
    assert.deepEqual(soloCamposDeLibro({ id: 'x', ...fechas }), fechas);
});

test('el formato y el tope son los de firestore.rules', () => {
    const reglas = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.ok(reglas.includes(`matches('^${FORMATO_FECHA_FIN}$')`));
    assert.ok(reglas.includes(`matches('^${FORMATO_FECHA_FIN}(,${FORMATO_FECHA_FIN})*$')`));
    assert.ok(reglas.includes(`d.fechasAnteriores.size() <= ${MAX_FECHAS_ANTERIORES}`));
});
