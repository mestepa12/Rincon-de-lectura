// Poner el año de lectura a varios libros de golpe: qué libros faltan, cómo
// se agrupan, qué dicen los textos y cómo se envía. Sin DOM ni Firestore,
// para poder probarlo solo. La pantalla está en pantalla-anios.js.
import { fechaLocal } from './fecha-local.js';
import { PRIMER_ANIO, partesDeFecha } from './fecha-fin.js';
import { enviarPorLotes, tamanoLote, TAMANOS_LOTE } from './importacion-lotes.js';

/** Libros sin fecha a partir de los que se avisa en la biblioteca. */
export const AVISAR_DESDE = 10;
/** Con más libros que estos en la lista, sale el buscador. */
export const BUSCADOR_DESDE = 20;
/** Años que se ofrecen a la vista; el resto, detrás de «Otro». */
const RECIENTES = 5;
/** Años que se cuentan por separado en el resumen. */
const MAX_RESUMEN = 6;

const libros = (n) => `${n} libro${n === 1 ? '' : 's'}`;
const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const enOrden = (a, b) => a.localeCompare(b, 'es', { sensitivity: 'base', numeric: true });

/** Los terminados que no dicen cuándo se leyeron. */
export const sinFecha = (todos) =>
    todos.filter((l) => l.section === 'libros-terminados' && !partesDeFecha(l.fechaFin));

/**
 * Agrupa por autor, para que las sagas queden juntas. No se puede ordenar por
 * cuándo se añadieron: los libros no lo guardan.
 * @param {object[]} lista
 * @param {string} [busqueda] Parte del título o del autor, con o sin acentos.
 * @return {{autor: string, libros: object[]}[]} Los que no tienen autor, al final.
 */
export function agruparPorAutor(lista, busqueda = '') {
    const buscado = sinAcentos(busqueda);
    const grupos = new Map();
    for (const libro of lista) {
        if (!sinAcentos(`${libro.title} ${libro.author ?? ''}`).includes(buscado)) continue;
        const clave = sinAcentos(libro.author);
        if (!grupos.has(clave)) grupos.set(clave, { autor: clave ? libro.author.trim() : '', libros: [] });
        grupos.get(clave).libros.push(libro);
    }
    for (const g of grupos.values()) g.libros.sort((a, b) => enOrden(a.title, b.title));
    return [...grupos.values()].sort((a, b) => !a.autor - !b.autor || enOrden(a.autor, b.autor));
}

/** «2025: 14 · 2024: 9 · antes: 30», o '' si no hay ninguno con fecha. */
export function resumenPorAnio(todos) {
    const cuenta = new Map();
    for (const l of todos) {
        const p = l.section === 'libros-terminados' && partesDeFecha(l.fechaFin);
        if (p) cuenta.set(p.anio, (cuenta.get(p.anio) ?? 0) + 1);
    }
    const anios = [...cuenta].sort(([a], [b]) => b - a);
    const antes = anios.slice(MAX_RESUMEN).reduce((n, [, x]) => n + x, 0);
    return [...anios.slice(0, MAX_RESUMEN), ...(antes ? [['antes', antes]] : [])]
        .map(([a, n]) => `${a}: ${n}`).join(' · ');
}

/** Los años que se ofrecen, del actual hacia atrás. */
export function aniosParaElegir(hoy = fechaLocal()) {
    const { anio } = partesDeFecha(hoy);
    const todos = Array.from({ length: anio - PRIMER_ANIO + 1 }, (_, i) => anio - i);
    return { recientes: todos.slice(0, RECIENTES), otros: todos.slice(RECIENTES) };
}

/** Lo que falta, arriba en la pantalla. */
export const textoQuedan = (n) => (n
    ? `${n === 1 ? 'Queda' : 'Quedan'} ${n} sin fecha. Pon los que recuerdes: se guardan al tocar el año.`
    : 'Todos tus libros terminados tienen fecha.');

/** Lo elegido; `fuera` son los que la búsqueda no deja ver. */
export const textoElegidos = (n, fuera = 0) =>
    `${n} elegido${n === 1 ? '' : 's'}${fuera ? `, ${fuera} fuera de la búsqueda` : ''}`;

/** Dice «último» porque es lo único que se puede deshacer. */
export const textoUltimo = (n, anio) => `Último cambio: ${libros(n)} en ${anio}`;

/** Aviso de los que no se han podido guardar. */
export const textoFallidos = (n) =>
    `${libros(n)} no se ${n === 1 ? 'ha' : 'han'} podido guardar. Vuelve a intentarlo en un momento.`;

export const TEXTO_LENTO = 'Está tardando más de lo normal. Se sigue guardando aunque cierres esta pantalla.';

/**
 * Envía los cambios en lotes. Un libro borrado desde otro dispositivo tumba
 * su lote entero, así que los que fallan se reintentan en lotes más pequeños
 * hasta que solo se queda fuera el que falla.
 * @param {object[]} elementos
 * @param {object} opciones
 * @param {function(object[]): Promise} opciones.enviar Envía un lote.
 * @param {function(object): boolean} [opciones.vigente] Si este cambio sigue
 *   siendo el último pedido para ese elemento. Se mira antes de cada
 *   reintento: mientras se rechazaba, el libro ha vuelto a la lista y se le ha
 *   podido poner otro año, que un reintento tardío pisaría sin que se notara.
 * @param {function(): void} [opciones.alTardar] El servidor no contesta.
 * @param {number} [opciones.espera]
 * @return {Promise<{hechos: object[], fallidos: object[]}>} En `fallidos`,
 *   solo los vigentes: los demás ya tienen otra orden.
 */
export async function guardarEnLotes(elementos, { enviar, vigente = () => true, alTardar = () => {}, espera }) {
    const hechos = [];
    let faltan = elementos;
    for (let intento = 0; intento < TAMANOS_LOTE.length && faltan.length; intento++) {
        const tamano = tamanoLote(intento);
        const parcial = await enviarPorLotes(faltan, { tamano, enviar, espera });
        if (parcial.pendientes.length) alTardar();
        const r = await parcial.alTerminar;
        if (r.errores.length) console.error('Años de lectura: lotes sin guardar:', ...r.errores);
        hechos.push(...r.hechos);
        faltan = r.fallidos.filter(vigente);
        // Varios lotes y ninguno entra: no es cosa de un libro suelto, y
        // probarlos uno a uno serían cientos de peticiones para nada.
        if (!r.hechos.length && r.fallidos.length > tamano) break;
    }
    return { hechos, fallidos: faltan };
}
