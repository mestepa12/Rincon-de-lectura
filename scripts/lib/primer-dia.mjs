// Cálculo de scripts/revisar-primer-dia.mjs, sin Firebase: recibe los datos ya
// leídos y devuelve tablas. Nada de lo que sale identifica a nadie.
const MIN = 60 * 1000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

// Desde aquí Google pide el nombre en el onboarding y el registro es el de hoy
// (710ba10, 99a6f52). Son fechas de commit, no de despliegue.
export const CAMINO_ACTUAL = Date.UTC(2026, 6, 23);
// Hasta aquí, abrir la biblioteca escribía totalPaginasLeidas aunque fuera 0
// (290591a lo quitó). Después, una biblioteca vacía ya no deja marca.
export const FIN_DE_LA_MARCA = Date.UTC(2026, 8, 11);
// Desde aquí se entra sin confirmar el correo y la primera apertura de la
// biblioteca queda apuntada (privado/apertura). Es el día del despliegue: las
// altas del 1 de enero anteriores a él cuentan también como nuevas.
export const MARCA_NUEVA = Date.UTC(2027, 0, 1);

const FORMATO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' });
/** 'AAAA-MM-DD' en hora de Madrid. */
export const dia = (ms) => FORMATO.format(ms);

const CONOCIDOS = [
  ['Gmail', /^(gmail|googlemail)\.com$/],
  ['Outlook, Hotmail o Live', /^(outlook|hotmail|live|msn)\./],
  ['Yahoo', /^(yahoo|ymail)\./],
  ['iCloud', /^(icloud|me|mac)\.com$/],
];
/** Proveedor del correo: uno conocido u 'Otro' (sin decir cuál). */
export const dominio = (correo) => CONOCIDOS.find(([, re]) => re.test(correo.split('@')[1] ?? ''))?.[0] ?? 'Otro';
/** El buzón de verdad: sin +etiqueta y, en Gmail, sin puntos. */
export const buzon = (correo) => {
  const [local, dom = ''] = correo.toLowerCase().split('@');
  const base = local.split('+')[0];
  return dominio(`x@${dom}`) === 'Gmail' ? `${base.replaceAll('.', '')}@gmail.com` : `${base}@${dom}`;
};
export const pareceDePrueba = (correo) => /\+|test|prueba|demo|ejemplo|example/i.test(correo);

export const PASOS = {
  sinVerificar: 'No verificó el correo: no pudo entrar (hasta 01/2027)',
  sinVolver: 'Verificó, pero no consta que volviera a iniciar sesión',
  noAbrio: 'Pudo entrar y no abrió la biblioteca',
  test: 'Hizo el test y no consta que pasara de ahí',
  casi: 'Tuvo que acabar en la biblioteca (no deja marca)',
  abrio: 'Abrió la biblioteca, seguro',
};

/** Hasta dónde llegó una cuenta con perfil. */
export function paso(c, p, tieneLibros, rastro) {
  if (tieneLibros || p.marca || p.apertura || rastro) return 'abrio';
  // Con la marca nueva, no tenerla es no haberla abierto. Confirmar o no el
  // correo ya no cambia nada.
  if (c.alta >= MARCA_NUEVA) return p.quiz ? 'test' : 'noAbrio';
  if (!c.verificada) return 'sinVerificar';
  if (p.quiz) return 'test';
  // Con la marca aún en uso, no tenerla es no haberla abierto.
  if ((c.acceso ?? c.alta) < FIN_DE_LA_MARCA) return 'noAbrio';
  if (!c.google && c.inicioSesion - c.alta < 10 * 1000) return 'sinVolver';
  return 'casi';
}

/**
 * @param {object} d
 * @param {Map<string, {alta: number, acceso: number|null, inicioSesion: number,
 *   google: boolean, verificada: boolean, correo: string}>} d.cuentas De Auth.
 * @param {{uid: string, marca: boolean, apertura: boolean, quiz: boolean, tuvoLibro: boolean, logros: boolean,
 *   objetivos: boolean, decoro: boolean}[]} d.perfiles
 * @param {{uid: string, creado: number, importado: boolean}[]} d.libros Todos.
 * @param {Map<string, {sesiones: number, amigos: number, push: boolean, bingo: number,
 *   papelera: number, comentarios: number, solicitudes: number}>} d.actividad De quien no tiene libros.
 * @return {{titulo: string, columnas?: string[], filas: Array}[]} Cada celda es [n] o [n, total].
 */
