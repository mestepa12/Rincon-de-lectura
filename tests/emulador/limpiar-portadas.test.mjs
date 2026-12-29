// scripts/limpiar-portadas-pagina.mjs contra el emulador, con lo mismo que
// salió en producción: 16 libros con la página como portada, en 7 cuentas.
// Se lanza con npm run test:emu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminDb, cerrarAdmin } from './entorno.mjs';
import { escribirPortadas } from '../../scripts/lib/portada-pagina.mjs';

const PAGINAS = [
  'https://rinconlectura.es/biblioteca', 'https://rinconlectura.es/biblioteca?utm_source=x',
  'https://www.rinconlectura.es/biblioteca', 'https://mi-rincon-de-lectura.web.app/biblioteca',
];
const BUENAS = ['', 'https://books.google.com/books/content?id=1&zoom=1',
  'https://covers.openlibrary.org/b/isbn/1-L.jpg', 'https://rinconlectura.es/mascota_racha.webp'];
const libro = (userId, cover, n) => ({
  userId, cover, title: `TITULO-SECRETO-${n}`, author: 'Autora', section: 'libros-terminados',
  totalPages: 300, currentPage: 300, notes: 'Nota', rating: 4, googleLink: '', genre: 'Fiction',
  ritmoNarrativo: 'Lento', estadosDeAnimo: ['Oscuro'],
});
const temporal = mkdtempSync(join(tmpdir(), 'rincon-portadas-'));
const respaldos = join(temporal, 'respaldos');
let inicial;

const ejecutar = (...extra) => {
  const r = spawnSync(process.execPath, ['scripts/limpiar-portadas-pagina.mjs', ...extra], {
    encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: '', FIREBASE_AUTH_EMULATOR_HOST: '' },
  });
  const salida = `${r.stdout}${r.stderr}`;
  // Solo recuentos, en todos los casos.
  assert.doesNotMatch(salida, /SECRETO|lp-malo|lp-bueno|cuenta-secreta|rinconlectura\.es|web\.app/);
  return { estado: r.status, salida };
};
const limpiar = (...extra) => ejecutar('--emulador', '--respaldo', respaldos, ...extra);
const numero = (salida, etiqueta) => Number(salida.split('\n').find((l) => l.includes(etiqueta))?.match(/(\d+)\s*$/)?.[1]);
const todos = async () => Object.fromEntries((await adminDb.collection('books').get()).docs.map((d) => [d.id, d.data()]));
const ficheros = () => (existsSync(respaldos) ? readdirSync(respaldos) : []);

before(async () => {
  const lote = adminDb.batch();
  for (let i = 0; i < 16; i++) lote.set(adminDb.doc(`books/lp-malo-${i}`), libro(`cuenta-secreta-${i % 7}`, PAGINAS[i % 4], i));
  for (let i = 0; i < 12; i++) lote.set(adminDb.doc(`books/lp-bueno-${i}`), libro(`cuenta-secreta-${i % 9}`, BUENAS[i % 4], `b${i}`));
  await lote.commit();
  inicial = await todos();
});
after(async () => {
  const docs = (await adminDb.collection('books').get()).docs.filter((d) => d.id.startsWith('lp-'));
  await Promise.all(docs.map((d) => d.ref.delete()));
  rmSync(temporal, { recursive: true, force: true });
  await cerrarAdmin();
});

test('en seco cuenta 16 libros en 7 cuentas y no escribe nada', async () => {
  const { estado, salida } = limpiar();
  assert.equal(estado, 0, salida);
  assert.equal(numero(salida, 'Libros con la página'), 16);
  assert.equal(numero(salida, 'cuentas'), 7);
  assert.deepEqual(await todos(), inicial);
  assert.deepEqual(ficheros(), []);
});

test('sin destino, con opciones mal escritas o contra producción sin terminal, no arranca', () => {
  assert.equal(ejecutar().estado, 1);
  assert.equal(ejecutar('--emulador', '--aplica').estado, 1);
  assert.match(ejecutar('--proyecto', 'prod', '--aplicar').salida, /no hay terminal/);
});

