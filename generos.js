// Géneros de los libros: la lista del desplegable y la traducción de las
// categorías que devuelven Google Books y Open Library.
//
// Antes las opciones eran un <datalist>, que el navegador filtra por lo que
// ya haya escrito en el campo. El buscador lo rellenaba con la categoría de
// Google, casi siempre en inglés («Juvenile Fiction»), así que no encajaba
// ninguna y la lista salía vacía.
//
// Sin DOM, para poder probarlo solo. El desplegable está en
// selector-genero.js.

/** Valor que se guarda cuando el libro no tiene género. */
export const SIN_GENERO = 'Sin género';

/** Valor interno de la opción «Otro…». Nunca se guarda. */
export const OTRO_GENERO = '__otro__';

/** Tope de caracteres de `genre` en firestore.rules (validBook). */
export const MAX_GENERO = 100;

/** Géneros que se ofrecen, en el orden del desplegable. */
export const GENEROS = [
    'Acción y Aventura', 'Arte', 'Autoayuda', 'Autobiografía', 'Bienestar',
    'Biografía', 'Ciencia', 'Ciencia Ficción', 'Clásicos', 'Cómic y Manga',
    'Contemporáneo', 'Crimen', 'Cuento', 'Deportes', 'Derecho',
    'Desarrollo Personal', 'Distopía', 'Drama', 'Economía', 'Educación',
    'Ensayo', 'Erótico', 'Fantasía',
    // El genérico de la narrativa: es lo que significa el «Fiction» a secas
    // de Google, y hace pareja con «No Ficción».
    'Ficción',
    'Filosofía', 'Gastronomía', 'Historia', 'Histórico', 'Horror y Terror',
    'Humor', 'Infantil', 'Juvenil', 'Literatura Española',
    'Literatura Latinoamericana', 'Medicina', 'Misterio', 'Mitología',
    'Música', 'Naturaleza', 'No Ficción', 'Novela Gráfica', 'Novela Negra',
    'Novela Romántica', 'Poesía', 'Policiaco', 'Política', 'Psicología',
    'Realismo Mágico', 'Religión y Espiritualidad', 'Salud', 'Sociología',
    'Tecnología', 'Thriller', 'Viajes',
];

// Categorías habituales → género de la lista. Las claves van normalizadas
// (ver `clave`). Lo que no esté aquí se conserva tal cual.
const EQUIVALENCIAS = {
    'Acción y Aventura': ['action & adventure', 'adventure', 'adventure stories', 'aventuras'],
    'Arte': ['art', 'photography', 'architecture', 'design'],
    'Autoayuda': ['self-help'],
    'Autobiografía': ['autobiography', 'memoir', 'memoirs', 'personal memoirs'],
    'Biografía': ['biography & autobiography', 'biography', 'biographies'],
    'Ciencia': ['science', 'mathematics'],
    'Ciencia Ficción': ['science fiction'],
    'Clásicos': ['classics', 'classic literature'],
    'Cómic y Manga': ['comics & graphic novels', 'comics', 'manga', 'comic'],
    'Contemporáneo': ['contemporary', 'contemporary fiction'],
    'Crimen': ['crime', 'true crime'],
    'Cuento': ['short stories', 'short stories (single author)', 'cuentos', 'relatos'],
    'Deportes': ['sports & recreation', 'sports'],
    'Derecho': ['law'],
    'Distopía': ['dystopian', 'dystopias', 'dystopia'],
    'Economía': ['business & economics', 'economics', 'business'],
    'Educación': ['education'],
    'Ensayo': ['essays', 'literary criticism'],
    'Erótico': ['erotica', 'erotic fiction', 'erotic literature'],
    'Fantasía': ['fantasy', 'fantasy fiction'],
    'Ficción': ['fiction', 'general fiction', 'novela', 'narrativa'],
    'Filosofía': ['philosophy'],
    'Gastronomía': ['cooking', 'cookbooks', 'cocina'],
    'Historia': ['history'],
    'Histórico': ['historical', 'historical fiction', 'novela historica'],
    'Horror y Terror': ['horror', 'horror fiction', 'horror stories', 'terror'],
    'Humor': ['humorous', 'humorous stories', 'comedy'],
    'Infantil': ['children\'s stories', 'children\'s fiction', 'children\'s literature', 'literatura infantil'],
    'Juvenil': ['juvenile fiction', 'juvenile nonfiction', 'juvenile literature',
        'young adult fiction', 'young adult nonfiction', 'young adult',
        'ficcion juvenil', 'literatura juvenil', 'novela juvenil'],
    'Medicina': ['medical', 'medicine'],
    'Misterio': ['mystery', 'mystery & detective', 'mystery fiction', 'detective and mystery stories'],
    'Mitología': ['mythology'],
    'Música': ['music'],
    'Naturaleza': ['nature'],
    'No Ficción': ['nonfiction', 'non-fiction'],
    'Novela Gráfica': ['graphic novels', 'graphic novel'],
    'Novela Negra': ['noir'],
    'Novela Romántica': ['romance', 'romance fiction', 'love stories', 'romance literature', 'romantica'],
    'Poesía': ['poetry'],
    'Policiaco': ['detective', 'police procedural', 'novela policiaca', 'policiaca'],
    'Política': ['political science', 'politics'],
    'Psicología': ['psychology'],
    'Realismo Mágico': ['magical realism', 'magic realism'],
    'Religión y Espiritualidad': ['religion', 'body, mind & spirit', 'spirituality'],
    'Salud': ['health & fitness', 'health'],
    'Sociología': ['social science', 'sociology'],
    'Tecnología': ['technology & engineering', 'computers', 'technology'],
    'Thriller': ['thrillers', 'suspense', 'suspense fiction'],
    'Viajes': ['travel'],
};

