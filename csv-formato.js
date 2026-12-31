// Formatos de CSV que maneja la app. Están aquí, y no sueltos dentro de
// script.js, para que se puedan comprobar solos: el CSV que exportamos y el
// que importamos son formatos DISTINTOS, y conviene que eso quede fijado por
// una prueba en vez de por la memoria de quien lo escribió.

import { enOrden, fechaDeGoodreads, limpiarAnteriores, partesDeFecha } from './fecha-fin.js';

/** Cabeceras del CSV que exporta la app (en su orden). */
export const COLUMNAS_EXPORTACION = [
    'Título', 'Autor', 'Estado', 'Páginas totales', 'Página actual',
    'Valoración', 'Género', 'Notas', 'Ritmo narrativo', 'Estados de ánimo',
    'Portada', 'Enlace', 'Fecha de inicio', 'Fecha de fin', 'Fechas anteriores',
];

/**
 * Columnas sin las cuales un CSV de Goodreads no se puede leer. Si falta el
 * título no hay libro que crear: el importador descarta esas filas.
 */
export const COLUMNAS_GOODREADS_REQUERIDAS = ['Title'];

/** Etiqueta de la columna Estado para los libros que están en la papelera. */
export const ESTADO_CSV_PAPELERA = 'En papelera';

/**
 * ¿Estas cabeceras son las de un export de Goodreads?
 * @param {string[]} cabeceras Cabeceras leídas del fichero.
 * @return {boolean} true si se puede importar.
 */
export function esCsvGoodreads(cabeceras) {
    const set = new Set((cabeceras || []).map((c) => String(c).trim()));
    return COLUMNAS_GOODREADS_REQUERIDAS.every((c) => set.has(c));
}

/**
 * ¿Estas cabeceras son las del CSV que exporta esta misma app?
 * Sirve para dar un mensaje útil en vez del genérico "no se encontraron
 * libros válidos" cuando alguien intenta reimportar su propia copia.
 * @param {string[]} cabeceras Cabeceras leídas del fichero.
 * @return {boolean} true si el fichero es nuestro.
 */
export function esCsvPropio(cabeceras) {
    const set = new Set((cabeceras || []).map((c) => String(c).trim()));
    // Con Título y Estado basta: son nuestras y no existen en Goodreads.
    return set.has('Título') && set.has('Estado');
}

/**
 * Etiqueta de la columna Estado para cada sección. Es lo que escribe la
 * exportación; el importador del formato propio lo lee al revés.
 */
export const SECCIONES_CSV = {
    'leyendo-ahora': 'Leyendo ahora',
    'proximas-lecturas': 'Próximas lecturas',
    'libros-terminados': 'Terminados',
    'lista-deseos': 'Lista de deseos',
    'libros-abandonados': 'Abandonados',
};

const POR_ETIQUETA = new Map(
    Object.entries(SECCIONES_CSV).map(([seccion, etiqueta]) => [etiqueta.toLowerCase(), seccion]),
);

/**
 * Sección a la que corresponde una etiqueta de la columna Estado.
 * @param {string} etiqueta Valor leído del CSV.
 * @return {string|null} Nombre de sección, 'papelera', o null si no se
 *   reconoce (la fila irá a Próximas lecturas, que es el destino neutro).
 */
export function seccionDesdeEstado(etiqueta) {
    const limpio = String(etiqueta || '').trim().toLowerCase();
    if (!limpio) return null;
    if (limpio === ESTADO_CSV_PAPELERA.toLowerCase()) return 'papelera';
    return POR_ETIQUETA.get(limpio) || null;
}

/**
 * Convierte una fila del CSV propio en un libro.
 * Devuelve null si la fila no sirve (sin título): quien llame lo cuenta
 * como "no se ha podido leer" y lo enseña antes de escribir nada.
 * @param {object} fila Objeto {cabecera: valor} de una fila.
 * @return {{libro: object, destino: string}|null} Libro y destino.
 */
