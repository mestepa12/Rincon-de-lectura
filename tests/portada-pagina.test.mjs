// Qué portadas son la dirección de la propia app (y no una imagen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { prefijosDeLaApp, esPaginaDeLaApp } from '../scripts/lib/portada-pagina.mjs';

const P = 'mi-rincon-de-lectura';
const MALAS = [
    'https://rinconlectura.es/biblioteca', 'https://rinconlectura.es/', 'https://www.rinconlectura.es/biblioteca?x=1#y',
    'https://mi-rincon-de-lectura.web.app/biblioteca', 'https://mi-rincon-de-lectura.firebaseapp.com/biblioteca.html',
    'https://mi-rincon-de-lectura--prueba-abc123.web.app/biblioteca', 'http://localhost:5173/biblioteca.html',
];
const BUENAS = [
    '', null, undefined, 'no es una url', 'https://books.google.com/books/content?id=1',
    'https://rinconlectura.es/mascota_racha.webp', 'https://rinconlectura.es.malo.com/biblioteca',
    'https://mi-rincon-de-lectura-dos.web.app/biblioteca', 'data:image/gif;base64,R0lGODlhAQABAAD',
];

test('reconoce la página en todos los sitios donde vive la app', () => {
    for (const u of MALAS) assert.equal(esPaginaDeLaApp(u, P), true, u);
    assert.equal(esPaginaDeLaApp('https://otro-dev.web.app/biblioteca', 'otro-dev'), true);
});

test('no cuenta imágenes, sitios ajenos ni valores vacíos', () => {
    for (const u of BUENAS) assert.equal(esPaginaDeLaApp(u, P), false, String(u));
});

test('los prefijos encuentran todas y ninguna dos veces', () => {
    for (const id of [P, 'otro-dev']) {
        const prefijos = prefijosDeLaApp(id);
        for (const u of MALAS) assert.equal(prefijos.filter((p) => u.startsWith(p)).length, 1, u);
    }
});
