// "Mes siguiente" del aviso de bingo pendiente (functions/bingo-aviso.js),
// con el calendario de Madrid. Sin emuladores: la parte con Firestore y FCM
// está en tests/emulador/bingo-aviso.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { mesSiguiente, textoAviso } = require('../functions/bingo-aviso.js');

test('diciembre → enero del año siguiente, en los tres días del cron', () => {
  // 10:00 de Madrid en invierno = 09:00 UTC.
  for (const dia of [20, 25, 28]) {
    assert.equal(mesSiguiente(new Date(`2026-12-${dia}T09:00:00Z`)), '2027-01');
  }
});

test('un mes corriente, en invierno y en verano', () => {
  assert.equal(mesSiguiente(new Date('2027-03-20T09:00:00Z')), '2027-04');
  // 10:00 de Madrid en verano = 08:00 UTC.
  assert.equal(mesSiguiente(new Date('2027-07-25T08:00:00Z')), '2027-08');
  assert.equal(mesSiguiente(new Date('2027-09-28T08:00:00Z')), '2027-10');
});

test('los doce meses, a las 10:00 de Madrid del día 20', () => {
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    const esperado = m === 12 ? '2028-01' : `2027-${String(m + 1).padStart(2, '0')}`;
    // 09:00 UTC es las 10:00 o las 11:00 en Madrid: el mismo día siempre.
    assert.equal(mesSiguiente(new Date(`2027-${mm}-20T09:00:00Z`)), esperado, `mes ${mm}`);
  }
});

test('cuenta el calendario de Madrid, no el de UTC', () => {
  // 31 de diciembre a las 23:30 UTC ya es 1 de enero en Madrid.
  assert.equal(mesSiguiente(new Date('2026-12-31T22:59:00Z')), '2027-01');
  assert.equal(mesSiguiente(new Date('2026-12-31T23:30:00Z')), '2027-02');
  // Con horario de verano (UTC+2): 30 de junio a las 22:30 UTC es 1 de julio.
  assert.equal(mesSiguiente(new Date('2027-06-30T21:59:00Z')), '2027-07');
  assert.equal(mesSiguiente(new Date('2027-06-30T22:30:00Z')), '2027-08');
});

test('una fecha que no es válida no se convierte en un mes', () => {
  assert.throws(() => mesSiguiente(new Date('no es una fecha')), TypeError);
  assert.throws(() => mesSiguiente('2026-12-20'), TypeError);
});

test('el texto del aviso nombra el mes y el año', () => {
  assert.deepEqual(textoAviso('2027-01'), {
    titulo: 'Falta el bingo de enero',
    cuerpo: 'Aún no hay cartón para enero de 2027. Se abre el día 1: prepáralo y publícalo con npm run bingo:publicar.',
  });
  assert.equal(textoAviso('2027-12').titulo, 'Falta el bingo de diciembre');
});
