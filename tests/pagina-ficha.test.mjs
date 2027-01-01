// Pruebas de la página actual en la ficha: qué se escribe al guardar, cuándo
// se refresca el campo y con qué se rellena el formulario de terminar sesión.
// Runner de Node (node:test):  npm test
//
// El caso que originó esto: ficha abierta en el ordenador en la 80, en el
// móvil se guarda la 120, en el ordenador se cambia una nota y se guarda la
// ficha → la página volvía a 80 en todos los dispositivos sin aviso.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    campoTocado, decidirPaginaAlGuardar, resolverRetroceso,
    decidirRefrescoCampo, paginaInicialFinSesion, leerPagina, dudaSiSonDeHoy,
} from '../pagina-ficha.js';

// ---------------------------------------------------------------------------
// Al guardar la ficha
// ---------------------------------------------------------------------------

test('campo sin tocar: no se manda currentPage', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '80', paginaAlAbrir: 80, paginaGuardada: 80, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'no-tocar' });
});

test('el caso de producción: campo sin tocar y desfasado no hace retroceder la página', () => {
    // Se abrió en la 80; mientras tanto, el móvil guardó la 120.
    const d = decidirPaginaAlGuardar({ valorCampo: '80', paginaAlAbrir: 80, paginaGuardada: 120, totalPaginas: 300 });
    assert.equal(d.accion, 'no-tocar');
});

test('campo cambiado hacia arriba: se guarda y cuenta como progreso', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '95', paginaAlAbrir: 80, paginaGuardada: 80, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'guardar', pagina: 95, progresa: true });
});

test('campo cambiado hacia arriba, pero por encima del total: se acota', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '999', paginaAlAbrir: 80, paginaGuardada: 80, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'guardar', pagina: 300, progresa: true });
});

test('sin total conocido no se acota', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '150', paginaAlAbrir: 0, paginaGuardada: 0, totalPaginas: 0 });
    assert.deepEqual(d, { accion: 'guardar', pagina: 150, progresa: true });
});

test('campo cambiado hacia abajo: se pide confirmación con las dos cifras', () => {
    // Corrección de una errata en el mismo dispositivo: puso 210 por 120.
    const d = decidirPaginaAlGuardar({ valorCampo: '120', paginaAlAbrir: 210, paginaGuardada: 210, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'confirmar-retroceso', pagina: 120, paginaGuardada: 210, desfasada: false });
});

test('campo cambiado y la guardada subió por detrás: se pregunta y se dice que viene de otro dispositivo', () => {
    // Abrió en la 80, tecleó 100; el móvil había guardado la 120.
    const d = decidirPaginaAlGuardar({ valorCampo: '100', paginaAlAbrir: 80, paginaGuardada: 120, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'confirmar-retroceso', pagina: 100, paginaGuardada: 120, desfasada: true });
});

test('hacia abajo y confirma: se escribe la menor, sin contar como progreso', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '120', paginaAlAbrir: 210, paginaGuardada: 210, totalPaginas: 300 });
    assert.deepEqual(resolverRetroceso(d, true), { accion: 'guardar', pagina: 120, progresa: false });
});

test('hacia abajo y no confirma: la página no se toca', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '120', paginaAlAbrir: 210, paginaGuardada: 210, totalPaginas: 300 });
    assert.deepEqual(resolverRetroceso(d, false), { accion: 'no-tocar' });
});

test('campo tocado pero con la misma página que hay guardada: nada que escribir', () => {
    // Abrió en la 80, tecleó 120, que es justo lo que guardó el móvil.
    const d = decidirPaginaAlGuardar({ valorCampo: '120', paginaAlAbrir: 80, paginaGuardada: 120, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'no-tocar' });
});

test('campo vacío o ilegible: no se toca la página', () => {
    for (const valorCampo of ['', 'abc', '   ']) {
        const d = decidirPaginaAlGuardar({ valorCampo, paginaAlAbrir: 80, paginaGuardada: 80, totalPaginas: 300 });
        assert.equal(d.accion, 'no-tocar', `valor ${JSON.stringify(valorCampo)}`);
    }
});

test('negativo: se acota a 0 (las reglas no aceptan negativos) y se pregunta', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '-5', paginaAlAbrir: 80, paginaGuardada: 80, totalPaginas: 300 });
    assert.equal(d.accion, 'confirmar-retroceso');
    assert.equal(d.pagina, 0);
});

test('libro sin página guardada (undefined) cuenta como 0', () => {
    const d = decidirPaginaAlGuardar({ valorCampo: '10', paginaAlAbrir: 0, paginaGuardada: undefined, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'guardar', pagina: 10, progresa: true });
});

// ---------------------------------------------------------------------------
// Snapshot entrante con la ficha abierta
// ---------------------------------------------------------------------------

test('snapshot con el campo sin tocar: se refresca y pasa a ser la referencia', () => {
    const r = decidirRefrescoCampo({ valorCampo: '80', paginaAlAbrir: 80, paginaGuardada: 120 });
    assert.deepEqual(r, { refrescar: true, paginaAlAbrir: 120 });
});

