#!/usr/bin/env node
// ¿Usa alguien la parte social? Leemos Juntos, Club de lectura, Chat y
// amistades, solo con recuentos.
//
//   node scripts/revisar-uso-social.mjs --emulador
//   node scripts/revisar-uso-social.mjs --proyecto prod
//   node scripts/revisar-uso-social.mjs --proyecto prod --tope 50000
//
// Por qué: GA4 no tiene eventos de estas funciones, así que no puede decir
// si están vivas. Firestore sí: cada cosa deja documentos.
//
// SOLO LECTURA: ninguna escritura (ni set, update, delete, batch ni
// runTransaction). No imprime nombres, correos, uids, títulos ni textos:
// solo recuentos. Los uids se usan en memoria para contar cuentas distintas
// y no salen de aquí.
//
// Coste. Fase 1, siempre: 6 count() (1 lectura por cada mil entradas,
// mínimo 1). Con esos recuentos calcula lo que costará la fase 2 y, si pasa
// de --tope (5.000 por defecto), se para sin leer nada más. Fase 2:
//   - 1 lectura por documento de buddy_reads, book_comments, chats,
//     friends y friend_requests (con select(): solo los campos que cuentan),
//   - 3 count() por chat (mensajes totales, de un participante, últimos 30
//     días), que no leen los mensajes.
// Total ≈ B + C + 4·H + F + R, con B buddy_reads, C comentarios, H chats,
// F documentos de amistad (2 por pareja) y R solicitudes pendientes.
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
const MS_POR_DIA = 24 * 60 * 60 * 1000;
const TOPE_POR_DEFECTO = 5000;
// count() por chat en vuelo a la vez.
const PARALELO = 10;

const args = process.argv.slice(2);
const usarEmulador = args.includes('--emulador');
const iProyecto = args.indexOf('--proyecto');
const alias = iProyecto === -1 ? null : args[iProyecto + 1];
const iTope = args.indexOf('--tope');
const tope = iTope === -1 ? TOPE_POR_DEFECTO : Number(args[iTope + 1]);

if (usarEmulador === Boolean(alias) || (alias && !['prod', 'dev'].includes(alias))) {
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
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

// En el emulador los datos viven bajo el ID de producción (ver
// scripts/dev-emuladores.mjs); es solo una etiqueta local.
const projectId = usarEmulador ? PROD : proyecto(alias);
const app = usarEmulador
  ? initializeApp({ projectId })
  : initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore(app);

const ahora = Date.now();
const hace30 = Timestamp.fromMillis(ahora - 30 * MS_POR_DIA);
console.log(color.negrita(
  `\n▶ Uso social · ${usarEmulador ? `EMULADOR ${EMULADOR_FIRESTORE}` : `PROYECTO ${projectId}`}` +
  ` · ${new Date(ahora).toISOString()}\n`,
));

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const cuenta = async (q) => (await q.count().get()).data().count;
const reciente = (v) => !!v && typeof v.toMillis === 'function' && v.toMillis() >= hace30.toMillis();
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : '—');

/** Ejecuta fn sobre cada elemento con como mucho `n` en vuelo. */
async function enParalelo(items, n, fn) {
  const resultados = new Array(items.length);
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < items.length) {
      const i = siguiente++;
      resultados[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, trabajador));
  return resultados;
}

function titulo(t) {
  console.log(color.negrita(`\n${t}`));
}
function fila(etiqueta, n, total) {
  const extra = total === undefined ? '' : `  (${pct(n, total)} de ${total})`;
  console.log(`  ${etiqueta.padEnd(52)} ${String(n).padStart(6)}${extra}`);
}

