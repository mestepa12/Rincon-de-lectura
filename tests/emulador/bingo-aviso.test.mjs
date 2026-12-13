// avisarBingoPendiente (functions/index.js) contra el emulador de
// Firestore, con el FCM simulado: los envíos quedan en _pushSimulados y
// ninguno sale a FCM. Se lanza con npm run test:emu.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { adminDb, cerrarAdmin } from './entorno.mjs';
import { cargarFunctions, cerrarFunctions } from './functions-en-proceso.mjs';

const { funciones, fcm } = cargarFunctions({ emulador: true });

const ADMIN = 'admin-bingo-aviso';
const SIN_TOKENS = 'admin-bingo-sin-tokens';

after(async () => {
  delete process.env.UID_ADMIN;
  await cerrarFunctions();
  await cerrarAdmin();
});

/** Ejecuta el cron como si Cloud Scheduler lo lanzara a esa hora. */
const ejecutar = (scheduleTime) => funciones.avisarBingoPendiente.run({ scheduleTime, jobName: 'prueba' });

/** Avisos simulados que ha recibido una cuenta. */
async function avisosDe(uid) {
  const q = await adminDb.collection('_pushSimulados').where('uid', '==', uid).get();
  return q.docs.map((d) => d.data());
}

test('1. sin el cartón de enero, el 20 de diciembre avisa a la administradora', async () => {
  await adminDb.doc(`users/${ADMIN}`).set({ uid: ADMIN, username: 'AdminBingo' });
  await adminDb.doc(`users/${ADMIN}/privado/notificaciones`).set({ tokens: ['token-admin-1'] });
  process.env.UID_ADMIN = ADMIN;

  await ejecutar('2026-12-20T09:00:00.000Z');

  const avisos = await avisosDe(ADMIN);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].title, 'Falta el bingo de enero');
  assert.equal(avisos[0].tokens, 1);
  assert.equal(fcm.instancias, 0, 'con el emulador no se toca FCM');
});

test('2. con el cartón ya subido (aunque aún no se vea) no avisa', async () => {
  // Mismo formato que escribe publicar-bingo.mjs: publicaDesde en el futuro.
  await adminDb.doc('bingos/2027-03').set({
    mes: '2027-03', titulo: 'Bingo de marzo', publicaDesde: new Date('2027-02-28T23:00:00Z'),
  });
  const antes = (await avisosDe(ADMIN)).length;

  await ejecutar('2027-02-20T09:00:00.000Z');

  assert.equal((await avisosDe(ADMIN)).length, antes);
});

test('3. el mes se cuenta en Madrid: el 28 de diciembre sigue siendo enero', async () => {
  await adminDb.doc('bingos/2027-01').set({ mes: '2027-01', titulo: 'Bingo de enero' });
  const antes = (await avisosDe(ADMIN)).length;

  await ejecutar('2026-12-28T09:00:00.000Z');

  assert.equal((await avisosDe(ADMIN)).length, antes, 'enero ya existe: no se avisa');
});

test('4. sin UID_ADMIN no avisa a nadie y no falla', async () => {
  delete process.env.UID_ADMIN;
  const antes = (await adminDb.collection('_pushSimulados').get()).size;

  await ejecutar('2027-04-25T08:00:00.000Z');

  assert.equal((await adminDb.collection('_pushSimulados').get()).size, antes);
});

test('5. si la administradora no tiene notificaciones, no falla (queda el log de error)', async () => {
  await adminDb.doc(`users/${SIN_TOKENS}`).set({ uid: SIN_TOKENS, username: 'SinTokens' });
  process.env.UID_ADMIN = SIN_TOKENS;

  await ejecutar('2027-05-28T08:00:00.000Z');

  assert.deepEqual(await avisosDe(SIN_TOKENS), []);
});
