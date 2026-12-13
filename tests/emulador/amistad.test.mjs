// Amistades: solo se entra en la lista de otra si ella te lo pidió, y el
// chat y las lecturas compartidas piden amistad en los dos sentidos.
//
// El ataque que cierran estas reglas: con el nombre de usuario de alguien
// (get público a /usernames → su uid), una cuenta cualquiera escribía
// users/{víctima}/friends/{yo} y desde ahí leía su perfil, su biblioteca y
// sus comentarios, y le mandaba mensajes y lecturas compartidas con aviso
// push. Las escrituras de la parte legítima son copia de las de script.js
// (enviarSolicitudAmistad, aceptarSolicitud, eliminar amigo, openChat,
// sendChatPayload y la creación de la lectura compartida).
//
// Se lanza con npm run test:emu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where,
  writeBatch, serverTimestamp,
} from 'firebase/firestore';
import { adminDb, crearUsuaria, sesion, cerrarAdmin } from './entorno.mjs';

const denegado = (e) => e?.code === 'permission-denied';
const idChat = (a, b) => [a, b].sort().join('_');

let vic; let mal; let ana; let bea; let cris; let dora;
let sVic; let sMal; let sAna; let sBea; let sCris; let sDora;

before(async () => {
  vic = await crearUsuaria('vic-amis@prueba.test');
  mal = await crearUsuaria('mal-amis@prueba.test');
  ana = await crearUsuaria('ana-amis@prueba.test');
  bea = await crearUsuaria('bea-amis@prueba.test');
  cris = await crearUsuaria('cris-amis@prueba.test');
  dora = await crearUsuaria('dora-amis@prueba.test');
  const perfil = (uid, username) => adminDb.doc(`users/${uid}`).set({ uid, username, searchKey: username.toLowerCase() });
  await Promise.all([
    perfil(vic, 'VicAmis'), perfil(mal, 'MalAmis'), perfil(ana, 'AnaAmis'),
    perfil(bea, 'BeaAmis'), perfil(cris, 'CrisAmis'), perfil(dora, 'DoraAmis'),
  ]);
  await adminDb.doc('usernames/vicamis').set({ uid: vic });
  await adminDb.collection('books').add({ userId: vic, title: 'Privado', section: 'leyendo-ahora' });
  await adminDb.collection('books').add({ userId: ana, title: 'De Ana', section: 'leyendo-ahora' });
  await adminDb.collection('books').add({ userId: bea, title: 'De Bea', section: 'leyendo-ahora' });

  [sVic, sMal, sAna, sBea, sCris, sDora] = await Promise.all([
    sesion('vic-amis@prueba.test'), sesion('mal-amis@prueba.test'), sesion('ana-amis@prueba.test'),
    sesion('bea-amis@prueba.test'), sesion('cris-amis@prueba.test'), sesion('dora-amis@prueba.test'),
  ]);
});

after(async () => {
  await Promise.all([sVic, sMal, sAna, sBea, sCris, sDora].filter(Boolean).map((s) => s.cerrar()));
  await cerrarAdmin();
});

// --- Lo que hace la app ----------------------------------------------------

/** enviarSolicitudAmistad: la solicitud va al buzón de la destinataria. */
const enviarSolicitud = (s, de, deNombre, a) => setDoc(doc(s.db, 'users', a, 'friend_requests', de), {
  fromUid: de, fromUsername: deNombre, status: 'pending', timestamp: serverTimestamp(),
});

/** aceptarSolicitud: las dos amistades y el borrado de la solicitud, en un batch. */
function aceptar(s, yo, miNombre, otra, suNombre) {
  const batch = writeBatch(s.db);
  batch.set(doc(s.db, 'users', yo, 'friends', otra), { friendUid: otra, friendUsername: suNombre, since: serverTimestamp() });
  batch.set(doc(s.db, 'users', otra, 'friends', yo), { friendUid: yo, friendUsername: miNombre, since: serverTimestamp() });
  batch.delete(doc(s.db, 'users', yo, 'friend_requests', otra));
  return batch.commit();
}

/** Eliminar amigo: borra los dos sentidos en un batch. */
function deshacer(s, yo, otra) {
  const batch = writeBatch(s.db);
  batch.delete(doc(s.db, 'users', yo, 'friends', otra));
  batch.delete(doc(s.db, 'users', otra, 'friends', yo));
  return batch.commit();
}

