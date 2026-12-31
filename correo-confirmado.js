// Confirmar el correo ya no hace falta para entrar, pero sí para lo social
// (amistades, chat, Club y Leemos Juntos). Quien manda son las reglas de
// Firestore, que miran email_verified en el token; aquí está lo que necesita
// la app para enviarlo, enterarse y no chocar con ellas. Sin DOM ni Firebase:
// las llamadas de verdad entran por parámetro.

export const CORREO_SIN_ENVIAR = 'correo_sin_enviar';
export const ESPERA_REENVIO_MS = 60 * 1000;

/**
 * A dónde lleva el botón «Continuar» de la página de Firebase. Al login y no
 * a la biblioteca: con sesión, el login ya pasa solo a la biblioteca; sin ella
 * (enlace abierto en otro dispositivo) puede decir que el correo está
 * confirmado, en vez de acabar en la portada.
 * @param {string} origen location.origin.
 * @return {{url: string}} actionCodeSettings.
 */
export const enlaceDeVuelta = (origen) => ({ url: `${origen}/login.html?correo=confirmado` });

/**
 * Envía el correo con el enlace de vuelta. Si este dominio no está autorizado
 * en Firebase, lo envía sin él: mejor un enlace sin «Continuar» que ninguno.
 * @param {function(object=): Promise} enviar sendEmailVerification con su usuaria.
 * @param {string} origen location.origin.
 * @return {Promise<void>}
 */
export async function enviarConfirmacion(enviar, origen) {
    try {
        await enviar(enlaceDeVuelta(origen));
    } catch (error) {
        if (!/continue-uri/.test(error?.code || '')) throw error;
        await enviar();
    }
}

/**
 * ¿Está confirmado, también para las reglas? Son dos cosas: la ficha de la
 * cuenta (reload) y el token, que dura una hora y sigue diciendo que no
 * aunque la ficha ya diga que sí. Si van desacompasados, se renueva.
 * @param {object} user Usuaria de Firebase Auth.
 * @return {Promise<boolean>}
 */
export async function correoConfirmado(user) {
    if (!user.emailVerified) await user.reload();
    if (!user.emailVerified) return false;
    const { claims } = await user.getIdTokenResult();
    if (!claims.email_verified) await user.getIdToken(true);
    return true;
}
