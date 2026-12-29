#!/usr/bin/env node
// Deja «sin portada» los libros que tienen como portada la dirección de la
// propia app (ver revisar-portadas-pagina.mjs, que solo los cuenta).
//
//   node scripts/limpiar-portadas-pagina.mjs --emulador      [--aplicar]
//   node scripts/limpiar-portadas-pagina.mjs --proyecto prod [--aplicar]
//
// «Sin portada» es cover: '', lo mismo que guarda la app al añadir un libro
// sin poner ninguna: con eso pinta su dibujo en vez de una imagen rota.
//
// SIN --aplicar NO ESCRIBE nada, ni en Firestore ni en el disco: solo cuenta.
//
// CON --aplicar:
//   1. Pide confirmación escrita si es un proyecto real.
//   2. Guarda el respaldo (id de cada libro y portada anterior) en
//      ~/rincon-respaldos/, o en --respaldo CARPETA. Tiene que estar fuera
//      del repo. Lo relee del disco: si no cuadra, no toca ningún libro.
//   3. Cambia solo `cover`, libro a libro, y solo si el libro sigue igual que
//      cuando se leyó: si alguien lo edita entretanto, se salta.
//   4. Vuelve a contar.
//
// Para deshacerlo, con el fichero que haya dejado:
//   node scripts/limpiar-portadas-pagina.mjs --proyecto prod --deshacer FICHERO [--aplicar]
// Devuelve la portada anterior solo a los libros que sigan sin portada.
//
// Imprime recuentos y la ruta del respaldo: ni títulos, ni ids, ni uids, ni
// direcciones. Si salen más de --tope libros (50 por defecto) no sigue.
//
// Coste contra un proyecto real: 7 consultas y 1 lectura por libro afectado
// (mínimo 1 por consulta), dos veces con --aplicar, y 1 escritura por libro.
//
// Mismas guardas que los demás scripts: destino obligatorio, no habla con un
// proyecto real si las variables de emulador están puestas, ADC y
// firebase-admin de functions/node_modules. Ejecutar desde la raíz del repo.
// Permiso de la credencial: roles/datastore.user.
import { createRequire } from 'node:module';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { proyecto, PROD } from './lib/proyectos.mjs';
import { color } from './lib/proc.mjs';
import { prefijosDeLaApp, esPaginaDeLaApp, escribirPortadas } from './lib/portada-pagina.mjs';

const EMULADOR = '127.0.0.1:8080';
const SIN_PORTADA = '';

const args = process.argv.slice(2);
const valorDe = (opcion, porDefecto) => {
  const i = args.indexOf(opcion);
  return i === -1 ? porDefecto : args[i + 1];
};
const salir = (mensaje) => {
  console.error(color.rojo(`\n✗ ${mensaje}\n`));
  process.exit(1);
};

const CON_VALOR = ['--proyecto', '--tope', '--respaldo', '--deshacer'];
const SUELTAS = ['--emulador', '--aplicar'];
args.forEach((a, i) => {
  if (CON_VALOR.includes(args[i - 1])) return;
  if (!CON_VALOR.includes(a) && !SUELTAS.includes(a)) salir(`No conozco la opción "${a}".`);
  if (CON_VALOR.includes(a) && (!args[i + 1] || args[i + 1].startsWith('--'))) salir(`${a} necesita un valor.`);
});

const usarEmulador = args.includes('--emulador');
const pideProyecto = args.includes('--proyecto');
const alias = valorDe('--proyecto', null);
const aplicar = args.includes('--aplicar');
const tope = Number(valorDe('--tope', 50));
const carpeta = resolve(valorDe('--respaldo', join(homedir(), 'rincon-respaldos')));
const ficheroDeshacer = valorDe('--deshacer', null);

if (usarEmulador === pideProyecto || (pideProyecto && !['prod', 'dev'].includes(alias))) {
  salir(`Indica UN destino:
    --emulador            emulador local de Firestore (${EMULADOR})
    --proyecto prod|dev   proyecto real, con Application Default Credentials
  y --aplicar para escribir (sin él solo cuenta).`);
}
if (!Number.isSafeInteger(tope) || tope <= 0) salir('--tope tiene que ser un entero positivo (libros).');
for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
  if (alias && process.env[v]) {
    salir(`${v}=${process.env[v]} está definida:
  se hablaría con un emulador y no con ${alias}. Quítala o usa --emulador.`);
  }
}
// Antes de conectar a nada: sin terminal no hay confirmación posible.
if (aplicar && alias && !process.stdin.isTTY) {
  salir('--aplicar contra un proyecto real exige confirmación interactiva y no hay terminal.');
}
if (usarEmulador) process.env.FIRESTORE_EMULATOR_HOST = EMULADOR;

const require = createRequire(resolve(process.cwd(), 'functions', 'package.json'));
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

// En el emulador los datos viven bajo el ID de producción (ver
// scripts/dev-emuladores.mjs); es solo una etiqueta local.
const projectId = usarEmulador ? PROD : proyecto(alias);
const destino = usarEmulador ? 'emulador' : projectId;
const app = usarEmulador
  ? initializeApp({ projectId })
  : initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(app);
const fila = (etiqueta, n) => console.log(`  ${etiqueta.padEnd(46)} ${String(n).padStart(5)}`);

/** Libros cuya portada es una página de la app, en el momento de leerlos. */
async function afectados() {
  const snaps = await Promise.all(prefijosDeLaApp(projectId).map((p) => db.collection('books')
    .where('cover', '>=', p).where('cover', '<', `${p}\uf8ff`).select('cover', 'userId').get()));
  return snaps.flatMap((s) => s.docs).filter((d) => esPaginaDeLaApp(d.get('cover'), projectId));
}

