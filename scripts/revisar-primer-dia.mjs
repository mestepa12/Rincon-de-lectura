#!/usr/bin/env node
// ¿Qué pasa el primer día? Las cuentas sin libros: cuándo llegaron, por dónde,
// hasta qué paso llegaron y qué hicieron. Y las que sí añadieron uno, cuánto
// tardaron en añadir el primero.
//
//   node scripts/revisar-primer-dia.mjs --emulador
//   node scripts/revisar-primer-dia.mjs --proyecto prod
//   node scripts/revisar-primer-dia.mjs --proyecto prod --tope 20000
//
// Límites de los datos:
//   - Abrir la biblioteca solo deja marca hasta el 11/09/2026 y desde el
//     02/01/2027 (privado/apertura). Entre medias se deduce de si pudo
//     entrar, y así lo dice la tabla.
//   - Se mira el primer libro que QUEDA. Si borró los primeros o restauró una
//     copia, saldrá más tarde de lo que fue. Lo de antes de diciembre de 2025
//     se migró de sitio y lleva la fecha de la migración.
//   - «Pruebas o spam» son indicios por el correo, no una certeza.
//
// SOLO LECTURA: ninguna escritura en Auth ni en Firestore (ni set, update,
// delete, batch ni runTransaction). Los correos pasan por memoria para
// clasificarlos y no se imprimen. Tampoco uids, nombres ni títulos: solo
// recuentos y, para reconocer pruebas propias, los días con más altas.
//
// Coste: 1 lectura por perfil, por libro (de todas las secciones), por
// solicitud de amistad pendiente y por documento privado (como mucho 2 por
// perfil), y 5 por perfil sin libros. Antes de leer dice
// cuántas serán; si pasan de --tope (10.000 por defecto) se para.
// Authentication no cobra.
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
import { resumirPrimerDia } from './lib/primer-dia.mjs';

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

console.log(color.negrita(
  `\n▶ Primer día · ${usarEmulador ? `EMULADORES ${EMULADOR_FIRESTORE} / ${EMULADOR_AUTH}` : `PROYECTO ${projectId}`}` +
  ` · ${new Date().toISOString()}`,
));

const cuenta = async (q) => (await q.count().get()).data().count;
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(0)} %` : '—');

/** Lo que hace falta de cada cuenta de Authentication. */
async function cuentasAuth() {
  const cuentas = new Map();
  let pagina;
  do {
    const r = await auth.listUsers(1000, pagina);
    for (const u of r.users) {
      const alta = Date.parse(u.metadata.creationTime);
      const accesos = [u.metadata.lastSignInTime, u.metadata.lastRefreshTime].filter(Boolean).map(Date.parse).filter(Number.isFinite);
      cuentas.set(u.uid, {
        alta,
        acceso: accesos.length ? Math.max(...accesos) : null,
        inicioSesion: Date.parse(u.metadata.lastSignInTime) || alta,
        google: u.providerData.some((p) => p.providerId === 'google.com'),
        verificada: u.emailVerified,
        correo: u.email ?? '',
      });
    }
    pagina = r.pageToken;
  } while (pagina);
  return cuentas;
}

/** Rastros de un perfil sin libros: 5 lecturas. */
async function actividadDe(uid) {
  const perfil = db.collection('users').doc(uid);
  const [sesiones, amigos, bingo, papelera, comentarios] = await Promise.all([
    cuenta(perfil.collection('sessions')),
    cuenta(perfil.collection('friends')),
    cuenta(perfil.collection('bingo')),
    cuenta(db.collection('papelera').where('userId', '==', uid)),
    cuenta(db.collection('book_comments').where('uid', '==', uid)),
  ]);
  return { sesiones, amigos, bingo, papelera, comentarios };
}

try {
  const [qPerfiles, qLibros, qSolicitudes, qPrivado] = [db.collection('users'), db.collection('books'),
    db.collectionGroup('friend_requests'), db.collectionGroup('privado')];
  const [nPerfiles, nLibros, nSolicitudes, nPrivado] = await Promise.all([qPerfiles, qLibros, qSolicitudes, qPrivado].map(cuenta));
  // En el peor caso, como si ningún perfil tuviera libros.
  const aLeer = nPerfiles * 6 + nLibros + nSolicitudes + nPrivado;
  console.log(`  Lecturas: ${aLeer} como mucho (tope ${tope}).`);

  if (aLeer > tope) {
    console.error(color.amarillo(`\n⚠ Pasa del tope: no se lee nada más. Si es aceptable, repite con --tope ${aLeer + 200}.\n`));
    process.exitCode = 2;
  } else {
    const [cuentas, snapPerfiles, snapLibros, snapSolicitudes, snapPrivado] = await Promise.all([
      cuentasAuth(),
      qPerfiles.select('totalPaginasLeidas', 'quizResults', 'logrosDesbloqueados', 'objetivoPaginasDiarias', 'objetivoPaginasSemanales', 'decosColocados').get(),
      qLibros.select('userId', 'importedFrom').get(),
      qSolicitudes.select('fromUid').get(),
      qPrivado.select('tokens', 'primera').get(),
    ]);
    const libros = snapLibros.docs.map((d) => ({ uid: d.get('userId'), creado: d.createTime.toMillis(), importado: Boolean(d.get('importedFrom')) }));
    const de = (d) => d.ref.parent.parent.id;
    const conPush = new Set(snapPrivado.docs.filter((d) => d.get('tokens')?.length > 0).map(de));
    const abrieron = new Set(snapPrivado.docs.filter((d) => d.id === 'apertura').map(de));
    const conLibros = new Set(libros.map((l) => l.uid));
    const perfiles = snapPerfiles.docs.map((d) => {
      const logros = d.get('logrosDesbloqueados') ?? [];
      return {
        uid: d.id,
        marca: d.get('totalPaginasLeidas') !== undefined,
        apertura: abrieron.has(d.id),
        quiz: Object.keys(d.get('quizResults') ?? {}).length > 0,
        tuvoLibro: logros.includes('primer_libro'),
        logros: logros.length > 0,
        objetivos: d.get('objetivoPaginasDiarias') > 0 || d.get('objetivoPaginasSemanales') > 0,
        decoro: Object.keys(d.get('decosColocados') ?? {}).length > 0,
      };
    });
    const pidieron = snapSolicitudes.docs.map((d) => d.get('fromUid'));
    // De 10 en 10: sin cientos de peticiones de golpe.
    const actividad = new Map();
    const sinLibros = perfiles.filter((p) => !conLibros.has(p.uid));
    for (let i = 0; i < sinLibros.length; i += 10) {
      await Promise.all(sinLibros.slice(i, i + 10).map(async ({ uid }) => {
        actividad.set(uid, { ...await actividadDe(uid), push: conPush.has(uid), solicitudes: pidieron.filter((x) => x === uid).length });
      }));
    }
    for (const { titulo, columnas, filas } of resumirPrimerDia({ cuentas, perfiles, libros, actividad })) {
      console.log(color.negrita(`\n${titulo}`));
      if (columnas) console.log(`  ${''.padEnd(58)}${columnas.map((c) => c.padStart(20)).join('')}`);
      for (const [etiqueta, ...celdas] of filas) {
        console.log(`  ${etiqueta.padEnd(58)}${celdas.map(([n, total]) => `${n}${total === undefined ? '' : ` (${pct(n, total)} de ${total})`}`.padStart(20)).join('')}`);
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
