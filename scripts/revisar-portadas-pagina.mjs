#!/usr/bin/env node
// ¿Cuántos libros tienen como portada la dirección de la propia app?
//
//   node scripts/revisar-portadas-pagina.mjs --emulador
//   node scripts/revisar-portadas-pagina.mjs --proyecto prod
//   node scripts/revisar-portadas-pagina.mjs --proyecto prod --tope 5000
//
// Por qué: guardar la ficha de un libro sin portada escribía la dirección de
// la página en `cover`, y ese libro enseña una imagen rota en vez del dibujo
// de «sin portada». El fallo está arreglado; esto mide lo que dejó.
//
// SOLO LECTURA: ninguna escritura (ni set, update, delete, batch ni
// runTransaction). Solo recuentos: ni títulos, ni direcciones, ni correos,
// ni uids. El uid se descarga únicamente para contar cuentas distintas.
//
// Coste. Primero un count() por colección y otro por cada prefijo (1 lectura
// por cada mil entradas, mínimo 1). Después, 1 lectura por libro cuya
// portada empiece por una dirección de la app, no por toda la biblioteca.
// Si eso pasa de --tope (2.000 por defecto) se para antes de leerlos.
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
import { prefijosDeLaApp, esPaginaDeLaApp } from './lib/portada-pagina.mjs';

const EMULADOR_FIRESTORE = '127.0.0.1:8080';
const TOPE_POR_DEFECTO = 2000;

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
  `\n▶ Portadas que son la propia página · ${usarEmulador ? `EMULADOR ${EMULADOR_FIRESTORE}` : `PROYECTO ${projectId}`}` +
  ` · ${new Date().toISOString()}\n`,
));

const COLECCIONES = [['books', 'Bibliotecas'], ['papelera', 'Papelera']];
const cuenta = async (q) => (await q.count().get()).data().count;
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)} %` : '—');
const fila = (etiqueta, n, total) => console.log(
  `  ${etiqueta.padEnd(46)} ${String(n).padStart(6)}${total === undefined ? '' : `  (${pct(n, total)} de ${total})`}`);

try {
  const prefijos = prefijosDeLaApp(projectId);
  const consultas = (coleccion) => prefijos.map((p) => db.collection(coleccion)
    .where('cover', '>=', p).where('cover', '<', `${p}\uf8ff`));

  const previos = await Promise.all(COLECCIONES.map(async ([c]) => {
    const [total, ...porPrefijo] = await Promise.all([db.collection(c), ...consultas(c)].map(cuenta));
    return { total, candidatos: porPrefijo.reduce((a, b) => a + b, 0) };
  }));
  const aLeer = previos.reduce((a, p) => a + p.candidatos, 0);
  const deCuentas = COLECCIONES.length * (1 + prefijos.length) +
    previos.reduce((a, p) => a + Math.floor(p.total / 1000), 0);
  console.log(`  Lecturas: ~${deCuentas} de recuentos y ${aLeer} de libros (tope ${tope}).\n`);
  if (aLeer > tope) {
    console.error(color.amarillo(`⚠ Pasa del tope: no se lee ningún libro. Si es aceptable, repite con --tope ${aLeer + 100}.\n`));
    process.exitCode = 2;
  } else {
    for (const [i, [coleccion, nombre]] of COLECCIONES.entries()) {
      const snaps = await Promise.all(consultas(coleccion).map((q) => q.select('cover', 'userId').get()));
      const docs = snaps.flatMap((s) => s.docs.map((d) => d.data()));
      const malas = docs.filter((d) => esPaginaDeLaApp(d.cover, projectId));
      console.log(color.negrita(nombre));
      fila('Libros con la página como portada', malas.length, previos[i].total);
      fila('  cuentas afectadas', new Set(malas.map((d) => d.userId)).size);
      fila('  imágenes alojadas en la app (correctas)', docs.length - malas.length);
      console.log('');
    }
  }
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exitCode = 1;
} finally {
  await db.terminate();
}
