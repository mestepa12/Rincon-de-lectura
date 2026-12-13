// Corte de gasto automático: decide qué hacer con cada notificación del
// presupuesto de Cloud Billing que llega por Pub/Sub.
//
// Este módulo no habla con la red ni con Firebase: evaluarCorte es una
// función pura y procesarNotificacion recibe la API de facturación y el
// logger inyectados, para poder probarlo todo con mensajes sintéticos
// (tests/presupuesto.test.mjs). La conexión con Pub/Sub está en index.js y
// las llamadas HTTP en facturacion-api.js. Runbook: docs/corte-gasto.md.

// Moneda de la cuenta de facturación "Pago de Firebase". Si el mensaje trae
// otra, algo está mal configurado: se avisa y no se corta.
const MONEDA_ESPERADA = "EUR";

// A partir de este porcentaje del presupuesto se deja un log ERROR de aviso.
const UMBRAL_AVISO = 0.9;

// Cloud Billing cuenta los meses en hora del Pacífico: costIntervalStart del
// mes de diciembre es "2026-12-01T08:00:00Z" (medianoche en Los Ángeles).
const ZONA_FACTURACION = "America/Los_Angeles";

const FORMATO_MES = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_FACTURACION,
  year: "numeric",
  month: "2-digit",
});

/**
 * Mes de facturación ("AAAA-MM") al que pertenece un instante.
 * @param {Date} fecha Instante.
 * @return {string|null} Mes en hora del Pacífico, o null si la fecha no vale.
 */
function mesDeFacturacion(fecha) {
  if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) return null;
  const partes = FORMATO_MES.formatToParts(fecha);
  const anio = partes.find((p) => p.type === "year").value;
  const mes = partes.find((p) => p.type === "month").value;
  return `${anio}-${mes}`;
}

/**
 * Número finito o null.
 * @param {*} v Valor de origen.
 * @return {number|null} El número, o null si no es un número finito.
 */
