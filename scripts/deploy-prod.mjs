#!/usr/bin/env node
// Despliegue a PRODUCCIÓN con confirmación escrita obligatoria.
//
//   npm run deploy                 -> reglas, functions y hosting, en ese orden
//   npm run deploy -- --only hosting
//
// Se publica por pasos, siempre con las reglas primero, y se para en el
// primero que falle. La confirmación es una sola para todos.
//
// El código de confirmación es aleatorio en cada ejecución: no se puede
// teclear de memoria ni recuperar con la flecha arriba de la terminal.
import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { ejecutar, ramaActual, color } from './lib/proc.mjs';
import { PROD as PROYECTO_PROD, AUTORIZACION } from './lib/proyectos.mjs';
import { pasosDeDespliegue, publicarPorPasos } from './lib/pasos-despliegue.mjs';

// El destino va SIEMPRE en --project, resuelto desde el alias "prod" de
// .firebaserc. Da igual a qué apunte `firebase use` en ese momento.
const RAMA_ESPERADA = 'main';

/** @return {string} Resumen del estado del árbol de trabajo. */
function estadoGit() {
  try {
    const sucio = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim();
    if (!sucio) return color.verde('limpio');
    const n = sucio.split('\n').length;
    return color.amarillo(`${n} fichero(s) sin commitear`);
  } catch {
    return 'desconocido';
  }
}

// Sin terminal interactiva no hay confirmación posible: se aborta en vez de
// dar por buena una respuesta vacía. Evita `echo si | npm run deploy`.
if (!process.stdin.isTTY) {
  console.error(color.rojo(
    '\n✗ Este script exige confirmación interactiva y no hay terminal.\n' +
    '  No se puede automatizar el despliegue a producción a propósito.\n',
  ));
  process.exit(1);
}

const rama = ramaActual();
let pasos;
try {
  pasos = pasosDeDespliegue(process.argv.slice(2), JSON.parse(readFileSync('firebase.json', 'utf8')));
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n  No se ha tocado producción.\n`));
  process.exit(1);
}
// Se enseñan los pasos y las opciones que lleven todos (--force, por ejemplo).
const opciones = pasos[0].args.slice(2).join(' ');
const objetivos = pasos.map((p, i) => `${i + 1}. ${p.objetivo}`).join('  ') + (opciones && `  (${opciones})`);
const codigo = randomBytes(3).toString('hex');

console.log(`
${color.rojo('╔══════════════════════════════════════════════════════════════╗')}
${color.rojo('║')}            ${color.negrita('DESPLIEGUE A PRODUCCIÓN')}                           ${color.rojo('║')}
${color.rojo('╚══════════════════════════════════════════════════════════════╝')}

  Proyecto ....... ${color.negrita(PROYECTO_PROD)}
  Sitio .......... https://rinconlectura.es
  Se despliega ... ${color.negrita(objetivos)}
  Rama ........... ${rama === RAMA_ESPERADA ? color.verde(rama) : color.amarillo(`${rama} (se esperaba ${RAMA_ESPERADA})`)}
  Git ............ ${estadoGit()}
  ${color.amarillo('Esto lo ven las usuarias reales en cuanto termine.')}
  ${color.amarillo('Si solo quieres revisarlo tú:  npm run deploy:preview')}
`);

const rl = createInterface({ input: process.stdin, output: process.stdout });
const respuesta = await rl.question(
  `  Para continuar, escribe ${color.negrita(`desplegar ${codigo}`)}\n  > `,
);
rl.close();

if (respuesta.trim() !== `desplegar ${codigo}`) {
  console.log(color.verde('\n✓ Cancelado. No se ha tocado producción.\n'));
  process.exit(1);
}

try {
  await ejecutar('npm', ['run', 'build']);
  // La autorización solo se pone DESPUÉS de que el código se haya tecleado
  // bien: es lo que deja pasar al guardia de predeploy.
  const env = { ...process.env, [AUTORIZACION]: '1' };
  await publicarPorPasos(pasos, (paso, i) => {
    console.log(color.negrita(`\n▶ Paso ${i + 1} de ${pasos.length}: ${paso.objetivo}\n`));
    return ejecutar('firebase', ['deploy', '--project', PROYECTO_PROD, ...paso.args], { env });
  }, {
    esperar: (ms) => {
      console.log(color.amarillo(
        `\nEsperando ${Math.ceil(ms / 1000)} s a que se apliquen las reglas antes de publicar la web.\n` +
        'Si cortas ahora, las reglas quedan publicadas y la web no.',
      ));
      return new Promise((r) => setTimeout(r, ms));
    },
  });
  console.log(color.verde('\n✓ Desplegado a producción.\n'));
} catch (error) {
  console.error(color.rojo(`\n✗ ${error.message}\n`));
  process.exit(1);
}
