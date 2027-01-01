// Lo que ve quien aún no tiene ningún libro: en vez de cinco secciones vacías,
// una sola pregunta con el buscador debajo. Tocar un resultado lo añade.
//
// Solo pinta. Buscar y guardar entran por parámetro; cuándo enseñarlo lo decide
// script.js, que pone la clase sin-libros en <body> (ver biblioteca-vacia.css).
import './biblioteca-vacia.css';

const LEYENDO = {
    seccion: 'leyendo-ahora',
    titulo: '¿Qué estás leyendo?',
    texto: 'Busca tu libro, tócalo y ya está en tu biblioteca.',
    cambiar: 'No estoy leyendo nada ahora',
};
const PROXIMO = {
    seccion: 'proximas-lecturas',
    titulo: '¿Qué te apetece leer?',
    texto: 'Busca un libro, tócalo y te espera en Próximas Lecturas.',
    cambiar: 'Sí estoy leyendo algo',
};

const ESPERA_MS = 600;
const MIN_LETRAS = 3;

const nuevo = (etiqueta, clase, props = {}) =>
    Object.assign(document.createElement(etiqueta), { className: clase, ...props });

/**
 * @param {object} deps
 * @param {HTMLElement} deps.contenedor Sección vacía y oculta de biblioteca.html.
 * @param {function(string, AbortSignal): Promise<{items: object[], googleCaido: boolean}>} deps.buscar
 * @param {function(object, string): void} deps.anadir Recibe el resultado y la sección.
 * @param {function(string, string): void} deps.aMano Recibe lo escrito y la sección.
 * @param {function(): void} deps.importar
 * @param {function(HTMLImageElement, string): void} deps.ponerPortada
 * @return {{mostrar: function(): void, mostrarAmiga: function(string): void, ocultar: function(): void}}
 */
export function montarBibliotecaVacia({ contenedor, buscar, anadir, aMano, importar, ponerPortada }) {
    let modo = LEYENDO;
    let espera = null;
    let enCurso = null;

    const titulo = nuevo('h2', '', { id: 'vacia-titulo' });
    const texto = nuevo('p', 'vacia-texto');
    const campo = nuevo('input', 'vacia-campo', {
        type: 'search', id: 'vacia-buscar', placeholder: 'Escribe el título', autocomplete: 'off', enterKeyHint: 'search',
    });
    campo.setAttribute('aria-labelledby', 'vacia-titulo');
    const estado = nuevo('p', 'vacia-estado');
    estado.setAttribute('role', 'status');
    const lista = nuevo('ul', 'vacia-resultados');
    const manual = nuevo('button', 'vacia-enlace', { type: 'button', textContent: 'No sale: escribirlo a mano', hidden: true });
    const cambiar = nuevo('button', 'vacia-enlace', { type: 'button' });
    const goodreads = nuevo('button', 'vacia-enlace', { type: 'button', textContent: 'Traer mis libros de Goodreads' });
    const salidas = nuevo('div', 'vacia-salidas');
    salidas.append(cambiar, goodreads);
    const buscador = [texto, campo, estado, lista, manual, salidas];
    contenedor.append(titulo, ...buscador);

    const ponerModo = (m) => {
        modo = m;
        titulo.textContent = m.titulo;
        texto.textContent = m.texto;
        cambiar.textContent = m.cambiar;
    };

    const parar = () => { clearTimeout(espera); enCurso?.abort(); enCurso = null; };
    const limpiar = () => {
        parar();
        campo.value = '';
        estado.textContent = '';
        lista.replaceChildren();
        manual.hidden = true;
    };

    const pintar = ({ items, googleCaido }) => {
        estado.textContent = items.length ? 'Toca el tuyo para añadirlo.'
            : googleCaido ? 'El buscador está saturado. Prueba otra vez en unos segundos, o escríbelo a mano.'
                : 'No lo encontramos. Prueba solo con el título, o escríbelo a mano.';
        manual.hidden = false;
        lista.replaceChildren(...items.map((libro) => {
            const portada = nuevo('img', 'vacia-portada', { alt: '' });
            ponerPortada(portada, libro.cover);
            const datos = nuevo('span', 'vacia-datos');
            datos.append(nuevo('strong', '', { textContent: libro.title }), nuevo('span', 'vacia-autor', { textContent: libro.author }));
            const boton = nuevo('button', 'vacia-resultado', { type: 'button' });
            boton.append(portada, datos);
            boton.addEventListener('click', () => {
                const { seccion } = modo;
                limpiar();
                anadir(libro, seccion);
            }, { once: true }); // un doble toque no lo añade dos veces
            const fila = nuevo('li', '');
            fila.append(boton);
            return fila;
        }));
    };

    const lanzar = async () => {
        parar();
        const consulta = campo.value.trim();
        if (consulta.length < MIN_LETRAS) { estado.textContent = ''; lista.replaceChildren(); manual.hidden = true; return; }
        const esta = enCurso = new AbortController();
        const resultado = await buscar(consulta, esta.signal);
        // Una respuesta lenta no pisa a la búsqueda que vino después.
        if (esta === enCurso) pintar(resultado);
    };
    campo.addEventListener('input', () => {
        parar();
        const hay = campo.value.trim().length >= MIN_LETRAS;
        lista.replaceChildren();
        estado.textContent = hay ? 'Buscando…' : '';
        manual.hidden = true;
        if (hay) espera = setTimeout(lanzar, ESPERA_MS);
    });
    campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') lanzar(); });
    cambiar.addEventListener('click', () => { ponerModo(modo === LEYENDO ? PROXIMO : LEYENDO); campo.focus(); });
    manual.addEventListener('click', () => aMano(campo.value.trim(), modo.seccion));
    goodreads.addEventListener('click', importar);

    return {
        mostrar: () => {
            if (!contenedor.hidden && !buscador[0].hidden) return; // ya está: no pisar lo que escribe
            ponerModo(LEYENDO);
            limpiar();
            buscador.forEach((e) => { e.hidden = e === manual; });
            contenedor.hidden = false;
        },
        mostrarAmiga: (nombre) => {
            limpiar();
            titulo.textContent = `@${nombre} todavía no tiene libros en su biblioteca`;
            buscador.forEach((e) => { e.hidden = true; });
            contenedor.hidden = false;
        },
        ocultar: () => { if (!contenedor.hidden) { limpiar(); contenedor.hidden = true; } },
    };
}

/** Para qué sirve cada sección, cuando ya hay libros pero no en ella. */
export const PARA_QUE_SIRVE = {
    'leyendo-ahora': 'Nada a medias. Aquí van los libros que tienes empezados.',
    'proximas-lecturas': 'Aquí van los que piensas leer después.',
    'libros-terminados': 'Aquí van los que acabas, con tu valoración y la fecha.',
    'lista-deseos': 'Aquí van los que te gustaría tener.',
    'libros-abandonados': 'Aquí van los que dejas a medias.',
};
