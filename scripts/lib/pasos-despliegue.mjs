// En qué orden se publica cada parte, decidido aquí y no por la CLI.
//
// Las reglas van primero: si la web nueva guarda un campo que las reglas
// publicadas no conocen, a las usuarias les falla al guardar. `firebase
// deploy` a secas hoy publica en este mismo orden, pero por una lista interna
// que puede cambiar al actualizarla. Por eso se lanza una orden por parte.

/** Reglas e índices, luego el servidor, y la web al final. */
export const ORDEN = ['firestore', 'functions', 'hosting'];

// Lo que pueden tardar en aplicarse unas reglas ya publicadas.
export const MARGEN_REGLAS_MS = 60_000;

// Claves de firebase.json que no se despliegan.
const NO_SE_DESPLIEGAN = ['$schema', 'emulators'];

const lista = (texto) => texto.split(',').map((t) => t.trim()).filter(Boolean);
const parte = (objetivo) => objetivo.split(':')[0];
const llevaReglas = ({ objetivo }) => lista(objetivo).some((o) => o === 'firestore' || o === 'firestore:rules');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Parte un despliegue en pasos ordenados, uno por cada parte del proyecto.
 * @param {string[]} extra Argumentos de quien despliega (--only, --except...).
 * @param {object} config Contenido de firebase.json.
 * @return {{objetivo: string, args: string[]}[]} Un `firebase deploy` por paso.
 */
export function pasosDeDespliegue(extra, config) {
  const resto = [];
  const filtros = {};
  for (let i = 0; i < extra.length; i++) {
    const [, nombre, pegado] = /^--(only|except)(?:=(.*))?$/.exec(extra[i]) || [];
    if (!nombre) {
      resto.push(extra[i]);
      continue;
    }
    const valores = lista(pegado ?? extra[++i] ?? '');
    if (!valores.length) throw new Error(`--${nombre} necesita decir qué partes.`);
    if (filtros[nombre]) throw new Error(`--${nombre} está repetido.`);
    filtros[nombre] = valores;
  }
  if (filtros.only && filtros.except) throw new Error('Usa --only o --except, no los dos.');

  // Salen de firebase.json: si un día se añade otra parte (storage, por
  // ejemplo), se despliega también, justo antes de la web.
  const puesto = (p) => (ORDEN.includes(p) ? ORDEN.indexOf(p) : ORDEN.indexOf('hosting') - 0.5);
  const partes = Object.keys(config)
    .filter((c) => !NO_SE_DESPLIEGAN.includes(c))
    .sort((a, b) => puesto(a) - puesto(b));

  // Se comprueba todo antes de empezar: una errata no puede dejar el
  // despliegue a medias.
  const pedidos = filtros.only || filtros.except || [];
  const raro = pedidos.find((o) => !partes.includes(parte(o)));
  if (raro) throw new Error(`"${raro}" no está en firebase.json. Hay: ${partes.join(', ')}.`);
  // `--only a b`, con espacio en vez de coma: "b" se perdería sin avisar.
  const suelto = resto.find((a) => partes.includes(parte(a)));
  if (suelto) throw new Error(`"${suelto}" está suelto. Varias partes van con comas y sin espacios: --only a,b.`);
  const conDetalle = (filtros.except || []).find((o) => o.includes(':'));
  if (conDetalle) throw new Error(`--except solo admite partes enteras, no "${conDetalle}".`);

  const pasos = partes
    .filter((p) => !filtros.except?.includes(p))
    .map((p) => (filtros.only ? filtros.only.filter((o) => parte(o) === p).join(',') : p))
    .filter(Boolean)
    .map((objetivo) => ({ objetivo, args: ['--only', objetivo, ...resto] }));
  if (!pasos.length) throw new Error('No queda nada que desplegar.');
  return pasos;
}

/**
 * Ejecuta los pasos de uno en uno y se para en el primero que falle. Entre
 * las reglas y hosting deja pasar MARGEN_REGLAS_MS: lo que tarde functions
 * cuenta, y solo se espera lo que falte.
 * @param {{objetivo: string, args: string[]}[]} pasos
 * @param {(paso: object, i: number) => Promise<unknown>} publicar
 * @param {{esperar?: (ms: number) => Promise<unknown>, ahora?: () => number}} [reloj]
 */
export async function publicarPorPasos(pasos, publicar, { esperar = dormir, ahora = Date.now } = {}) {
  let reglasPublicadas = null;
  for (const [i, paso] of pasos.entries()) {
    if (parte(paso.objetivo) === 'hosting' && reglasPublicadas !== null) {
      const falta = reglasPublicadas + MARGEN_REGLAS_MS - ahora();
      if (falta > 0) await esperar(falta);
    }
    try {
      await publicar(paso, i);
      if (llevaReglas(paso)) reglasPublicadas = ahora();
    } catch (error) {
      const nombres = (l) => l.map((p) => p.objetivo).join(', ') || 'nada';
      throw new Error(
        `Ha fallado ${paso.objetivo}: ${error.message}\n` +
        `  Publicado antes del fallo: ${nombres(pasos.slice(0, i))}\n` +
        `  Sin empezar: ${nombres(pasos.slice(i + 1))}`,
        { cause: error },
      );
    }
  }
}
