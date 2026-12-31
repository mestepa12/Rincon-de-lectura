// Sin confirmar el correo se usa la app, pero no se escribe a otras personas.
// Y qué pasa si quien se registró con correo entra luego con Google.
//
// Se lanza con npm run test:emu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, Timestamp,
} from 'firebase/firestore';
import {
  GoogleAuthProvider, applyActionCode, confirmPasswordReset, sendEmailVerification, sendPasswordResetEmail, signInWithCredential, signInWithEmailAndPassword,
} from 'firebase/auth';
import { correoConfirmado } from '../../correo-confirmado.js';
import { marcarPrimeraApertura } from '../../primera-apertura.js';
import { PROYECTO, adminAuth, adminDb, crearUsuaria, sesion, cerrarAdmin } from './entorno.mjs';

const denegado = (e) => e?.code === 'permission-denied';
const NUEVA = 'nueva-correo@prueba.test';
let nueva; let vieja; let sNueva; let sVieja;
const abiertas = [];
const abrir = async (correo) => { const s = await sesion(correo); abiertas.push(s); return s; };

const amistad = (a, b) => Promise.all([[a, b], [b, a]].map(([x, y]) =>
  adminDb.doc(`users/${x}/friends/${y}`).set({ friendUid: y, friendUsername: 'x', since: new Date() })));
const libro = (uid) => ({ userId: uid, title: 'Mi libro', author: 'A', section: 'leyendo-ahora', totalPages: 100, currentPage: 0 });

/** Todo lo que llega a otras personas, como lo escribe script.js. */
const social = (s, yo, otra) => {
  const par = [yo, otra].sort();
  const chat = par.join('_');
  return {
    'pedir amistad': () => setDoc(doc(s.db, 'users', otra, 'friend_requests', yo),
      { fromUid: yo, fromUsername: 'Yo', status: 'pending', timestamp: serverTimestamp() }),
    'ponerla en mi lista': () => setDoc(doc(s.db, 'users', yo, 'friends', otra),
      { friendUid: otra, friendUsername: 'Otra', since: serverTimestamp() }),
    'abrir un chat': () => setDoc(doc(s.db, 'chats', chat), { participants: par }),
    'mandar un mensaje': () => addDoc(collection(s.db, 'chats', chat, 'messages'),
      { from: yo, to: otra, type: 'text', text: 'Hola', timestamp: serverTimestamp() }),
    'comentar en el Club': () => addDoc(collection(s.db, 'book_comments'),
      { bookSlug: 'x', uid: yo, username: 'Yo', page: 1, text: 'Hola', timestamp: serverTimestamp() }),
    'proponer una lectura': () => setDoc(doc(s.db, 'buddy_reads', `${chat}_x`), {
      participants: par, bookSlug: 'x', title: 'X', totalPages: 10, createdBy: yo,
      progress: { [yo]: 0, [otra]: 0 }, finished: { [yo]: false, [otra]: false }, usernames: { [yo]: 'Yo', [otra]: 'Otra' }, updatedAt: serverTimestamp(),
    }),
  };
};

before(async () => {
  nueva = await crearUsuaria(NUEVA, { verificada: false });
  vieja = await crearUsuaria('vieja-correo@prueba.test');
  await Promise.all([nueva, vieja].map((uid) => adminDb.doc(`users/${uid}`).set({ uid, username: uid.slice(0, 8) })));
  // Amigas de antes: así lo único que falta es el correo.
  await amistad(nueva, vieja);
  [sNueva, sVieja] = await Promise.all([abrir(NUEVA), abrir('vieja-correo@prueba.test')]);
});
after(async () => { await Promise.all(abiertas.map((s) => s.cerrar())); await cerrarAdmin(); });

test('sin confirmar: su biblioteca, entera', async () => {
  const ref = await addDoc(collection(sNueva.db, 'books'), libro(nueva));
  await updateDoc(ref, { currentPage: 20 });
  await addDoc(collection(sNueva.db, 'users', nueva, 'sessions'),
    { bookId: ref.id, startAtMs: Date.now(), durationMin: 5, pageStart: 0, pageEnd: 20, pagesRead: 20, endAt: serverTimestamp() });
  await updateDoc(doc(sNueva.db, 'users', nueva), { totalPaginasLeidas: 20 });
  assert.equal((await getDocs(query(collection(sNueva.db, 'books'), where('userId', '==', nueva)))).size, 1);
});

test('sin confirmar: nada que llegue a otras personas', async () => {
  for (const [que, escribir] of Object.entries(social(sNueva, nueva, vieja))) {
    await assert.rejects(escribir(), denegado, que);
  }
});

test('sin confirmar: lo que ya tenía se sigue leyendo y se puede deshacer', async () => {
  const comentario = await adminDb.collection('book_comments').add({ uid: nueva, bookSlug: 'v', username: 'Yo', page: 1, text: 'De antes', timestamp: new Date() });
  await assert.rejects(updateDoc(doc(sNueva.db, 'book_comments', comentario.id), { text: 'Otro texto' }), denegado);
  await deleteDoc(doc(sNueva.db, 'book_comments', comentario.id));
  assert.equal((await getDocs(collection(sNueva.db, 'users', nueva, 'friends'))).size, 1);
  assert.ok((await getDoc(doc(sNueva.db, 'users', vieja))).exists());
});

