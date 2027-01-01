// Página actual en la ficha del libro: qué se escribe al guardar, cuándo se
// refresca el campo y con qué se rellena el formulario de terminar sesión.
//
// No toca el DOM ni Firestore: recibe números y devuelve decisiones, para
// poder probarlo solo (tests/pagina-ficha.test.mjs).
//
// El porqué es un fallo que no avisaba: la ficha rellena el campo de página
// al abrirse y nada más. Con la ficha abierta en el ordenador en la 80, si en
// el móvil se guardaba la 120 y luego en el ordenador se cambiaba una nota y
// se pulsaba Guardar, se escribía el 80 del campo y la página retrocedía en
// todos los dispositivos sin aviso.
//
// El arreglo se apoya en una idea: el campo solo manda si la usuaria lo ha
// tocado. Para saberlo se guarda `paginaAlAbrir`, el valor con el que se
// rellenó el campo por última vez (al abrir la ficha o al refrescarlo). Si el
// campo sigue igual, la página no se escribe. Si lo ha cambiado a una página
// menor que la guardada, se pregunta: bajar la página es legítimo (corregir
// una errata), pero se hace a propósito. Releer no pasa por aquí: mover el
// libro de Terminados a Leyendo ahora ya pone la página a 0 por su cuenta.

/**
 * Valor del campo como página, o null si no es un número.
 * @param {*} valor Lo que hay en el input (texto) o un número.
 * @return {?number} Entero, o null.
 */
function leerCampo(valor) {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) ? n : null;
}

/**
 * Página escrita al preguntar «¿por qué página vas?».
 * @param {string} texto Lo escrito.
 * @param {number} [totalPaginas] Total del libro; 0 si no se sabe.
 * @return {{pagina: number}|{error: string}}
 */
export function leerPagina(texto, totalPaginas = 0) {
    const limpio = String(texto).trim();
    if (!/^\d{1,6}$/.test(limpio)) return { error: 'Escribe solo el número de la página.' };
    const pagina = Number(limpio);
    if (totalPaginas > 0 && pagina > totalPaginas) return { error: `Este libro tiene ${totalPaginas} páginas.` };
    if (pagina > 100000) return { error: 'Esa página es demasiado alta.' };
    return { pagina };
}

/** Hasta aquí, la primera página que se apunta se da por leída hoy sin preguntar. */
export const PAGINAS_SIN_PREGUNTAR = 50;

/**
 * Si hay que preguntar «¿las has leído hoy?». Solo la primera vez que se apunta
 * una página en un libro (estaba en la 0) y si es un salto grande: puede llevar
 * meses leyéndolo, y contarlo todo hoy regala logros y objetivos. No se sabe
 * cuánto lleva a 0, porque los libros no guardan cuándo se añadieron.
 * @param {number} paginaAnterior La guardada hasta ahora.
 * @param {number} pagina La que se acaba de guardar.
 * @return {boolean}
 */
export const dudaSiSonDeHoy = (paginaAnterior, pagina) => !paginaAnterior && pagina > PAGINAS_SIN_PREGUNTAR;

/**
 * Si la usuaria ha tocado el campo de página desde que se rellenó.
 * Un campo vacío o ilegible cuenta como no tocado: no hay nada que escribir.
 * @param {*} valorCampo Valor del input.
 * @param {number} paginaAlAbrir Valor con el que se rellenó.
 * @return {boolean} true si el campo tiene otra página.
 */
export function campoTocado(valorCampo, paginaAlAbrir) {
    const n = leerCampo(valorCampo);
    return n !== null && n !== paginaAlAbrir;
}

/**
 * Qué hacer con la página al pulsar Guardar en la ficha.
 *
 *   - `no-tocar`: el campo está como se rellenó, está vacío o tiene la misma
 *     página que ya hay guardada. El update no lleva currentPage.
 *   - `guardar`: página nueva, igual o mayor que la guardada.
 *   - `confirmar-retroceso`: página menor que la guardada. Antes de escribir
 *     hay que preguntar; `desfasada` dice si la guardada cambió mientras la
 *     ficha estaba abierta (otro dispositivo), para poder explicarlo.
 *
 * La página se acota a [0, totalPaginas] (sin tope si totalPaginas no es > 0),
 * igual que al terminar una sesión. Las reglas rechazan los negativos.
 *
 * @param {object} datos Estado en el momento de guardar.
 * @param {*} datos.valorCampo Valor del input de página.
 * @param {number} datos.paginaAlAbrir Valor con el que se rellenó el campo.
 * @param {number} datos.paginaGuardada currentPage actual del libro (el que
 *     trae el último snapshot, no el de cuando se abrió la ficha).
 * @param {number} [datos.totalPaginas] Total del libro.
 * @return {{accion: string, pagina?: number, progresa?: boolean,
 *     paginaGuardada?: number, desfasada?: boolean}}
 */
