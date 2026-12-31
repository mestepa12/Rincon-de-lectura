// Fechas de inicio y fin de un libro: una frase con su botón y, al pulsarlo, tres
// desplegables. No es un <input type="date"> porque obliga a elegir un día, y
// de un libro antiguo se suele recordar solo el año. Se usa en la ficha, al
// moverlo a Terminados, en el aviso de última página y al añadir un libro.
// Las fechas en sí están en fecha-fin.js.
import { fechaLocal } from './fecha-local.js';
import { MESES, PRIMER_ANIO, componerFecha, enOrden, fraseEmpezado, fraseLeido, partesDeFecha, topesDeFecha } from './fecha-fin.js';

const FIN = { nombre: 'Fecha de fin', pregunta: '¿Cuándo lo leíste?', frase: fraseLeido };
const INICIO = { nombre: 'Fecha de inicio', pregunta: '¿Cuándo lo empezaste?', frase: fraseEmpezado };

/**
 * Prepara un selector de fecha dentro de un contenedor vacío.
 * @param {HTMLElement} contenedor
 * @param {Function} [alCambiar] Recibe la fecha nueva, o '' si la quita.
 * @param {{nombre: string, pregunta: string, frase: Function}} tipo INICIO o FIN.
 * @return {{poner: Function, leer: Function, bloquear: Function}}
 */
function montarSelectorFecha(contenedor, alCambiar, tipo) {
    let fecha = '';
    let bloqueado = false;

    const crear = (etiqueta, clase, props = {}) =>
        Object.assign(document.createElement(etiqueta), { className: clase, ...props });
    const desplegable = (nombre) => {
        const s = crear('select', 'fecha-fin-select');
        s.setAttribute('aria-label', nombre);
        return s;
    };

    const texto = crear('span', 'fecha-fin-texto');
    const boton = crear('button', 'fecha-fin-boton', { type: 'button' });
    const fila = crear('div', 'fecha-fin-fila');
    fila.append(texto, boton);

    const anio = desplegable('Año');
    const mes = desplegable('Mes');
    const dia = desplegable('Día');
    const hoyBtn = crear('button', 'fecha-fin-boton', { type: 'button', textContent: 'Hoy' });
    const quitarBtn = crear('button', 'fecha-fin-boton', { type: 'button', textContent: 'Quitar fecha' });
    const campos = crear('div', 'fecha-fin-campos');
    campos.append(anio, mes, dia);
    const atajos = crear('div', 'fecha-fin-atajos');
    atajos.append(hoyBtn, quitarBtn);
    const editor = crear('div', 'fecha-fin-editor', { hidden: true });
    editor.append(campos, atajos);
    contenedor.classList.add('fecha-fin');
    contenedor.setAttribute('role', 'group');
    contenedor.setAttribute('aria-label', tipo.nombre);
    contenedor.replaceChildren(fila, editor);

    const rellenar = (select, vacio, opciones, valor) => {
        select.replaceChildren(...[[0, vacio], ...opciones].map(([v, t]) =>
            Object.assign(document.createElement('option'), { value: v, textContent: t })));
        select.value = valor;
    };
    const hasta = (n) => Array.from({ length: n }, (_, i) => i + 1);

    /** Repinta la frase y los desplegables. Nunca ofrecen una fecha futura. */
    const pintar = () => {
        const p = partesDeFecha(fecha) || { anio: 0, mes: 0, dia: 0 };
        const a = partesDeFecha(fechaLocal()).anio;
        const topes = topesDeFecha(p.anio, p.mes);
        const anios = Array.from({ length: a - PRIMER_ANIO + 1 }, (_, i) => a - i);
        if (p.anio && !anios.includes(p.anio)) anios.push(p.anio);
        rellenar(anio, 'Año', anios.map((n) => [n, n]), p.anio);
        rellenar(mes, 'Mes', p.anio ? hasta(topes.meses).map((n) => [n, MESES[n - 1]]) : [], p.mes);
        rellenar(dia, 'Día', p.mes ? hasta(topes.dias).map((n) => [n, n]) : [], p.dia);
        mes.disabled = !p.anio;
        dia.disabled = !p.mes;

        const abierto = !editor.hidden;
        texto.textContent = tipo.frase(fecha) || tipo.pregunta;
        boton.textContent = abierto ? 'Listo' : (fecha ? 'Cambiar' : 'Poner fecha');
        boton.setAttribute('aria-expanded', String(abierto));
        boton.hidden = bloqueado;
        quitarBtn.hidden = !fecha;
    };

    const abrir = (si) => { editor.hidden = !si; pintar(); };
    const elegir = (nueva) => {
        if (nueva === fecha) return;
        fecha = nueva;
        pintar();
        alCambiar(fecha);
    };

    boton.addEventListener('click', () => {
        abrir(editor.hidden);
        if (!editor.hidden) anio.focus();
    });
    // Cambiar el año olvida el mes y el día, y cambiar el mes, el día: si se
    // proponía hoy y lo que recuerda es «en 2023», guardar el 29 de diciembre
    // de 2023 sería inventárselo.
    [anio, mes, dia].forEach((s, i, todos) => s.addEventListener('change', () => {
        const [a, m = 0, d = 0] = todos.slice(0, i + 1).map((x) => Number(x.value));
        elegir(componerFecha({ anio: a, mes: m, dia: d }));
    }));
    hoyBtn.addEventListener('click', () => { elegir(fechaLocal()); abrir(false); boton.focus(); });
    quitarBtn.addEventListener('click', () => { elegir(''); abrir(false); boton.focus(); });

    pintar();
    return {
        /** Pone una fecha sin avisar y cierra el editor. */
        poner: (nueva) => { fecha = partesDeFecha(nueva) ? nueva : ''; abrir(false); },
        leer: () => fecha,
        /** Solo lectura: la ficha de una amiga. */
        bloquear: (si) => { bloqueado = si; abrir(false); },
    };
}

