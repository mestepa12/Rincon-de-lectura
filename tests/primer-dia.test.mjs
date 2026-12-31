import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buzon, dia, dominio, pareceDePrueba, paso, resumirPrimerDia } from '../scripts/lib/primer-dia.mjs';

const MIN = 60000;
const DIA = 1440 * MIN;
const JUN = Date.UTC(2026, 5, 20, 10);
const OCT = Date.UTC(2026, 9, 5, 10);

test('el correo: proveedor, buzón y pinta de prueba', () => {
  assert.equal(dominio('a@gmail.com'), 'Gmail');
  assert.equal(dominio('a@hotmail.es'), 'Outlook, Hotmail o Live');
  assert.equal(dominio('a@migmail.com'), 'Otro');
  assert.equal(dominio(''), 'Otro');
  assert.equal(buzon('Ana.Ruiz+x@googlemail.com'), 'anaruiz@gmail.com');
  assert.equal(buzon('ana.ruiz+x@otro.es'), 'ana.ruiz@otro.es'); // los puntos solo dan igual en Gmail
  assert.equal(pareceDePrueba('ana+2@gmail.com'), true);
  assert.equal(pareceDePrueba('ana@gmail.com'), false);
  assert.equal(dia(Date.UTC(2026, 9, 5, 22, 30)), '2026-10-06'); // hora de Madrid
});

test('hasta dónde llegó cada cuenta', () => {
  const c = (mas) => ({ alta: OCT, acceso: OCT, inicioSesion: OCT, google: false, verificada: true, ...mas });
  const p = (mas) => ({ marca: false, quiz: false, ...mas });
  assert.equal(paso(c({ verificada: false }), p(), false, false), 'sinVerificar');
  assert.equal(paso(c({ verificada: false }), p({ quiz: true }), false, false), 'sinVerificar');
  assert.equal(paso(c(), p(), false, false), 'sinVolver');
  assert.equal(paso(c({ inicioSesion: OCT + 5 * MIN }), p(), false, false), 'casi');
  assert.equal(paso(c({ google: true }), p(), false, false), 'casi');
  assert.equal(paso(c({ google: true }), p({ quiz: true }), false, false), 'test');
  assert.equal(paso(c({ google: true, alta: JUN, acceso: JUN }), p(), false, false), 'noAbrio');
  assert.equal(paso(c({ google: true, alta: JUN, acceso: OCT }), p(), false, false), 'casi'); // volvió ya sin marca
  assert.equal(paso(c(), p({ marca: true }), false, false), 'abrio');
  assert.equal(paso(c(), p({ quiz: true }), false, true), 'abrio');
  assert.equal(paso(c(), p(), true, false), 'abrio');
  // Desde enero se entra sin confirmar y la apertura queda apuntada.
  const ENE = Date.UTC(2027, 0, 5);
  const nueva = c({ alta: ENE, acceso: ENE, inicioSesion: ENE, verificada: false });
  assert.equal(paso(nueva, p({ apertura: true }), false, false), 'abrio');
  assert.equal(paso(nueva, p(), false, false), 'noAbrio');
  assert.equal(paso(nueva, p({ quiz: true }), false, false), 'test');
});

const cuenta = (alta, uso, mas) => ({ alta, acceso: alta + uso, inicioSesion: alta, google: true, verificada: true, correo: 'x@otro.es', ...mas });
const perfil = (uid, mas) => ({ uid, marca: false, quiz: false, tuvoLibro: false, logros: false, objetivos: false, decoro: false, ...mas });
const nada = { sesiones: 0, amigos: 0, push: false, bingo: 0, papelera: 0, comentarios: 0, solicitudes: 0 };
const tablas = resumirPrimerDia({
  cuentas: new Map([
    ['a', cuenta(OCT, 0, { google: false, verificada: false, correo: 'eva@gmail.com' })],
    ['b', cuenta(OCT + 30 * MIN, 2 * DIA, { correo: 'e.va+1@gmail.com' })],
    ['c', cuenta(JUN, 90 * MIN, { correo: 'c@otro.es' })],
    ['d', cuenta(OCT + 5 * 60 * MIN, 0)], // sin perfil
    ['e', cuenta(OCT, 9 * DIA)],
    ['f', cuenta(JUN, 9 * DIA, { google: false })],
  ]),
  perfiles: [perfil('a'), perfil('b', { quiz: true }), perfil('c', { marca: true, tuvoLibro: true, logros: true }),
    perfil('e'), perfil('f'), perfil('z')],
  libros: [
    { uid: 'e', creado: OCT + 40 * MIN, importado: false }, { uid: 'e', creado: OCT + 3 * MIN, importado: true },
    { uid: 'f', creado: JUN + 2 * DIA, importado: false },
  ],
  actividad: new Map([['a', nada], ['b', { ...nada, push: true }], ['c', nada], ['z', nada]]),
});
const valor = (titulo, etiqueta) => tablas.find((t) => t.titulo.startsWith(titulo)).filas.find(([e]) => e.trim().startsWith(etiqueta)).slice(1);

