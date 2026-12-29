#!/usr/bin/env node
// ¿Cuánta gente usa el bingo de lectura? Solo recuentos.
//
//   node scripts/revisar-uso-bingo.mjs --emulador
//   node scripts/revisar-uso-bingo.mjs --proyecto prod
//   node scripts/revisar-uso-bingo.mjs --proyecto prod --mes 2027-01
//
// Por qué: GA4 cuenta eventos, y solo de quien aceptó las cookies. El
// progreso está en users/{uid}/bingo/{AAAA-MM}: un documento por cuenta y
// mes, así que aquí se ven cuentas distintas y todas.
//
// SOLO LECTURA: ninguna escritura (ni set, update, delete, batch ni
// runTransaction). No imprime nombres, correos, uids ni títulos. Los títulos
// de los libros ni siquiera se descargan: de cada casilla se pide solo
// marcadoEn y bookId, y bookId solo sirve para saber que está marcada.
//
// Coste. Primero 2 count() (perfiles y documentos de bingo; 1 lectura por
// cada mil entradas, mínimo 1) y el cartón (1 lectura). Después, 1 lectura
// por documento de bingo, de todos los meses: filtrar por mes en un grupo de
// colecciones pediría un índice nuevo. Total ≈ 3 + D. Si D pasa de --tope
// (2.000 por defecto) se para antes de leerlos.
//
// Mismas guardas que los demás scripts: hay que elegir destino, no habla con
// un proyecto real si las variables de emulador están puestas, credenciales
// de ADC y firebase-admin de functions/node_modules. Ejecutar desde la raíz.
//
// Permisos de la credencial: roles/datastore.viewer basta.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { proyecto, PROD } from './lib/proyectos.mjs';
import { color } from './lib/proc.mjs';
import { resumen } from '../bingo-progreso.js';

const EMULADOR_FIRESTORE = '127.0.0.1:8080';
const MES_POR_DEFECTO = '2026-12';
const TOPE_POR_DEFECTO = 2000;
const MS_POR_DIA = 24 * 60 * 60 * 1000;

const args = process.argv.slice(2);
const valorDe = (opcion, porDefecto) => {
  const i = args.indexOf(opcion);
  return i === -1 ? porDefecto : args[i + 1];
};
const usarEmulador = args.includes('--emulador');
const pideProyecto = args.includes('--proyecto');
const alias = valorDe('--proyecto', null);
const mes = valorDe('--mes', MES_POR_DEFECTO);
const tope = Number(valorDe('--tope', TOPE_POR_DEFECTO));

if (usarEmulador === pideProyecto || (pideProyecto && !['prod', 'dev'].includes(alias))) {
  console.error(color.rojo(`
✗ Indica UN destino:
    --emulador            emulador local de Firestore (${EMULADOR_FIRESTORE})
    --proyecto prod|dev   proyecto real, con Application Default Credentials
`));
  process.exit(1);
}
if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes || '')) {
  console.error(color.rojo('\n✗ --mes tiene que ser AAAA-MM.\n'));
  process.exit(1);
}
if (!Number.isSafeInteger(tope) || tope <= 0) {
  console.error(color.rojo('\n✗ --tope tiene que ser un entero positivo (lecturas).\n'));
  process.exit(1);
}

// Con la variable puesta, el Admin SDK hablaría con el emulador aunque se
// pida el proyecto real, y sus recuentos parecerían los buenos.
for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
  if (alias && process.env[v]) {
    console.error(color.rojo(`
✗ ${v}=${process.env[v]} está definida:
  se consultaría un emulador y no ${alias}. Quítala o usa --emulador.
`));
    process.exit(1);
  }
}
if (usarEmulador) process.env.FIRESTORE_EMULATOR_HOST = EMULADOR_FIRESTORE;

const require = createRequire(resolve(process.cwd(), 'functions', 'package.json'));
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

// En el emulador los datos viven bajo el ID de producción (ver
// scripts/dev-emuladores.mjs); es solo una etiqueta local.
const projectId = usarEmulador ? PROD : proyecto(alias);
const app = usarEmulador
  ? initializeApp({ projectId })
  : initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(app);

const ahora = Date.now();
console.log(color.negrita(
  `\n▶ Uso del bingo ${mes} · ${usarEmulador ? `EMULADOR ${EMULADOR_FIRESTORE}` : `PROYECTO ${projectId}`}` +
  ` · ${new Date(ahora).toISOString()}\n`,
));

const cuenta = async (q) => (await q.count().get()).data().count;
const msDe = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : null);
const enUltimos7 = (ms) => ms !== null && ahora - ms <= 7 * MS_POR_DIA;
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : '—');
const titulo = (t) => console.log(color.negrita(`\n${t}`));
const fila = (etiqueta, n, total) => console.log(
  `  ${etiqueta.padEnd(52)} ${String(n).padStart(6)}${total === undefined ? '' : `  (${pct(n, total)} de ${total})`}`);

