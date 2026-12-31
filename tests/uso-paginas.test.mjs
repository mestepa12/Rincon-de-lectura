import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIA, aCero, resumir } from '../scripts/lib/uso-paginas.mjs';

const AHORA = Date.UTC(2026, 11, 31);
const hace = (dias) => AHORA - dias * DIA;

test('a cero: página 0 y sin sesiones de esta lectura', () => {
  const libro = { currentPage: 0, totalPages: 300 };
  assert.equal(aCero(libro, []), true);
  assert.equal(aCero({ ...libro, currentPage: 1 }, []), false);
  assert.equal(aCero(libro, [{ startAtMs: 1, pageEnd: 20 }]), false);
  // Relectura: la última sesión acabó el libro, aunque lleguen desordenadas.
  assert.equal(aCero(libro, [{ startAtMs: 2, pageEnd: 300 }, { startAtMs: 1, pageEnd: 20 }]), true);
  // Sin total de páginas no se puede saber que lo acabó.
  assert.equal(aCero({ currentPage: 0, totalPages: 0 }, [{ startAtMs: 1, pageEnd: 20 }]), false);
});

// a: apunta con cronómetro y sigue. b: apuntó a mano, dejó de apuntar y siguió
// entrando. c: nunca apuntó y sigue entrando. d: se fue el primer día.
// e: solo tiene libros en otras secciones. f: sin libros. g: sin cuenta.
// h: sigue viva a los 7 días sin apuntar, pero no llega a los 30.
const cuenta = (alta, acceso) => ({ alta: hace(alta), ultimoAcceso: hace(acceso) });
const libro = (id, uid, mas) => ({
  id, uid, section: 'leyendo-ahora', currentPage: 0, totalPages: 300, creado: hace(100), tocado: hace(100), ...mas,
});
const datos = {
  cuentas: new Map([
    ['a', cuenta(100, 1)], ['b', cuenta(120, 5)], ['c', cuenta(100, 20)], ['d', cuenta(100, 99.9)],
    ['e', cuenta(5, 1)], ['f', cuenta(200, 200)], ['h', cuenta(100, 80)],
  ]),
  perfiles: [
    { uid: 'a', ultimaPagina: hace(2), libros: 3 }, { uid: 'b', ultimaPagina: hace(50), libros: 2 },
    { uid: 'c', ultimaPagina: null, libros: 4 }, { uid: 'd', ultimaPagina: null, libros: 1 },
    { uid: 'e', ultimaPagina: null, libros: 9 }, { uid: 'f', ultimaPagina: null, libros: 0 },
    { uid: 'g', ultimaPagina: null, libros: 1 }, { uid: 'h', ultimaPagina: null, libros: 1 },
  ],
  sesiones: [
    { uid: 'a', bookId: 'a1', startAtMs: hace(98), pageEnd: 40 },
    // De otra cuenta y anterior a todas: fija el estreno del cronómetro.
    { uid: 'z', bookId: 'borrado', startAtMs: hace(110), pageEnd: 10 },
  ],
  libros: [
    libro('a1', 'a', { currentPage: 40 }),
    libro('b1', 'b', { creado: hace(60), tocado: hace(30) }),
    libro('b2', 'b', { section: 'libros-abandonados', currentPage: 90 }),
    libro('c1', 'c', { totalPages: 0 }),
    libro('c2', 'c', { creado: hace(22), tocado: hace(22), importedFrom: 'goodreads' }),
    libro('d1', 'd'),
    libro('g1', 'g', { creado: hace(200), tocado: hace(200) }),
  ],
};
const tablas = resumir(datos, AHORA);
/** Fila por el principio del título de la tabla y la etiqueta; `tras`, dentro de ese grupo. */
const valor = (titulo, etiqueta, tras) => {
  const { filas } = tablas.find((t) => t.titulo.startsWith(titulo));
  const desde = tras ? filas.findIndex(([e]) => e === tras) : 0;
  return filas.slice(desde).find(([e]) => e.trim().startsWith(etiqueta)).slice(1);
};

test('los libros a cero y de quién son', () => {
  const t = 'Libros de';
  assert.deepEqual(valor(t, 'A cero'), [5, 6]);
  assert.deepEqual(valor(t, 'no tienen puesto'), [1, 5]);
  assert.deepEqual(valor(t, 'importados de Goodreads'), [1, 5]);
  assert.deepEqual(valor(t, 'Cuentas que'), [4]);
  assert.deepEqual(valor(t, 'con 2 o 3'), [1, 4]);
  assert.deepEqual(valor(t, 'han apuntado'), [1, 4]); // b
});

