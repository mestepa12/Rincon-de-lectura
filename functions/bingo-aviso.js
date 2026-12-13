// Aviso de bingo pendiente: la parte que no necesita Firestore ni FCM, para
// probarla sin emuladores (tests/bingo-aviso.test.mjs).
//
// avisarBingoPendiente (functions/index.js) corre los días 20, 25 y 28 a
// las 10:00 de Madrid y mira si existe bingos/{mes siguiente}. El "mes
// siguiente" se cuenta con el calendario de Madrid, no con el de UTC: el
// cartón se abre el día 1 a las 00:00 de España (bingo-carton.js).

const ZONA = "Europe/Madrid";

const NOMBRES_MES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
  "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/**
 * Año y mes (1-12) de un instante en el calendario de Madrid.
 * @param {Date} fecha Instante.
 * @return {{anio: number, mes: number}}
 */
function anioMesEnMadrid(fecha) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA, year: "numeric", month: "2-digit",
  }).formatToParts(fecha);
  const valor = (tipo) => Number(partes.find((p) => p.type === tipo).value);
  return {anio: valor("year"), mes: valor("month")};
}

/**
 * Id del cartón del mes siguiente al de `fecha` en Madrid ("AAAA-MM"), el
 * mismo formato que bingos/{AAAA-MM}.
 * @param {Date} fecha Instante de referencia.
 * @return {string}
 */
function mesSiguiente(fecha) {
  if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) {
    throw new TypeError("mesSiguiente necesita una fecha válida");
  }
  const {anio, mes} = anioMesEnMadrid(fecha);
  const siguienteAnio = mes === 12 ? anio + 1 : anio;
  const siguienteMes = mes === 12 ? 1 : mes + 1;
  return `${siguienteAnio}-${String(siguienteMes).padStart(2, "0")}`;
}

/**
 * Texto del push que avisa de que falta el cartón.
 * @param {string} idMes "AAAA-MM".
 * @return {{titulo: string, cuerpo: string}}
 */
function textoAviso(idMes) {
  const [anio, mes] = idMes.split("-").map(Number);
  const nombre = NOMBRES_MES[mes - 1];
  return {
    titulo: `Falta el bingo de ${nombre}`,
    cuerpo: `Aún no hay cartón para ${nombre} de ${anio}. Se abre el día 1: ` +
      "prepáralo y publícalo con npm run bingo:publicar.",
  };
}

module.exports = {mesSiguiente, textoAviso, ZONA};
