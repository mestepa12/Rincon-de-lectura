// Desplegable de género: un <select> con la lista fija y un campo de texto
// que solo aparece al elegir «Otro…». Se usa al añadir un libro, en la ficha
// y en el lápiz. La lista y las traducciones están en generos.js.
import { OTRO_GENERO, MAX_GENERO, SIN_GENERO, generoEscrito, opcionesDeGenero } from './generos.js';

/**
 * Prepara un desplegable de género.
 * @param {HTMLSelectElement} select Desplegable.
 * @param {HTMLInputElement} campoOtro Campo de texto de «Otro…».
 * @return {{poner: Function, leer: Function, cambiado: Function,
 *   enfocar: Function, bloquear: Function}} Mandos del desplegable.
 */
export function montarSelectorGenero(select, campoOtro) {
    let inicial = SIN_GENERO;
    campoOtro.maxLength = MAX_GENERO;

    /** Elige un género y olvida lo que hubiera a medias. */
    const poner = (genero) => {
        inicial = genero || SIN_GENERO;
        select.replaceChildren(...opcionesDeGenero(inicial).map(({ valor, texto }) => {
            const o = document.createElement('option');
            o.value = valor;
            o.textContent = texto;
            return o;
        }));
        select.value = inicial;
        campoOtro.value = '';
        campoOtro.hidden = true;
    };

    /** @return {string|null} El género, o null si falta escribir el de «Otro…». */
    const leer = () => (select.value === OTRO_GENERO
        ? generoEscrito(campoOtro.value) || null
        : select.value);

    select.addEventListener('change', () => {
        campoOtro.hidden = select.value !== OTRO_GENERO;
        if (!campoOtro.hidden) campoOtro.focus();
    });
    // form.reset() vuelve a la primera opción, pero no quita la del libro
    // anterior ni esconde el campo de «Otro…».
    select.form?.addEventListener('reset', () => poner(SIN_GENERO));

    poner(SIN_GENERO);
    return {
        poner,
        leer,
        // Contra lo que había al abrir, no contra lo guardado: si otro
        // dispositivo lo ha cambiado entretanto, no se pisa.
        cambiado: () => leer() !== inicial,
        enfocar: () => (campoOtro.hidden ? select : campoOtro).focus(),
        bloquear: (si) => { select.disabled = si; campoOtro.disabled = si; },
    };
}
