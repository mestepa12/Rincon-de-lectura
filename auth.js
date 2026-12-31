import { notify } from './notify.js';
import {
    onAuthStateChanged,
    sendEmailVerification,
    signInWithPopup,
    browserPopupRedirectResolver,
    GoogleAuthProvider,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    sendPasswordResetEmail,
    setPersistence,
    browserLocalPersistence
} from "firebase/auth";
import {
    doc,
    getDoc,
    writeBatch
} from "firebase/firestore";
import { app, auth, db } from "./firebase-init.js";
import { perfilCompleto } from "./perfil.js";
import { altaConCorreo, unoALaVez } from "./registro.js";
import { enviarAlta, recordarOrigenDesdeReferrer } from "./analitica.js";
import { CORREO_SIN_ENVIAR, enviarConfirmacion } from "./correo-confirmado.js";

// 1. LIMPIEZA DE CREDENCIALES ANTIGUAS
// Versiones anteriores guardaban email y contraseña en texto plano en
// localStorage para re-autenticar manualmente ("el salvavidas"). Eso era
// una vulnerabilidad: cualquier XSS o acceso al dispositivo podía leerla.
// La sesión ahora depende EXCLUSIVAMENTE de la persistencia nativa de
// Firebase Auth (browserLocalPersistence + onAuthStateChanged).
const limpiarCredencialesAntiguas = () => {
    localStorage.removeItem('rincon_user_email');
    localStorage.removeItem('rincon_user_pass');
};
limpiarCredencialesAntiguas();

// Si el usuario vino del muro del test de personalidad, tras autenticarse
// vuelve al quiz (que le espera con las respuestas guardadas) en vez de a
// la biblioteca. quiz.js limpia la marca al mostrar el resultado.
const destinoTrasAuth = () =>
    sessionStorage.getItem('quiz_retorno') ? 'quiz.html' : 'biblioteca.html';

// Traduce los códigos de error de Firebase Auth a mensajes útiles.
// Nota: distinguir "correo no registrado" de "contraseña incorrecta" facilita
// saber si un correo tiene cuenta (enumeración). Decisión de producto asumida.
const mensajeDeErrorAuth = (code) => {
    switch (code) {
        // Login
        case 'auth/user-not-found': return 'No existe ninguna cuenta con este correo. ¿Quieres crear una?';
        case 'auth/wrong-password': return 'La contraseña no es correcta. Puedes restablecerla en "¿Has olvidado tu contraseña?". Si alguna vez entraste con Google, usa ese botón.';
        // Entrar con Google sobre una cuenta sin confirmar le quita la
        // contraseña: es la misma cuenta, pero ya solo se entra con Google.
        case 'auth/invalid-credential': return 'Correo o contraseña incorrectos. Si alguna vez entraste con Google, usa ese botón.';
        case 'auth/account-exists-with-different-credential': return 'Ya tienes una cuenta con este correo. Entra con tu correo y tu contraseña.';
        case 'auth/invalid-email': return 'El formato del correo no es válido.';
        case 'auth/user-disabled': return 'Esta cuenta está deshabilitada. Contacta con soporte.';
        case 'auth/too-many-requests': return 'Demasiados intentos fallidos. Espera unos minutos o restablece tu contraseña.';
        // Registro
        case 'auth/email-already-in-use': return 'Ya existe una cuenta con este correo. Prueba a iniciar sesión.';
        case 'auth/weak-password': return 'La contraseña es demasiado débil. Usa al menos 8 caracteres con letras y números.';
        // Genéricos
        case 'auth/network-request-failed': return 'Sin conexión. Comprueba tu red e inténtalo de nuevo.';
        case 'auth/popup-blocked': return 'El navegador ha bloqueado la ventana de Google. Permite ventanas emergentes e inténtalo otra vez.';
        default: return 'Ha ocurrido un error inesperado. Inténtalo de nuevo en unos minutos.';
    }
};