test('snapshot con el campo tocado: no se pisa ni se mueve la referencia', () => {
    const r = decidirRefrescoCampo({ valorCampo: '95', paginaAlAbrir: 80, paginaGuardada: 120 });
    assert.deepEqual(r, { refrescar: false, paginaAlAbrir: 80 });
});

test('snapshot sin cambio de página (cambió otra cosa del libro): nada que hacer', () => {
    const r = decidirRefrescoCampo({ valorCampo: '80', paginaAlAbrir: 80, paginaGuardada: 80 });
    assert.deepEqual(r, { refrescar: false, paginaAlAbrir: 80 });
});

test('después de refrescar, guardar sin tocar sigue sin escribir la página', () => {
    const r = decidirRefrescoCampo({ valorCampo: '80', paginaAlAbrir: 80, paginaGuardada: 120 });
    const d = decidirPaginaAlGuardar({ valorCampo: String(r.paginaAlAbrir), paginaAlAbrir: r.paginaAlAbrir, paginaGuardada: 120, totalPaginas: 300 });
    assert.equal(d.accion, 'no-tocar');
});

test('snapshot con el campo tocado y luego guardar por debajo: se pregunta como desfasada', () => {
    const r = decidirRefrescoCampo({ valorCampo: '95', paginaAlAbrir: 80, paginaGuardada: 120 });
    const d = decidirPaginaAlGuardar({ valorCampo: '95', paginaAlAbrir: r.paginaAlAbrir, paginaGuardada: 120, totalPaginas: 300 });
    assert.deepEqual(d, { accion: 'confirmar-retroceso', pagina: 95, paginaGuardada: 120, desfasada: true });
});

// ---------------------------------------------------------------------------
// Formulario de terminar sesión
// ---------------------------------------------------------------------------

test('fin de sesión con el campo sin tocar: propone la guardada, no la de cuando se abrió', () => {
    const p = paginaInicialFinSesion({ valorCampo: '80', paginaAlAbrir: 80, paginaGuardada: 120, paginaInicioSesion: 70 });
    assert.equal(p, 120);
});

test('fin de sesión con el campo tocado: propone lo que ha escrito', () => {
    const p = paginaInicialFinSesion({ valorCampo: '140', paginaAlAbrir: 80, paginaGuardada: 120, paginaInicioSesion: 70 });
    assert.equal(p, 140);
});

test('fin de sesión sin página guardada: la de inicio de la sesión', () => {
    const p = paginaInicialFinSesion({ valorCampo: '0', paginaAlAbrir: 0, paginaGuardada: 0, paginaInicioSesion: 15 });
    assert.equal(p, 15);
});

test('campoTocado: mismo número con otro texto no cuenta como tocado', () => {
    assert.equal(campoTocado('080', 80), false);
    assert.equal(campoTocado('81', 80), true);
    assert.equal(campoTocado('', 80), false);
});

// ---------------------------------------------------------------------------
// Que script.js no vuelva a rellenar el campo por su cuenta
// ---------------------------------------------------------------------------

test('script.js solo escribe el campo de página a través de fijarCampoPagina', () => {
    const fuente = readFileSync(new URL('../script.js', import.meta.url), 'utf8');
    const escrituras = fuente.match(/currentPageInput\.value\s*=[^=]/g) || [];
    // La única asignación permitida es la de dentro de fijarCampoPagina: si
    // aparece otra, paginaAlAbrir se queda desfasada y vuelve el fallo.
    assert.equal(escrituras.length, 1, `asignaciones directas al campo: ${escrituras.length}`);
    assert.match(fuente, /const fijarCampoPagina = \(pagina\) => \{\s*paginaAlAbrir = pagina \|\| 0;\s*currentPageInput\.value = paginaAlAbrir;/);
});

test('la página que se pregunta: un número que quepa en el libro', () => {
    assert.deepEqual(leerPagina(' 120 ', 300), { pagina: 120 });
    assert.deepEqual(leerPagina('300', 300), { pagina: 300 });
    assert.deepEqual(leerPagina('0', 300), { pagina: 0 });
    assert.deepEqual(leerPagina('999'), { pagina: 999 }, 'sin total no hay tope');
    assert.match(leerPagina('301', 300).error, /300/);
    for (const t of ['', '  ', 'doce', '-3', '12,5', '1e3']) assert.match(leerPagina(t, 300).error, /número/, t);
    assert.ok(leerPagina('100001').error, 'las reglas no pasan de 100.000');
});

test('¿las has leído hoy?: solo la primera página del libro y si pasa de 50', () => {
    assert.equal(dudaSiSonDeHoy(0, 51), true);
    assert.equal(dudaSiSonDeHoy(undefined, 200), true);
    assert.equal(dudaSiSonDeHoy(0, 50), false);
    assert.equal(dudaSiSonDeHoy(1, 200), false, 'ya tenía página');
});
