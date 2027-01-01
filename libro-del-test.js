// El libro que recomienda el test (quiz.js), de la tarjeta a la biblioteca.
//
// En el test los libros son solo texto, «Título, de Autor». Sus páginas y su
// portada están en quiz-libros.js. Sin DOM ni Firebase, para probarlo solo.
import { slugLibro } from './libro-identidad.js';

/**
 * Un libro del test con lo que hace falta para guardarlo.
 * @param {string} texto «Título, de Autor».
 * @param {object} fichas Ver FICHAS en quiz-libros.js.
 * @return {{title: string, author: string, cover: string, totalPages: number, genre: string}|null}
 *     null si el texto no tiene esa forma. Sin ficha (un test publicado en
 *     Firestore con libros nuevos) va sin portada ni páginas.
 */
export function libroDelTest(texto, fichas) {
    const corte = String(texto || '').lastIndexOf(', de ');
    if (corte < 1) return null;
    const title = texto.slice(0, corte).trim();
    const author = texto.slice(corte + 5).trim();
    if (!title || !author) return null;
    const { portada = '', paginas = 0, genero = 'Sin género' } = fichas[texto] || {};
    return { title, author, cover: portada, totalPages: paginas, genre: genero };
}

// Goodreads mete la saga entre paréntesis: «Seis de cuervos (Seis de cuervos, #1)».
const titulo = (libro) => slugLibro(String(libro.title || '').replace(/\([^)]*\)/g, ''), '');
const apellido = (autor) => slugLibro(String(autor || '').trim().split(/\s+/).pop(), '').slice(0, -1);

/**
 * ¿Está ya en la biblioteca? Mismo título, y el apellido aparece en el autor
 * («Rowling, J. K.» y «J. K. Rowling» son la misma persona).
 * @param {{title: string, author: string}} libro El del test.
 * @param {object[]} biblioteca Los libros que ya tiene.
 * @return {boolean}
 */
export const yaLoTiene = (libro, biblioteca) => biblioteca.some((b) =>
    titulo(b) === titulo(libro) && slugLibro(b.author, '').includes(apellido(libro.author)));

// --- El recado para la biblioteca ------------------------------------------
const CLAVE = 'rincon_libro_del_test';

/**
 * @param {string} title
 * @param {boolean} primero Si la biblioteca estaba vacía.
 */
export function dejarRecado(title, primero) {
    try { sessionStorage.setItem(CLAVE, JSON.stringify({ title, primero })); } catch { /* solo se pierde el aviso */ }
}

/** Lo lee y lo borra: vale para una visita. @return {{title: string, primero: boolean}|null} */
export function recogerRecado() {
    try {
        const recado = JSON.parse(sessionStorage.getItem(CLAVE));
        sessionStorage.removeItem(CLAVE);
        return typeof recado?.title === 'string' ? { title: recado.title, primero: recado.primero === true } : null;
    } catch { return null; }
}
