// Cuándo se empezó y se terminó un libro. Se guarda como texto con la precisión que la
// lectora recuerde: "2026-12-29", "2026-12" o "2019". No es un Timestamp a
// propósito: obligaría a inventar día y hora, y según la zona horaria
// enseñaría el día anterior.
//
//   fechaInicio       cuándo empezó la última lectura; al releer se pierde la anterior
//   fechaFin          la última vez que lo terminó
//   fechasAnteriores  las otras veces, si lo ha releído
//
// Este módulo NO toca el DOM ni Firestore, para poder probarlo solo
// (tests/fecha-fin.test.mjs). El desplegable está en selector-fecha.js.
import { fechaLocal } from './fecha-local.js';

/** El mismo formato que exige firestore.rules (validBook). */
export const FORMATO_FECHA_FIN = '[0-9]{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?';
const FORMATO = new RegExp(`^${FORMATO_FECHA_FIN}$`);

/** Relecturas que se recuerdan como mucho; también es el tope de las reglas. */
export const MAX_FECHAS_ANTERIORES = 20;

/** El año más antiguo que se ofrece al elegir. */
export const PRIMER_ANIO = 1940;

export const MESES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/**
 * @param {number} anio
 * @param {number} mes De 1 a 12.
 * @return {number} Días que tiene ese mes.
 */
export const diasDelMes = (anio, mes) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

/**
 * Separa una fecha en sus partes.
 * @param {*} fecha Valor guardado.
 * @return {{anio: number, mes: number, dia: number}|null} Con 0 en lo que no
 *   se sabe, o null si no es una fecha de verdad (un 31 de febrero no lo es).
 */
export function partesDeFecha(fecha) {
    if (typeof fecha !== 'string' || !FORMATO.test(fecha)) return null;
    const [anio, mes = 0, dia = 0] = fecha.split('-').map(Number);
    if (anio < 1000 || (dia && dia > diasDelMes(anio, mes))) return null;
    return { anio, mes, dia };
}

/**
 * ¿Es una fecha en la que se ha podido terminar un libro? Ni imposible ni
 * futura. "2026" y "2026-12" valen desde que empiezan: como texto van antes
 * que cualquiera de sus días.
 * @param {*} fecha
 * @param {string} [hoy] "AAAA-MM-DD" del dispositivo.
 * @return {boolean}
 */
export const esFechaFin = (fecha, hoy = fechaLocal()) =>
    partesDeFecha(fecha) !== null && fecha <= hoy;

/**
 * Hasta dónde llegan los desplegables: nunca más allá de hoy.
 * @param {number} anio Año elegido.
 * @param {number} mes Mes elegido, o 0.
 * @param {string} [hoy]
 * @return {{meses: number, dias: number}} Último mes y último día que ofrecer.
 */
export function topesDeFecha(anio, mes, hoy = fechaLocal()) {
    const h = partesDeFecha(hoy);
    const esteAnio = anio === h.anio;
    return {
        meses: esteAnio ? h.mes : 12,
        dias: esteAnio && mes === h.mes ? h.dia : diasDelMes(anio, mes),
    };
}

/**
 * Junta lo elegido en los desplegables. Sin año no hay fecha, y sin mes no
 * hay día.
 * @param {{anio: number, mes: number, dia: number}} partes
 * @return {string} La fecha, o '' si no hay.
 */
export function componerFecha({ anio, mes, dia }) {
    const dos = (n) => String(n).padStart(2, '0');
    if (!anio) return '';
    if (!mes) return String(anio);
    if (!dia || dia > diasDelMes(anio, mes)) return `${anio}-${dos(mes)}`;
    return `${anio}-${dos(mes)}-${dos(dia)}`;
}

/** «29 de diciembre de 2026», «diciembre de 2026», «2019», o '' si no vale. */
export function fechaEnTexto(fecha) {
    const p = partesDeFecha(fecha);
    if (!p) return '';
    if (!p.mes) return String(p.anio);
    return `${p.dia ? `${p.dia} de ` : ''}${MESES[p.mes - 1]} de ${p.anio}`;
}

/** «Leído el 29 de diciembre de 2026», «Leído en 2019», o '' si no vale. */
export function fraseLeido(fecha) {
    const p = partesDeFecha(fecha);
    return p ? `Leído ${p.dia ? 'el' : 'en'} ${fechaEnTexto(fecha)}` : '';
}

/** «Empezado el 3 de diciembre de 2026», «Empezado en 2019», o '' si no vale. */
export function fraseEmpezado(fecha) {
    const p = partesDeFecha(fecha);
    return p ? `Empezado ${p.dia ? 'el' : 'en'} ${fechaEnTexto(fecha)}` : '';
}

