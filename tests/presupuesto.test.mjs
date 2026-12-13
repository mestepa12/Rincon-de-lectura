// Corte de gasto automático (functions/presupuesto.js y
// functions/facturacion-api.js) con mensajes sintéticos: ninguna prueba
// llega a la red ni a Google Cloud. Ver docs/corte-gasto.md.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { evaluarCorte, procesarNotificacion, mesDeFacturacion } =
  require('../functions/presupuesto.js');
const { crearApiFacturacion, PERMISO_CORTE } =
  require('../functions/facturacion-api.js');

const CONFIG = {
  budgetId: 'presu-corte',
  billingAccountId: 'AAAAAA-BBBBBB-CCCCCC',
  presupuestoMinimo: 5,
  modo: 'real',
};
const ATRIBUTOS = {
  budgetId: CONFIG.budgetId,
  billingAccountId: CONFIG.billingAccountId,
  schemaVersion: '1.0',
};
// 13 de diciembre de 2026, mediodía UTC. Diciembre empieza a las 08:00 UTC
// del día 1 (medianoche en hora del Pacífico, PST).
const AHORA = new Date('2026-12-13T12:00:00Z');
const INICIO_DICIEMBRE = '2026-12-01T08:00:00Z';
// Noviembre de 2026 empieza en horario de verano (PDT): 07:00 UTC.
const INICIO_NOVIEMBRE = '2026-11-01T07:00:00Z';

/** Datos de un mensaje del presupuesto de 10 € con el coste dado. */
function datos(costAmount, extra = {}) {
  return {
    budgetDisplayName: 'Corte de gasto',
    costAmount,
    costIntervalStart: INICIO_DICIEMBRE,
    budgetAmount: 10,
    budgetAmountType: 'SPECIFIED_AMOUNT',
    currencyCode: 'EUR',
    ...extra,
  };
}

function evaluar({ d = datos(10), atributos = ATRIBUTOS, config = CONFIG,
  ahora = AHORA, facturacionActiva = true } = {}) {
  return evaluarCorte({ atributos, datos: d, config, ahora, facturacionActiva });
}

/** Mensaje de Pub/Sub tal como llega en event.data.message. */
function mensaje(d, atributos = ATRIBUTOS) {
  return {
    attributes: atributos,
    data: Buffer.from(JSON.stringify(d)).toString('base64'),
  };
}

/** API de facturación falsa que cuenta las llamadas. */
function apiFalsa({ activa = true, permitido = true, fallos = {} } = {}) {
  const llamadas = { facturacionActiva: 0, desvincular: 0, puedeCortar: 0 };
  const api = {
    async facturacionActiva() {
      llamadas.facturacionActiva++;
      if (fallos.facturacionActiva) throw new Error('HTTP 403');
      return activa;
    },
    async desvincular() {
      llamadas.desvincular++;
      if (fallos.desvincular) throw new Error('HTTP 403');
    },
    async puedeCortar() {
      llamadas.puedeCortar++;
      return permitido;
    },
  };
  return { api, llamadas };
}

function logFalso() {
  const lineas = { info: [], warn: [], error: [] };
  return {
    lineas,
    info: (m, c) => lineas.info.push([m, c]),
    warn: (m, c) => lineas.warn.push([m, c]),
    error: (m, c) => lineas.error.push([m, c]),
  };
}

async function procesar(m, { config = CONFIG, api, ahora = AHORA } = {}) {
  const log = logFalso();
  const r = await procesarNotificacion(m, { config, api, log, ahora });
  return { r, log };
}

describe('mesDeFacturacion (hora del Pacífico)', () => {
  test('el inicio de mes que manda Billing cae en ese mes', () => {
    assert.equal(mesDeFacturacion(new Date(INICIO_DICIEMBRE)), '2026-12');
    assert.equal(mesDeFacturacion(new Date(INICIO_NOVIEMBRE)), '2026-11');
  });
  test('el 1 de diciembre a las 07:30 UTC aún es noviembre en Billing', () => {
    assert.equal(mesDeFacturacion(new Date('2026-12-01T07:30:00Z')), '2026-11');
  });
  test('fecha inválida → null', () => {
    assert.equal(mesDeFacturacion(new Date('no es fecha')), null);
  });
});

