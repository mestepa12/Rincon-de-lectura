// Envío por lotes de la importación de Goodreads y los textos que cuentan
// cómo ha ido. Sin DOM ni Firestore, para poder probarlo solo.
//
// Antes, el primer lote que fallaba cortaba la importación con un «Error
// durante la importación»: no se sabía cuántos libros habían entrado, y
// volver a importar el fichero duplicaba los que sí.

/**
 * Tamaño de los lotes en cada intento. Un lote entra entero o no entra, y
 * basta un libro que las reglas no acepten para tumbarlo: al reintentar se
 * parte cada vez más fino, hasta que solo se queda fuera el que falla.
 */
export const TAMANOS_LOTE = [400, 25, 1];

/**
 * Tiempo sin noticias del servidor antes de avisar de que va lento. Holgado a
 * propósito: en WebKit (iPhone), tras un lote rechazado, se han medido 23 y
 * 45 segundos con la conexión bien.
 */
export const ESPERA_SIN_NOTICIAS_MS = 60000;

/** Libros que se nombran como mucho en el aviso. */
const MAX_TITULOS = 5;

/**
 * @param {number} intento 0 la primera vez, 1 el primer reintento…
 * @return {number} Libros por lote.
 */
export const tamanoLote = (intento) => TAMANOS_LOTE[Math.min(intento, TAMANOS_LOTE.length - 1)];

/**
 * Envía los elementos en lotes; el fallo de uno no corta los demás.
 *
 * Sin conexión, Firestore ni confirma ni falla: guarda el lote y lo manda
 * cuando puede. Esos salen como `pendientes`, no como fallidos, porque
 * acabarán entrando solos; `alTerminar` dice cómo.
 * @param {object[]} elementos Lo que hay que enviar.
 * @param {object} opciones
 * @param {number} opciones.tamano Elementos por lote.
 * @param {function(object[]): Promise} opciones.enviar Envía un lote.
 * @param {number} [opciones.espera] Milisegundos sin noticias.
 * @return {Promise<{hechos: object[], fallidos: object[], pendientes: object[],
 *   errores: Error[], alTerminar: Promise}>} Recuento al dejar de esperar.
 */
export async function enviarPorLotes(elementos, { tamano, enviar, espera = ESPERA_SIN_NOTICIAS_MS }) {
    const lotes = [];
    for (let i = 0; i < elementos.length; i += tamano) lotes.push(elementos.slice(i, i + tamano));

    const estados = lotes.map(() => 'pendiente');
    const errores = [];
    const de = (estado) => lotes.filter((_, i) => estados[i] === estado).flat();
    const recuento = () => ({
        hechos: de('hecho'), fallidos: de('fallido'), pendientes: de('pendiente'), errores: [...errores],
    });

    let noticia = () => {};
    const todos = Promise.all(lotes.map(async (lote, i) => {
        try {
            await enviar(lote);
            estados[i] = 'hecho';
        } catch (error) {
            estados[i] = 'fallido';
            errores.push(error);
        }
        noticia();
    }));

    await new Promise((seguir) => {
        let reloj;
        noticia = () => { clearTimeout(reloj); reloj = setTimeout(seguir, espera); };
        noticia();
        todos.then(() => { clearTimeout(reloj); seguir(); });
    });
    noticia = () => {};
    return { ...recuento(), alTerminar: todos.then(recuento) };
}

const corto = (t) => (t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t);
const libros = (n) => `${n} libro${n === 1 ? '' : 's'}`;

/**
 * Aviso de que parte de la importación no ha entrado.
 * @param {object} datos
 * @param {number} datos.dentro Libros que ya están en la biblioteca.
 * @param {string[]} datos.fuera Títulos de los que no.
 * @return {{title: string, message: string, confirmText: string, cancelText: string}}
 */
export function avisoFallidos({ dentro, fuera }) {
    const n = fuera.length;
    const uno = n === 1;
    const nombres = n <= MAX_TITULOS ? `\n\n${fuera.map((t) => `· ${corto(t)}`).join('\n')}` : '';
    return {
        title: dentro ? 'Han faltado libros por importar' : 'No ha entrado ningún libro',
        message: `Han entrado: ${dentro}\nNo han entrado: ${n}${nombres}\n\n` +
            `Al reintentar solo se ${uno ? 'envía el que falta' : `envían los ${n} que faltan`}: no se repite ninguno. ` +
            'Si lo dejas para luego, pulsa otra vez «Importar de Goodreads» sin cerrar ni recargar la página.',
        confirmText: uno ? 'Reintentar ese libro' : `Reintentar los ${n}`,
        cancelText: 'Ahora no',
    };
}

/**
 * Aviso de que está tardando y hay libros sin confirmar. No habla de fallo de
 * conexión: desde aquí no se distingue de un servidor lento.
 * @param {{dentro: number, pendientes: number, fallidos: number}} datos
 * @return {{title: string, message: string, confirmText: string, cancelText: null}}
 */
export function avisoPendientes({ dentro, pendientes, fallidos }) {
    return {
        title: 'Está tardando más de lo normal',
        message: `Han entrado: ${dentro}\nGuardándose todavía: ${pendientes}` +
            `${fallidos ? `\nNo han entrado: ${fallidos}` : ''}\n\n` +
            'La importación sigue en marcha y te avisaremos cuando termine. ' +
            'No cierres esta página ni importes el archivo otra vez: los libros saldrían repetidos.',
        confirmText: 'Entendido',
        cancelText: null,
    };
}

/**
 * Aviso final, con todo dentro.
 * @param {{total: number, sinIsbn: number}} datos
 * @return {string}
 */
export function avisoCompleta({ total, sinIsbn }) {
    return `✅ Importación completada.\n${libros(total)} importado${total === 1 ? '' : 's'} desde Goodreads.\n\n` +
        `Portadas: Open Library (ISBN) · Google Books (${sinIsbn} sin ISBN).\n` +
        'Las portadas que no carguen mostrarán un icono genérico.';
}
