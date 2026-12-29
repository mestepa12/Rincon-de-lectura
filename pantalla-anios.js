// Pantalla «¿Cuándo los leíste?»: elegir varios libros terminados sin fecha y
// ponerles el año de un toque. Qué falta, los textos y el envío están en
// anios-lectura.js.
import {
    AVISAR_DESDE, BUSCADOR_DESDE, TEXTO_LENTO, agruparPorAutor, aniosParaElegir, guardarEnLotes,
    resumenPorAnio, sinFecha, textoElegidos, textoFallidos, textoQuedan, textoUltimo,
} from './anios-lectura.js';

const CLAVE_SIN_LINEA = 'rincon_anios_sin_linea';

/**
 * @param {object} deps
 * @param {function(): object[]|null} deps.libros La biblioteca propia, o null
 *   si se está viendo la de una amiga.
 * @param {function({id: string, anio: string|null}[]): Promise} deps.enviar
 *   Guarda un lote; con anio null, quita la fecha.
 * @param {function(string, string): void} deps.avisar notify().
 * @param {function(HTMLImageElement, string): void} deps.ponerPortada
 * @return {{actualizar: function(): void}} Llamar cuando cambien los libros.
 */
export function montarPantallaAnios({ libros, enviar, avisar, ponerPortada }) {
    const $ = (id) => document.getElementById(id);
    const dialogo = $('anios-modal');
    const lista = $('anios-lista');
    const buscador = $('anios-buscar');
    const otrosBtn = $('anios-otro');

    const elegidos = new Set();
    // Lo último que se puso, para deshacerlo. Dura hasta que se pone otro año
    // o se cierra la pantalla, sin reloj: quien lee despacio llega igual.
    let ultimo = null;
    // Último cambio pedido para cada libro (id → cambio). Un reintento de otro
    // anterior ya no manda: ver `vigente` en guardarEnLotes().
    const ultimaOrden = new Map();
    let pintado = '';
    // Los recién deshechos: al volver a la lista salen elegidos, para darles
    // el año bueno, salvo que ya se esté eligiendo otro grupo. Mezclarlos
    // sería ponerles el año del otro.
    let aReelegir = [];

    const crear = (etiqueta, clase, props = {}) =>
        Object.assign(document.createElement(etiqueta), { className: clase, ...props });
    const casillas = () => [...lista.querySelectorAll('input')];

    const pintarBarra = () => {
        const n = elegidos.size;
        const aLaVista = casillas().filter((c) => elegidos.has(c.value)).length;
        $('anios-ultimo').hidden = !ultimo;
        $('anios-ultimo-texto').textContent = ultimo ? textoUltimo(ultimo.ids.length, ultimo.anio) : '';
        $('anios-elegir').hidden = !n;
        $('anios-elegidos').textContent = n ? textoElegidos(n, n - aLaVista) : '';
        $('anios-barra').hidden = !n && !ultimo;
    };

    /** Pone cada casilla y cada «Elegir los N» según lo elegido. */
    const pintarElegidos = () => {
        for (const c of casillas()) c.checked = elegidos.has(c.value);
        for (const b of lista.querySelectorAll('.anios-grupo-btn')) {
            const suyas = [...b.closest('.anios-grupo').querySelectorAll('input')];
            b.textContent = `${suyas.every((c) => c.checked) ? 'Quitar' : 'Elegir'} los ${suyas.length}`;
        }
        pintarBarra();
    };

    const crearFila = (libro) => {
        const fila = crear('label', 'anios-fila');
        const portada = crear('img', 'anios-portada', { loading: 'lazy', alt: '' });
        ponerPortada(portada, libro.cover);
        const datos = crear('span', 'anios-datos');
        datos.append(crear('span', 'anios-titulo', { textContent: libro.title }),
            crear('span', 'anios-autor', { textContent: libro.author || 'Autor desconocido' }));
        const casilla = crear('input', 'anios-casilla', { type: 'checkbox', value: libro.id });
        casilla.addEventListener('change', () => {
            if (casilla.checked) elegidos.add(libro.id); else elegidos.delete(libro.id);
            pintarElegidos();
        });
        fila.append(portada, datos, casilla);
        return fila;
    };

    const crearGrupo = ({ autor, libros: suyos }) => {
        const nombre = autor || 'Sin autor';
        const grupo = crear('section', 'anios-grupo');
        const cabecera = crear('div', 'anios-grupo-cabecera');
        cabecera.append(crear('h3', 'anios-grupo-autor', { textContent: nombre }));
        if (suyos.length > 1) {
            const boton = crear('button', 'fecha-fin-boton anios-grupo-btn', { type: 'button' });
            boton.addEventListener('click', () => {
                const quitar = suyos.every((l) => elegidos.has(l.id));
                for (const l of suyos) if (quitar) elegidos.delete(l.id); else elegidos.add(l.id);
                pintarElegidos();
            });
            cabecera.append(boton);
        }
        grupo.append(cabecera, ...suyos.map(crearFila));
        return grupo;
    };

    /** Rehace la lista, solo si ha cambiado. */
    const pintarLista = (faltan) => {
        const firma = JSON.stringify([buscador.value, faltan.map((l) => [l.id, l.title, l.author, l.cover])]);
        if (firma === pintado) return;
        pintado = firma;

        const grupos = agruparPorAutor(faltan, buscador.value);
        lista.replaceChildren(...grupos.map(crearGrupo));
        if (!grupos.length && faltan.length) {
            lista.append(crear('p', 'anios-vacio', { textContent: 'Ningún libro sin fecha coincide con la búsqueda.' }));
        }
    };

    /**
     * Apunta el primer libro a la vista que va a seguir en la lista y
     * devuelve cómo dejarlo donde estaba, aunque desaparezcan otros de más
     * arriba o crezca la cabecera. Arriba del todo no hace falta.
     */
    const sujetarScroll = (siguen) => {
        if (!lista.scrollTop) return () => {};
        const altura = (c) => c.parentElement.getBoundingClientRect().top;
        const borde = lista.getBoundingClientRect().top;
        const ancla = casillas().find((c) => siguen.has(c.value) && altura(c) >= borde);
        const antes = ancla && altura(ancla);
        return () => {
            const nueva = ancla && casillas().find((c) => c.value === ancla.value);
            if (nueva) lista.scrollTop += altura(nueva) - antes;
        };
    };

    const pintarPantalla = (todos, faltan) => {
        // Uno elegido puede haber dejado de faltar: borrado, o con fecha
        // puesta desde otro dispositivo.
        const siguen = new Set(faltan.map((l) => l.id));
        for (const id of elegidos) if (!siguen.has(id)) elegidos.delete(id);
        if (aReelegir.some((id) => siguen.has(id))) {
            if (!elegidos.size) aReelegir.filter((id) => siguen.has(id)).forEach((id) => elegidos.add(id));
            aReelegir = [];
        }

        const soltar = sujetarScroll(siguen);
        $('anios-quedan').textContent = textoQuedan(faltan.length);
        const resumen = resumenPorAnio(todos);
        $('anios-resumen').textContent = resumen;
        $('anios-resumen').hidden = !resumen;
        buscador.hidden = faltan.length <= BUSCADOR_DESDE && !buscador.value;
        pintarLista(faltan);
        pintarElegidos();
        soltar();
    };

    const actualizar = () => {
        const todos = libros();
        const faltan = todos ? sinFecha(todos) : [];
        let sinLinea = false;
        try { sinLinea = localStorage.getItem(CLAVE_SIN_LINEA) === '1'; } catch { /* sin almacenamiento */ }
        $('anios-btn').hidden = !faltan.length;
        $('anios-linea').hidden = faltan.length < AVISAR_DESDE || sinLinea;
        $('anios-linea-texto').textContent = `${faltan.length} sin fecha de lectura`;
        if (dialogo.open && todos) pintarPantalla(todos, faltan);
    };

    const abrirOtros = (abrir) => {
        $('anios-otros').hidden = !abrir;
        otrosBtn.setAttribute('aria-expanded', String(abrir));
    };

    /** Guarda y avisa si algo no entra. Firestore lo enseña al momento. */
    const guardar = async (cambio) => {
        for (const id of cambio.ids) ultimaOrden.set(id, cambio);
        // Tampoco se reintenta si la fecha ha cambiado en otro sitio: la ficha
        // u otro dispositivo.
        const vigente = ({ id }) => {
            const fecha = (libros() ?? []).find((l) => l.id === id)?.fechaFin;
            return ultimaOrden.get(id) === cambio && (!fecha || [cambio.anio, cambio.antes].includes(fecha));
        };
        const { fallidos } = await guardarEnLotes(cambio.ids.map((id) => ({ id, anio: cambio.anio })), {
            enviar, vigente, alTardar: () => avisar(TEXTO_LENTO, 'info'),
        });
        if (!fallidos.length) return;
        avisar(textoFallidos(fallidos.length), 'error');
        const fuera = new Set(fallidos.map((f) => f.id));
        cambio.ids = cambio.ids.filter((id) => !fuera.has(id));
        if (ultimo === cambio && !cambio.ids.length) ultimo = null;
        pintarBarra();
    };

    const ponerAnio = (anio) => {
        if (!elegidos.size) return;
        const cambio = { ids: [...elegidos], anio: String(anio) };
        ultimo = cambio;
        elegidos.clear();
        aReelegir = [];
        abrirOtros(false);
        pintarElegidos();
        $('anios-deshacer').focus();
        guardar(cambio);
    };

    const deshacer = () => {
        const cambio = ultimo;
        if (!cambio) return;
        ultimo = null;
        // Si entre medias se cambió la fecha en otro sitio, no se toca. Sin
        // fecha sí: es que lo recién guardado aún no ha llegado a la lista.
        const suya = new Map((libros() ?? []).map((l) => [l.id, l.fechaFin]));
        const ids = cambio.ids.filter((id) => suya.has(id) && [cambio.anio, undefined].includes(suya.get(id) || undefined));
        aReelegir = ids;
        pintarBarra();
        dialogo.focus();
        guardar({ ids, anio: null, antes: cambio.anio });
    };

    const { recientes, otros } = aniosParaElegir();
    const botonAnio = (anio) => {
        const b = crear('button', 'anios-anio', { type: 'button', textContent: anio });
        b.addEventListener('click', () => ponerAnio(anio));
        return b;
    };
    $('anios-recientes').prepend(...recientes.map(botonAnio));
    $('anios-otros').append(...otros.map(botonAnio));

    const abrir = () => {
        if (!libros()) return;
        elegidos.clear();
        ultimo = null;
        aReelegir = [];
        buscador.value = '';
        pintado = '';
        abrirOtros(false);
        dialogo.showModal();
        lista.scrollTop = 0;
        actualizar();
    };

    $('anios-btn').addEventListener('click', abrir);
    $('anios-linea-abrir').addEventListener('click', abrir);
    $('anios-linea-quitar').addEventListener('click', () => {
        try { localStorage.setItem(CLAVE_SIN_LINEA, '1'); } catch { /* modo privado: volverá a salir */ }
        $('anios-linea').hidden = true;
    });
    $('anios-cerrar').addEventListener('click', () => dialogo.close());
    $('anios-deshacer').addEventListener('click', deshacer);
    $('anios-quitar').addEventListener('click', () => { elegidos.clear(); pintarElegidos(); });
    otrosBtn.addEventListener('click', () => abrirOtros($('anios-otros').hidden));
    buscador.addEventListener('input', actualizar);

    return { actualizar };
}