export function filaPropiaALibro(fila) {
    const texto = (c, max) => String(fila[c] ?? '').trim().slice(0, max);
    const numero = (c) => {
        const n = parseInt(String(fila[c] ?? '').trim(), 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
    };

    const title = texto('Título', 300);
    if (!title) return null;

    // Celda vacía = el campo no estaba, no "vale cero". Escribir rating: 0
    // donde antes no había valoración deja el libro distinto de como estaba,
    // que es justo lo que una restauración no debe hacer.
    const valoracion = parseInt(String(fila['Valoración'] ?? '').trim(), 10);
    const tieneValoracion = Number.isFinite(valoracion) && valoracion > 0;

    const destino = seccionDesdeEstado(fila['Estado']) || 'proximas-lecturas';
    const animos = texto('Estados de ánimo', 400);
    // Las copias de antes de estas columnas no las traen, y Excel puede haber
    // cambiado su formato: lo que no se entienda se deja sin fecha.
    const fechaInicio = texto('Fecha de inicio', 10);
    const fechaFin = texto('Fecha de fin', 10);
    // Fuera de Terminados, la de fin es de una lectura anterior.
    const inicioVale = partesDeFecha(fechaInicio) &&
        (destino !== 'libros-terminados' || enOrden(fechaInicio, fechaFin));
    const anteriores = limpiarAnteriores(String(fila['Fechas anteriores'] ?? '').split(';').map((s) => s.trim()));

    return {
        destino,
        libro: {
            title,
            author: texto('Autor', 200),
            // El destino 'papelera' no es una sección válida en /books ni en
            // /papelera: el libro guarda la sección que tenía al borrarse.
            section: destino === 'papelera' ? 'lista-deseos' : destino,
            totalPages: numero('Páginas totales'),
            currentPage: numero('Página actual'),
            ...(tieneValoracion ? { rating: Math.min(5, valoracion) } : {}),
            genre: texto('Género', 100) || 'Sin género',
            notes: texto('Notas', 5000),
            ritmoNarrativo: texto('Ritmo narrativo', 30),
            estadosDeAnimo: animos ? animos.split(';').map((s) => s.trim()).filter(Boolean).slice(0, 20) : [],
            cover: texto('Portada', 1000),
            googleLink: texto('Enlace', 500),
            importedFrom: 'csv-propio',
            ...(inicioVale ? { fechaInicio } : {}),
            ...(partesDeFecha(fechaFin) ? { fechaFin } : {}),
            ...(anteriores.length ? { fechasAnteriores: anteriores } : {}),
        },
    };
}

/**
 * Topes que ponen las reglas de Firestore a un libro (validBook en
 * firestore.rules). Un libro que se pase no falla solo: tumba el lote entero
 * de la importación. Una prueba (tests/importar-goodreads.test.mjs) comprueba
 * que estos números siguen siendo los de las reglas.
 */
export const LIMITES_LIBRO = {
    title: 300, author: 200, cover: 1000, notes: 5000, totalPages: 100000, rating: 5,
};

// Las reseñas importadas ya se cortaban aquí, por debajo del tope de notes.
const MAX_RESENA_GOODREADS = 2000;

/** Corta a `max` sin dejar medio emoji al final. */
const recortar = (texto, max) => texto.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

const ESTANTES_GOODREADS = new Map([
    ['read', 'libros-terminados'],
    ['currently-reading', 'leyendo-ahora'],
    ['to-read', 'lista-deseos'],
]);

// Etiquetas nativas de las reseñas de Goodreads:
// [b:Título del libro|ID|...] → <i>Título</i>, [a:Autor|ID|...] → Autor,
// otros [x:...] → fuera. Los <br/> se conservan.
const limpiarResena = (texto) => texto
    .replace(/\[b:([^|\]]+)\|[^\]]*\]/g, '<i>$1</i>')
    .replace(/\[a:([^|\]]+)\|[^\]]*\]/g, '$1')
    .replace(/\[[a-z]+:[^\]]*\]/gi, '')
    .trim();

/**
 * Convierte una fila del CSV de Goodreads en un libro que las reglas de
 * Firestore aceptan, venga lo que venga en la fila. Faltan userId y cover,
 * que los pone quien importa.
 * @param {object} fila Objeto {cabecera: valor} de una fila.
 * @return {{libro: object, isbn: string}|null} El libro y su ISBN ('' si no
 *   hay o no es creíble), o null si la fila no tiene título.
 */
export function filaGoodreadsALibro(fila) {
    const texto = (c) => String(fila[c] ?? '').trim();
    const entero = (c) => parseInt(texto(c), 10) || 0;

    const title = recortar(texto('Title'), LIMITES_LIBRO.title);
    if (!title) return null;

    const estante = texto('Exclusive Shelf') || texto('Bookshelves').split(',')[0].trim();
    const section = ESTANTES_GOODREADS.get(estante) || 'proximas-lecturas';

    // Un número de páginas imposible es un dato malo, no un libro larguísimo:
    // 0 es "no se sabe", que la ficha deja corregir.
    const paginas = entero('Number of Pages');
    const totalPages = paginas > 0 && paginas <= LIMITES_LIBRO.totalPages ? paginas : 0;
    const rating = section === 'libros-terminados'
        ? Math.min(LIMITES_LIBRO.rating, Math.max(0, entero('My Rating')))
        : 0;

    const fechaFin = section === 'libros-terminados' ? fechaDeGoodreads(fila['Date Read']) : '';

    // Goodreads los exporta como ="9781234567890". Con el ISBN se construye la
    // URL de la portada, así que uno larguísimo también se saldría del tope.
    const isbn = (texto('ISBN13') || texto('ISBN')).replace(/[^0-9X]/gi, '');

    return {
        isbn: isbn.length <= 13 ? isbn : '',
        libro: {
            title,
            author: recortar(texto('Author'), LIMITES_LIBRO.author),
            section,
            totalPages,
            currentPage: 0,
            rating,
            notes: recortar(limpiarResena(texto('My Review')), MAX_RESENA_GOODREADS),
            googleLink: '',
            importedFrom: 'goodreads',
            ...(fechaFin ? { fechaFin } : {}),
        },
    };
}