describe('evaluarCorte: las seis comprobaciones', () => {
  test('bajo umbral → nada', () => {
    const r = evaluar({ d: datos(2) });
    assert.equal(r.accion, 'nada');
    assert.equal(r.porcentaje, 20);
  });

  test('entre el 90 % y el 100 % → aviso, sin cortar', () => {
    assert.equal(evaluar({ d: datos(9.2) }).accion, 'aviso');
  });

  test('100 % del mes actual en modo real → cortar', () => {
    const r = evaluar({ d: datos(10) });
    assert.equal(r.accion, 'cortar');
    assert.equal(r.porcentaje, 100);
  });

  test('por encima del 100 % → cortar', () => {
    assert.equal(evaluar({ d: datos(37.5) }).accion, 'cortar');
  });

  test('100 % del mes anterior, recibido en el mes nuevo → ignorar', () => {
    const r = evaluar({
      d: datos(25, { costIntervalStart: INICIO_NOVIEMBRE }),
      ahora: new Date('2026-12-01T09:00:00Z'),
    });
    assert.equal(r.accion, 'ignorar');
    assert.match(r.motivo, /otro mes/);
  });

  test('100 % de noviembre recibido aún en noviembre (hora del Pacífico) → cortar', () => {
    const r = evaluar({
      d: datos(25, { costIntervalStart: INICIO_NOVIEMBRE }),
      ahora: new Date('2026-12-01T07:30:00Z'),
    });
    assert.equal(r.accion, 'cortar');
  });

  test('otro budgetId → ignorar', () => {
    const r = evaluar({ atributos: { ...ATRIBUTOS, budgetId: 'presu-prueba' } });
    assert.equal(r.accion, 'ignorar');
  });

  test('otra cuenta de facturación → ignorar', () => {
    const r = evaluar({
      atributos: { ...ATRIBUTOS, billingAccountId: 'ZZZZZZ-ZZZZZZ-ZZZZZZ' },
    });
    assert.equal(r.accion, 'ignorar');
  });

  test('presupuesto editado a 1 € y superado → aviso, sin cortar', () => {
    const r = evaluar({ d: datos(3, { budgetAmount: 1 }) });
    assert.equal(r.accion, 'aviso');
    assert.match(r.motivo, /PRESUPUESTO_MINIMO/);
  });

  test('facturación ya desactivada → ya-cortada', () => {
    assert.equal(evaluar({ facturacionActiva: false }).accion, 'ya-cortada');
  });

  test('ya desactivada también en simulación → ya-cortada', () => {
    const r = evaluar({ facturacionActiva: false, config: { ...CONFIG, modo: 'simular' } });
    assert.equal(r.accion, 'ya-cortada');
  });

  test('estado de la facturación desconocido → sigue y corta', () => {
    assert.equal(evaluar({ facturacionActiva: null }).accion, 'cortar');
  });

  test('modo simular → simular', () => {
    const r = evaluar({ config: { ...CONFIG, modo: 'simular' } });
    assert.equal(r.accion, 'simular');
    assert.match(r.motivo, /HABRÍA CORTADO/);
  });

  test('solo "real" exacto corta: "REAL", "" o "real " simulan', () => {
    for (const modo of ['REAL', '', 'real ', undefined]) {
      assert.equal(evaluar({ config: { ...CONFIG, modo } }).accion, 'simular', `modo=${modo}`);
    }
  });

  test('no se fía de alertThresholdExceeded: 1.0 con coste bajo → nada', () => {
    assert.equal(evaluar({ d: datos(1, { alertThresholdExceeded: 1.0 }) }).accion, 'nada');
  });

  test('otra moneda → aviso, sin cortar', () => {
    assert.equal(evaluar({ d: datos(50, { currencyCode: 'USD' }) }).accion, 'aviso');
  });

  test('configuración por defecto (vacía) → aviso, nunca corta', () => {
    const r = evaluar({
      config: { budgetId: '', billingAccountId: '', presupuestoMinimo: 0, modo: 'real' },
    });
    assert.equal(r.accion, 'aviso');
    assert.match(r.motivo, /Configuración incompleta/);
  });

  test('sin costAmount numérico → ignorar', () => {
    assert.equal(evaluar({ d: datos('10') }).accion, 'ignorar');
    assert.equal(evaluar({ d: datos(undefined) }).accion, 'ignorar');
  });

  test('costIntervalStart ausente → ignorar', () => {
    assert.equal(evaluar({ d: datos(10, { costIntervalStart: undefined }) }).accion, 'ignorar');
  });
});

