import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correoConfirmado, enlaceDeVuelta, enviarConfirmacion } from '../correo-confirmado.js';

/** Usuaria falsa: `real` es lo que sabe el servidor; `ficha` y `token`, lo de aquí. */
const usuaria = ({ ficha, token, real }) => {
    const hizo = [];
    const u = {
        emailVerified: ficha,
        reload: async () => { hizo.push('reload'); u.emailVerified = real; },
        getIdTokenResult: async () => ({ claims: { email_verified: token } }),
        getIdToken: async (forzar) => { hizo.push(`token ${forzar}`); },
    };
    return { u, hizo };
};

test('sin confirmar: pregunta al servidor y sigue sin estarlo', async () => {
    const { u, hizo } = usuaria({ ficha: false, token: false, real: false });
    assert.equal(await correoConfirmado(u), false);
    assert.deepEqual(hizo, ['reload']);
});

test('recién confirmado: renueva el token, que es lo que miran las reglas', async () => {
    const { u, hizo } = usuaria({ ficha: false, token: false, real: true });
    assert.equal(await correoConfirmado(u), true);
    assert.deepEqual(hizo, ['reload', 'token true']);
});

test('confirmado en otro sitio: la ficha ya lo sabe y el token no', async () => {
    const { u, hizo } = usuaria({ ficha: true, token: false, real: true });
    assert.equal(await correoConfirmado(u), true);
    assert.deepEqual(hizo, ['token true']);
});

test('todo al día: ni una petición', async () => {
    const { u, hizo } = usuaria({ ficha: true, token: true, real: true });
    assert.equal(await correoConfirmado(u), true);
    assert.deepEqual(hizo, []);
});

test('el correo lleva el enlace de vuelta', async () => {
    const con = [];
    await enviarConfirmacion(async (a) => { con.push(a); }, 'https://ejemplo.es');
    assert.deepEqual(con, [enlaceDeVuelta('https://ejemplo.es')]);
    assert.equal(con[0].url, 'https://ejemplo.es/login.html?correo=confirmado');
});

test('dominio sin autorizar: se envía sin él; otros fallos salen', async () => {
    const con = [];
    const enviar = (code) => async (a) => { con.push(a); if (a) throw Object.assign(new Error(code), { code }); };
    await enviarConfirmacion(enviar('auth/unauthorized-continue-uri'), 'https://x.es');
    assert.equal(con.length, 2);
    assert.equal(con[1], undefined);
    await assert.rejects(enviarConfirmacion(enviar('auth/too-many-requests'), 'https://x.es'), /too-many/);
    assert.equal(con.length, 3);
});