/**
 * ¿Puede ir ese inicio con ese fin? Se compara solo hasta donde se sepa de los
 * dos: empezado el 3 de mayo de 2024 y leído «en 2024» no se contradicen.
 * @param {string} inicio
 * @param {string} fin
 * @return {boolean} true también si falta alguna.
 */
export function enOrden(inicio, fin) {
    if (!partesDeFecha(inicio) || !partesDeFecha(fin)) return true;
    const n = Math.min(inicio.length, fin.length);
    return inicio.slice(0, n) <= fin.slice(0, n);
}

/** Para la tarjeta de la biblioteca: «dic 2026» o «2019»; '' si no vale. */
export function fechaCorta(fecha) {
    const p = partesDeFecha(fecha);
    if (!p) return '';
    return p.mes ? `${MESES[p.mes - 1].slice(0, 3)} ${p.anio}` : String(p.anio);
}

// Sacarlo de Terminados y devolverlo el mismo mes no es una relectura.
const esLaMismaLectura = (fin, hoy) => fin.length >= 7 && hoy.startsWith(fin);

/**
 * Fecha de inicio que se propone al pasar un libro a «Leyendo ahora»: hoy. Si
 * viene de Abandonados ya estaba empezado, así que solo se propone la que
 * tuviera; y lo mismo si se acababa de pasar a Terminados.
 * @param {object} libro Tal como está antes de moverlo.
 * @param {string} [hoy]
 * @return {string}
 */
export function propuestaAlEmpezar(libro, hoy = fechaLocal()) {
    const actual = partesDeFecha(libro.fechaInicio) ? libro.fechaInicio : '';
    const fin = partesDeFecha(libro.fechaFin) ? libro.fechaFin : '';
    const seguia = libro.section === 'libros-abandonados' ||
        (libro.section === 'libros-terminados' && esLaMismaLectura(fin, hoy));
    return seguia ? actual : hoy;
}

/**
 * Lo que hay que guardar para que el inicio de un libro sea el elegido.
 * @param {object} libro Tal como está antes.
 * @param {string} elegida Fecha, o '' si no tiene.
 * @return {{fechaInicio: (string|null)}|object} Vacío si no cambia; null es
 *   borrar el campo.
 */
export const cambioDeInicio = (libro, elegida) =>
    (elegida === (libro.fechaInicio ?? '') ? {} : { fechaInicio: elegida || null });

/**
 * Fecha que se propone al pasar un libro a Terminados. Desde «Leyendo ahora»
 * se acaba de terminar: hoy. Desde otra sección suele ser un libro leído hace
 * tiempo, así que no se propone nada que no estuviera ya.
 * @param {object} libro Tal como está antes de moverlo.
 * @param {string} [hoy]
 * @return {string}
 */
export function propuestaAlTerminar(libro, hoy = fechaLocal()) {
    const actual = partesDeFecha(libro.fechaFin) ? libro.fechaFin : '';
    if (libro.section !== 'leyendo-ahora') return actual;
    return esLaMismaLectura(actual, hoy) ? actual : hoy;
}

/**
 * Campos de fecha que hay que guardar al pasar un libro a Terminados.
 * @param {object} libro Tal como está antes de moverlo.
 * @param {string} elegida La fecha que ha quedado en el desplegable, o ''.
 * @return {{fechaFin: string, fechasAnteriores: string[]}|object} Solo lo que
 *   cambia. Si viene de «Leyendo ahora» y ya tenía otra fecha, es una
 *   relectura y la vieja se conserva.
 */
export function fechasAlTerminar(libro, elegida) {
    if (!elegida || elegida === libro.fechaFin) return {};
    if (libro.section !== 'leyendo-ahora' || !partesDeFecha(libro.fechaFin)) return { fechaFin: elegida };
    return {
        fechaFin: elegida,
        fechasAnteriores: limpiarAnteriores([...(libro.fechasAnteriores || []), libro.fechaFin]),
    };
}

/**
 * Deja una lista de fechas como la aceptan las reglas: válidas, sin repetir,
 * ordenadas y las más recientes si no caben todas.
 * @param {*} lista
 * @return {string[]}
 */
export const limpiarAnteriores = (lista) => [...new Set(Array.isArray(lista) ? lista : [])]
    .filter((f) => partesDeFecha(f)).sort().slice(-MAX_FECHAS_ANTERIORES);

/**
 * `Date Read` del CSV de Goodreads (AAAA/MM/DD). Lo que no empiece por el año
 * se ignora: en 03/04/2024 no se sabe cuál es el mes.
 * @param {string} texto
 * @param {string} [hoy]
 * @return {string} La fecha, o '' si no hay o no se entiende.
 */
export function fechaDeGoodreads(texto, hoy = fechaLocal()) {
    const partes = String(texto ?? '').trim().split(/[/-]/);
    const fecha = partes.map((p, i) => (i ? p.padStart(2, '0') : p)).join('-');
    return esFechaFin(fecha, hoy) ? fecha : '';
}
