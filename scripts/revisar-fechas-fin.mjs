#!/usr/bin/env node
// Libros terminados: cuántos hay, de dónde vienen y cuántos tienen fecha. Y de
// los que se están leyendo, a cuántos les pondría inicio el cronómetro.
//
//   node scripts/revisar-fechas-fin.mjs --emulador
//   node scripts/revisar-fechas-fin.mjs --proyecto prod
//   node scripts/revisar-fechas-fin.mjs --proyecto prod --tope 20000
//
// Por qué: los libros terminados antes de existir `fechaFin` no dicen cuándo
// se leyeron. Esto mide qué ayuda para rellenarlos llegaría a más libros:
// volver a pedir el CSV de Goodreads, las sesiones del cronómetro o ponerlas
// en bloque a mano.
//
// En «Leyendo ahora» mira si la primera sesión empieza en la página 0: solo
// entonces su día es el de inicio. Si empieza más adelante, el libro ya estaba
// empezado. Las sesiones de una lectura anterior del mismo libro no cuentan.
//
// SOLO LECTURA: ninguna escritura (ni set, update, delete, batch ni
// runTransaction). Solo recuentos: ni títulos, ni nombres, ni correos, ni
// uids. Los identificadores se descargan únicamente para agrupar y cruzar.
//
// Coste: 1 lectura por libro terminado o en «Leyendo ahora», 1 por sesión de lectura y 1 por libro
// importado de Goodreads (de cualquier sección), más unos pocos count(). Antes de leer nada dice cuántas serán; si pasan de --tope
// (10.000 por defecto) se para. Al día hay 50.000 gratis por proyecto.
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

const EMULADOR_FIRESTORE = '127.0.0.1:8080';
const TOPE_POR_DEFECTO = 10000;

const args = process.argv.slice(2);
const valorDe = (opcion, porDefecto) => {
  const i = args.indexOf(opcion);
  return i === -1 ? porDefecto : args[i + 1];
};
const usarEmulador = args.includes('--emulador');
const pideProyecto = args.includes('--proyecto');
const alias = valorDe('--proyecto', null);
const tope = Number(valorDe('--tope', TOPE_POR_DEFECTO));

