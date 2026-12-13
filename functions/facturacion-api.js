// Llamadas HTTP de la función vigilarPresupuesto, sin dependencias nuevas:
// fetch nativo de Node y token del servidor de metadatos de Cloud Run, que
// es el de la cuenta de servicio con la que corre la función
// (corte-gasto@…). Ver docs/corte-gasto.md.

const URL_TOKEN = "http://metadata.google.internal/computeMetadata/v1/" +
  "instance/service-accounts/default/token";

// Permiso que necesita la cuenta de servicio para quitar la facturación.
const PERMISO_CORTE = "resourcemanager.projects.deleteBillingAssignment";

/**
 * Crea el cliente de la API de facturación para un proyecto.
 * @param {object} opciones Opciones.
 * @param {string} opciones.proyecto Id del proyecto (p. ej.
 *   mi-rincon-de-lectura).
 * @param {function} [opciones.fetch] fetch inyectable para las pruebas.
 * @return {{facturacionActiva: function(): Promise<boolean>,
 *   desvincular: function(): Promise<void>,
 *   puedeCortar: function(): Promise<boolean>}} Cliente.
 */
function crearApiFacturacion({proyecto, fetch: hacerFetch = fetch}) {
  if (!proyecto) throw new Error("Falta el id del proyecto");
  const urlBillingInfo =
    `https://cloudbilling.googleapis.com/v1/projects/${proyecto}/billingInfo`;
  const urlPermisos = "https://cloudresourcemanager.googleapis.com/v1/" +
    `projects/${proyecto}:testIamPermissions`;

  /**
   * Token de acceso de la cuenta de servicio de la función.
   * @return {Promise<string>} access_token.
   */
  async function token() {
    const r = await hacerFetch(URL_TOKEN,
        {headers: {"Metadata-Flavor": "Google"}});
    if (!r.ok) throw new Error(`Metadatos: HTTP ${r.status}`);
    const cuerpo = await r.json();
    if (!cuerpo.access_token) throw new Error("Metadatos: sin access_token");
    return cuerpo.access_token;
  }

  /**
   * Petición autenticada que devuelve el JSON de respuesta.
   * @param {string} url URL.
   * @param {string} metodo Método HTTP.
   * @param {object} [cuerpo] Cuerpo JSON.
   * @return {Promise<object>} Respuesta parseada.
   */
  async function llamar(url, metodo, cuerpo) {
    const r = await hacerFetch(url, {
      method: metodo,
      headers: {
        "Authorization": `Bearer ${await token()}`,
        "Content-Type": "application/json",
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await r.text();
    if (!r.ok) {
      throw new Error(
          `${metodo} ${url}: HTTP ${r.status} ${texto.slice(0, 300)}`);
    }
    return texto ? JSON.parse(texto) : {};
  }

  return {
    // projects.getBillingInfo. billingEnabled no viene cuando es false.
    async facturacionActiva() {
      const info = await llamar(urlBillingInfo, "GET");
      return info.billingEnabled === true;
    },

    // projects.updateBillingInfo con la cuenta vacía = desvincular.
    async desvincular() {
      await llamar(urlBillingInfo, "PUT", {billingAccountName: ""});
    },

    // Comprueba, sin cortar, si la cuenta de servicio podría cortar.
    async puedeCortar() {
      const r = await llamar(urlPermisos, "POST",
          {permissions: [PERMISO_CORTE]});
      return Array.isArray(r.permissions) &&
        r.permissions.includes(PERMISO_CORTE);
    },
  };
}

module.exports = {crearApiFacturacion, PERMISO_CORTE, URL_TOKEN};