export function decidirPaginaAlGuardar({ valorCampo, paginaAlAbrir, paginaGuardada, totalPaginas = 0 }) {
    const guardada = paginaGuardada || 0;
    if (!campoTocado(valorCampo, paginaAlAbrir)) return { accion: 'no-tocar' };

    let pagina = Math.max(0, leerCampo(valorCampo));
    if (totalPaginas > 0 && pagina > totalPaginas) pagina = totalPaginas;

    if (pagina === guardada) return { accion: 'no-tocar' };
    if (pagina < guardada) {
        return {
            accion: 'confirmar-retroceso',
            pagina,
            paginaGuardada: guardada,
            desfasada: guardada !== paginaAlAbrir,
        };
    }
    return { accion: 'guardar', pagina, progresa: true };
}

/**
 * Respuesta al diálogo de retroceso. Si confirma, se escribe la página menor;
 * si no (o cierra el diálogo), se guarda el resto de la ficha y la página se
 * queda como está.
 * @param {{pagina: number}} decision Lo que devolvió decidirPaginaAlGuardar.
 * @param {boolean} confirmado Si la usuaria eligió bajar la página.
 * @return {{accion: string, pagina?: number, progresa?: boolean}}
 */
export function resolverRetroceso(decision, confirmado) {
    if (!confirmado) return { accion: 'no-tocar' };
    return { accion: 'guardar', pagina: decision.pagina, progresa: false };
}

/**
 * Qué hacer con el campo cuando llega un snapshot con la ficha abierta.
 * Si el campo está intacto, se pone la página nueva (y pasa a ser la de
 * referencia). Si la usuaria lo ha tocado, no se le pisa lo que está
 * escribiendo: la referencia se queda igual y, al guardar, la comparación con
 * la página guardada decidirá si hay que preguntar.
 * @param {object} datos Estado al llegar el snapshot.
 * @param {*} datos.valorCampo Valor del input.
 * @param {number} datos.paginaAlAbrir Valor con el que se rellenó.
 * @param {number} datos.paginaGuardada currentPage que trae el snapshot.
 * @return {{refrescar: boolean, paginaAlAbrir: number}}
 */
export function decidirRefrescoCampo({ valorCampo, paginaAlAbrir, paginaGuardada }) {
    const guardada = paginaGuardada || 0;
    if (campoTocado(valorCampo, paginaAlAbrir)) return { refrescar: false, paginaAlAbrir };
    if (guardada === paginaAlAbrir) return { refrescar: false, paginaAlAbrir };
    return { refrescar: true, paginaAlAbrir: guardada };
}

/**
 * Página con la que se rellena el formulario de terminar sesión. Antes salía
 * del campo de la ficha tal cual, y con la ficha desfasada proponía una
 * página vieja. Ahora: si la usuaria ha tocado el campo, lo que ha escrito
 * (es lo que acaba de decir que lleva); si no, la página guardada, que es la
 * fresca; y si no hay ninguna, la de inicio de la sesión.
 * @param {object} datos Estado al terminar la sesión.
 * @param {*} datos.valorCampo Valor del input de la ficha.
 * @param {number} datos.paginaAlAbrir Valor con el que se rellenó.
 * @param {number} datos.paginaGuardada currentPage actual del libro.
 * @param {number} [datos.paginaInicioSesion] startPage de la sesión.
 * @return {number} Página propuesta.
 */
export function paginaInicialFinSesion({ valorCampo, paginaAlAbrir, paginaGuardada, paginaInicioSesion = 0 }) {
    if (campoTocado(valorCampo, paginaAlAbrir)) return Math.max(0, leerCampo(valorCampo));
    return paginaGuardada || paginaInicioSesion || 0;
}