/** Minúsculas, sin tildes y sin espacios de más. */
const clave = (texto) => String(texto ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();

const PROPIOS = new Map([SIN_GENERO, ...GENEROS].map((g) => [clave(g), g]));
const POR_CATEGORIA = new Map(
    Object.entries(EQUIVALENCIAS).flatMap(([genero, categorias]) => categorias.map((c) => [clave(c), genero])),
);

const recortar = (texto) => {
    const corto = texto.slice(0, MAX_GENERO);
    // Sin medio emoji al final: Firestore no acepta un surrogado suelto.
    return corto.replace(/[\ud800-\udbff]$/, '').trim();
};

/**
 * Género escrito a mano, listo para guardar. Si es uno de la lista con otras
 * mayúsculas o sin tildes, devuelve el de la lista: «fantasia» y «Fantasía»
 * no deben contar como dos géneros en las estadísticas.
 * @param {string} texto Lo que ha escrito.
 * @return {string} El género, o '' si no hay nada escrito.
 */
export function generoEscrito(texto) {
    const limpio = String(texto ?? '').trim();
    return PROPIOS.get(clave(limpio)) || recortar(limpio);
}

/**
 * Género que corresponde a una categoría de Google Books u Open Library.
 * Google a veces manda la ruta entera («Fiction / Fantasy / Epic»): gana el
 * primer tramo conocido, y «Ficción» solo si no hay otro más concreto.
 * Lo que no se reconoce se conserva, para no perder el dato.
 * @param {string} categoria Categoría recibida.
 * @return {string} Género de la lista, la categoría original, o SIN_GENERO.
 */
export function generoDesdeCategoria(categoria) {
    const original = String(categoria ?? '').trim();
    if (!original) return SIN_GENERO;
    const traducir = (t) => PROPIOS.get(clave(t)) || POR_CATEGORIA.get(clave(t));
    const conocidos = [original, ...original.split('/')].map(traducir).filter(Boolean);
    return conocidos.find((g) => g !== 'Ficción') || conocidos[0] || recortar(original);
}

/**
 * Género con el que cuenta un libro en las estadísticas. Los guardados como
 * «Fiction», de cuando no se traducía, van con «Ficción». Solo para pintar:
 * el libro conserva el suyo.
 * @param {string} [genero] Género guardado.
 * @return {string|null} Género que se enseña, o null si no tiene.
 */
export function generoParaEstadisticas(genero) {
    if (!genero || genero === SIN_GENERO) return null;
    return clave(genero) === 'fiction' ? 'Ficción' : genero;
}

/**
 * Opciones del desplegable para un libro. Un género guardado que no esté en
 * la lista sale como una opción más: abrir y guardar no debe cambiarlo.
 * @param {string} [actual] Género que tiene el libro.
 * @return {{valor: string, texto: string}[]} Opciones en orden.
 */
export function opcionesDeGenero(actual) {
    const propio = actual && actual !== SIN_GENERO && !GENEROS.includes(actual) ? [actual] : [];
    return [
        ...[SIN_GENERO, ...propio, ...GENEROS].map((g) => ({ valor: g, texto: g })),
        { valor: OTRO_GENERO, texto: 'Otro…' },
    ];
}