test('le pueden pedir amistad aunque no haya confirmado', async () => {
  await social(sVieja, vieja, nueva)['pedir amistad']();
  await deleteDoc(doc(sNueva.db, 'users', nueva, 'friend_requests', vieja)); // rechazarla, sí puede
});

test('al confirmar, el token viejo no vale y renovarlo lo abre todo', async () => {
  const { currentUser } = sNueva.auth;
  await sendEmailVerification(currentUser);
  const { oobCodes } = await (await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROYECTO}/oobCodes`)).json();
  await applyActionCode(sNueva.auth, oobCodes.filter((o) => o.email === NUEVA).at(-1).oobCode);
  await currentUser.reload();
  assert.equal(currentUser.emailVerified, true);
  await assert.rejects(social(sNueva, nueva, vieja)['comentar en el Club'](), denegado);
  assert.equal(await correoConfirmado(currentUser), true);
  for (const [que, escribir] of Object.entries(social(sNueva, nueva, vieja))) {
    await assert.doesNotReject(escribir(), que);
  }
});

test('la primera apertura: una vez, con la hora del servidor y solo la propia', async () => {
  const ref = doc(sVieja.db, 'users', vieja, 'privado', 'apertura');
  await assert.rejects(setDoc(ref, { primera: Timestamp.fromMillis(0) }), denegado);
  await assert.rejects(setDoc(ref, { primera: serverTimestamp(), otra: 1 }), denegado);
  await assert.rejects(setDoc(doc(sVieja.db, 'users', nueva, 'privado', 'apertura'), { primera: serverTimestamp() }), denegado);
  await assert.rejects(setDoc(doc(sVieja.db, 'users', vieja, 'privado', 'otro'), { primera: serverTimestamp() }), denegado);
  await marcarPrimeraApertura(sVieja.db, vieja);
  const primera = (await getDoc(ref)).get('primera').toMillis();
  await marcarPrimeraApertura(sVieja.db, vieja);
  assert.equal((await getDoc(ref)).get('primera').toMillis(), primera);
  await assert.rejects(setDoc(ref, { primera: serverTimestamp() }), denegado);
  // Una amiga lee el perfil, pero no esto.
  await assert.rejects(getDoc(doc(sNueva.db, 'users', vieja, 'privado', 'apertura')), denegado);
});

/** Entrar con Google, como lo haría la ventana emergente. */
const conGoogle = (s, email, verificado = true) => signInWithCredential(s.auth, GoogleAuthProvider.credential(
  JSON.stringify({ sub: `g-${email}`, email, email_verified: verificado })));

test('correo sin confirmar y luego Google con el mismo: es la misma cuenta, sin contraseña', async () => {
  const email = 'mezcla@gmail.com';
  const uid = await crearUsuaria(email, { verificada: false });
  await adminDb.doc(`users/${uid}`).set({ uid, username: 'Mezcla' });
  const antes = await abrir(email);
  const ref = await addDoc(collection(antes.db, 'books'), libro(uid));

  const { user } = await conGoogle(antes, email);
  assert.equal(user.uid, uid, 'misma cuenta');
  assert.equal(user.emailVerified, true);
  assert.ok((await getDoc(doc(antes.db, 'books', ref.id))).exists(), 'sus libros siguen');
  await assert.doesNotReject(social(antes, uid, vieja)['pedir amistad'](), 'y ya puede pedir amistad');
  assert.deepEqual((await adminAuth.getUser(uid)).providerData.map((p) => p.providerId), ['google.com']);
  await assert.rejects(signInWithEmailAndPassword(antes.auth, email, 'prueba1234'), /wrong-password|invalid-credential/);

  // «¿Has olvidado tu contraseña?» le devuelve una, y Google sigue valiendo.
  await sendPasswordResetEmail(antes.auth, email);
  const { oobCodes } = await (await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROYECTO}/oobCodes`)).json();
  await confirmPasswordReset(antes.auth, oobCodes.filter((o) => o.email === email).at(-1).oobCode, 'otraclave99');
  assert.equal((await signInWithEmailAndPassword(antes.auth, email, 'otraclave99')).user.uid, uid);
  assert.equal((await conGoogle(antes, email)).user.uid, uid);
});

test('Google que no responde del correo (dominio propio): error, y la cuenta no se toca', async () => {
  const email = 'propio@dominio.test';
  const uid = await crearUsuaria(email, { verificada: false });
  const s = await abrir(email);
  await assert.rejects(conGoogle(s, email, false), /account-exists-with-different-credential/);
  assert.equal((await signInWithEmailAndPassword(s.auth, email, 'prueba1234')).user.uid, uid);
});

test('correo confirmado y luego Google: la misma cuenta, y valen las dos entradas', async () => {
  const email = 'dos-entradas@gmail.com';
  const uid = await crearUsuaria(email);
  const s = await abrir(email);
  assert.equal((await conGoogle(s, email)).user.uid, uid);
  assert.equal((await signInWithEmailAndPassword(s.auth, email, 'prueba1234')).user.uid, uid);
});