describe('procesarNotificacion', () => {
  test('bajo umbral: ninguna llamada a la API', async () => {
    const { api, llamadas } = apiFalsa();
    const { r } = await procesar(mensaje(datos(2)), { api });
    assert.equal(r.accion, 'nada');
    assert.deepEqual(llamadas, { facturacionActiva: 0, desvincular: 0, puedeCortar: 0 });
  });

  test('100 % del mes actual en modo real: consulta y desvincula una vez', async () => {
    const { api, llamadas } = apiFalsa();
    const { r, log } = await procesar(mensaje(datos(10)), { api });
    assert.equal(r.accion, 'cortar');
    assert.equal(r.cortada, true);
    assert.equal(llamadas.facturacionActiva, 1);
    assert.equal(llamadas.desvincular, 1);
    assert.match(log.lineas.error.at(-1)[0], /CORTE HECHO/);
  });

  test('100 % del mes anterior: no desvincula', async () => {
    const { api, llamadas } = apiFalsa();
    const { r } = await procesar(
        mensaje(datos(25, { costIntervalStart: INICIO_NOVIEMBRE })),
        { api, ahora: new Date('2026-12-01T09:00:00Z') });
    assert.equal(r.accion, 'ignorar');
    assert.equal(llamadas.desvincular, 0);
  });

  test('otro budgetId: no desvincula', async () => {
    const { api, llamadas } = apiFalsa();
    const { r } = await procesar(
        mensaje(datos(50), { ...ATRIBUTOS, budgetId: 'presu-prueba' }), { api });
    assert.equal(r.accion, 'ignorar');
    assert.equal(llamadas.desvincular, 0);
  });

  test('presupuesto de 1 €: no desvincula', async () => {
    const { api, llamadas } = apiFalsa();
    const { r, log } = await procesar(mensaje(datos(3, { budgetAmount: 1 })), { api });
    assert.equal(r.accion, 'aviso');
    assert.equal(llamadas.desvincular, 0);
    assert.equal(log.lineas.error.length, 1);
  });

  test('facturación ya desactivada: no desvincula', async () => {
    const { api, llamadas } = apiFalsa({ activa: false });
    const { r } = await procesar(mensaje(datos(10)), { api });
    assert.equal(r.accion, 'ya-cortada');
    assert.equal(llamadas.desvincular, 0);
  });

  test('modo simular: comprueba el permiso y no desvincula', async () => {
    const { api, llamadas } = apiFalsa({ permitido: true });
    const { r, log } = await procesar(mensaje(datos(10)),
        { api, config: { ...CONFIG, modo: 'simular' } });
    assert.equal(r.accion, 'simular');
    assert.equal(r.permisoDeCorte, true);
    assert.equal(llamadas.puedeCortar, 1);
    assert.equal(llamadas.desvincular, 0);
    assert.match(log.lineas.error.at(-1)[0], /HABRÍA CORTADO/);
  });

  test('modo simular sin permiso: lo dice en el log', async () => {
    const { api } = apiFalsa({ permitido: false });
    const { r, log } = await procesar(mensaje(datos(10)),
        { api, config: { ...CONFIG, modo: 'simular' } });
    assert.equal(r.permisoDeCorte, false);
    assert.equal(log.lineas.error.at(-1)[1].permisoDeCorte, false);
  });

  test('si no se puede leer el estado, corta igualmente', async () => {
    const { api, llamadas } = apiFalsa({ fallos: { facturacionActiva: true } });
    const { r } = await procesar(mensaje(datos(10)), { api });
    assert.equal(r.accion, 'cortar');
    assert.equal(llamadas.desvincular, 1);
  });

  test('si el corte falla, no lanza y lo registra como error', async () => {
    const { api } = apiFalsa({ fallos: { desvincular: true } });
    const { r, log } = await procesar(mensaje(datos(10)), { api });
    assert.equal(r.cortada, false);
    assert.match(log.lineas.error.at(-1)[0], /CORTE HA FALLADO/);
  });

  test('mensaje ilegible → ignorar sin llamadas', async () => {
    const { api, llamadas } = apiFalsa();
    const { r } = await procesar({ attributes: ATRIBUTOS, data: 'no-es-base64-json' }, { api });
    assert.equal(r.accion, 'ignorar');
    assert.equal(llamadas.facturacionActiva + llamadas.desvincular, 0);
  });
});

