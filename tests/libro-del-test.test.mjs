import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libroDelTest, yaLoTiene } from '../libro-del-test.js';
import { FICHAS } from '../quiz-libros.js';
import { QUIZ_TROPOS } from '../quiz-data.js';
import { GENEROS } from '../generos.js';

const TEXTOS = [...new Set(Object.values(QUIZ_TROPOS.perfiles).flatMap((p) => p.libros))];

test('todos los libros del test se pueden guardar tal cual', () => {
    for (const texto of TEXTOS) {
        const libro = libroDelTest(texto, FICHAS);
        assert.ok(libro, texto);
        assert.equal(`${libro.title}, de ${libro.author}`, texto);
        // Los topes de validBook en firestore.rules.
        assert.ok(libro.title.length <= 300 && libro.author.length <= 200 && libro.cover.length <= 1000, texto);
        assert.ok(Number.isInteger(libro.totalPages) && libro.totalPages > 50, `${texto}: páginas`);
        assert.match(libro.cover, /^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-L\.jpg$/, `${texto}: portada`);
        assert.ok(GENEROS.includes(libro.genre), `${texto}: género ${libro.genre}`);
    }
});

test('ninguna ficha se queda huérfana si cambia un título del test', () => {
    assert.deepEqual(Object.keys(FICHAS).filter((t) => !TEXTOS.includes(t)), []);
});

test('un libro sin ficha va sin portada ni páginas; un texto raro, nada', () => {
    assert.deepEqual(libroDelTest('84, Charing Cross Road, de Helene Hanff', {}),
        { title: '84, Charing Cross Road', author: 'Helene Hanff', cover: '', totalPages: 0, genre: 'Sin género' });
    for (const mal of ['', undefined, 'Sin autor', ', de Nadie', 'Título, de ']) assert.equal(libroDelTest(mal, {}), null);
});

test('ya lo tiene: con la saga entre paréntesis y el autor al revés', () => {
    const libro = { title: 'Seis de Cuervos', author: 'Leigh Bardugo' };
    const con = (title, author) => yaLoTiene(libro, [{ title: 'Otro', author: 'X' }, { title, author }]);
    assert.ok(con('Seis de cuervos', 'Leigh Bardugo'));
    assert.ok(con('Seis de cuervos (Seis de cuervos, #1)', 'Bardugo, Leigh'));
    assert.ok(!con('Reino de ladrones', 'Leigh Bardugo'));
    assert.ok(!con('Seis de cuervos', 'Otra Persona'));
    assert.ok(!con('Seis de cuervos', undefined));
    assert.ok(!yaLoTiene(libro, []));
    assert.ok(!yaLoTiene({ title: 'Nacidos de la bruma: El imperio final', author: 'Brandon Sanderson' },
        [{ title: 'Nacidos de la bruma: El pozo de la ascensión', author: 'Brandon Sanderson' }]));
});