export function resumirPrimerDia({ cuentas, perfiles, libros, actividad }) {
  const tablas = [];
  const tabla = (titulo, columnas) => { const t = { titulo, columnas, filas: [] }; tablas.push(t); return (...f) => t.filas.push(f); };

  const primero = new Map();
  for (const l of libros) if (!primero.has(l.uid) || l.creado < primero.get(l.uid).creado) primero.set(l.uid, l);
  const conPerfil = new Set(perfiles.map((p) => p.uid));
  const todos = perfiles.map((p) => ({ ...p, c: cuentas.get(p.uid), con: primero.has(p.uid), a: actividad.get(p.uid) }));
  const vivos = todos.filter((p) => p.c);
  const [sin, con] = [vivos.filter((p) => !p.con), vivos.filter((p) => p.con)];
  const uso = (p) => (p.c.acceso ?? p.c.alta) - p.c.alta;

  let fila = tabla('De dónde partimos');
  const sinPerfil = [...cuentas].filter(([uid]) => !conPerfil.has(uid)).map(([, c]) => c);
  fila('Cuentas en Authentication', [cuentas.size]);
  fila('  se quedaron sin elegir nombre (no tienen perfil)', [sinPerfil.length, cuentas.size]);
  fila('    llegaron por Google', [sinPerfil.filter((c) => c.google).length, sinPerfil.length]);
  fila('Perfiles', [perfiles.length]);
  fila('  sin libros', [todos.filter((p) => !p.con).length, perfiles.length]);
  fila('    su cuenta ya no existe (fuera de las tablas de abajo)', [todos.filter((p) => !p.con && !p.c).length]);
  const tuvo = (p) => p.tuvoLibro || (p.a?.papelera ?? 0) > 0 || (p.a?.sesiones ?? 0) > 0;
  fila('    tuvieron alguno y lo borraron', [sin.filter(tuvo).length, sin.length]);

  const cols = ['sin libros', 'con libros'];
  const dos = (f, etiqueta, si) => f(etiqueta, [sin.filter(si).length, sin.length], [con.filter(si).length, con.length]);

  // La medida de si el primer día mejora: con un libro antes de 24 horas.
  const enElDia = (p) => p.con && primero.get(p.uid).creado - p.c.alta < DIA;
  fila = tabla('Altas por mes', ['altas', 'sin libros', 'libro en 24 h', 'sin confirmar']);
  const meses = [...new Set(vivos.map((p) => dia(p.c.alta).slice(0, 7)))].sort();
  for (const m of meses) {
    const g = vivos.filter((p) => dia(p.c.alta).startsWith(m));
    fila(m, [g.length], [g.filter((p) => !p.con).length, g.length], [g.filter(enElDia).length, g.length],
      [g.filter((p) => !p.c.verificada).length, g.length]);
  }
  fila = tabla('Días con más altas sin libros', ['altas', 'sin libros']);
  const porDia = new Map();
  for (const p of sin) porDia.set(dia(p.c.alta), (porDia.get(dia(p.c.alta)) ?? 0) + 1);
  for (const [d, n] of [...porDia].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 8)) {
    const g = vivos.filter((p) => dia(p.c.alta) === d).length;
    fila(d, [g], [n, g]);
  }
  fila = tabla('¿De golpe?');
  fila('Días distintos con alguna alta sin libros', [porDia.size]);
  fila('Altas sin libros a menos de 1 hora de otra igual', [sin.filter((p) => sin.some((q) => q !== p && Math.abs(q.c.alta - p.c.alta) < HORA)).length, sin.length]);

  fila = tabla('¿Pruebas o spam? (por el correo)', cols);
  dos(fila, 'Lleva «+», test, prueba, demo o ejemplo', (p) => pareceDePrueba(p.c.correo));
  const buzones = new Map();
  for (const c of cuentas.values()) if (c.correo) buzones.set(buzon(c.correo), (buzones.get(buzon(c.correo)) ?? 0) + 1);
  dos(fila, 'Mismo buzón que otra cuenta', (p) => Boolean(p.c.correo) && buzones.get(buzon(p.c.correo)) > 1);
  for (const n of [...CONOCIDOS.map(([x]) => x), 'Otro']) dos(fila, `Correo de ${n}`, (p) => dominio(p.c.correo) === n);

  for (const [cuando, si] of [['todas', () => true], ['altas desde el 23/07/2026, el camino de hoy', (p) => p.c.alta >= CAMINO_ACTUAL]]) {
    const [s, k] = [sin.filter(si), con.filter(si)];
    const f = tabla(`Por dónde entraron y hasta dónde llegaron (${cuando})`, cols);
    const par = (etiqueta, cond) => f(etiqueta, [s.filter(cond).length, s.length], [k.filter(cond).length, k.length]);
    par('Por Google', (p) => p.c.google);
    par('Por correo', (p) => !p.c.google);
    par('  sin verificar', (p) => !p.c.google && !p.c.verificada);
    par('Tienen hecho el test', (p) => p.quiz);
    const rastro = (p) => p.logros || p.objetivos || p.decoro || (p.a && (p.a.push || p.a.amigos || p.a.solicitudes || p.a.bingo || p.a.papelera || p.a.sesiones || p.a.comentarios));
    for (const [clave, etiqueta] of Object.entries(PASOS)) par(etiqueta, (p) => paso(p.c, p, p.con, Boolean(rastro(p))) === clave);
  }

  fila = tabla('Qué hicieron las que no tienen libros');
  const hizo = [
    ['El test', (p) => p.quiz], ['Poner objetivos de páginas', (p) => p.objetivos], ['Activar notificaciones', (p) => p.a?.push],
    ['Tener algún amigo', (p) => p.a?.amigos > 0], ['Pedir amistad (sin responder)', (p) => p.a?.solicitudes > 0],
    ['Marcar el bingo', (p) => p.a?.bingo > 0], ['Decorar la estantería', (p) => p.decoro],
    ['Comentar un libro', (p) => p.a?.comentarios > 0], ['Tener libros y borrarlos', tuvo],
  ];
  for (const [etiqueta, si] of hizo) fila(etiqueta, [sin.filter(si).length, sin.length]);
  fila('Nada de lo anterior', [sin.filter((p) => !hizo.some(([, si]) => si(p))).length, sin.length]);

  fila = tabla('Del alta al último acceso', cols);
  dos(fila, 'Menos de 1 hora', (p) => uso(p) < HORA);
  dos(fila, 'De 1 a 24 horas', (p) => uso(p) >= HORA && uso(p) < DIA);
  dos(fila, 'De 1 a 7 días', (p) => uso(p) >= DIA && uso(p) < 7 * DIA);
  dos(fila, 'Más de 7 días', (p) => uso(p) >= 7 * DIA);

  for (const [cuando, desde] of [['todas', -Infinity], ['altas desde el 23/07/2026', CAMINO_ACTUAL]]) {
    const g = con.filter((p) => p.c.alta >= desde);
    const [google, correo] = [g.filter((p) => p.c.google), g.filter((p) => !p.c.google)];
    const f = tabla(`Del alta al primer libro (${cuando})`, ['Google', 'correo']);
    const tarda = (p) => primero.get(p.uid).creado - p.c.alta;
    for (const [etiqueta, a, b] of [['Menos de 5 minutos', -Infinity, 5 * MIN], ['De 5 a 30 minutos', 5 * MIN, 30 * MIN],
      ['De 30 minutos a 24 horas', 30 * MIN, DIA], ['De 1 a 7 días', DIA, 7 * DIA], ['Más de 7 días', 7 * DIA, Infinity]]) {
      const si = (p) => tarda(p) >= a && tarda(p) < b;
      f(etiqueta, [google.filter(si).length, google.length], [correo.filter(si).length, correo.length]);
    }
    const imp = (p) => primero.get(p.uid).importado;
    f('El primero vino importado', [google.filter(imp).length, google.length], [correo.filter(imp).length, correo.length]);
  }
  return tablas;
}
