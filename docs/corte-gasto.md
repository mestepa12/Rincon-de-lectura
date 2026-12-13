# Corte de gasto automático

El proyecto `mi-rincon-de-lectura` tiene un presupuesto mensual en Cloud
Billing. Cuando el gasto del mes llega al 100 %, la función
`vigilarPresupuesto` **desvincula la cuenta de facturación** del proyecto. El
proyecto queda como en Spark: deja de gastar dinero, pero también deja de
funcionar todo lo de pago.

```
Presupuesto (Cloud Billing, mensual)
  ├─ emails nativos al 50 %, 90 % y 100 %
  └─ publica su estado en el tema Pub/Sub "presupuesto-gasto" varias veces al día
       └─ vigilarPresupuesto (europe-west1, maxInstances 1, cuenta corte-gasto@)
            ├─ < 90 %           → log INFO
            ├─ 90 % – 100 %     → log ERROR "Gasto al N % del presupuesto"
            └─ ≥ 100 %          → comprobaciones → desvincula la facturación
```

Código: `functions/presupuesto.js` (decisión, función pura `evaluarCorte`),
`functions/facturacion-api.js` (llamadas HTTP con el token del servidor de
metadatos, sin dependencias) y la exportación en `functions/index.js`. Pruebas:
`tests/presupuesto.test.mjs` (`npm test`).

**No es un tope duro.** Cloud Billing tarda horas en ver el coste, así que si
algo se dispara se sigue gastando durante ese retraso. El umbral tiene que
estar por debajo de lo que de verdad dolería. Los `maxInstances` de las
funciones siguen siendo el freno inmediato.

---

## Parámetros

Son variables de entorno en `functions/.env`, que no está versionado, igual
que `GOOGLE_BOOKS_API_KEY`. No se usan los params de firebase-functions
(`defineString`…): la CLI pregunta su valor en cada despliegue y al arrancar
el emulador, aunque tengan valor por defecto, y `npm run test:emu` se queda
colgado. Sin valores, la función **nunca corta**: deja un log ERROR de
"configuración incompleta".

| Parámetro | Por defecto | Qué es |
|---|---|---|
| `CORTE_MODO` | `simular` | Solo `real`, escrito exactamente así, corta. Con cualquier otro valor escribe "HABRÍA CORTADO" y comprueba el permiso de corte con `testIamPermissions` |
| `BUDGET_ID` | vacío | Id del presupuesto que puede cortar. Es la parte final de su nombre: `billingAccounts/…/budgets/<BUDGET_ID>` |
| `BILLING_ACCOUNT_ID` | vacío | Cuenta de facturación (`XXXXXX-XXXXXX-XXXXXX`) |
| `PRESUPUESTO_MINIMO` | `0` | Importe mínimo creíble del presupuesto. Si alguien lo edita por debajo de este valor, la función avisa pero no corta. Con `0` no corta nunca |

Para cambiar un valor: edita `functions/.env` y vuelve a desplegar
(`npm run deploy -- --only functions:vigilarPresupuesto`).

### Configuración actual (producción)

| Qué | Valor |
|---|---|
| Presupuesto | **10 € mensuales**, importe especificado |
| Umbrales | 50 %, 90 % y 100 % de coste **real** (emails nativos en los tres) |
| `BUDGET_ID` | `f29cb8f1-fe38-4d78-bfe4-02ff9b64ab67` |
| Ámbito | **la cuenta de facturación entera** ("Pago de Firebase"). La consola tenía deshabilitada la opción de ámbito por proyecto |
| Tema conectado | `projects/mi-rincon-de-lectura/topics/presupuesto-gasto` |

El ámbito de cuenta da igual mientras `mi-rincon-de-lectura` sea el único
proyecto ligado a "Pago de Firebase". **Si se liga otro proyecto a esa
cuenta**, por ejemplo el desechable de la prueba de corte real, su gasto
cuenta para este presupuesto, y al llegar al 100 % la función corta
**solo** `mi-rincon-de-lectura`. En ese caso, vuelve a intentar el ámbito
por proyecto o descuenta ese gasto al elegir el umbral.

## Cuándo corta (todas a la vez)

1. El `budgetId` y el `billingAccountId` del mensaje son los configurados.
2. `costIntervalStart` es del mes de facturación en curso, en hora del
   Pacífico, que es como cuenta los meses Cloud Billing. Un mensaje atrasado
   del mes anterior no corta el mes nuevo.
3. `costAmount >= budgetAmount`, recalculado por la función. No se fía de
   `alertThresholdExceeded`. Además la moneda tiene que ser EUR.