function numero(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Decide qué hacer con una notificación del presupuesto. Función pura: todo
 * lo que necesita llega por parámetro.
 *
 * Comprobaciones, en orden (todas deben cumplirse para cortar):
 *  1. budgetId y billingAccountId del mensaje = los configurados.
 *  2. costIntervalStart es del mes de facturación en curso (un mensaje
 *     atrasado del mes anterior no corta el mes nuevo).
 *  3. costAmount >= budgetAmount, recalculado aquí (no se usa
 *     alertThresholdExceeded), y la moneda es la esperada.
 *  4. budgetAmount >= presupuestoMinimo (un presupuesto editado a 1 € por
 *     error avisa, pero no corta).
 *  5. Modo: si no es exactamente "real", solo se simula.
 *  6. Idempotencia: si la facturación ya está desactivada, no se hace nada.
 *     facturacionActiva null = no se sabe; se sigue, porque cortar dos
 *     veces no hace daño.
 *
 * Acciones posibles:
 *  - "ignorar": el mensaje no es de este presupuesto, está mal formado o es
 *    de otro mes.
 *  - "nada": por debajo del umbral de aviso.
 *  - "aviso": entre el umbral de aviso y el 100 %, o por encima del 100 %
 *    pero con la configuración sospechosa (moneda, mínimo).
 *  - "ya-cortada": haría falta cortar, pero ya está cortado.
 *  - "simular": cortaría, pero el modo no es "real".
 *  - "cortar": desvincular la facturación del proyecto.
 *
 * @param {object} entrada Datos de la decisión.
 * @param {object} entrada.atributos Atributos del mensaje de Pub/Sub.
 * @param {object} entrada.datos JSON del mensaje (ya parseado).
 * @param {object} entrada.config Parámetros de la función.
 * @param {string} entrada.config.budgetId Id del presupuesto que corta.
 * @param {string} entrada.config.billingAccountId Cuenta de facturación.
 * @param {number} entrada.config.presupuestoMinimo Importe mínimo creíble.
 * @param {string} entrada.config.modo "real" o cualquier otra cosa.
 * @param {Date} entrada.ahora Momento de la evaluación.
 * @param {boolean|null} entrada.facturacionActiva Estado actual, o null.
 * @return {{accion: string, motivo: string, porcentaje: (number|null)}}
 *   Decisión, motivo legible y porcentaje gastado (0-100+) si se conoce.
 */
function evaluarCorte({atributos, datos, config, ahora, facturacionActiva}) {
  const resultado = (accion, motivo, porcentaje = null) =>
    ({accion, motivo, porcentaje});

  const budgetId = (config && config.budgetId) || "";
  const cuenta = (config && config.billingAccountId) || "";
  const minimo = numero(config && config.presupuestoMinimo);
  if (!budgetId || !cuenta || minimo === null || minimo <= 0) {
    return resultado("aviso",
        "Configuración incompleta (BUDGET_ID, BILLING_ACCOUNT_ID o " +
        "PRESUPUESTO_MINIMO): no se puede cortar");
  }

  // 1. ¿Es nuestro presupuesto?
  const attrs = atributos || {};
  if (attrs.budgetId !== budgetId || attrs.billingAccountId !== cuenta) {
    return resultado("ignorar",
        `Mensaje de otro presupuesto (budgetId=${attrs.budgetId}, ` +
        `billingAccountId=${attrs.billingAccountId})`);
  }

  const d = datos || {};
  const coste = numero(d.costAmount);
  const importe = numero(d.budgetAmount);
  if (coste === null || importe === null || importe <= 0) {
    return resultado("ignorar",
        "Mensaje sin costAmount o budgetAmount válidos");
  }
  const porcentaje = Math.round((coste / importe) * 1000) / 10;

  // 2. ¿Es del mes en curso?
  const mesMensaje = mesDeFacturacion(new Date(d.costIntervalStart));
  const mesActual = mesDeFacturacion(ahora);
  if (!mesMensaje || mesMensaje !== mesActual) {
    return resultado("ignorar",
        `Mensaje de otro mes (costIntervalStart=${d.costIntervalStart}, ` +
        `mes en curso ${mesActual})`, porcentaje);
  }

  // 3. ¿Se ha llegado al 100 %? (recalculado, con la moneda esperada)
  if (d.currencyCode !== MONEDA_ESPERADA) {
    return resultado("aviso",
        `Moneda inesperada (${d.currencyCode}, se esperaba ` +
        `${MONEDA_ESPERADA}): no se corta`, porcentaje);
  }
  if (coste < importe) {
    if (coste >= importe * UMBRAL_AVISO) {
      return resultado("aviso",
          `Gasto al ${porcentaje} % del presupuesto`, porcentaje);
    }
    return resultado("nada", `Gasto al ${porcentaje} % del presupuesto`,
        porcentaje);
  }

  // 4. ¿Es creíble el importe del presupuesto?
  if (importe < minimo) {
    return resultado("aviso",
        `Presupuesto superado, pero su importe (${importe}) está por ` +
        `debajo de PRESUPUESTO_MINIMO (${minimo}): ¿editado por error? ` +
        "No se corta", porcentaje);
  }

  // 6. ¿Ya está cortado? (antes que el modo: la simulación solo avisa de
  //    lo que de verdad se haría)
  if (facturacionActiva === false) {
    return resultado("ya-cortada",
        "Presupuesto superado y la facturación ya está desactivada",
        porcentaje);
  }

  // 5. Modo.
  if (config.modo !== "real") {
    return resultado("simular",
        `HABRÍA CORTADO: gasto al ${porcentaje} % del presupuesto ` +
        `(CORTE_MODO=${config.modo})`, porcentaje);
  }
  return resultado("cortar",
      `Gasto al ${porcentaje} % del presupuesto: se desactiva la ` +
      "facturación", porcentaje);
}

/**
 * Saca atributos y JSON de un mensaje de Pub/Sub.
 * @param {object} mensaje event.data.message (attributes y data en base64).
 * @return {{atributos: object, datos: object}|null} null si el JSON no vale.
 */
function decodificarMensaje(mensaje) {
  if (!mensaje) return null;
  try {
    const texto = Buffer.from(mensaje.data || "", "base64").toString("utf8");
    const datos = JSON.parse(texto);
    if (!datos || typeof datos !== "object") return null;
    return {atributos: mensaje.attributes || {}, datos};
  } catch (e) {
    return null;
  }
}

/**
 * Procesa una notificación: decide y, si toca, consulta y corta.
 *
 * No relanza errores: la función se despliega sin reintentos, y el
 * presupuesto vuelve a publicar varias veces al día, que hace de reintento.
 *
 * @param {object} mensaje event.data.message.
 * @param {object} deps Dependencias inyectadas.
 * @param {object} deps.config Igual que en evaluarCorte.
 * @param {object} deps.api facturacionActiva(), desvincular(), puedeCortar().
 * @param {object} deps.log logger de firebase-functions (info/warn/error).
 * @param {Date} deps.ahora Momento de la evaluación.
 * @return {Promise<object>} La decisión final de evaluarCorte (o
 *   {accion: "ignorar"} si el mensaje no se pudo leer), para las pruebas.
 */
async function procesarNotificacion(mensaje, {config, api, log, ahora}) {
  const decodificado = decodificarMensaje(mensaje);
  if (!decodificado) {
    log.warn("Presupuesto: mensaje ilegible, se ignora");
    return {accion: "ignorar", motivo: "Mensaje ilegible", porcentaje: null};
  }
  const base = {...decodificado, config, ahora};

  // Primera pasada sin consultar la facturación: casi todos los mensajes
  // acaban aquí y no hace falta ninguna llamada a la API.
  let decision = evaluarCorte({...base, facturacionActiva: null});

  if (decision.accion === "simular" || decision.accion === "cortar") {
    let facturacionActiva = null;
    try {
      facturacionActiva = await api.facturacionActiva();
    } catch (e) {
      log.error("Presupuesto: no se pudo leer el estado de la facturación; " +
          "se sigue como si estuviera activa", {error: e.message});
    }
    decision = evaluarCorte({...base, facturacionActiva});
  }

  const contexto = {
    accion: decision.accion,
    porcentaje: decision.porcentaje,
    costAmount: decodificado.datos.costAmount,
    budgetAmount: decodificado.datos.budgetAmount,
    currencyCode: decodificado.datos.currencyCode,
    costIntervalStart: decodificado.datos.costIntervalStart,
    alertThresholdExceeded: decodificado.datos.alertThresholdExceeded,
    budgetId: decodificado.atributos.budgetId,
  };

  switch (decision.accion) {
    case "nada":
    case "ignorar":
      log.info(`Presupuesto: ${decision.motivo}`, contexto);
      return decision;
    case "ya-cortada":
      log.warn(`Presupuesto: ${decision.motivo}`, contexto);
      return decision;
    case "aviso":
      log.error(`Presupuesto: ${decision.motivo}`, contexto);
      return decision;
    case "simular": {
      let permitido = null;
      try {
        permitido = await api.puedeCortar();
      } catch (e) {
        log.error("Presupuesto: no se pudo comprobar el permiso de corte",
            {error: e.message});
      }
      log.error(`Presupuesto: ${decision.motivo}`,
          {...contexto, permisoDeCorte: permitido});
      return {...decision, permisoDeCorte: permitido};
    }
    case "cortar":
      try {
        await api.desvincular();
        log.error(`Presupuesto: CORTE HECHO. ${decision.motivo}`, contexto);
        return {...decision, cortada: true};
      } catch (e) {
        log.error("Presupuesto: EL CORTE HA FALLADO",
            {...contexto, error: e.message});
        return {...decision, cortada: false};
      }
    default:
      log.error(`Presupuesto: acción desconocida ${decision.accion}`, contexto);
      return decision;
  }
}

module.exports = {
  evaluarCorte,
  procesarNotificacion,
  decodificarMensaje,
  mesDeFacturacion,
  MONEDA_ESPERADA,
  UMBRAL_AVISO,
};