try {
  // -------------------------------------------------------------------------
  // Fase 1: tamaños, para saber lo que cuesta la fase 2 antes de pagarla
  // -------------------------------------------------------------------------
  const [nPerfiles, nBuddy, nComentarios, nChats, nAmistades, nSolicitudes] = await Promise.all([
    cuenta(db.collection('users')),
    cuenta(db.collection('buddy_reads')),
    cuenta(db.collection('book_comments')),
    cuenta(db.collection('chats')),
    cuenta(db.collectionGroup('friends')),
    cuenta(db.collectionGroup('friend_requests')),
  ]);
  const estimadas = nBuddy + nComentarios + 4 * nChats + nAmistades + nSolicitudes;
  console.log(`  Fase 1 (6 count()): perfiles ${nPerfiles}, buddy_reads ${nBuddy}, comentarios ${nComentarios},` +
    ` chats ${nChats}, docs de amistad ${nAmistades}, solicitudes ${nSolicitudes}`);
  console.log(`  Fase 2 estimada: ~${estimadas} lecturas (tope ${tope})`);
  if (estimadas > tope) {
    console.error(color.amarillo(`\n⚠ Pasa del tope: no se lee nada más. Si es aceptable, repite con --tope ${estimadas + 100}.\n`));
    process.exit(2);
  }

  // -------------------------------------------------------------------------
  // Fase 2
  // -------------------------------------------------------------------------

  // Amistades: el doc users/A/friends/B dice "B está en la lista de A".
  // Confirmada = los dos sentidos. Un solo sentido = el Club no funciona
  // para esa pareja (decide la lista de la autora).
  const aristas = new Set();
  const conAmigo = new Set();
  for (const d of (await db.collectionGroup('friends').select().get()).docs) {
    const a = d.ref.parent.parent.id;
    aristas.add(`${a}|${d.id}`);
    conAmigo.add(a);
  }
  let parejas = 0;
  let unSentido = 0;
  const enParejaConfirmada = new Set();
  for (const arista of aristas) {
    const [a, b] = arista.split('|');
    if (aristas.has(`${b}|${a}`)) {
      if (a < b) parejas++;
      enParejaConfirmada.add(a);
    } else {
      unSentido++;
    }
  }

  // Solicitudes pendientes: users/DESTINO/friend_requests/ORIGEN. Las
  // aceptadas y rechazadas se borran, así que esto es lo que nadie contestó.
  const envian = new Set();
  const reciben = new Set();
  let solicitudesViejas = 0;
  for (const d of (await db.collectionGroup('friend_requests').select('timestamp').get()).docs) {
    envian.add(d.id);
    reciben.add(d.ref.parent.parent.id);
    if (!reciente(d.get('timestamp'))) solicitudesViejas++;
  }

  // Leemos Juntos
  const enBuddy = new Set();
  const creanBuddy = new Set();
  let buddyRecientes = 0;
  let buddyAmbosAvanzan = 0;
  let buddyTerminados = 0;
  for (const d of (await db.collection('buddy_reads').select('participants', 'createdBy', 'progress', 'finished', 'updatedAt').get()).docs) {
    const p = d.get('participants') || [];
    p.forEach((u) => enBuddy.add(u));
    if (d.get('createdBy')) creanBuddy.add(d.get('createdBy'));
    if (reciente(d.get('updatedAt'))) buddyRecientes++;
    // La invitada empieza en 0: si ya no lo está, la invitación se usó.
    const progreso = d.get('progress') || {};
    if (p.length === 2 && p.every((u) => (progreso[u] || 0) > 0)) buddyAmbosAvanzan++;
    const fin = d.get('finished') || {};
    if (p.length === 2 && p.every((u) => fin[u] === true)) buddyTerminados++;
  }

  // Club de lectura
  const comentan = new Set();
  const librosComentados = new Set();
  let comentariosRecientes = 0;
  const comentanRecientes = new Set();
  for (const d of (await db.collection('book_comments').select('uid', 'bookSlug', 'timestamp').get()).docs) {
    const u = d.get('uid');
    comentan.add(u);
    librosComentados.add(d.get('bookSlug'));
    if (reciente(d.get('timestamp'))) {
      comentariosRecientes++;
      comentanRecientes.add(u);
    }
  }
  const comentanSinAmigos = [...comentan].filter((u) => !enParejaConfirmada.has(u)).length;

  // Chat: el doc padre se crea al ABRIR la conversación (setDoc en
  // openChat), haya mensajes o no. Así que chats sin mensajes = alguien
  // abrió el chat y no escribió.
  const chats = (await db.collection('chats').select('participants').get()).docs;
  const porChat = await enParalelo(chats, PARALELO, async (d) => {
    const p = d.get('participants') || [];
    const msgs = d.ref.collection('messages');
    const [total, dePrimero, recientes] = await Promise.all([
      cuenta(msgs),
      p[0] ? cuenta(msgs.where('from', '==', p[0])) : 0,
      cuenta(msgs.where('timestamp', '>=', hace30)),
    ]);
    return { p, total, dePrimero, recientes };
  });
  let chatsConMensajes = 0;
  let chatsDeDos = 0;
  let chatsRecientes = 0;
  let mensajes = 0;
  let mensajesRecientes = 0;
  const abrenChat = new Set();
  const enChatConMensajes = new Set();
  const escriben = new Set();
  for (const c of porChat) {
    c.p.forEach((u) => abrenChat.add(u));
    mensajes += c.total;
    mensajesRecientes += c.recientes;
    if (c.total === 0) continue;
    chatsConMensajes++;
    if (c.recientes > 0) chatsRecientes++;
    c.p.forEach((u) => enChatConMensajes.add(u));
    const deSegundo = c.total - c.dePrimero;
    if (c.dePrimero > 0) escriben.add(c.p[0]);
    if (deSegundo > 0 && c.p[1]) escriben.add(c.p[1]);
    if (c.dePrimero > 0 && deSegundo > 0) chatsDeDos++;
  }

  const algoSocial = new Set([...enBuddy, ...comentan, ...escriben]);

  // -------------------------------------------------------------------------
  // Informe
  // -------------------------------------------------------------------------
  titulo('Amistades');
  fila('Parejas confirmadas (los dos sentidos)', parejas);
  fila('Docs de amistad en un solo sentido', unSentido);
  fila('Cuentas con ≥1 amiga confirmada', enParejaConfirmada.size, nPerfiles);
  fila('Cuentas con algo en su lista de amigos', conAmigo.size, nPerfiles);
  fila('Solicitudes pendientes (sin contestar)', nSolicitudes);
  fila('  de ellas, de hace más de 30 días', solicitudesViejas, nSolicitudes);
  fila('  cuentas que las enviaron', envian.size);
  fila('  cuentas que las tienen sin contestar', reciben.size);

  titulo('Leemos Juntos (buddy_reads)');
  fila('Lecturas compartidas', nBuddy);
  fila('  con avance de las dos', buddyAmbosAvanzan, nBuddy);
  fila('  terminadas por las dos', buddyTerminados, nBuddy);
  fila('  con cambios en los últimos 30 días', buddyRecientes, nBuddy);
  fila('Cuentas distintas que participan', enBuddy.size, nPerfiles);
  fila('Cuentas distintas que han creado alguna', creanBuddy.size, nPerfiles);

  titulo('Club de lectura (book_comments)');
  fila('Comentarios', nComentarios);
  fila('  en los últimos 30 días', comentariosRecientes, nComentarios);
  fila('Libros distintos con comentarios', librosComentados.size);
  fila('Cuentas distintas que comentan', comentan.size, nPerfiles);
  fila('  que comentaron en los últimos 30 días', comentanRecientes.size, nPerfiles);
  fila('  sin ninguna amiga confirmada (nadie las lee)', comentanSinAmigos, comentan.size);

  titulo('Chat');
  fila('Chats abiertos alguna vez (doc padre)', nChats);
  fila('Chats con ≥1 mensaje', chatsConMensajes, nChats);
  fila('  en los que han escrito las dos', chatsDeDos, chatsConMensajes);
  fila('  con mensajes en los últimos 30 días', chatsRecientes, chatsConMensajes);
  fila('Mensajes totales', mensajes);
  fila('  en los últimos 30 días', mensajesRecientes, mensajes);
  fila('Cuentas que han abierto algún chat', abrenChat.size, nPerfiles);
  fila('Cuentas en chats con mensajes', enChatConMensajes.size, nPerfiles);
  fila('Cuentas que han escrito ≥1 mensaje', escriben.size, nPerfiles);

  titulo('Resumen');
  fila('Cuentas con alguna acción social (buddy, comentario o mensaje)', algoSocial.size, nPerfiles);
  console.log('\n  "últimos 30 días" = timestamp/updatedAt del servidor. Los mensajes borrados por su emisora no cuentan.\n');
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exit(1);
}
