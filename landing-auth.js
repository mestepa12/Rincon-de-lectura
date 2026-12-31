// Carga diferida de auth.js (y con él todo el SDK de Firebase) en la landing
// anónima. Además del SDK (~128 KB comprimidos), getAuth() arranca el iframe
// gapi de Firebase Auth, que arrastra apis.google.com y __/auth/iframe.js:
// ~260 KB en 6 peticiones sobre 3 orígenes extra. Nada de eso pinta la
// primera pantalla, así que se queda fuera del camino crítico (LCP).
//
// El script inline del <head> ya cubre la redirección instantánea de usuarios
// con sesión marcada en localStorage. Este módulo solo cubre el caso raro de
// sesión de Firebase viva sin ese flag, y para eso no hace falta cargar el
// SDK: firebase-init.js la guarda en localStorage (browserLocalPersistence),
// en una clave "firebase:authUser:<apiKey>:<app>". Si no está, no hay sesión
// posible y nos ahorramos los 260 KB enteros. (Antes se buscaba en IndexedDB,
// donde la app no la guarda: nunca se encontraba.)
const haySesionPersistida = () => {
    try {
        return Object.keys(localStorage).some((clave) => clave.startsWith('firebase:authUser:'));
    } catch {
        return false; // sin almacén tampoco hay sesión que recuperar
    }
};

// Se programa en idle: la comprobación no compite con el primer pintado.
function cargarAuthSiHaySesion() {
    if (haySesionPersistida()) {
        import('./auth.js');
    }
}

if ('requestIdleCallback' in window) {
    requestIdleCallback(cargarAuthSiHaySesion, { timeout: 3000 });
} else {
    setTimeout(cargarAuthSiHaySesion, 2000);
}
