#!/usr/bin/env node
// ¿Por qué hay tantos libros en «Leyendo ahora» sin una sola página apuntada?
//
//   node scripts/revisar-uso-paginas.mjs --emulador
//   node scripts/revisar-uso-paginas.mjs --proyecto prod
//   node scripts/revisar-uso-paginas.mjs --proyecto prod --tope 20000
//
// Tres preguntas: cuánto llevan ahí, si sus cuentas siguen entrando, y si
// quien apunta páginas sigue usando la app más días que quien no.
//
// Límites de los datos:
//   - La app no guarda cuándo entra un libro en «Leyendo ahora». Se acota:
//     como máximo, desde que se creó el documento; como mínimo, desde su
//     último cambio (de cualquier cosa, no solo de sección).
//   - «Último acceso» es la última renovación de token en Auth: que abrió la
//     app, no qué hizo en ella.
//   - Quien dura más tiene más ocasiones de apuntar. Que apunten y duren a la
//     vez no prueba que lo uno traiga lo otro; por eso hay una tabla con el
//     mismo punto de partida. Solo puede usar el cronómetro: las páginas
//     puestas a mano no guardan historial, solo la fecha de la última.
//
// SOLO LECTURA: ninguna escritura en Auth ni en Firestore (ni set, update,
// delete, batch ni runTransaction). Solo recuentos: ni títulos, ni nombres,
// ni correos, ni uids.
//
// Coste: 1 lectura por perfil, por sesión y por libro en «Leyendo ahora» o
// Abandonados, y un count() por perfil. Antes de leer dice cuántas serán; si
// pasan de --tope (10.000 por defecto) se para. Authentication no cobra.
//
// Mismas guardas que los demás scripts: hay que elegir destino, no habla con
// un proyecto real si las variables de emulador están puestas, credenciales
// de ADC y firebase-admin de functions/node_modules. Ejecutar desde la raíz.
//
// Permisos de la credencial: roles/datastore.viewer y
// roles/firebaseauth.viewer bastan.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { proyecto, PROD } from './lib/proyectos.mjs';
import { color } from './lib/proc.mjs';
import { resumir } from './lib/uso-paginas.mjs';

const EMULADOR_FIRESTORE = '127.0.0.1:8080';
const EMULADOR_AUTH = '127.0.0.1:9099';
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
    --emulador            emuladores locales (Firestore ${EMULADOR_FIRESTORE}, Auth ${EMULADOR_AUTH})
    --proyecto prod|dev   proyecto real, con Application Default Credentials
`));
  process.exit(1);
}

if (!Number.isSafeInteger(tope) || tope <= 0) {
  console.error(color.rojo('\n✗ --tope tiene que ser un entero positivo (lecturas).\n'));
  process.exit(1);
}

// Con cualquiera de las dos variables puestas, el Admin SDK hablaría con un
// emulador aunque se pida el proyecto real, y los recuentos de ahí
// parecerían la respuesta buena.
for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
  if (alias && process.env[v]) {
    console.error(color.rojo(`
✗ ${v}=${process.env[v]} está definida:
  se consultaría un emulador y no ${alias}. Quítala o usa --emulador.
`));
    process.exit(1);
  }
}
if (usarEmulador) {
  process.env.FIRESTORE_EMULATOR_HOST = EMULADOR_FIRESTORE;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = EMULADOR_AUTH;
}

const require = createRequire(resolve(process.cwd(), 'functions', 'package.json'));
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

// En el emulador los datos viven bajo el ID de producción (ver
// scripts/dev-emuladores.mjs); es solo una etiqueta local.
const projectId = usarEmulador ? PROD : proyecto(alias);
const app = usarEmulador
  ? initializeApp({ projectId })
  : initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(app);
const auth = getAuth(app);

const ahora = Date.now();
console.log(color.negrita(
  `\n▶ Uso de las páginas · ${usarEmulador ? `EMULADORES ${EMULADOR_FIRESTORE} / ${EMULADOR_AUTH}` : `PROYECTO ${projectId}`}` +
  ` · ${new Date(ahora).toISOString()}`,
));

const cuenta = async (q) => (await q.count().get()).data().count;
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(0)} %` : '—');
const ms = (v) => (typeof v?.toMillis === 'function' ? v.toMillis() : null);

/** Alta y último acceso de cada cuenta de Authentication. */
async function cuentasAuth() {
  const cuentas = new Map();
  let pagina;
  do {
    const r = await auth.listUsers(1000, pagina);
    for (const { uid, metadata: m } of r.users) {
      const accesos = [m.lastSignInTime, m.lastRefreshTime].filter(Boolean).map(Date.parse).filter(Number.isFinite);
      cuentas.set(uid, { alta: Date.parse(m.creationTime), ultimoAcceso: accesos.length ? Math.max(...accesos) : null });
    }
    pagina = r.pageToken;
  } while (pagina);
  return cuentas;
}

try {
  const qPerfiles = db.collection('users');
  const qSesiones = db.collectionGroup('sessions');
  const qLibros = db.collection('books').where('section', 'in', ['leyendo-ahora', 'libros-abandonados']);
  const [nPerfiles, nSesiones, nLibros] = await Promise.all([qPerfiles, qSesiones, qLibros].map(cuenta));
  const aLeer = nPerfiles * 2 + nSesiones + nLibros;
  console.log(`  Lecturas: unas ${aLeer} (tope ${tope}).`);

  if (aLeer > tope) {
    console.error(color.amarillo(`\n⚠ Pasa del tope: no se lee nada más. Si es aceptable, repite con --tope ${aLeer + 200}.\n`));
    process.exitCode = 2;
  } else {
    const [cuentas, snapPerfiles, snapSesiones, snapLibros] = await Promise.all([
      cuentasAuth(),
      qPerfiles.select('ultimaFechaLectura', 'lastReadTimestamp').get(),
      qSesiones.select('bookId', 'startAtMs', 'pageEnd').get(),
      qLibros.select('userId', 'section', 'currentPage', 'totalPages', 'importedFrom').get(),
    ]);
    // De 10 en 10: sin cientos de peticiones de golpe.
    const perfiles = [];
    for (let i = 0; i < snapPerfiles.docs.length; i += 10) {
      perfiles.push(...await Promise.all(snapPerfiles.docs.slice(i, i + 10).map(async (d) => ({
        uid: d.id,
        ultimaPagina: Math.max(ms(d.get('ultimaFechaLectura')) ?? 0, ms(d.get('lastReadTimestamp')) ?? 0) || null,
        libros: await cuenta(db.collection('books').where('userId', '==', d.id)),
      }))));
    }
    const tablas = resumir({
      cuentas,
      perfiles,
      sesiones: snapSesiones.docs.map((d) => ({ uid: d.ref.parent.parent?.id, ...d.data() })),
      libros: snapLibros.docs.map((d) => ({
        ...d.data(), id: d.id, uid: d.get('userId'), creado: d.createTime.toMillis(), tocado: d.updateTime.toMillis(),
      })),
    }, ahora);
    for (const { titulo, filas } of tablas) {
      console.log(color.negrita(`\n${titulo}`));
      for (const [etiqueta, n, total] of filas) {
        console.log(`  ${etiqueta.padEnd(66)} ${String(n).padStart(5)}${total === undefined ? '' : `  (${pct(n, total)} de ${total})`}`);
      }
    }
    console.log('');
  }
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exitCode = 1;
} finally {
  await db.terminate();
}
