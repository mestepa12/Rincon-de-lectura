// La lista de géneros y la traducción de las categorías de los buscadores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    GENEROS, SIN_GENERO, OTRO_GENERO, MAX_GENERO,
    generoDesdeCategoria, generoEscrito, generoParaEstadisticas, opcionesDeGenero,
} from '../generos.js';

const valores = (actual) => opcionesDeGenero(actual).map((o) => o.valor);

test('la lista no repite géneros y todos caben en las reglas', () => {
    assert.equal(new Set(GENEROS).size, GENEROS.length);
    assert.ok(GENEROS.every((g) => g.length <= MAX_GENERO));
    const reglas = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.equal(Number(reglas.match(/d\.genre\.size\(\) <= (\d+)/)[1]), MAX_GENERO);
});

test('«Fiction» a secas es Ficción: el dato no se pierde', () => {
    assert.ok(GENEROS.includes('Ficción'));
    assert.equal(generoDesdeCategoria('Fiction'), 'Ficción');
    assert.equal(generoDesdeCategoria('Fiction / General'), 'Ficción');
});

test('las categorías habituales de Google se traducen', () => {
    for (const [categoria, genero] of [
        ['Juvenile Fiction', 'Juvenil'], ['Young Adult Fiction', 'Juvenil'],
        ['Science Fiction', 'Ciencia Ficción'], ['Biography & Autobiography', 'Biografía'],
        ['Self-Help', 'Autoayuda'], ['Comics & Graphic Novels', 'Cómic y Manga'],
        ['History', 'Historia'], ['Body, Mind & Spirit', 'Religión y Espiritualidad'],
        ['  fantasy ', 'Fantasía'],
    ]) assert.equal(generoDesdeCategoria(categoria), genero, categoria);
});

test('de una ruta gana el tramo más concreto que Ficción', () => {
    assert.equal(generoDesdeCategoria('Fiction / Fantasy / Epic'), 'Fantasía');
    assert.equal(generoDesdeCategoria('Fiction / Thrillers / Suspense'), 'Thriller');
    assert.equal(generoDesdeCategoria('Juvenile Fiction / Fantasy & Magic'), 'Juvenil');
});

test('un género ya en español entra con la forma de la lista', () => {
    assert.equal(generoDesdeCategoria('novela romántica'), 'Novela Romántica');
    assert.equal(generoDesdeCategoria('Ciencia ficcion'), 'Ciencia Ficción');
});

test('lo que no se reconoce se conserva; lo vacío es Sin género', () => {
    assert.equal(generoDesdeCategoria('Mothers and sons'), 'Mothers and sons');
    assert.equal(generoDesdeCategoria('constructor'), 'constructor');
    for (const v of ['', '   ', null, undefined, 'Sin género']) assert.equal(generoDesdeCategoria(v), SIN_GENERO);
});

test('nada pasa del tope de las reglas ni acaba en medio emoji', () => {
    assert.equal(generoDesdeCategoria('x'.repeat(101)).length, 100);
    assert.equal(generoEscrito('x'.repeat(101)).length, 100);
    assert.equal(generoEscrito('x'.repeat(100)).length, 100);
    assert.equal(generoEscrito(`${'x'.repeat(99)}😀`), 'x'.repeat(99));
});

test('lo escrito a mano: igual que uno de la lista, el de la lista', () => {
    assert.equal(generoEscrito(' fantasia '), 'Fantasía');
    assert.equal(generoEscrito('Romantasy'), 'Romantasy');
    // Lo escrito no se traduce: si pone «Fantasy» es lo que quiere.
    assert.equal(generoEscrito('Fantasy'), 'Fantasy');
    for (const v of ['', '  ', null, undefined]) assert.equal(generoEscrito(v), '');
});

test('en las estadísticas, «Fiction» cuenta como Ficción y el resto no cambia', () => {
    for (const g of ['Fiction', 'fiction', ' FICTION ', 'Ficción']) assert.equal(generoParaEstadisticas(g), 'Ficción');
    for (const g of ['Juvenile Fiction', 'Ciencia ficción', 'Romantasy']) assert.equal(generoParaEstadisticas(g), g);
    for (const g of ['', null, undefined, SIN_GENERO]) assert.equal(generoParaEstadisticas(g), null);
});

test('las opciones: Sin género primero, Otro… al final, sin repetidos', () => {
    const v = valores();
    assert.equal(v[0], SIN_GENERO);
    assert.equal(v.at(-1), OTRO_GENERO);
    assert.equal(v.length, GENEROS.length + 2);
    assert.deepEqual(valores(SIN_GENERO), v);
    assert.deepEqual(valores('Fantasía'), v);
});

test('un género guardado fuera de la lista sale tal cual, una vez', () => {
    // «Ciencia ficción» con minúscula no es igual que el de la lista: se
    // respeta, porque abrir y guardar no debe cambiar el libro.
    for (const g of ['Fiction', 'Ciencia ficción', ' raro ']) {
        assert.equal(valores(g)[1], g);
        assert.equal(valores(g).length, GENEROS.length + 3);
    }
});