async function confirmar(que) {
  if (usarEmulador) return true;
  const codigo = randomBytes(3).toString('hex');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const respuesta = await rl.question(
    `\n  ${color.amarillo(`Esto ${que} en ${projectId}.`)}\n  Para continuar, escribe ${color.negrita(`aplicar ${codigo}`)}\n  > `);
  rl.close();
  return respuesta.trim() === `aplicar ${codigo}`;
}

/** ¿Está esta ruta dentro del repo? (se ejecuta desde su raíz) */
const enElRepo = (raiz, ruta) => {
  const r = relative(raiz, ruta);
  return !r.startsWith('..') && !isAbsolute(r);
};
const MENSAJE_EN_REPO = 'La carpeta del respaldo está dentro del repo. Elige otra con --respaldo.';

/** Escribe el respaldo fuera del repo y comprueba lo que quedó en el disco. */
function guardarRespaldo(docs) {
  if (enElRepo(process.cwd(), carpeta)) throw new Error(MENSAJE_EN_REPO);
  mkdirSync(carpeta, { recursive: true });
  // Otra vez con la ruta real: un enlace no debe acabar metiéndolo en el repo.
  if (enElRepo(realpathSync(process.cwd()), realpathSync(carpeta))) throw new Error(MENSAJE_EN_REPO);
  const fecha = new Date().toISOString();
  const ruta = join(carpeta, `portadas-pagina-${destino}-${fecha.replace(/[:.]/g, '-')}.json`);
  const contenido = {
    destino, fecha, campo: 'cover',
    libros: docs.map((d) => ({ id: d.id, anterior: d.get('cover') })),
  };
  // wx: nunca pisa un respaldo anterior.
  writeFileSync(ruta, `${JSON.stringify(contenido, null, 2)}\n`, { flag: 'wx' });
  if (JSON.stringify(JSON.parse(readFileSync(ruta, 'utf8'))) !== JSON.stringify(contenido)) {
    throw new Error('El respaldo no ha quedado bien escrito. No se ha tocado ningún libro.');
  }
  return ruta;
}

async function limpiar() {
  const docs = await afectados();
  fila('Libros con la página como portada', docs.length);
  fila('  cuentas', new Set(docs.map((d) => d.get('userId'))).size);
  if (!docs.length) return console.log('\n  Nada que limpiar.\n');
  if (docs.length > tope) throw new Error(`Son más de ${tope}: no se toca nada. Si es lo esperado, repite con --tope ${docs.length}.`);
  if (!aplicar) return console.log('\n  En seco: no se ha escrito nada. Con --aplicar se limpiarían.\n');
  if (!await confirmar(`deja sin portada ${docs.length} libros`)) throw new Error('Cancelado: no se ha tocado nada.');

  const ruta = guardarRespaldo(docs);
  console.log(`\n  Respaldo guardado: ${ruta}\n`);
  const n = await escribirPortadas(docs.map((doc) => ({ doc, cover: SIN_PORTADA })));
  fila('Limpiados', n.hechos);
  fila('Saltados (cambiaron mientras tanto)', n.saltados);
  fila('Fallidos', n.fallidos);
  const quedan = (await afectados()).length;
  fila('Quedan con la página como portada', quedan);
  if (n.fallidos || quedan) {
    process.exitCode = 1;
    console.log(color.amarillo('\n  Quedan libros por limpiar: se puede volver a ejecutar.\n'));
  } else console.log(color.verde('\n  ✓ Hecho.\n'));
}

async function deshacer() {
  const r = JSON.parse(readFileSync(ficheroDeshacer, 'utf8'));
  if (r.campo !== 'cover' || !Array.isArray(r.libros) || !r.libros.length
    || !r.libros.every((l) => typeof l.id === 'string' && l.id && typeof l.anterior === 'string')) {
    throw new Error('El fichero no es un respaldo de este script.');
  }
  if (r.destino !== destino) throw new Error(`El respaldo es de ${r.destino}, no de ${destino}.`);
  const snaps = await db.getAll(...r.libros.map((l) => db.collection('books').doc(l.id)), { fieldMask: ['cover'] });
  const cambios = snaps.map((doc, i) => ({ doc, cover: r.libros[i].anterior }))
    .filter(({ doc }) => doc.exists && doc.get('cover') === SIN_PORTADA);
  fila('Libros en el respaldo', r.libros.length);
  fila('  siguen sin portada (se devolverían)', cambios.length);
  fila('  borrados o con otra portada (no se tocan)', r.libros.length - cambios.length);
  if (!cambios.length || !aplicar) return console.log('\n  No se ha escrito nada.\n');
  if (!await confirmar(`devuelve la portada anterior a ${cambios.length} libros`)) throw new Error('Cancelado: no se ha tocado nada.');
  const n = await escribirPortadas(cambios);
  console.log('');
  fila('Devueltos', n.hechos);
  fila('Saltados (cambiaron mientras tanto)', n.saltados);
  fila('Fallidos', n.fallidos);
  if (n.fallidos) process.exitCode = 1;
}

console.log(color.negrita(
  `\n▶ ${ficheroDeshacer ? 'Deshacer la limpieza de portadas' : 'Limpiar portadas'} · ${usarEmulador ? `EMULADOR ${EMULADOR}` : `PROYECTO ${projectId}`} · ${aplicar ? 'APLICAR' : 'en seco'}\n`));
try {
  await (ficheroDeshacer ? deshacer() : limpiar());
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exitCode = 1;
} finally {
  await db.terminate();
}