const abrirChat = (s, yo, otra) => setDoc(doc(s.db, 'chats', idChat(yo, otra)), { participants: [yo, otra].sort() }, { merge: true });
const mandar = (s, yo, otra, text) => addDoc(collection(s.db, 'chats', idChat(yo, otra), 'messages'), {
  from: yo, to: otra, timestamp: serverTimestamp(), type: 'text', text,
});
function crearLectura(s, yo, miNombre, otra, suNombre, slug = 'dune-frank-herbert') {
  const participants = [yo, otra].sort();
  return setDoc(doc(s.db, 'buddy_reads', `${participants[0]}_${participants[1]}_${slug}`), {
    participants, bookSlug: slug, title: 'Dune', totalPages: 600, createdBy: yo,
    progress: { [yo]: 10, [otra]: 0 }, finished: { [yo]: false, [otra]: false },
    usernames: { [yo]: miNombre, [otra]: suNombre }, updatedAt: serverTimestamp(),
  });
}
const librosDe = (s, uid) => getDocs(query(collection(s.db, 'books'), where('userId', '==', uid)));

// --- El ataque -------------------------------------------------------------

test('1. ataque: una cuenta ajena no puede meterse sola en la lista de la víctima', async () => {
  // Paso 1, sigue permitido: el uid sale del nombre de usuario.
  const uid = (await getDoc(doc(sMal.db, 'usernames', 'vicamis'))).data().uid;
  assert.equal(uid, vic);
  // Paso 2, el que abría todo: ahora se deniega.
  await assert.rejects(setDoc(doc(sMal.db, 'users', vic, 'friends', mal), {
    friendUid: mal, friendUsername: 'x', since: serverTimestamp(),
  }), denegado);
  // Y por tanto sigue sin poder leer nada de la víctima.
  await assert.rejects(getDoc(doc(sMal.db, 'users', vic)), denegado);
  await assert.rejects(librosDe(sMal, vic), denegado);
  assert.equal((await adminDb.doc(`users/${vic}/friends/${mal}`).get()).exists, false);
});

test('2. ataque con la lista propia: chat y lectura compartida exigen los dos sentidos', async () => {
  // Meter a la víctima en tu propia lista se puede (es compartir lo tuyo)...
  await setDoc(doc(sMal.db, 'users', mal, 'friends', vic), { friendUid: vic, friendUsername: 'VicAmis', since: serverTimestamp() });
  // ...pero no da para escribirle.
  await assert.rejects(abrirChat(sMal, mal, vic), denegado);
  await assert.rejects(mandar(sMal, mal, vic, 'hola'), denegado);
  await assert.rejects(crearLectura(sMal, mal, 'MalAmis', vic, 'VicAmis'), denegado);
  await deleteDoc(doc(sMal.db, 'users', mal, 'friends', vic));
});

test('3. una solicitud en sentido contrario no autoriza: pedir amistad no te mete en su lista', async () => {
  // Mal le pide amistad a Vic (legítimo: va al buzón de Vic)...
  await enviarSolicitud(sMal, mal, 'MalAmis', vic);
  // ...pero eso no le deja escribirse en la lista de Vic: haría falta una
  // solicitud DE Vic en el buzón de Mal.
  await assert.rejects(setDoc(doc(sMal.db, 'users', vic, 'friends', mal), {
    friendUid: mal, friendUsername: 'x', since: serverTimestamp(),
  }), denegado);
  // Ni imitando la aceptación con el batch de la app desde su lado.
  await assert.rejects(aceptar(sMal, mal, 'MalAmis', vic, 'VicAmis'), denegado);
  // Ni fabricándose en su propio buzón una solicitud "de Vic".
  await assert.rejects(enviarSolicitud(sMal, vic, 'VicAmis', mal), denegado);
  await deleteDoc(doc(sVic.db, 'users', vic, 'friend_requests', mal));
});

// --- El flujo legítimo -----------------------------------------------------

test('4. enviar y aceptar: exists() ve la solicitud que el mismo batch borra', async () => {
  await enviarSolicitud(sAna, ana, 'AnaAmis', bea);
  await aceptar(sBea, bea, 'BeaAmis', ana, 'AnaAmis');
  assert.equal((await adminDb.doc(`users/${ana}/friends/${bea}`).get()).exists, true);
  assert.equal((await adminDb.doc(`users/${bea}/friends/${ana}`).get()).exists, true);
  assert.equal((await adminDb.doc(`users/${bea}/friend_requests/${ana}`).get()).exists, false);
});