4. `budgetAmount >= PRESUPUESTO_MINIMO`.
5. `CORTE_MODO` es `real`.
6. La facturación sigue activa. Si ya está cortada, no hace nada. Si no
   puede leer el estado, corta igualmente, porque cortar dos veces no hace
   daño.

La función no reintenta si falla (`retry: false`). El presupuesto vuelve a
publicar varias veces al día, y eso ya hace de reintento.

---

## Qué pasa cuando corta

Es lo mismo que pasó el 10–11/09/2026, cuando caducó la prueba de facturación:

| Pieza | Estado |
|---|---|
| Cloud Functions | paradas: "billing is disabled for this project". Sin notificaciones push, sin cron de rachas, sin triggers |
| `/api/buscar-libros` | 503: el buscador no funciona |
| Cloud Scheduler | los cron no corren |
| Firestore | funciona solo dentro de la cuota gratuita (50 000 lecturas y 20 000 escrituras al día). Si se pasa, deja de cargar datos hasta el día siguiente |
| Hosting y Auth | dentro de la cuota gratuita |
| Datos | en septiembre no se perdió nada y PITR siguió sin huecos |

**Atención:** según Google, sin facturación los recursos del proyecto acaban
eliminándose. No da plazo. El corte es una emergencia que hay que resolver
en **horas o días, no semanas**.

---

## Runbook: ha saltado el corte

### 1. Confirmar

- Ha llegado el email del 100 % del presupuesto.
- En Cloud Logging, filtra `resource.labels.service_name="vigilarpresupuesto"`
  y busca `Presupuesto: CORTE HECHO`.
- `gcloud billing projects describe mi-rincon-de-lectura` devuelve
  `billingEnabled: false`.

Si en vez de `CORTE HECHO` aparece `EL CORTE HA FALLADO`, la facturación
**sigue activa** y el gasto también. Desactívala a mano (Facturación →
Administrar cuentas → "Inhabilitar facturación" en el proyecto) y revisa el
error del log, que suele ser de permisos.

### 2. Encontrar la causa **antes** de reactivar

Si reactivas sin arreglar la causa, el gasto sigue y vuelve a cortar.

- Consola de Facturación → **Informes**: este mes, agrupado por
  **Servicio** y después por **SKU**. Ahí se ve qué ha disparado el gasto.
- Si es Firestore, mira Firebase → Firestore → **Uso**: lecturas por hora.
  Puede ser un listener en bucle o abuso de la key pública.
- Si es Functions, mira las invocaciones por función en Cloud Run. Un
  trigger que se dispara a sí mismo aparece como una sola función con miles
  de invocaciones.
- Arregla la causa: despliega el fix, cambia las reglas o restringe la key.

### 3. Subir el presupuesto para lo que queda de mes

El presupuesto es mensual y el coste del mes no baja. Si reactivas sin más,
el siguiente mensaje volverá a decir "≥ 100 %" y la función **cortará otra
vez**. Por eso, antes de reactivar:

- Facturación → **Presupuestos y alertas** → el presupuesto del corte →
  **Importe**: súbelo por encima del gasto actual con margen. Por ejemplo,
  gasto actual + 50 %.
- Apunta el importe original. Se restaura el día 1 (paso 6).
- No toques `PRESUPUESTO_MINIMO`: subir el presupuesto lo deja igual o más
  alto, así que la comprobación 4 sigue pasando.

### 4. Reactivar la facturación

Facturación → **Administrar cuentas** → proyecto `mi-rincon-de-lectura` →
**Cambiar facturación** → cuenta "Pago de Firebase".

### 5. Esperar 30–40 minutos sin tocar nada

Lo que se vio el 11/09/2026 tras reactivar:

- ~5 min aún con "billing is disabled";
- ~25–30 min de `429 Rate exceeded` / "no available instance" en las
  funciones y en `/api/buscar-libros`, con 0 instancias y cuotas correctas;
- se recuperó **solo**.

Durante ese rato **no** redespliegues ni toques instancias ni cuotas: no
sirve de nada. Sondea `/api/buscar-libros` cada pocos minutos. Si a los 40
minutos sigue con 429, crea una revisión nueva del servicio en la consola de
Cloud Run. Si tampoco basta, abre un ticket a soporte.

Al terminar, comprueba:

- `/api/buscar-libros` responde 200;
- en los logs, la siguiente ejecución de `checkStreakAtRisk` (20:00 Madrid)
  y de `resetExpiredStreaks` (00:05 Madrid);
- que las push vuelven a salir, por ejemplo con una solicitud de amistad de
  prueba.

### 6. El día 1 del mes siguiente: restaurar el presupuesto