/**
 * Prepara juntos el inicio y el fin de un libro. Mientras se contradigan lo
 * dice y no avisa del cambio: así no se guarda un inicio posterior al fin,
 * pero se pueden corregir las dos, una detrás de otra.
 * @param {HTMLElement} cajaInicio
 * @param {HTMLElement} cajaFin
 * @param {Function} [alCambiar] Recibe solo lo que cambia, con '' en la que se
 *   quita: {fechaInicio} , {fechaFin} o las dos.
 * @return {{poner: Function, leer: Function, mostrar: Function, bloquear: Function, validas: Function}}
 */
export function montarFechas(cajaInicio, cajaFin, alCambiar = () => {}) {
    const aviso = Object.assign(document.createElement('p'), { className: 'fecha-fin-aviso', hidden: true,
        textContent: 'El inicio es posterior al fin. No se guardará hasta que corrijas una de las dos.' });
    aviso.setAttribute('role', 'alert');
    cajaFin.after(aviso);
    let puestas = {};

    const leer = () => ({ fechaInicio: inicio.leer(), fechaFin: fin.leer() });
    // Si solo se ve una no hay nada que comparar: al releer, el fin guardado es
    // el de la vez anterior.
    const validas = () => cajaInicio.hidden || cajaFin.hidden || enOrden(inicio.leer(), fin.leer());
    const revisar = () => { aviso.hidden = validas(); };
    const cambio = () => {
        revisar();
        if (!validas()) return;
        const ahora = leer();
        const cambios = Object.fromEntries(Object.entries(ahora).filter(([campo, fecha]) => fecha !== puestas[campo]));
        puestas = ahora;
        if (Object.keys(cambios).length) alCambiar(cambios);
    };
    const inicio = montarSelectorFecha(cajaInicio, cambio, INICIO);
    const fin = montarSelectorFecha(cajaFin, cambio, FIN);

    return {
        /** Pone las dos sin avisar y cierra los editores. */
        poner: ({ fechaInicio, fechaFin }) => {
            inicio.poner(fechaInicio);
            fin.poner(fechaFin);
            puestas = leer();
            revisar();
        },
        leer,
        mostrar: (conInicio, conFin) => {
            cajaInicio.hidden = !conInicio;
            cajaFin.hidden = !conFin;
            revisar();
        },
        /** Solo lectura: la ficha de una amiga. */
        bloquear: (si) => { inicio.bloquear(si); fin.bloquear(si); },
        validas,
    };
}
