// Cálculo de scripts/revisar-uso-paginas.mjs, sin Firebase: recibe los datos
// ya leídos y devuelve tablas de recuentos. Nada de lo que sale identifica a
// nadie.
export const DIA = 24 * 60 * 60 * 1000;

/** ¿Está el libro a cero en su lectura actual? Página 0 y ninguna sesión suya
 *  (si la última sesión llegó al final, lo que hay ahora es una relectura). */
export const aCero = (libro, sesiones) => {
  if (libro.currentPage > 0) return false;
  const ultima = sesiones.reduce((a, s) => (!a || s.startAtMs > a.startAtMs ? s : a), null);
  return !ultima || (libro.totalPages > 0 && ultima.pageEnd >= libro.totalPages);
};

const mediana = (xs) => {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b);
  const m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
};

const EDAD = [[7, 'hasta 7 días'], [30, 'de 8 a 30'], [90, 'de 31 a 90'], [180, 'de 91 a 180'], [Infinity, 'más de 180']];

/**
 * @param {object} d
 * @param {Map<string, {alta: number, ultimoAcceso: number|null}>} d.cuentas De Auth.
 * @param {{uid: string, ultimaPagina: number|null, libros: number}[]} d.perfiles
 * @param {{uid: string, bookId: string, startAtMs: number, pageEnd: number}[]} d.sesiones
 * @param {{id: string, uid: string, section: string, currentPage: number, totalPages: number,
 *   importedFrom?: string, creado: number, tocado: number}[]} d.libros Leyendo ahora y Abandonados.
 * @param {number} ahora Milisegundos.
 * @return {{titulo: string, filas: [string, number|string, number?][]}[]}
 */
