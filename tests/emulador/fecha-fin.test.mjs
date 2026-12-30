// Las reglas con las fechas de inicio y fin: qué se admite, quién la escribe, quién la
// lee y el viaje a la papelera. Se lanza con npm run test:emu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { deleteField, doc, getDoc, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { adminDb, crearUsuaria, sesion, cerrarAdmin } from './entorno.mjs';
import { CAMPOS_LIBRO, soloCamposDeLibro } from '../../papelera.js';

const [ANA, BEA] = ['ana-fechas@prueba.test', 'bea-fechas@prueba.test'];
let ana; let bea; let ref;

const denegada = (promesa, que) => assert.rejects(promesa, (e) => e?.code === 'permission-denied', que);
const base = () => ({ userId: ana.uid, title: 'Dune', author: 'Frank Herbert', section: 'libros-terminados', totalPages: 680 });

before(async () => {
  await Promise.all([ANA, BEA].map(crearUsuaria));
  [ana, bea] = await Promise.all([ANA, BEA].map(sesion));
  ref = doc(ana.db, 'books', 'fechas-dune');
  await setDoc(ref, base());
});

after(async () => {
  await Promise.all([ana?.cerrar(), bea?.cerrar()]);
  await cerrarAdmin();
});

test('1. un libro sin fecha se sigue creando y editando igual', async () => {
  await updateDoc(ref, { rating: 4 });
});

test('2. año, mes o día; y se puede quitar', async () => {
  for (const campo of ['fechaInicio', 'fechaFin']) {
    for (const fecha of ['2019', '2019-03', '2019-03-15']) await updateDoc(ref, { [campo]: fecha });
    await updateDoc(ref, { [campo]: deleteField() });
    assert.equal((await getDoc(ref)).get(campo), undefined);
  }
});

test('3. cualquier otra cosa se rechaza', async () => {
  for (const fecha of ['', '19', '2019-3', '2019-13', '2019-03-32', '2019-03-15T00:00', '2019,2020', 2019, null, ['2019'], '<b>']) {
    for (const campo of ['fechaInicio', 'fechaFin']) await denegada(updateDoc(ref, { [campo]: fecha }), `${campo} ${JSON.stringify(fecha)}`);
  }
});

test('4. relecturas: hasta 20, todas con formato', async () => {
  const anios = (n) => Array.from({ length: n }, (_, i) => String(1990 + i));
  for (const f of [['2019'], ['2018', '2019-03', '2019-03-15'], anios(20), []]) await updateDoc(ref, { fechasAnteriores: f });
  // Un número suelto dentro de la lista ([2019]) sí pasa: join() lo vuelve
  // texto. La app lo ignora (limpiarAnteriores).
  for (const f of [anios(21), ['x'], ['2019', ''], ['2019', 'x'], ['2019', { a: 1 }], '2019', null]) {
    await denegada(updateDoc(ref, { fechasAnteriores: f }), JSON.stringify(f));
  }
});

test('5. a la papelera y de vuelta sin perder las fechas', async () => {
  const fechas = { fechaInicio: '2024-04-20', fechaFin: '2024-05', fechasAnteriores: ['2019'] };
  await updateDoc(ref, fechas);
  const enPapelera = doc(ana.db, 'papelera', 'fechas-dune');
  const ida = writeBatch(ana.db);
  ida.set(enPapelera, { ...soloCamposDeLibro((await getDoc(ref)).data()), deletedAt: Date.now() });
  ida.delete(ref);
  await ida.commit();
  const vuelta = writeBatch(ana.db);
  vuelta.set(ref, soloCamposDeLibro((await getDoc(enPapelera)).data()));
  vuelta.delete(enPapelera);
  await vuelta.commit();
  const d = (await getDoc(ref)).data();
  assert.deepEqual({ fechaInicio: d.fechaInicio, fechaFin: d.fechaFin, fechasAnteriores: d.fechasAnteriores }, fechas);
});

test('6. la ve quien está en su lista de amigas; nadie más la lee ni la cambia', async () => {
  const suya = doc(bea.db, 'books', 'fechas-dune');
  await denegada(getDoc(suya), 'sin amistad');
  await adminDb.doc(`users/${ana.uid}/friends/${bea.uid}`).set({ uid: bea.uid });
  assert.equal((await getDoc(suya)).get('fechaFin'), '2024-05');
  assert.equal((await getDoc(suya)).get('fechaInicio'), '2024-04-20');
  await denegada(updateDoc(suya, { fechaInicio: '2020' }), 'escribir el inicio en el libro de otra');
  await denegada(updateDoc(suya, { fechaFin: '2020' }), 'escribir en el libro de otra');
});

test('7. un libro con todos los campos llenos cabe en las reglas, también en la papelera', async () => {
  // Firestore corta a las 1000 expresiones por escritura: este es el peor caso.
  const lleno = {
    ...base(), cover: 'c', currentPage: 680, notes: 'n', rating: 5, googleLink: 'g', genre: 'x', ritmoNarrativo: 'r',
    estadosDeAnimo: ['a'], importedFrom: 'csv-propio', fechaInicio: '2026-12-01', fechaFin: '2026-12-29',
    fechasAnteriores: Array.from({ length: 20 }, (_, i) => `${2000 + i}-12-29`),
  };
  assert.deepEqual(Object.keys(lleno).sort(), [...CAMPOS_LIBRO].sort());
  await setDoc(doc(ana.db, 'books', 'fechas-lleno'), lleno);
  await setDoc(doc(ana.db, 'papelera', 'fechas-lleno'), { ...lleno, deletedAt: Date.now() });
});
