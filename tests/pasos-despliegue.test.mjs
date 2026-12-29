import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pasosDeDespliegue, publicarPorPasos } from '../scripts/lib/pasos-despliegue.mjs';

const REAL = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
const objetivos = (extra, config = REAL) => pasosDeDespliegue(extra, config).map((p) => p.objetivo);

test('a secas: reglas, functions y hosting, cada uno en su orden', () => {
  assert.deepEqual(pasosDeDespliegue([], REAL), [
    { objetivo: 'firestore', args: ['--only', 'firestore'] },
    { objetivo: 'functions', args: ['--only', 'functions'] },
    { objetivo: 'hosting', args: ['--only', 'hosting'] },
  ]);
});

test('el orden no depende de cómo se escriba', () => {
  assert.deepEqual(objetivos(['--only', 'hosting,firestore:rules']), ['firestore:rules', 'hosting']);
  assert.deepEqual(objetivos(['--only=hosting, functions:a,firestore,functions:b']),
    ['firestore', 'functions:a,functions:b', 'hosting']);
  assert.deepEqual(objetivos(['--except', 'functions']), ['firestore', 'hosting']);
  assert.deepEqual(objetivos(['--only', 'hosting']), ['hosting']);
});

test('una parte nueva de firebase.json no se queda fuera ni adelanta a las reglas', () => {
  assert.deepEqual(objetivos([], { hosting: {}, storage: {}, emulators: {}, functions: [], firestore: {} }),
    ['firestore', 'functions', 'storage', 'hosting']);
});

test('las demás opciones llegan a todos los pasos', () => {
  for (const { args } of pasosDeDespliegue(['--force'], REAL)) assert.equal(args.at(-1), '--force');
});

test('lo que no se entiende se rechaza antes de empezar', () => {
  for (const extra of [['--only'], ['--only', ''], ['--only', 'firestore,hostin'], ['--except', 'hostin'],
    ['--only', 'firestore', 'hosting'], ['--only', 'firestore hosting'], ['--only', 'hosting', '--except', 'functions'],
    ['--only', 'hosting', '--only', 'functions'], ['--except', 'firestore:rules'],
    ['--except', 'firestore,functions,hosting']]) {
    assert.throws(() => pasosDeDespliegue(extra, REAL), Error, extra.join(' '));
  }
});

// Publica con un reloj de mentira; cada paso tarda lo que diga `tarda`.
async function cronica(extra, tarda = {}) {
  let t = 0;
  const hechos = [];
  await publicarPorPasos(pasosDeDespliegue(extra, REAL), async (p) => {
    t += tarda[p.objetivo] ?? 0;
    hechos.push(p.objetivo);
  }, { ahora: () => t, esperar: async (ms) => { t += ms; hechos.push(ms); } });
  return hechos;
}

test('con reglas, hosting sale 60 segundos después, no antes', async () => {
  assert.deepEqual(await cronica([]), ['firestore', 'functions', 60_000, 'hosting']);
  assert.deepEqual(await cronica(['--only', 'hosting,firestore:rules']), ['firestore:rules', 60_000, 'hosting']);
  // Cuenta desde que acaban las reglas, y lo que tarde functions descuenta.
  assert.deepEqual(await cronica([], { firestore: 90_000, functions: 20_000 }),
    ['firestore', 'functions', 40_000, 'hosting']);
  assert.deepEqual(await cronica([], { functions: 70_000 }), ['firestore', 'functions', 'hosting']);
});

test('sin reglas o sin hosting no se espera', async () => {
  assert.deepEqual(await cronica(['--only', 'functions,hosting']), ['functions', 'hosting']);
  assert.deepEqual(await cronica(['--only', 'firestore:indexes,hosting']), ['firestore:indexes', 'hosting']);
  assert.deepEqual(await cronica(['--only', 'firestore,functions']), ['firestore', 'functions']);
});

test('si fallan las reglas no se publica nada más', async () => {
  const hechos = [];
  await assert.rejects(publicarPorPasos(pasosDeDespliegue([], REAL), async (p) => {
    hechos.push(p.objetivo);
    throw new Error('código 1');
  }), /Ha fallado firestore: código 1\n.*antes del fallo: nada\n.*Sin empezar: functions, hosting/);
  assert.deepEqual(hechos, ['firestore']);
});

test('cada paso espera a que acabe el anterior, y el fallo dice qué quedó publicado', async () => {
  const hechos = [];
  await assert.rejects(publicarPorPasos(pasosDeDespliegue([], REAL), async (p) => {
    hechos.push(`empieza ${p.objetivo}`);
    await new Promise((r) => setTimeout(r, 5));
    if (p.objetivo === 'functions') throw new Error('x');
    hechos.push(`acaba ${p.objetivo}`);
  }), /antes del fallo: firestore\n.*Sin empezar: hosting/);
  assert.deepEqual(hechos, ['empieza firestore', 'acaba firestore', 'empieza functions']);
});