export function resumir({ cuentas, perfiles, sesiones, libros }, ahora) {
  const tablas = [];
  const tabla = (titulo) => { const t = { titulo, filas: [] }; tablas.push(t); return (...f) => t.filas.push(f); };
  const unicas = (xs) => new Set(xs.map((x) => x.uid));

  const sesionesDe = new Map();
  const conSesion = new Map(); // uid → inicios de sus sesiones
  for (const s of sesiones) {
    const clave = `${s.uid}/${s.bookId}`;
    if (!sesionesDe.has(clave)) sesionesDe.set(clave, []);
    sesionesDe.get(clave).push(s);
    if (!conSesion.has(s.uid)) conSesion.set(s.uid, []);
    conSesion.get(s.uid).push(s.startAtMs);
  }
  const leyendo = libros.filter((l) => l.section === 'leyendo-ahora');
  const cero = leyendo.filter((l) => aCero(l, sesionesDe.get(`${l.uid}/${l.id}`) ?? []));
  const cuentasCero = unicas(cero);

  // Rastro de haber apuntado alguna página, en el libro que sea.
  const paginaEn = unicas(libros.filter((l) => l.currentPage > 0));
  const ultimaPagina = new Map(perfiles.map((p) => [p.uid, p.ultimaPagina]));
  const haApuntado = (uid) => Boolean(ultimaPagina.get(uid)) || conSesion.has(uid) || paginaEn.has(uid);

  // ---- 1. Cuáles son
  let fila = tabla('Libros de «Leyendo ahora» a cero (página 0 y sin sesiones)');
  fila('En «Leyendo ahora»', leyendo.length);
  fila('A cero', cero.length, leyendo.length);
  fila('  no tienen puesto el total de páginas', cero.filter((l) => !(l.totalPages > 0)).length, cero.length);
  fila('  importados de Goodreads', cero.filter((l) => l.importedFrom === 'goodreads').length, cero.length);
  fila('  restaurados de una copia CSV', cero.filter((l) => l.importedFrom === 'csv-propio').length, cero.length);
  const porCuenta = new Map();
  for (const l of cero) porCuenta.set(l.uid, (porCuenta.get(l.uid) ?? 0) + 1);
  const n = [...porCuenta.values()];
  fila('Cuentas que los tienen', cuentasCero.size);
  fila('  con 1', n.filter((x) => x === 1).length, cuentasCero.size);
  fila('  con 2 o 3', n.filter((x) => x === 2 || x === 3).length, cuentasCero.size);
  fila('  con 4 o más', n.filter((x) => x >= 4).length, cuentasCero.size);
  fila('  la que más tiene', n.length ? Math.max(...n) : 0, cero.length);
  fila('  han apuntado páginas alguna vez en otro libro', [...cuentasCero].filter(haApuntado).length, cuentasCero.size);

  // ---- 2. Cuánto llevan
  const reparte = (f, campo) => EDAD.forEach(([hasta, etiqueta], i) => {
    const desde = i ? EDAD[i - 1][0] : -Infinity;
    f(`  ${etiqueta}`, cero.filter((l) => {
      const dias = Math.floor((ahora - l[campo]) / DIA);
      return dias > desde && dias <= hasta;
    }).length, cero.length);
  });
  fila = tabla('Cuánto llevan ahí, como MÁXIMO (desde que el libro entró en la app)');
  reparte(fila, 'creado');
  fila = tabla('Cuánto llevan ahí, como MÍNIMO (desde el último cambio en el libro)');
  reparte(fila, 'tocado');
  fila('No se han vuelto a tocar desde que se añadieron', cero.filter((l) => l.tocado - l.creado < 60000).length, cero.length);

  // ---- 3. ¿Cuentas vivas o muertas?
  const acceso = (uid) => cuentas.get(uid)?.ultimoAcceso ?? null;
  const diasSinEntrar = (uid) => (acceso(uid) === null ? null : (ahora - acceso(uid)) / DIA);
  fila = tabla('¿Siguen entrando sus cuentas?  (libros a cero / cuentas)');
  for (const [etiqueta, si] of [
    ['entró en los últimos 7 días', (d) => d !== null && d <= 7],
    ['entró hace 8 a 30 días', (d) => d !== null && d > 7 && d <= 30],
    ['entró hace 31 a 90 días', (d) => d !== null && d > 30 && d <= 90],
    ['hace más de 90 días que no entra', (d) => d !== null && d > 90],
    ['sin cuenta o sin registro de acceso', (d) => d === null],
  ]) {
    fila(`  ${etiqueta}: libros`, cero.filter((l) => si(diasSinEntrar(l.uid))).length, cero.length);
    fila('    cuentas', [...cuentasCero].filter((uid) => si(diasSinEntrar(uid))).length, cuentasCero.size);
  }
  fila = tabla('¿Volvieron a la app después de añadir el libro?');
  const conAcceso = cero.filter((l) => acceso(l.uid) !== null);
  const vuelta = (l) => (acceso(l.uid) - l.creado) / DIA;
  fila('  no, o solo ese mismo día', conAcceso.filter((l) => vuelta(l) < 1).length, conAcceso.length);
  fila('  la última vez, de 1 a 6 días después', conAcceso.filter((l) => vuelta(l) >= 1 && vuelta(l) < 7).length, conAcceso.length);
  fila('  la última vez, de 7 a 29 días después', conAcceso.filter((l) => vuelta(l) >= 7 && vuelta(l) < 30).length, conAcceso.length);
  fila('  la última vez, 30 días después o más', conAcceso.filter((l) => vuelta(l) >= 30).length, conAcceso.length);

  // ---- 4. ¿Duran más las cuentas que apuntan?
  const conLeyendo = unicas(leyendo);
  const usos = perfiles.filter((p) => acceso(p.uid) !== null).map((p) => {
    const { alta, ultimoAcceso } = cuentas.get(p.uid);
    return { ...p, alta, edad: (ahora - alta) / DIA, uso: Math.max(0, (ultimoAcceso - alta) / DIA), sin: (ahora - ultimoAcceso) / DIA };
  });
  const grupos = [
    ['Han apuntado páginas alguna vez', (p) => haApuntado(p.uid)],
    ['Nunca, con algo en «Leyendo ahora»', (p) => !haApuntado(p.uid) && conLeyendo.has(p.uid)],
    ['Nunca, con libros pero nada en «Leyendo ahora»', (p) => !haApuntado(p.uid) && !conLeyendo.has(p.uid) && p.libros > 0],
    ['Sin libros', (p) => !haApuntado(p.uid) && !conLeyendo.has(p.uid) && !(p.libros > 0)],
  ];
  fila = tabla('Días de uso: del alta al último acceso');
  fila('Perfiles fuera de esta tabla (sin cuenta o sin accesos)', perfiles.length - usos.length);
  for (const [etiqueta, si] of grupos) {
    const g = usos.filter(si);
    const conEdad = (dias) => g.filter((p) => p.edad >= dias);
    fila(etiqueta, g.length, usos.length);
    const m = mediana(conEdad(30).map((p) => p.uso));
    fila('  mediana de días de uso (altas de hace 30 días o más)', m === null ? '—' : m.toFixed(1));
    for (const dias of [7, 30, 90]) fila(`  seguían entrando a los ${dias} días`, conEdad(dias).filter((p) => p.uso >= dias).length, conEdad(dias).length);
    fila('  entraron en los últimos 30 días', g.filter((p) => p.sin <= 30).length, g.length);
  }

  // ---- 5. La comparación justa. Quien dura más ha tenido más ocasiones de
  // apuntar, así que la tabla de arriba exagera. Aquí todas partían igual:
  // seguían vivas a los 7 días, y se separan por lo que hicieron ANTES.
  const estreno = sesiones.length ? sesiones.reduce((a, s) => Math.min(a, s.startAtMs), Infinity) : Infinity;
  const base = usos.filter((p) => p.libros > 0 && p.edad >= 30 && p.uso >= 7 && p.alta >= estreno);
  const pronto = (p) => (conSesion.get(p.uid) ?? []).some((t) => t - p.alta < 7 * DIA);
  fila = tabla('Mismo punto de partida: cuentas con libros que seguían vivas a los 7 días');
  for (const [etiqueta, g] of [
    ['Usaron el cronómetro en su primera semana', base.filter(pronto)],
    ['No lo usaron', base.filter((p) => !pronto(p))],
  ]) {
    fila(etiqueta, g.length, base.length);
    fila('  seguían entrando a los 30 días', g.filter((p) => p.uso >= 30).length, g.length);
  }

  // ---- 6. ¿Dejan de apuntar antes de dejar de entrar?
  const apuntaron = usos.filter((p) => p.ultimaPagina);
  const hueco = (p) => (cuentas.get(p.uid).ultimoAcceso - p.ultimaPagina) / DIA;
  fila = tabla('Quien ha apuntado: del último apunte al último acceso');
  fila('Con fecha del último apunte', apuntaron.length);
  fila('  menos de 3 días: apuntar y entrar van juntos', apuntaron.filter((p) => hueco(p) < 3).length, apuntaron.length);
  fila('  de 3 a 13 días', apuntaron.filter((p) => hueco(p) >= 3 && hueco(p) < 14).length, apuntaron.length);
  fila('  14 días o más: siguió entrando sin apuntar', apuntaron.filter((p) => hueco(p) >= 14).length, apuntaron.length);
  fila('  nunca usaron el cronómetro (solo a mano)', apuntaron.filter((p) => !conSesion.has(p.uid)).length, apuntaron.length);
  const vivas = usos.filter((p) => p.sin <= 30 && conLeyendo.has(p.uid));
  fila('Entraron en los últimos 30 días y tienen algo en «Leyendo ahora»', vivas.length);
  fila('  apuntaron alguna página en esos 30 días', vivas.filter((p) => p.ultimaPagina && ahora - p.ultimaPagina <= 30 * DIA).length, vivas.length);
  fila('  apuntaron alguna vez, pero no en esos 30 días', vivas.filter((p) => haApuntado(p.uid) && !(p.ultimaPagina && ahora - p.ultimaPagina <= 30 * DIA)).length, vivas.length);
  fila('  no han apuntado nunca', vivas.filter((p) => !haApuntado(p.uid)).length, vivas.length);
  return tablas;
}
