// Cuándo abrió la biblioteca por primera vez. Sirve para saber cuánta gente se
// registra y no llega a verla (scripts/revisar-primer-dia.mjs). En las cuentas
// anteriores a enero de 2027 es la primera vez desde entonces.
//
// Va en privado/ y no en el perfil, que lo leen las amigas. Las reglas solo
// dejan crearlo, con la hora del servidor: una escritura por cuenta y ya.
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';

/**
 * @param {object} db Firestore.
 * @param {string} uid Mi cuenta.
 * @return {Promise<void>} No falla nunca: si no se puede, otra vez será.
 */
export async function marcarPrimeraApertura(db, uid) {
    try {
        const ref = doc(db, 'users', uid, 'privado', 'apertura');
        if (!(await getDoc(ref)).exists()) await setDoc(ref, { primera: serverTimestamp() });
    } catch (error) {
        console.warn('No se pudo apuntar la primera apertura:', error?.code || error);
    }
}
