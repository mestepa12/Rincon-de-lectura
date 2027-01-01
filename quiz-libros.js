// Páginas, portada y género de los libros que recomienda el test (quiz-data.js).
//
// Están aquí, y no se buscan en el momento, para que guardar el libro no dependa
// del buscador. La clave es el texto exacto del test: si cambia allí, cambia
// aquí (lo vigila tests/libro-del-test.test.mjs).
//
// Datos de Open Library (enero de 2027), de la edición en español cuando la hay.
// Son de UNA edición: las páginas se pueden corregir en la ficha del libro.
const portada = (id) => `https://covers.openlibrary.org/b/id/${id}-L.jpg`;

export const FICHAS = {
    'Orgullo y Prejuicio, de Jane Austen': { paginas: 440, portada: portada(7396138), genero: 'Clásicos' },
    'Una corte de rosas y espinas, de Sarah J. Maas': { paginas: 456, portada: portada(11386027), genero: 'Fantasía' },
    'El príncipe cruel, de Holly Black': { paginas: 432, portada: portada(10335642), genero: 'Fantasía' },
    'Alas de sangre, de Rebecca Yarros': { paginas: 730, portada: portada(14564357), genero: 'Fantasía' },
    'Trono de cristal, de Sarah J. Maas': { paginas: 492, portada: portada(10533557), genero: 'Fantasía' },
    'De sangre y cenizas, de Jennifer L. Armentrout': { paginas: 672, portada: portada(12528316), genero: 'Fantasía' },
    'Rojo, blanco y sangre azul, de Casey McQuiston': { paginas: 496, portada: portada(12532335), genero: 'Novela Romántica' },
    'La hipótesis del amor, de Ali Hazelwood': { paginas: 464, portada: portada(15209643), genero: 'Novela Romántica' },
    'Seis de Cuervos, de Leigh Bardugo': { paginas: 535, portada: portada(10959104), genero: 'Fantasía' },
    'La casa en el mar más azul, de TJ Klune': { paginas: 496, portada: portada(12861555), genero: 'Fantasía' },
    'El camino de los reyes, de Brandon Sanderson': { paginas: 1204, portada: portada(13222477), genero: 'Fantasía' },
    'Nacidos de la bruma: El imperio final, de Brandon Sanderson': { paginas: 672, portada: portada(12332542), genero: 'Fantasía' },
    'Los seis de Atlas, de Olivie Blake': { paginas: 480, portada: portada(15170204), genero: 'Fantasía' },
    'El café de las leyendas, de Travis Baldree': { paginas: 320, portada: portada(13450051), genero: 'Fantasía' },
    'El priorato del naranjo, de Samantha Shannon': { paginas: 900, portada: portada(10169355), genero: 'Fantasía' },
    'La comunidad del anillo, de J. R. R. Tolkien': { paginas: 488, portada: portada(13119310), genero: 'Fantasía' },
    'El Nombre del Viento, de Patrick Rothfuss': { paginas: 880, portada: portada(10526441), genero: 'Fantasía' },
    'Percy Jackson y el ladrón del rayo, de Rick Riordan': { paginas: 288, portada: portada(14985361), genero: 'Juvenil' },
    'El ojo del mundo, de Robert Jordan': { paginas: 832, portada: portada(14286609), genero: 'Fantasía' },
    'Harry Potter y la piedra filosofal, de J. K. Rowling': { paginas: 264, portada: portada(14171624), genero: 'Fantasía' },
    'Eragon, de Christopher Paolini': { paginas: 656, portada: portada(14852712), genero: 'Fantasía' },
    'Sombra y hueso, de Leigh Bardugo': { paginas: 395, portada: portada(10520581), genero: 'Fantasía' },
    'El juego de Ender, de Orson Scott Card': { paginas: 359, portada: portada(14839537), genero: 'Ciencia Ficción' },
    'La quinta estación, de N. K. Jemisin': { paginas: 448, portada: portada(8062331), genero: 'Fantasía' },
    'La verdad sobre el caso Harry Quebert, de Joël Dicker': { paginas: 672, portada: portada(8955832), genero: 'Misterio' },
    'La paciente silenciosa, de Alex Michaelides': { paginas: 400, portada: portada(14060745), genero: 'Thriller' },
    'Y no quedó ninguno, de Agatha Christie': { paginas: 222, portada: portada(15214178), genero: 'Misterio' },
    'Reina roja, de Juan Gómez-Jurado': { paginas: 568, portada: portada(9256100), genero: 'Thriller' },
    'La sombra del viento, de Carlos Ruiz Zafón': { paginas: 576, portada: portada(8300156), genero: 'Misterio' },
    'Los siete maridos de Evelyn Hugo, de Taylor Jenkins Reid': { paginas: 384, portada: portada(11172375), genero: 'Contemporáneo' },
    'Perdida, de Gillian Flynn': { paginas: 568, portada: portada(11567665), genero: 'Thriller' },
    'La chica del tren, de Paula Hawkins': { paginas: 496, portada: portada(13971664), genero: 'Thriller' },
    'The Spanish Love Deception, de Elena Armas': { paginas: 504, portada: portada(14154418), genero: 'Novela Romántica' },
    'Gente que conocemos en vacaciones, de Emily Henry': { paginas: 432, portada: portada(10476782), genero: 'Novela Romántica' },
    'Todo lo que nunca fuimos, de Alice Kellen': { paginas: 352, portada: portada(11746546), genero: 'Novela Romántica' },
    'Icebreaker, de Hannah Grace': { paginas: 424, portada: portada(15100725), genero: 'Novela Romántica' },
    'Book Lovers, de Emily Henry': { paginas: 448, portada: portada(14645528), genero: 'Novela Romántica' },
    'El secreto, de Donna Tartt': { paginas: 770, portada: portada(12623250), genero: 'Ficción' },
    'Babel, de R. F. Kuang': { paginas: 700, portada: portada(12866714), genero: 'Fantasía' },
    'La novena casa, de Leigh Bardugo': { paginas: 524, portada: portada(10867538), genero: 'Fantasía' },
    'Una educación mortal, de Naomi Novik': { paginas: 336, portada: portada(13162706), genero: 'Fantasía' },
    'El retrato de Dorian Gray, de Oscar Wilde': { paginas: 288, portada: portada(12335383), genero: 'Clásicos' },
    'Balada de pájaros cantores y serpientes, de Suzanne Collins': { paginas: 592, portada: portada(14855057), genero: 'Distopía' },
    'Una obsesión perversa, de V. E. Schwab': { paginas: 384, portada: portada(7410937), genero: 'Fantasía' },
    'El imperio del vampiro, de Jay Kristoff': { paginas: 944, portada: portada(14244028), genero: 'Fantasía' },
    'La serpiente y las alas de la noche, de Carissa Broadbent': { paginas: 576, portada: portada(15205792), genero: 'Fantasía' },
    'Asistente del villano, de Hannah Nicole Maehrer': { paginas: 464, portada: portada(15126634), genero: 'Fantasía' },
    'La biblioteca de la medianoche, de Matt Haig': { paginas: 336, portada: portada(10701377), genero: 'Ficción' },
    'Un cuento perfecto, de Elísabet Benavent': { paginas: 640, portada: portada(13082134), genero: 'Novela Romántica' },
    'La sociedad literaria y del pastel de piel de patata de Guernsey, de Mary Ann Shaffer y Annie Barrows': { paginas: 298, portada: portada(14859493), genero: 'Histórico' },
    'Heartstopper, de Alice Oseman': { paginas: 288, portada: portada(10449407), genero: 'Novela Gráfica' },
    '84, Charing Cross Road, de Helene Hanff': { paginas: 128, portada: portada(12986755), genero: 'No Ficción' },
};