describe('crearApiFacturacion (fetch falso)', () => {
  /** fetch falso: metadatos devuelven un token; el resto, lo que se diga. */
  function fetchFalso(respuestas) {
    const peticiones = [];
    const fetch = async (url, opciones = {}) => {
      peticiones.push({ url, ...opciones });
      if (url.startsWith('http://metadata.google.internal/')) {
        return new Response(JSON.stringify({ access_token: 'tok-123' }));
      }
      const [estado, cuerpo] = respuestas.shift();
      return new Response(JSON.stringify(cuerpo), { status: estado });
    };
    return { fetch, peticiones };
  }

  test('facturacionActiva: billingEnabled ausente = false', async () => {
    const { fetch } = fetchFalso([[200, { projectId: 'p' }]]);
    const api = crearApiFacturacion({ proyecto: 'p', fetch });
    assert.equal(await api.facturacionActiva(), false);
  });

  test('facturacionActiva: true', async () => {
    const { fetch, peticiones } = fetchFalso([[200, { billingEnabled: true }]]);
    const api = crearApiFacturacion({ proyecto: 'p', fetch });
    assert.equal(await api.facturacionActiva(), true);
    assert.equal(peticiones[0].headers['Metadata-Flavor'], 'Google');
    assert.equal(peticiones[1].url, 'https://cloudbilling.googleapis.com/v1/projects/p/billingInfo');
    assert.equal(peticiones[1].headers.Authorization, 'Bearer tok-123');
  });

  test('desvincular: PUT con billingAccountName vacío', async () => {
    const { fetch, peticiones } = fetchFalso([[200, {}]]);
    await crearApiFacturacion({ proyecto: 'p', fetch }).desvincular();
    const put = peticiones[1];
    assert.equal(put.method, 'PUT');
    assert.equal(put.url, 'https://cloudbilling.googleapis.com/v1/projects/p/billingInfo');
    assert.deepEqual(JSON.parse(put.body), { billingAccountName: '' });
  });

  test('puedeCortar: testIamPermissions con el permiso de corte', async () => {
    const { fetch, peticiones } = fetchFalso([[200, { permissions: [PERMISO_CORTE] }]]);
    assert.equal(await crearApiFacturacion({ proyecto: 'p', fetch }).puedeCortar(), true);
    assert.deepEqual(JSON.parse(peticiones[1].body), { permissions: [PERMISO_CORTE] });
  });

  test('puedeCortar: respuesta sin permisos = false', async () => {
    const { fetch } = fetchFalso([[200, {}]]);
    assert.equal(await crearApiFacturacion({ proyecto: 'p', fetch }).puedeCortar(), false);
  });

  test('error HTTP → lanza con el estado', async () => {
    const { fetch } = fetchFalso([[403, { error: { message: 'denied' } }]]);
    await assert.rejects(crearApiFacturacion({ proyecto: 'p', fetch }).desvincular(), /HTTP 403/);
  });
});
