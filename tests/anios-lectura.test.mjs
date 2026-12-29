import test from 'node:test';
import assert from 'node:assert/strict';
import {
    agruparPorAutor, aniosParaElegir, guardarEnLotes, resumenPorAnio, sinFecha,
    textoElegidos, textoFallidos, textoQuedan, textoUltimo,
} from '../anios-lectura.js';

const T = 'libros-terminados';
const libro = (title, author, extra = {}) => ({ id: title, title, author, section: T, ...extra });

test('faltan los terminados sin fecha, y ninguno más', () => {
    const todos = [libro('a', 'x'), libro('b', 'x', { fechaFin: '2023' }), libro('c', 'x', { fechaFin: '' }),
        libro('d', 'x', { fechaFin: 'ayer' }), libro('e', 'x', { section: 'leyendo-ahora' })];
    assert.deepEqual(sinFecha(todos).map((l) => l.id), ['a', 'c', 'd']);
});

test('por autor y título, con las variantes de un nombre juntas y sin autor al final', () => {
    const g = agruparPorAutor([libro('Suelto', ''), libro('Zeta', 'Ángel Paz'), libro('Tomo 10', 'laura gallego'),
        libro('Tomo 2', 'Laura Gallego '), libro('Raro'), libro('Uno', 'Bea')]);
    assert.deepEqual(g.map((x) => [x.autor, x.libros.map((l) => l.title)]), [
        ['Ángel Paz', ['Zeta']], ['Bea', ['Uno']], ['laura gallego', ['Tomo 2', 'Tomo 10']], ['', ['Raro', 'Suelto']]]);
});

test('la búsqueda mira título y autor sin importar acentos ni mayúsculas', () => {
    const lista = [libro('Tríada', 'Laura Gallego'), libro('Momo', 'Michael Ende')];
    const busca = (q) => agruparPorAutor(lista, q).flatMap((g) => g.libros.map((l) => l.title));
    assert.deepEqual(busca('triada'), ['Tríada']);
    assert.deepEqual(busca(' ENDE '), ['Momo']);
    assert.deepEqual(busca('zzz'), []);
});

test('el resumen cuenta por año, del último hacia atrás, y junta los antiguos', () => {
    assert.equal(resumenPorAnio([libro('a', 'x')]), '');
    assert.equal(resumenPorAnio([libro('a', 'x', { fechaFin: '2023' }), libro('b', 'x', { fechaFin: '2025-03-02' }),
        libro('c', 'x', { fechaFin: '2023-01' }), libro('d', 'x', { fechaFin: '2020', section: 'leyendo-ahora' })]),
    '2025: 1 · 2023: 2');
    const ocho = Array.from({ length: 8 }, (_, i) => libro(`l${i}`, 'x', { fechaFin: String(2010 + i) }));
    assert.equal(resumenPorAnio(ocho), '2017: 1 · 2016: 1 · 2015: 1 · 2014: 1 · 2013: 1 · 2012: 1 · antes: 2');
});

test('cinco años a mano y el resto hasta 1940, sin futuros ni saltos', () => {
    const { recientes, otros } = aniosParaElegir('2027-01-15');
    assert.deepEqual(recientes, [2027, 2026, 2025, 2024, 2023]);
    assert.equal(otros[0], 2022);
    assert.equal(otros.at(-1), 1940);
});

test('textos: singular, plural y lo que no se ve', () => {
    assert.match(textoQuedan(1), /^Queda 1 sin fecha/);
    assert.match(textoQuedan(187), /^Quedan 187 sin fecha/);
    assert.match(textoQuedan(0), /^Todos/);
    assert.equal(textoElegidos(1), '1 elegido');
    assert.equal(textoElegidos(3, 1), '3 elegidos, 1 fuera de la búsqueda');
    assert.equal(textoUltimo(1, 2023), 'Último cambio: 1 libro en 2023');
    assert.equal(textoUltimo(3, 2023), 'Último cambio: 3 libros en 2023');
    assert.match(textoFallidos(1), /^1 libro no se ha podido/);
    assert.match(textoFallidos(2), /^2 libros no se han podido/);
});

const muchos = (n) => Array.from({ length: n }, (_, i) => i);
const callado = (t) => t.mock.method(console, 'error', () => {});

test('818 libros van en tres lotes', async () => {
    const lotes = [];
    const r = await guardarEnLotes(muchos(818), { enviar: async (l) => { lotes.push(l.length); } });
    assert.deepEqual(lotes, [400, 400, 18]);
    assert.equal(r.hechos.length, 818);
    assert.deepEqual(r.fallidos, []);
});

test('un libro que ya no existe no deja fuera a los demás', async (t) => {
    callado(t);
    const r = await guardarEnLotes(muchos(200), { enviar: async (l) => { if (l.includes(77)) throw new Error('not-found'); } });
    assert.deepEqual(r.fallidos, [77]);
    assert.equal(new Set(r.hechos).size, 199);
});

test('si no entra nada, no se prueban cientos uno a uno', async (t) => {
    callado(t);
    let envios = 0;
    const r = await guardarEnLotes(muchos(200), { enviar: async () => { envios++; throw new Error('permission-denied'); } });
    assert.equal(envios, 1 + 8);
    assert.equal(r.fallidos.length, 200);
});

test('lo que ha recibido otra orden mientras fallaba no se reintenta, y lo demás sí', async (t) => {
    callado(t);
    const lotes = [];
    const conOtraOrden = new Set();
    const r = await guardarEnLotes(muchos(3), {
        vigente: (x) => !conOtraOrden.has(x),
        enviar: async (l) => { lotes.push(l); if (lotes.length === 1) { conOtraOrden.add(1); throw new Error('x'); } },
    });
    assert.deepEqual(lotes, [[0, 1, 2], [0, 2]]);
    assert.deepEqual(r, { hechos: [0, 2], fallidos: [] });
});

test('si tarda, avisa y sigue esperando a que entre', async () => {
    let avisos = 0;
    const r = await guardarEnLotes([1], { espera: 5, alTardar: () => { avisos++; },
        enviar: () => new Promise((seguir) => setTimeout(seguir, 40)) });
    assert.equal(avisos, 1);
    assert.deepEqual(r.hechos, [1]);
});