test('5. la solicitud se gasta: tras aceptar, no se puede volver a escribir en la lista de la otra', async () => {
  await assert.rejects(setDoc(doc(sBea.db, 'users', ana, 'friends', bea), {
    friendUid: bea, friendUsername: 'Otro', since: serverTimestamp(),
  }), denegado);
});

test('6. las dos se ven: perfil y biblioteca, en los dos sentidos', async () => {
  assert.equal((await getDoc(doc(sBea.db, 'users', ana))).data().username, 'AnaAmis');
  assert.equal((await getDoc(doc(sAna.db, 'users', bea))).data().username, 'BeaAmis');
  assert.equal((await librosDe(sBea, ana)).size, 1);
  assert.equal((await librosDe(sAna, bea)).size, 1);
});

test('7. chatean: abrir, escribir las dos y leer', async () => {
  await abrirChat(sAna, ana, bea);
  await abrirChat(sBea, bea, ana); // el merge sobre el doc que ya existe
  await mandar(sAna, ana, bea, 'hola');
  await mandar(sBea, bea, ana, '¡hola!');
  for (const s of [sAna, sBea]) {
    const msgs = await getDocs(collection(s.db, 'chats', idChat(ana, bea), 'messages'));
    assert.equal(msgs.size, 2);
  }
});

test('8. crean una lectura compartida y las dos la actualizan', async () => {
  await crearLectura(sAna, ana, 'AnaAmis', bea, 'BeaAmis');
  const [p0, p1] = [ana, bea].sort();
  const ref = (s) => doc(s.db, 'buddy_reads', `${p0}_${p1}_dune-frank-herbert`);
  await updateDoc(ref(sBea), { [`progress.${bea}`]: 25, updatedAt: serverTimestamp() });
  await updateDoc(ref(sAna), { [`progress.${ana}`]: 40, updatedAt: serverTimestamp() });
  const lectura = (await getDocs(query(collection(sBea.db, 'buddy_reads'), where('participants', 'array-contains', bea)))).docs;
  assert.equal(lectura.length, 1);
  assert.deepEqual(lectura[0].data().progress, { [ana]: 40, [bea]: 25 });
});

test('9. deshace la amistad quien la pidió: se pierde todo el acceso', async () => {
  await deshacer(sAna, ana, bea);
  assert.equal((await adminDb.doc(`users/${ana}/friends/${bea}`).get()).exists, false);
  assert.equal((await adminDb.doc(`users/${bea}/friends/${ana}`).get()).exists, false);
  await assert.rejects(getDoc(doc(sBea.db, 'users', ana)), denegado);
  await assert.rejects(librosDe(sAna, bea), denegado);
  await assert.rejects(mandar(sBea, bea, ana, '¿sigues?'), denegado);
  await assert.rejects(crearLectura(sBea, bea, 'BeaAmis', ana, 'AnaAmis', 'otro-libro'), denegado);
});

test('10. deshace la amistad quien la aceptó', async () => {
  await enviarSolicitud(sCris, cris, 'CrisAmis', dora);
  await aceptar(sDora, dora, 'DoraAmis', cris, 'CrisAmis');
  await mandar(sCris, cris, dora, 'hola');
  await deshacer(sDora, dora, cris);
  assert.equal((await adminDb.doc(`users/${cris}/friends/${dora}`).get()).exists, false);
  assert.equal((await adminDb.doc(`users/${dora}/friends/${cris}`).get()).exists, false);
  await assert.rejects(getDoc(doc(sDora.db, 'users', cris)), denegado);
  await assert.rejects(mandar(sCris, cris, dora, '¿hola?'), denegado);
});

test('11. tras deshacerla, volver a ser amigas pide una solicitud nueva', async () => {
  await assert.rejects(aceptar(sDora, dora, 'DoraAmis', cris, 'CrisAmis'), denegado);
  await enviarSolicitud(sCris, cris, 'CrisAmis', dora);
  await aceptar(sDora, dora, 'DoraAmis', cris, 'CrisAmis');
  await mandar(sCris, cris, dora, 'otra vez');
});

test('12. amistad en un solo sentido (borrado a medias): no hay chat ni lectura nueva', async () => {
  await adminDb.doc(`users/${cris}/friends/${dora}`).delete();
  await assert.rejects(mandar(sDora, dora, cris, 'hola'), denegado);
  await assert.rejects(mandar(sCris, cris, dora, 'hola'), denegado);
  await assert.rejects(crearLectura(sDora, dora, 'DoraAmis', cris, 'CrisAmis'), denegado);
});