Vuelve a poner el importe original del presupuesto. Si no, el mes nuevo
arranca con un tope inflado y el corte protege menos. Conviene poner un
recordatorio en el calendario el mismo día del corte.

---

## Probar sin cortar nada

### Unitarias

```bash
npm test        # incluye tests/presupuesto.test.mjs
```

### En producción, con `CORTE_MODO=simular`

Publica un mensaje falso en el tema. Pon el `budgetId` y la cuenta reales de
`functions/.env`, y en `costIntervalStart` el inicio del mes en curso: día 1
a las 08:00Z, o 07:00Z entre marzo y octubre por el horario de verano del
Pacífico.

```bash
gcloud pubsub topics publish presupuesto-gasto --project=mi-rincon-de-lectura \
  --attribute=billingAccountId=<CUENTA>,budgetId=<BUDGET_ID>,schemaVersion=1.0 \
  --message='{"budgetDisplayName":"prueba","costAmount":999,"budgetAmount":999,"currencyCode":"EUR","costIntervalStart":"2026-12-01T08:00:00Z","budgetAmountType":"SPECIFIED_AMOUNT"}'
```

En los logs debe aparecer `Presupuesto: HABRÍA CORTADO …` con
`permisoDeCorte: true`.

- Si sale `false`, a la cuenta `corte-gasto@` le falta
  `roles/billing.projectManager`.
- Si sale `null`, no se pudo llamar a la API: mira el error anterior en el
  log.

Si no aparece **ningún** log de la función, mira en Cloud Logging la
suscripción de Eventarc. Si sale "The request was not authenticated", falta
el `roles/run.invoker` del paso 3 de la puesta en marcha.

`budgetAmount` tiene que ser ≥ `PRESUPUESTO_MINIMO`, o el resultado será
"aviso" y no "simular".

**Con `CORTE_MODO=real` este mismo mensaje corta de verdad.** Esta prueba solo
se hace en modo `simular`.

### Corte real, en un proyecto desechable

Antes de pasar producción a `real`, se prueba el corte entero en un proyecto
vacío vinculado a la misma cuenta de facturación. Ahí se despliega la función
con `CORTE_MODO=real` y sus propios valores en
`functions/.env.<id-del-proyecto>`, que tiene prioridad sobre `.env`. Se
publica el mensaje falso, se comprueba que el proyecto queda sin facturación
y se borra el proyecto.

---

## Puesta en marcha (una vez)

1. APIs, cuenta de servicio `corte-gasto` y roles en el proyecto:
   `roles/billing.projectManager` (quitar la facturación),
   `roles/browser` (leer su estado) y `roles/logging.logWriter`.
2. Desplegar `vigilarPresupuesto` en `simular`. El despliegue crea el tema
   `presupuesto-gasto` y el servicio de Cloud Run `vigilarpresupuesto`.
3. **Obligatorio:** dar a `corte-gasto@` `roles/run.invoker` sobre el
   servicio. Eventarc entrega los mensajes con esa cuenta, y sin este rol
   Pub/Sub recibe "The request was not authenticated" y la función no llega
   a ejecutarse. El despliegue de Firebase no lo da solo.

   ```bash
   gcloud run services add-iam-policy-binding vigilarpresupuesto --region=europe-west1 --project=mi-rincon-de-lectura --member=serviceAccount:corte-gasto@mi-rincon-de-lectura.iam.gserviceaccount.com --role=roles/run.invoker
   ```

   Después de cada despliegue, comprueba que sigue ahí:
   `gcloud run services get-iam-policy vigilarpresupuesto --region=europe-west1 --project=mi-rincon-de-lectura`.
   Si se borra la función y se vuelve a crear, hay que darlo otra vez.
4. Crear el presupuesto: importe mensual, umbrales de coste real al
   50/90/100 % y el tema
   `projects/mi-rincon-de-lectura/topics/presupuesto-gasto` conectado.
   Copiar su id a `BUDGET_ID`. El ámbito y los valores actuales están en
   "Configuración actual".
5. Prueba simulada (arriba) y un día de mensajes reales en los logs, para
   confirmar el formato. La simulada salió bien el 2026-12-13:
   "HABRÍA CORTADO: gasto al 100 % del presupuesto (CORTE_MODO=simular)"
   con `permisoDeCorte: true`.
6. Prueba de corte real en un proyecto desechable. Con el ámbito de cuenta,
   ese proyecto también cuenta para el presupuesto de producción mientras
   esté ligado (ver "Configuración actual").
7. `CORTE_MODO=real` en `functions/.env` y volver a desplegar. Repite la
   comprobación del paso 3.
