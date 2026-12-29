// ¿La portada de un libro es la dirección de la propia app?
//
// Guardar la ficha de un libro sin portada escribía ahí la dirección de la
// página (arreglado en script.js). Aparte del script que las cuenta para
// poder probarlo sin conectarse a nada.
import { HOSTS_PRODUCCION } from '../../analitica-nucleo.js';

const LOCALES = ['localhost', '127.0.0.1'];
const ES_IMAGEN = /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i;

/**
 * Principios de dirección que buscar en Firestore. El del proyecto cubre
 * web.app, firebaseapp.com y los canales de preview.
 * @param {string} projectId ID del proyecto de Firebase.
 * @return {string[]} Prefijos, ninguno contenido en otro.
 */
export function prefijosDeLaApp(projectId) {
  const deProyecto = [...new Set(['mi-rincon-de-lectura', projectId])];
  const todos = [
    ...HOSTS_PRODUCCION.map((h) => `https://${h}`),
    ...deProyecto.map((p) => `https://${p}`),
    ...LOCALES.flatMap((h) => [`http://${h}`, `https://${h}`]),
  ];
  return todos.filter((a, i) => !todos.some((b, j) => (a !== b ? a.startsWith(b) : j < i)));
}

/**
 * @param {string} portada Valor del campo cover.
 * @param {string} projectId ID del proyecto de Firebase.
 * @return {boolean} true si apunta a una página de la app y no a una imagen.
 */
export function esPaginaDeLaApp(portada, projectId) {
  let url;
  try { url = new URL(portada); } catch { return false; }
  const host = url.hostname;
  const deFirebase = ['mi-rincon-de-lectura', projectId].some((p) => (
    ['web.app', 'firebaseapp.com'].some((d) => host === `${p}.${d}` || (host.startsWith(`${p}--`) && host.endsWith(`.${d}`)))));
  const nuestro = HOSTS_PRODUCCION.includes(host) || LOCALES.includes(host) || deFirebase;
  return nuestro && !ES_IMAGEN.test(url.pathname);
}

/**
 * Cambia `cover`, y nada más, en cada libro. Con la condición de que siga
 * como cuando se leyó: lo que alguien edite entretanto no se pisa.
 * @param {{doc: object, cover: string}[]} cambios Snapshots y portada nueva.
 * @return {Promise<{hechos: number, saltados: number, fallidos: number}>}
 */
export async function escribirPortadas(cambios) {
  const n = { hechos: 0, saltados: 0, fallidos: 0 };
  for (const { doc, cover } of cambios) {
    try {
      await doc.ref.update({ cover }, { lastUpdateTime: doc.updateTime });
      n.hechos++;
    } catch (error) {
      // 9 FAILED_PRECONDITION (ha cambiado) y 5 NOT_FOUND (lo han borrado).
      if (error.code === 9 || error.code === 5) n.saltados++;
      else n.fallidos++;
    }
  }
  return n;
}