test('de dónde partimos', () => {
  const t = 'De dónde';
  assert.deepEqual(valor(t, 'se quedaron sin'), [[1, 6]]);
  assert.deepEqual(valor(t, 'sin libros'), [[4, 6]]);
  assert.deepEqual(valor(t, 'su cuenta ya no'), [[1]]);
  assert.deepEqual(valor(t, 'tuvieron alguno'), [[1, 3]]);
});

test('cuándo llegaron y si fue de golpe', () => {
  assert.deepEqual(tablas.find((t) => t.titulo === 'Altas por mes').filas, [
    ['2026-06', [2], [1, 2], [0, 2], [0, 2]], ['2026-10', [3], [2, 3], [1, 3], [1, 3]]]);
  assert.deepEqual(tablas.find((t) => t.titulo.startsWith('Días con más')).filas[0], ['2026-10-05', [3], [2, 3]]);
  assert.deepEqual(valor('¿De golpe', 'Altas sin libros a menos'), [[2, 3]]);
});

test('pruebas, proveedor y pasos', () => {
  assert.deepEqual(valor('¿Pruebas', 'Lleva'), [[1, 3], [0, 2]]);
  assert.deepEqual(valor('¿Pruebas', 'Mismo buzón'), [[2, 3], [2, 2]]);
  const [todas, hoy] = ['Por dónde entraron y hasta dónde llegaron (todas', 'Por dónde entraron y hasta dónde llegaron (altas'];
  assert.deepEqual(valor(todas, 'Por correo'), [[1, 3], [1, 2]]);
  assert.deepEqual(valor(todas, 'No verificó'), [[1, 3], [0, 2]]);
  assert.deepEqual(valor(todas, 'Abrió la biblioteca'), [[2, 3], [2, 2]]);
  assert.deepEqual(valor(hoy, 'Abrió la biblioteca'), [[1, 2], [1, 1]]);
  // Cada cuenta cae en un paso y solo en uno.
  const pasos = tablas.find((t) => t.titulo.startsWith(todas)).filas.slice(4);
  assert.deepEqual([1, 2].map((i) => pasos.reduce((s, f) => s + f[i][0], 0)), [3, 2]);
});

test('qué hicieron y cuánto duraron', () => {
  assert.deepEqual(valor('Qué hicieron', 'Activar'), [[1, 3]]);
  assert.deepEqual(valor('Qué hicieron', 'Nada'), [[1, 3]]);
  assert.deepEqual(valor('Del alta al último', 'Menos de 1 hora'), [[1, 3], [0, 2]]);
  assert.deepEqual(valor('Del alta al último', 'De 1 a 24'), [[1, 3], [0, 2]]);
  assert.deepEqual(valor('Del alta al último', 'Más de 7'), [[0, 3], [2, 2]]);
});

test('del alta al primer libro: cuenta el más antiguo', () => {
  assert.deepEqual(valor('Del alta al primer libro (todas', 'Menos de 5'), [[1, 1], [0, 1]]);
  assert.deepEqual(valor('Del alta al primer libro (todas', 'De 1 a 7'), [[0, 1], [1, 1]]);
  assert.deepEqual(valor('Del alta al primer libro (todas', 'El primero vino'), [[1, 1], [0, 1]]);
  assert.deepEqual(valor('Del alta al primer libro (altas', 'De 1 a 7'), [[0, 1], [0, 0]]);
});