// Reglas de contraseña del registro: mínimo 8 caracteres con letras y números.
// Devuelve el mensaje de error o null si es válida.
const validarPassword = (pass) => {
    if (pass.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
    if (!/[a-zA-Z]/.test(pass)) return 'La contraseña debe incluir al menos una letra.';
    if (!/[0-9]/.test(pass)) return 'La contraseña debe incluir al menos un número.';
    return null;
};


// Ojo: este módulo se importa en diferido (idle) desde la landing, cuando
// DOMContentLoaded ya ha disparado. Registrar el listener a secas dejaría
// todo el módulo sin ejecutar — incluida la redirección de sesiones vivas —
// que es justo lo que pasaba en la PWA instalada.
const iniciarAuth = () => {
    const loginForm = document.getElementById('login-form');
    const emailInput = document.getElementById('email');
    const passwordInput = document.getElementById('password'); 
    const loginError = document.getElementById('login-error');
    const togglePasswordBtn = document.getElementById('toggle-password'); 

    const registerForm = document.getElementById('register-form');
    const regUsernameInput = document.getElementById('username') || document.getElementById('register-username');
    const regPasswordInput = document.getElementById('register-password'); 
    const regTogglePasswordBtn = document.getElementById('toggle-register-password'); 
    const regConfirmInput = document.getElementById('register-password-confirm'); 
    const regConfirmToggleBtn = document.getElementById('toggle-register-password-confirm'); 
    
    // Mientras se crea una cuenta con correo, la sesión ya existe pero el
    // perfil aún no: el detector de abajo no puede sacarla de la página.
    let altaEnCurso = false;

    // De qué página se viene, para el origin_page del sign_up
    if (loginForm || registerForm) recordarOrigenDesdeReferrer();

    const setupToggle = (btn, input) => {
        if (btn && input) {
            btn.addEventListener('click', () => {
                const type = input.getAttribute('type') === 'password' ? 'text' : 'password';
                input.setAttribute('type', type);
                btn.textContent = type === 'password' ? '👁️' : '🙈';
            });
        }
    };
    setupToggle(togglePasswordBtn, passwordInput);
    setupToggle(regTogglePasswordBtn, regPasswordInput);
    setupToggle(regConfirmToggleBtn, regConfirmInput);

    // --- LOGIN GOOGLE ---
    const googleSignInBtn = document.getElementById('google-signin-btn');
    if (googleSignInBtn) {
        googleSignInBtn.addEventListener('click', () => {
            setPersistence(auth, browserLocalPersistence).then(() => {
                // El resolver va explícito porque firebase-init.js ya no lo
                // engancha de serie (cargaba gapi en todas las páginas). Aquí
                // sí hace falta: es el único sitio que abre el popup, y se
                // carga en el clic, no en el arranque.
                return signInWithPopup(auth, new GoogleAuthProvider(), browserPopupRedirectResolver);
            })
            .then(async (userCred) => {
                // Comprobamos si el usuario ya existe en Firestore
                const profileSnap = await getDoc(doc(db, "users", userCred.user.uid));

                localStorage.setItem('rincon_logged_in', '1');

                // Cuenta nueva (o perfil sin username): en vez de
                // autogenerar un nombre feo ("Miguel742"), lo mandamos al
                // onboarding a elegirlo. El perfil se crea allí, no aquí.
                if (!perfilCompleto(profileSnap)) {
                    window.location.href = 'onboarding.html';
                    return;
                }
                window.location.href = destinoTrasAuth();
            })
            .catch(err => {
                console.error("Error Google:", err.code);
                // Cerrar la ventana de Google a propósito no es un error
                if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
                // El botón también está en el registro, que tiene su propio hueco.
                const hueco = loginError || document.getElementById('register-error');
                if (hueco) hueco.textContent = mensajeDeErrorAuth(err.code);
            });
        });
    }
    
    // --- LOGIN EMAIL ---
    if (loginForm) {
        loginForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const email = emailInput.value;
            const pass = passwordInput.value;

            setPersistence(auth, browserLocalPersistence)
                .then(() => signInWithEmailAndPassword(auth, email, pass))
                .then(() => {
                    // Solo un flag de UI para redirigir rápido; la sesión
                    // real la gestiona Firebase Auth. NUNCA guardar
                    // credenciales en localStorage.
                    localStorage.setItem('rincon_logged_in', '1');
                    window.location.href = destinoTrasAuth();
                })
                .catch(err => {
                    console.error('Login error code:', err.code);
                    loginError.textContent = mensajeDeErrorAuth(err.code);
                });
        });
    }

    // --- DETECTOR DE SESIÓN Y REDIRECCIÓN ---
    // Nota: con cleanUrls la ruta es "/biblioteca" (sin .html), por eso los
    // checks van sin extensión.
    onAuthStateChanged(auth, (user) => {
        const path = window.location.pathname;
        if (altaEnCurso) return;
        // Con el correo confirmado o sin él: lo que falta por confirmar lo
        // dice la tira de la biblioteca (tira-correo.js).
        if (user) {
            // Auto-reparar el flag de redirección rápida: las sesiones
            // iniciadas antes de que existiera no lo tienen y sin él cada
            // apertura de la PWA aterriza en la landing.
            localStorage.setItem('rincon_logged_in', '1');
            if (path === '/' || path.includes('index') || path.includes('login') || path.includes('register')) {
                window.location.href = destinoTrasAuth();
            }
        } else {
            // Sesión muerta con el flag puesto = bucle de redirecciones
            // index ↔ biblioteca. Limpiarlo antes de mandar a la landing.
            localStorage.removeItem('rincon_logged_in');
            if (path.includes('biblioteca')) {
                window.location.href = 'index.html';
            }
            // Abrió el enlace del correo donde no tiene la sesión (otro
            // navegador u otro dispositivo): ver enlaceDeVuelta().
            const confirmado = document.getElementById('correo-confirmado');
            if (confirmado && new URLSearchParams(window.location.search).get('correo') === 'confirmado') confirmado.hidden = false;
        }
    });

    // --- REGISTRO ---
    // La lógica del alta está en registro.js; aquí solo lo que toca la página.
    if (registerForm) {
        const registerBtn = registerForm.querySelector('button[type="submit"]');

        // Un alta a la vez: un doble toque creó dos cuentas con el mismo
        // correo (ver registro.js). El botón desactivado es lo que se ve; la
        // guarda de unoALaVez es lo que lo garantiza, también con Enter.
        const registrar = unoALaVez(async () => {
            const email = document.getElementById('register-email').value;
            const pass = regPasswordInput.value;
            const usernameInputVal = regUsernameInput.value.trim();
            const registerError = document.getElementById('register-error');

            if (!/^[a-zA-Z0-9_]{3,30}$/.test(usernameInputVal)) {
                registerError.textContent = 'El nombre de usuario debe tener entre 3 y 30 caracteres, solo letras, números y guion bajo.';
                return;
            }

            const errorPass = validarPassword(pass);
            if (errorPass) {
                registerError.textContent = errorPass;
                return;
            }

            if (pass !== regConfirmInput.value) {
                registerError.textContent = 'Las contraseñas no coinciden.';
                return;
            }

            registerError.textContent = '';
            if (registerBtn) registerBtn.disabled = true;
            altaEnCurso = true;

            let userCred;
            const r = await altaConCorreo({ username: usernameInputVal }, {
                // Colección pública `usernames` (ID = nombre en minúsculas):
                // `users` no se puede leer sin sesión.
                nombreLibre: async (clave) => !(await getDoc(doc(db, "usernames", clave))).exists(),
                crearCuenta: async () => {
                    userCred = await createUserWithEmailAndPassword(auth, email, pass);
                    return userCred.user.uid;
                },
                // En un lote: o perfil y reserva, o nada. Si el nombre se lo
                // acaba de quedar otra cuenta, las reglas rechazan la reserva
                // (solo create) y con ella el perfil.
                // PRIVACIDAD: el email NO se guarda en Firestore (Auth lo custodia)
                guardarPerfilYReserva: (uid, username, clave) => {
                    const lote = writeBatch(db);
                    lote.set(doc(db, "usernames", clave), { uid });
                    lote.set(doc(db, "users", uid), { username, searchKey: clave, uid });
                    return lote.commit();
                },
                medirAlta: () => enviarAlta('email'),
                enviarVerificacion: () => enviarConfirmacion(
                    (ajustes) => sendEmailVerification(userCred.user, ajustes), window.location.origin),
            });

            if (r.estado === 'nombre-ocupado' || r.estado === 'sin-cuenta') {
                // No se ha creado nada: se puede corregir y volver a enviar.
                altaEnCurso = false;
                registerError.textContent = r.estado === 'nombre-ocupado'
                    ? 'Este nombre de usuario ya está en uso. Por favor, elige otro.'
                    : mensajeDeErrorAuth(r.error?.code);
                if (r.error) console.error("Error en el registro:", r.error.code);
                if (registerBtn) registerBtn.disabled = false;
                return;
            }

            // La cuenta existe: pase lo que pase, el botón NO se reactiva.
            // La sesión ya está iniciada: entra directa, sin esperar al correo.
            limpiarCredencialesAntiguas();

            if (r.estado === 'sin-perfil') {
                // El nombre no se guardó (se acaba de ocupar, o sin red): lo
                // elige en el onboarding, que ya sabe terminar estas cuentas.
                console.error("Registro sin perfil:", r.error?.code);
                registerError.textContent = 'Tu cuenta está creada, pero no se pudo guardar el nombre. Te llevamos a elegirlo…';
                window.location.href = 'onboarding.html';
                return;
            }

            // 'completa' o 'sin-verificacion': a la biblioteca (o al resultado
            // del test, si venía de su muro). La tira de allí pide confirmar
            // el correo y dice la verdad si no llegó a salir.
            if (r.estado === 'sin-verificacion') {
                console.error("Registro sin correo de verificación:", r.error?.code);
                sessionStorage.setItem(CORREO_SIN_ENVIAR, '1');
            }
            localStorage.setItem('rincon_logged_in', '1');
            window.location.href = destinoTrasAuth();
        });
        registerForm.addEventListener('submit', (e) => {
            // Fuera de la guarda: el envío que se ignora tampoco puede seguir
            // su curso nativo, que recargaría la página a mitad del alta.
            e.preventDefault();
            registrar();
        });
    }

    // --- RECUPERAR CONTRASEÑA ---
    const forgotLink = document.getElementById('forgot-password-link');
    const resetModal = document.getElementById('reset-password-modal');
    if (forgotLink && resetModal) {
        forgotLink.addEventListener('click', (e) => {
            e.preventDefault();
            resetModal.showModal();
        });
        document.getElementById('reset-password-form').addEventListener('submit', (e) => {
            e.preventDefault();
            sendPasswordResetEmail(auth, document.getElementById('reset-email').value)
                .then(() => {
                    notify("Enlace enviado. Revisa tu bandeja de entrada y la carpeta de spam.", 'success');
                    resetModal.close();
                })
                .catch(err => {
                    notify(mensajeDeErrorAuth(err.code), 'error');
                });
        });
        document.getElementById('cancel-reset-btn').addEventListener('click', () => resetModal.close());
    }


};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarAuth);
} else {
    iniciarAuth();
}