if (usarEmulador === pideProyecto || (pideProyecto && !['prod', 'dev'].includes(alias))) {
  console.error(color.rojo(`
✗ Indica UN destino:
    --emulador            emulador local de Firestore (${EMULADOR_FIRESTORE})
    --proyecto prod|dev   proyecto real, con Application Default Credentials
`));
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

console.log(color.negrita(
  `\n▶ Fechas de fin de lectura · ${usarEmulador ? `EMULADOR ${EMULADOR_FIRESTORE}` : `PROYECTO ${projectId}`}` +
  ` · ${new Date().toISOString()}\n`,
));

const AVISO_DESDE = 10; // terminados sin fecha a partir de los que se avisaría
const cuenta = async (q) => (await q.count().get()).data().count;
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)} %` : '—');
const fila = (etiqueta, n, total) => console.log(
  `  ${etiqueta.padEnd(60)} ${String(n).padStart(6)}${total === undefined ? '' : `  (${pct(n, total)} de ${total})`}`);
const cuentas = (libros) => new Set(libros.map((l) => l.userId)).size;

try {
  const terminados = db.collection('books').where('section', '==', 'libros-terminados');
  const sesiones = db.collectionGroup('sessions');
  // De cualquier sección: una cuenta importó aunque no fuera nada terminado.
  const importados = db.collection('books').where('importedFrom', '==', 'goodreads');
  const leyendo = db.collection('books').where('section', '==', 'leyendo-ahora');
  const totales = await Promise.all([db.collection('books'), terminados, sesiones, importados, leyendo].map(cuenta));
  const [nLibros, nTerminados, nSesiones, nImportados, nLeyendo] = totales;
  const aLeer = nTerminados + nSesiones + nImportados + nLeyendo;
  const deCuentas = totales.reduce((a, n) => a + Math.max(1, Math.ceil(n / 1000)), 0);
  console.log(`  Lecturas: ~${deCuentas} de recuentos y ${aLeer} de libros y sesiones (tope ${tope}).\n`);

  if (aLeer > tope) {
    console.error(color.amarillo(`⚠ Pasa del tope: no se lee nada más. Si es aceptable, repite con --tope ${aLeer + 200}.\n`));
    process.exitCode = 2;
  } else {
    const [snapLibros, snapSesiones, snapImportados, snapLeyendo] = await Promise.all([
      terminados.select('userId', 'importedFrom', 'totalPages', 'fechaFin').get(),
      sesiones.select('bookId', 'startAtMs', 'pageStart', 'pageEnd').get(),
      importados.select('userId').get(),
      leyendo.select('userId', 'totalPages', 'currentPage', 'fechaInicio').get(),
    ]);
    const libros = snapLibros.docs.map((d) => ({ id: d.id, ...d.data() }));

    // Última página alcanzada con el cronómetro, por cuenta y libro.
    const ultima = new Map();
    for (const d of snapSesiones.docs) {
      const clave = `${d.ref.parent.parent?.id}/${d.get('bookId')}`;
      ultima.set(clave, Math.max(ultima.get(clave) ?? 0, d.get('pageEnd') || 0));
    }
    const conCronometro = (l) => l.totalPages > 0 && (ultima.get(`${l.userId}/${l.id}`) ?? 0) >= l.totalPages;

    console.log(color.negrita('Libros terminados'));
    fila('Terminados', libros.length, nLibros);
    fila('  cuentas con alguno', cuentas(libros));
    fila('  con fecha de fin', libros.filter((l) => l.fechaFin).length, libros.length);

    const sin = libros.filter((l) => !l.fechaFin);
    const deGoodreads = sin.filter((l) => l.importedFrom === 'goodreads');
    const conCopia = sin.filter((l) => l.importedFrom === 'csv-propio');
    const cronometro = sin.filter(conCronometro);
    console.log(color.negrita('\nSin fecha: de dónde se podría sacar'));
    fila('Sin fecha', sin.length);
    fila('  importados de Goodreads', deGoodreads.length, sin.length);
    fila('    cuentas', cuentas(deGoodreads));
    fila('  restaurados de una copia CSV', conCopia.length, sin.length);
    fila('  añadidos a mano', sin.length - deGoodreads.length - conCopia.length, sin.length);
    fila('  con el final en el cronómetro (de cualquier origen)', cronometro.length, sin.length);
    fila('    cuentas', cuentas(cronometro));

    const porCuenta = new Map();
    for (const l of sin) porCuenta.set(l.userId, (porCuenta.get(l.userId) ?? 0) + 1);
    const n = [...porCuenta.values()];
    const importaron = new Set(snapImportados.docs.map((d) => d.get('userId')));
    console.log(color.negrita('\nCuentas según cuántos tienen sin fecha'));
    fila(`1 a ${AVISO_DESDE - 1}`, n.filter((x) => x < AVISO_DESDE).length, n.length);
    fila(`${AVISO_DESDE} a 49`, n.filter((x) => x >= AVISO_DESDE && x < 50).length, n.length);
    fila('50 a 199', n.filter((x) => x >= 50 && x < 200).length, n.length);
    fila('200 o más', n.filter((x) => x >= 200).length, n.length);

    // ¿Bastaría con volver a pedir el CSV a quien más tiene por rellenar?
    console.log(color.negrita('\n¿Son las que importaron de Goodreads?'));
    fila('Cuentas con algo importado de Goodreads (cualquier sección)', importaron.size);
    for (const [nombre, desde, hasta] of [['Con 50 o más sin fecha', 50, Infinity], ['Con 1 a 49 sin fecha', 1, 50]]) {
      const grupo = [...porCuenta].filter(([, x]) => x >= desde && x < hasta).map(([id]) => id);
      const suyos = (si) => sin.filter((l) => grupo.includes(l.userId) && importaron.has(l.userId) === si);
      const [deImportadoras, deLasDemas] = [suyos(true), suyos(false)];
      const susGoodreads = deImportadoras.filter((l) => l.importedFrom === 'goodreads').length;
      fila(nombre, grupo.length);
      fila('  importaron de Goodreads', grupo.filter((id) => importaron.has(id)).length, grupo.length);
      fila('    sus libros sin fecha importados de Goodreads', susGoodreads, sin.length);
      fila('    sus libros sin fecha de otro origen', deImportadoras.length - susGoodreads, sin.length);
      fila('  no importaron', grupo.filter((id) => !importaron.has(id)).length, grupo.length);
      fila('    sus libros sin fecha', deLasDemas.length, sin.length);
    }
    // ¿Merece la pena proponer el inicio con el cronómetro?
    const sesionesDe = new Map();
    for (const d of snapSesiones.docs) {
      const clave = `${d.ref.parent.parent?.id}/${d.get('bookId')}`;
      if (!sesionesDe.has(clave)) sesionesDe.set(clave, []);
      sesionesDe.get(clave).push(d.data());
    }
    /** La primera sesión de la lectura en curso, o undefined si no hay. */
    const primeraSesion = (l) => {
      const suyas = (sesionesDe.get(`${l.userId}/${l.id}`) ?? []).sort((a, b) => a.startAtMs - b.startAtMs);
      const acaba = (s) => l.totalPages > 0 && s.pageEnd >= l.totalPages;
      // Llegó al final y ahora va por detrás: lo está releyendo sin cronómetro.
      if (suyas.length && acaba(suyas.at(-1))) return (l.currentPage ?? 0) < l.totalPages ? undefined : suyas[suyas.slice(0, -1).findLastIndex(acaba) + 1];
      return suyas[suyas.findLastIndex(acaba) + 1];
    };
    const enCurso = snapLeyendo.docs.map((d) => ({ id: d.id, ...d.data() }));
    const sinInicio = enCurso.filter((l) => !l.fechaInicio).map((l) => ({ ...l, primera: primeraSesion(l) }));
    const desdeCero = sinInicio.filter((l) => l.primera && !(l.primera.pageStart > 0));
    const empezados = sinInicio.filter((l) => l.primera?.pageStart > 0);
    const sinSesiones = sinInicio.filter((l) => !l.primera);
    console.log(color.negrita('\nLeyendo ahora: ¿sabe el cronómetro cuándo empezaron?'));
    fila('En «Leyendo ahora»', enCurso.length, nLibros);
    fila('  cuentas con alguno', cuentas(enCurso));
    fila('  con fecha de inicio', enCurso.length - sinInicio.length, enCurso.length);
    fila('Sin fecha de inicio', sinInicio.length, enCurso.length);
    fila('  primera sesión desde la página 0 (se podría proponer)', desdeCero.length, sinInicio.length);
    fila('    cuentas', cuentas(desdeCero));
    fila('  primera sesión con el libro ya empezado', empezados.length, sinInicio.length);
    fila('  sin ninguna sesión de esta lectura', sinSesiones.length, sinInicio.length);
    fila('    y siguen en la página 0', sinSesiones.filter((l) => !(l.currentPage > 0)).length, sinSesiones.length);
    console.log('');
  }
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exitCode = 1;
} finally {
  await db.terminate();
}
