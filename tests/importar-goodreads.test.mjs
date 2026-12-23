// De una fila del CSV de Goodreads a un libro que las reglas aceptan.
// Un solo libro fuera de los topes tumba su lote entero (hasta 400 libros).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITES_LIBRO, filaGoodreadsALibro } from '../csv-formato.js';

const fila = (extra = {}) => ({
    Title: 'Dune', Author: 'Frank Herbert', ISBN: '=""', ISBN13: '="9788401352836"',
    'My Rating': '5', 'Number of Pages': '680', 'Exclusive Shelf': 'read',
    Bookshelves: '', 'My Review': '', ...extra,
});
const libro = (extra) => filaGoodreadsALibro(fila(extra)).libro;

test('una fila normal sale igual que siempre', () => {
    assert.deepEqual(filaGoodreadsALibro(fila({ 'My Review': ' Me gustó.<br/>Como [b:Emma|1|x|2] de [a:Austen|3|y][x:z] ' })), {
        isbn: '9788401352836',
        libro: {
            title: 'Dune', author: 'Frank Herbert', section: 'libros-terminados',
            totalPages: 680, currentPage: 0, rating: 5,
            notes: 'Me gustó.<br/>Como <i>Emma</i> de Austen', googleLink: '', importedFrom: 'goodreads',
        },
    });
});

test('los estantes van a su sección; los propios, a Próximas lecturas', () => {
    const seccion = (e, b = '') => libro({ 'Exclusive Shelf': e, Bookshelves: b }).section;
    assert.equal(seccion('currently-reading'), 'leyendo-ahora');
    assert.equal(seccion('to-read'), 'lista-deseos');
    assert.equal(seccion('favoritos'), 'proximas-lecturas');
    assert.equal(seccion('constructor'), 'proximas-lecturas');
    assert.equal(seccion('', 'to-read, favoritos'), 'lista-deseos');
});

test('sin título no hay libro; las columnas que falten no rompen nada', () => {
    assert.equal(filaGoodreadsALibro(fila({ Title: '   ' })), null);
    assert.equal(filaGoodreadsALibro({ Title: 'Solo título' }).libro.author, '');
});

test('título y autor se recortan al tope, y en el tope no se tocan', () => {
    assert.equal(libro({ Title: 'a'.repeat(301) }).title.length, 300);
    assert.equal(libro({ Title: 'a'.repeat(300) }).title.length, 300);
    assert.equal(libro({ Author: 'b'.repeat(201) }).author.length, 200);
    assert.equal(libro({ 'My Review': 'c'.repeat(9000) }).notes.length, 2000);
});

test('el recorte no deja medio emoji', () => {
    const { title } = libro({ Title: `${'a'.repeat(299)}📚 y más` });
    assert.equal(title, 'a'.repeat(299));
});

test('páginas y valoración imposibles no salen de los topes', () => {
    const paginas = (n) => libro({ 'Number of Pages': n }).totalPages;
    assert.equal(paginas('100000'), 100000);
    for (const malo of ['100001', '-5', '9'.repeat(40), 'muchas', '']) assert.equal(paginas(malo), 0, malo);
    const nota = (n) => libro({ 'My Rating': n }).rating;
    assert.equal(nota('9'), 5);
    assert.equal(nota('-1'), 0);
});

test('un ISBN larguísimo se ignora: con él la URL de la portada no cabría', () => {
    assert.equal(filaGoodreadsALibro(fila({ ISBN13: '9'.repeat(2000) })).isbn, '');
    assert.equal(filaGoodreadsALibro(fila({ ISBN13: '', ISBN: '="840135283X"' })).isbn, '840135283X');
});

test('los topes son los de firestore.rules', () => {
    const reglas = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    for (const [campo, max] of Object.entries(LIMITES_LIBRO)) {
        const m = reglas.match(new RegExp(`d\\.${campo}(?:\\.size\\(\\))? <= (\\d+)`));
        assert.ok(m, `no se encontró el tope de ${campo} en firestore.rules`);
        assert.equal(Number(m[1]), max, campo);
    }
});
