// Un lote con los peores libros posibles de un CSV de Goodreads pasa las
// reglas de verdad. Se lanza con npm run test:emu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { collection, doc, writeBatch } from 'firebase/firestore';
import { adminDb, crearUsuaria, sesion, cerrarAdmin } from './entorno.mjs';
import { filaGoodreadsALibro } from '../../csv-formato.js';

let s;

before(async () => {
  await crearUsuaria('ana-goodreads@prueba.test');
  s = await sesion('ana-goodreads@prueba.test');
});

after(async () => {
  await s?.cerrar();
  await cerrarAdmin();
});

const importar = async (libros) => {
  const lote = writeBatch(s.db);
  libros.forEach((l) => lote.set(doc(collection(s.db, 'books')), { userId: s.uid, cover: '', ...l }));
  await lote.commit();
};
const guardados = async () => (await adminDb.collection('books').where('userId', '==', s.uid).get()).size;

const PEORES = [
  { Title: 'Normal', Author: 'Autora' },
  { Title: 'a'.repeat(5000), Author: 'b'.repeat(5000) },
  { Title: 'ñ'.repeat(400), Author: '📚'.repeat(300) },
  { Title: 'Reseña larga', 'My Review': 'é'.repeat(20000) },
  { Title: 'Números', 'Number of Pages': '9'.repeat(30), 'My Rating': '99', 'Exclusive Shelf': 'read' },
  { Title: 'Negativos', 'Number of Pages': '-1', 'My Rating': '-1', 'Exclusive Shelf': 'read' },
];

test('1. sin ajustar, un libro pasado de tope tumba el lote entero', async () => {
  const malo = { ...filaGoodreadsALibro(PEORES[0]).libro, title: 'a'.repeat(301) };
  await assert.rejects(importar([filaGoodreadsALibro(PEORES[0]).libro, malo]), (e) => e?.code === 'permission-denied');
  assert.equal(await guardados(), 0);
});

test('2. ajustados por filaGoodreadsALibro, entran todos', async () => {
  await importar(PEORES.map((f) => filaGoodreadsALibro(f).libro));
  assert.equal(await guardados(), PEORES.length);
});