test('cuánto llevan: entre el último cambio y la creación', () => {
  assert.deepEqual(valor('Cuánto llevan ahí, como MÁXIMO', 'de 8 a 30'), [1, 5]);
  assert.deepEqual(valor('Cuánto llevan ahí, como MÁXIMO', 'de 31 a 90'), [1, 5]);
  assert.deepEqual(valor('Cuánto llevan ahí, como MÁXIMO', 'más de 180'), [1, 5]);
  assert.deepEqual(valor('Cuánto llevan ahí, como MÍNIMO', 'de 8 a 30'), [2, 5]);
  assert.deepEqual(valor('Cuánto llevan ahí, como MÍNIMO', 'No se han vuelto'), [4, 5]);
  // Los tramos no dejan ninguno fuera ni repiten.
  for (const m of ['MÁXIMO', 'MÍNIMO']) {
    const { filas } = tablas.find((t) => t.titulo.includes(m));
    assert.equal(filas.slice(0, 5).reduce((s, [, n]) => s + n, 0), 5);
  }
});

test('cuentas vivas, muertas y si volvieron', () => {
  const t = '¿Siguen entrando';
  assert.deepEqual(valor(t, 'entró en los últimos 7'), [1, 5]);
  assert.deepEqual(valor(t, 'entró hace 8 a 30'), [2, 5]);
  assert.deepEqual(valor(t, 'hace más de 90'), [1, 5]);
  assert.deepEqual(valor(t, 'sin cuenta'), [1, 5]);
  const v = '¿Volvieron';
  assert.deepEqual(valor(v, 'no, o solo'), [1, 4]);
  assert.deepEqual(valor(v, 'la última vez, de 1 a 6'), [1, 4]);
  assert.deepEqual(valor(v, 'la última vez, 30'), [2, 4]);
});

test('días de uso por grupo; solo cuentan las altas con antigüedad suficiente', () => {
  const t = 'Días de uso';
  const [si, no, sinLeer] = ['Han apuntado páginas alguna vez', 'Nunca, con algo en «Leyendo ahora»', 'Nunca, con libros pero nada en «Leyendo ahora»'];
  assert.deepEqual(valor(t, 'Perfiles fuera'), [1]);
  assert.deepEqual(valor(t, 'Han apuntado'), [2, 7]);
  assert.deepEqual(valor(t, 'mediana', si), ['107.0']);
  assert.deepEqual(valor(t, 'seguían entrando a los 30', no), [1, 2]);
  assert.deepEqual(valor(t, 'Nunca, con libros'), [2, 7]);
  assert.deepEqual(valor(t, 'seguían entrando a los 30', sinLeer), [0, 1]); // e lleva 5 días
  assert.deepEqual(valor(t, 'Sin libros'), [1, 7]);
});

test('mismo punto de partida: vivas a los 7 días, separadas por su primera semana', () => {
  const t = 'Mismo punto';
  assert.deepEqual(valor(t, 'Usaron'), [1, 3]); // a; b es anterior al cronómetro
  assert.deepEqual(valor(t, 'No lo usaron'), [2, 3]);
  assert.deepEqual(valor(t, 'seguían entrando', 'No lo usaron'), [1, 2]);
});

test('dejar de apuntar frente a dejar de entrar', () => {
  const t = 'Quien ha apuntado';
  assert.deepEqual(valor(t, 'menos de 3'), [1, 2]);
  assert.deepEqual(valor(t, '14 días'), [1, 2]);
  assert.deepEqual(valor(t, 'nunca usaron'), [1, 2]);
  assert.deepEqual(valor(t, 'Entraron en'), [3]);
  assert.deepEqual(valor(t, 'apuntaron alguna página'), [1, 3]);
  assert.deepEqual(valor(t, 'apuntaron alguna vez'), [1, 3]);
  assert.deepEqual(valor(t, 'no han apuntado'), [1, 3]);
});

test('sin datos no revienta', () => {
  assert.doesNotThrow(() => resumir({ cuentas: new Map(), perfiles: [], sesiones: [], libros: [] }, AHORA));
});
