// Tira de la biblioteca para quien aún no ha confirmado su correo. Enseña la
// dirección a propósito: si está mal escrita, no podrá recuperar la contraseña.
// Se quita sola al volver de confirmarlo.
import './tira-correo.css';
import { sendEmailVerification } from 'firebase/auth';
import { confirmDialog, notify } from './notify.js';
import { CORREO_SIN_ENVIAR, ESPERA_REENVIO_MS, correoConfirmado, enviarConfirmacion } from './correo-confirmado.js';

const nuevo = (etiqueta, clase, texto = '') => {
    const e = document.createElement(etiqueta);
    e.className = clase;
    e.textContent = texto;
    return e;
};

/**
 * @param {object} user Usuaria con la sesión iniciada.
 * @return {{exigir: function(string): Promise<boolean>}} exigir(para): true si
 *     el correo está confirmado; si no, lo explica, ofrece reenviarlo y da false.
 */
export function iniciarCorreoConfirmado(user) {
    let tira = null;
    let reenvioDesde = 0;
    let comprobando = null;

    // Sin red no se sabe: se queda como estaba y se vuelve a mirar luego.
    const comprobar = () => {
        comprobando ??= correoConfirmado(user)
            .catch((e) => { console.warn('No se pudo comprobar el correo:', e?.code || e); return false; })
            .then((si) => {
                comprobando = null;
                if (si && tira) { tira.remove(); tira = null; notify('Correo confirmado. ¡Gracias!', 'success'); }
                return si;
            });
        return comprobando;
    };

    const reenviar = async () => {
        if (Date.now() < reenvioDesde) {
            notify('Acabamos de enviártelo. Espera un minuto antes de pedir otro.', 'info');
            return;
        }
        reenvioDesde = Date.now() + ESPERA_REENVIO_MS;
        try {
            await enviarConfirmacion((ajustes) => sendEmailVerification(user, ajustes), window.location.origin);
            notify(`Enviado a ${user.email}. Si no llega, mira en spam.`, 'success');
        } catch (e) {
            console.error('No se pudo reenviar el correo:', e?.code || e);
            const demasiados = e?.code === 'auth/too-many-requests';
            if (!demasiados) reenvioDesde = 0; // un fallo de red se puede reintentar ya
            notify(demasiados ? 'Demasiados envíos seguidos. Prueba dentro de un rato.'
                : 'No se pudo enviar. Revisa tu conexión y vuelve a intentarlo.', 'error');
        }
    };

    const pintar = () => {
        let sinEnviar = false;
        try {
            sinEnviar = sessionStorage.getItem(CORREO_SIN_ENVIAR) !== null;
            sessionStorage.removeItem(CORREO_SIN_ENVIAR);
        } catch { /* sin almacén: se da por enviado */ }

        tira = nuevo('aside', 'tira-correo');
        tira.setAttribute('aria-label', 'Confirma tu correo');
        const texto = nuevo('p', 'tira-correo-texto');
        texto.append(
            nuevo('strong', '', 'Confirma tu correo para no perder tu biblioteca.'),
            sinEnviar ? ' No pudimos enviar el enlace a ' : ' Te enviamos un enlace a ',
            nuevo('span', 'tira-correo-direccion', user.email),
            sinEnviar ? '. Pídelo otra vez.' : '. Si no lo ves, mira en spam.');
        const boton = nuevo('button', 'tira-correo-boton', 'Reenviar');
        boton.type = 'button';
        boton.addEventListener('click', async () => {
            boton.disabled = true;
            // Puede que ya lo haya confirmado en otro sitio.
            if (!(await comprobar())) await reenviar();
            boton.disabled = false;
        });
        tira.append(texto, boton);
        document.getElementById('main-content')?.prepend(tira);
    };

    if (!user.emailVerified) {
        pintar();
        // Vuelve del correo: a esta pestaña o a la app.
        const alVolver = () => { if (tira && document.visibilityState === 'visible') comprobar(); };
        document.addEventListener('visibilitychange', alVolver);
        window.addEventListener('focus', alVolver);
    } else {
        // Confirmado desde otro sitio: el token de aquí puede no saberlo aún.
        comprobar();
    }

    return {
        exigir: async (para) => {
            if (await comprobar()) return true;
            const si = await confirmDialog({
                title: 'Confirma tu correo primero',
                message: `Para ${para} hace falta un correo confirmado.\n\nAbre el enlace que enviamos a ${user.email} y vuelve aquí. Si no lo ves, mira en spam.`,
                confirmText: 'Reenviar el correo',
                cancelText: 'Cerrar',
            });
            if (si) await reenviar();
            return false;
        },
    };
}