try {
  const [nPerfiles, nDocs, snapCarton] = await Promise.all([
    cuenta(db.collection('users')),
    cuenta(db.collectionGroup('bingo')),
    db.collection('bingos').doc(mes).get(),
  ]);
  console.log(`  Perfiles ${nPerfiles}, documentos de bingo (todos los meses) ${nDocs}.`);
  console.log(`  Lecturas estimadas en total: ~${3 + nDocs} (tope ${tope})`);
  if (!snapCarton.exists) throw new Error(`No hay cartón publicado en bingos/${mes}.`);
  if (nDocs > tope) {
    console.error(color.amarillo(`\n⚠ Pasa del tope: no se lee nada más. Si es aceptable, repite con --tope ${nDocs + 100}.\n`));
    process.exit(2);
  }

  const carton = snapCarton.data();
  const ids = carton.casillas.map((c) => c.id);
  const total = ids.length;
  const campos = ids.flatMap((id) => [`casillas.${id}.bookId`, `casillas.${id}.marcadoEn`]);
  const snap = await db.collectionGroup('bingo')
    .select('lineaEn', 'completoEn', 'actualizadoEn', ...campos).get();
  // users/{uid}/bingo/{mes}: un documento por cuenta.
  const docs = snap.docs.filter((d) => d.id === mes && d.ref.parent.parent?.parent.id === 'users');

  const TRAMOS = [[1, 1, '1 casilla'], [2, 3, '2-3 casillas'], [4, 7, '4-7 casillas'],
    [8, total - 1, `8-${total - 1} casillas`], [total, total, `${total} casillas (todas)`]];
  const porTramo = TRAMOS.map(() => 0);
  let casillasTotales = 0;
  let conMarcas = 0;
  let vacias = 0;
  let lineaAlgunaVez = 0;
  let lineaAhora = 0;
  let completoAlgunaVez = 0;
  let completoAhora = 0;
  let marcaron7 = 0;
  let casillas7 = 0;
  let tocaron7 = 0;
  let sinFecha = 0;

  for (const d of docs) {
    const { casillas = {}, lineaEn, completoEn, actualizadoEn } = d.data();
    const r = resumen(carton, casillas);
    casillasTotales += r.marcadas;
    if (r.marcadas === 0) vacias++;
    else {
      conMarcas++;
      porTramo[TRAMOS.findIndex(([a, b]) => r.marcadas >= a && r.marcadas <= b)]++;
    }
    // lineaEn y completoEn no se borran al desmarcar: son "alguna vez".
    if (lineaEn || r.lineas > 0) lineaAlgunaVez++;
    if (r.lineas > 0) lineaAhora++;
    if (completoEn || r.completo) completoAlgunaVez++;
    if (r.completo) completoAhora++;
    // actualizadoEn cambia también al desmarcar; marcadoEn, solo al marcar.
    const recientes = ids.filter((id) => enUltimos7(msDe(casillas[id]?.marcadoEn))).length;
    casillas7 += recientes;
    if (recientes > 0) marcaron7++;
    if (enUltimos7(msDe(actualizadoEn))) tocaron7++;
    if (msDe(actualizadoEn) === null) sinFecha++;
  }

  titulo('Cuentas');
  fila('Con progreso (documento del mes)', docs.length, nPerfiles);
  fila('  con al menos una casilla marcada ahora', conMarcas, nPerfiles);
  fila('  con el cartón vacío (marcaron y desmarcaron)', vacias, docs.length);

  titulo('Casillas marcadas');
  fila('En total', casillasTotales);
  fila('Media por cuenta con alguna', conMarcas ? (casillasTotales / conMarcas).toFixed(1) : '—');
  TRAMOS.forEach(([, , etiqueta], i) => fila(`  cuentas con ${etiqueta}`, porTramo[i], conMarcas));

  titulo('Hitos');
  fila('Han hecho línea alguna vez', lineaAlgunaVez, docs.length);
  fila('  y la conservan ahora', lineaAhora, docs.length);
  fila('Han completado el cartón alguna vez', completoAlgunaVez, docs.length);
  fila('  y lo conservan completo ahora', completoAhora, docs.length);

  titulo('Últimos 7 días');
  fila('Han marcado algo (marcadoEn, aún marcado)', marcaron7, docs.length);
  fila('  casillas marcadas en esos días', casillas7, casillasTotales);
  fila('Han tocado el cartón (actualizadoEn, incluye desmarcar)', tocaron7, docs.length);
  if (sinFecha) console.log(color.amarillo(`    sin actualizadoEn: ${sinFecha}`));
  console.log('\n  Incluye cualquier cuenta: también la tuya y las de pruebas, si han marcado algo.\n');
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exitCode = 1;
} finally {
  await db.terminate();
}
