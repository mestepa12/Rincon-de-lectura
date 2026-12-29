// Envío por lotes de la importación de Goodreads: qué entra, qué no y qué
// queda esperando conexión.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    TAMANOS_LOTE, ESPERA_SIN_NOTICIAS_MS, tamanoLote, enviarPorLotes, avisoFallidos, avisoPendientes, avisoCompleta,
} from '../importacion-lotes.js';

const lista = (n) => Array.from({ length: n }, (_, i) => i);
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

test('los lotes caben en Firestore (500) y acaban de uno en uno', () => {
    assert.ok(TAMANOS_LOTE.every((n) => n >= 1 && n <= 500));
    assert.deepEqual([0, 1, 2, 3, 9].map(tamanoLote), [400, 25, 1, 1, 1]);
});

test('la espera deja margen a lo medido en WebKit (45 s)', () => {
    assert.equal(ESPERA_SIN_NOTICIAS_MS, 60000);
});

test('todo bien: cada libro se envía una vez', async () => {
    const enviados = [];
    const r = await enviarPorLotes(lista(850), { tamano: 400, enviar: async (l) => { enviados.push(l); } });
    assert.deepEqual(enviados.map((l) => l.length), [400, 400, 50]);
    assert.deepEqual(r.hechos, lista(850));
    assert.deepEqual([r.fallidos, r.pendientes, r.errores], [[], [], []]);
});

test('un lote que falla no corta los demás', async () => {
    const error = new Error('permission-denied');
    const r = await enviarPorLotes(lista(10), { tamano: 4, enviar: async (l) => { if (l.includes(0)) throw error; } });
    assert.deepEqual(r.fallidos, [0, 1, 2, 3]);
    assert.deepEqual(r.hechos, [4, 5, 6, 7, 8, 9]);
    assert.deepEqual(r.errores, [error]);
});

test('un error al preparar el lote también cuenta como fallo', async () => {
    const r = await enviarPorLotes([1], { tamano: 1, enviar: () => { throw new Error('x'); } });
    assert.deepEqual(r.fallidos, [1]);
});

test('reintentando solo los fallidos acaba fuera solo el malo', async () => {
    const enviar = async (l) => { if (l.includes(7)) throw new Error('no'); };
    let quedan = lista(450);
    const dentro = [];
    for (const [intento, fallan] of [[0, 400], [1, 25], [2, 1]]) {
        const r = await enviarPorLotes(quedan, { tamano: tamanoLote(intento), enviar });
        dentro.push(...r.hechos);
        quedan = r.fallidos;
        assert.equal(quedan.length, fallan);
    }
    assert.deepEqual(quedan, [7]);
    assert.equal(new Set(dentro).size, 449);
    assert.equal(dentro.length, 449);
});

test('sin noticias quedan pendientes, no fallidos, y luego se sabe cómo acaban', async () => {
    let soltar;
    const r = await enviarPorLotes(lista(6), { tamano: 2, espera: 30, enviar: (l) => {
        if (l[0] === 0) return Promise.resolve();
        if (l[0] === 2) return Promise.reject(new Error('no'));
        return new Promise((s) => { soltar = s; });
    } });
    assert.deepEqual([r.hechos, r.fallidos, r.pendientes], [[0, 1], [2, 3], [4, 5]]);
    soltar();
    const final = await r.alTerminar;
    assert.deepEqual([final.hechos, final.fallidos, final.pendientes], [[0, 1, 4, 5], [2, 3], []]);
    assert.deepEqual(r.pendientes, [4, 5], 'el primer recuento no cambia por debajo');
});

test('mientras lleguen confirmaciones se sigue esperando', async () => {
    const r = await enviarPorLotes(lista(4), { tamano: 1, espera: 150, enviar: ([i]) => pausa(80 * (i + 1)) });
    assert.equal(r.pendientes.length, 0);
});

test('el aviso dice cuántos entraron, cuántos no y cuántos se reintentan', () => {
    const a = avisoFallidos({ dentro: 50, fuera: lista(400).map(String) });
    assert.match(a.message, /Han entrado: 50\nNo han entrado: 400\n/);
    assert.equal(a.confirmText, 'Reintentar los 400');
    assert.doesNotMatch(a.message, /·/);
});

test('con pocos, dice cuáles; uno solo va en singular', () => {
    const cinco = avisoFallidos({ dentro: 1, fuera: ['A', 'B', 'C', 'D', 'E'] });
    assert.match(cinco.message, /No han entrado: 5\n\n· A\n· B\n· C\n· D\n· E\n/);
    const uno = avisoFallidos({ dentro: 0, fuera: ['L'.repeat(300)] });
    assert.equal(uno.title, 'No ha entrado ningún libro');
    assert.equal(uno.confirmText, 'Reintentar ese libro');
    assert.ok(uno.message.includes(`· ${'L'.repeat(79)}…\n`));
});

test('los avisos de espera y de final llevan sus cifras', () => {
    const espera = avisoPendientes({ dentro: 400, pendientes: 50, fallidos: 0 });
    assert.match(espera.message, /Han entrado: 400\nGuardándose todavía: 50\n\n/);
    assert.equal(espera.cancelText, null);
    assert.match(espera.message, /No cierres esta página/);
    assert.doesNotMatch(espera.title + espera.message, /conexión|error|fall/i);
    assert.match(avisoPendientes({ dentro: 0, pendientes: 1, fallidos: 3 }).message, /No han entrado: 3/);
    assert.match(avisoCompleta({ total: 1, sinIsbn: 0 }), /\n1 libro importado desde/);
    assert.match(avisoCompleta({ total: 450, sinIsbn: 2 }), /\n450 libros importados desde Goodreads.*2 sin ISBN/s);
});