test('sin respaldo no hay limpieza: dentro del repo, imposible de escribir o por encima del tope', async () => {
  const enRepo = ejecutar('--emulador', '--aplicar', '--respaldo', 'respaldos-prueba');
  assert.equal(enRepo.estado, 1);
  assert.match(enRepo.salida, /dentro del repo/);
  assert.equal(existsSync('respaldos-prueba'), false);
  const estorbo = join(temporal, 'fichero');
  writeFileSync(estorbo, '');
  assert.equal(ejecutar('--emulador', '--aplicar', '--respaldo', estorbo).estado, 1);
  assert.equal(limpiar('--aplicar', '--tope', '15').estado, 1);
  assert.deepEqual(await todos(), inicial);
});

test('con --aplicar respalda, deja los 16 sin portada y no toca nada más', async () => {
  const { estado, salida } = limpiar('--aplicar');
  assert.equal(estado, 0, salida);
  assert.equal(numero(salida, 'Limpiados'), 16);
  assert.equal(numero(salida, 'Quedan'), 0);
  const esperado = Object.fromEntries(Object.entries(inicial)
    .map(([id, d]) => [id, id.startsWith('lp-malo') ? { ...d, cover: '' } : d]));
  assert.deepEqual(await todos(), esperado);
  assert.equal(ficheros().length, 1);
  const { libros } = JSON.parse(readFileSync(join(respaldos, ficheros()[0]), 'utf8'));
  assert.deepEqual(Object.fromEntries(libros.map((l) => [l.id, l.anterior])),
    Object.fromEntries(Object.entries(inicial).filter(([id]) => id.startsWith('lp-malo')).map(([id, d]) => [id, d.cover])));
});

test('una segunda pasada no encuentra nada ni deja otro respaldo', () => {
  const { estado, salida } = limpiar('--aplicar');
  assert.equal(estado, 0);
  assert.match(salida, /Nada que limpiar/);
  assert.equal(ficheros().length, 1);
});

test('deshacer: en seco no escribe; al aplicar devuelve todo salvo lo que ya tiene portada', async () => {
  const fichero = join(respaldos, ficheros()[0]);
  await adminDb.doc('books/lp-malo-0').update({ cover: 'https://nueva.es/p.jpg' });
  const antes = await todos();
  assert.equal(numero(ejecutar('--emulador', '--deshacer', fichero).salida, 'siguen sin portada'), 15);
  assert.deepEqual(await todos(), antes);
  assert.equal(numero(ejecutar('--emulador', '--deshacer', fichero, '--aplicar').salida, 'Devueltos'), 15);
  assert.deepEqual(await todos(), { ...inicial, 'lp-malo-0': antes['lp-malo-0'] });
});

test('deshacer rechaza el respaldo de otro destino', async () => {
  const otro = join(temporal, 'otro.json');
  writeFileSync(otro, JSON.stringify({ destino: 'prod', campo: 'cover', libros: [{ id: 'lp-malo-1', anterior: 'x' }] }));
  const antes = await todos();
  assert.equal(ejecutar('--emulador', '--deshacer', otro, '--aplicar').estado, 1);
  assert.deepEqual(await todos(), antes);
});

test('un libro editado o borrado mientras tanto se salta', async () => {
  const docs = await adminDb.getAll(...[1, 2, 3].map((i) => adminDb.doc(`books/lp-malo-${i}`)));
  await docs[0].ref.update({ cover: 'https://nueva.es/p.jpg' });
  await docs[1].ref.delete();
  assert.deepEqual(await escribirPortadas(docs.map((doc) => ({ doc, cover: '' }))), { hechos: 1, saltados: 2, fallidos: 0 });
  const t = await todos();
  assert.equal(t['lp-malo-1'].cover, 'https://nueva.es/p.jpg');
  assert.equal('lp-malo-2' in t, false);
  assert.equal(t['lp-malo-3'].cover, '');
});
