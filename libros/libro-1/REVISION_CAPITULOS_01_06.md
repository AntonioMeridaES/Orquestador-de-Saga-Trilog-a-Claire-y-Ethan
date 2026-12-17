# Revisión editorial de los capítulos 1–6

Fecha: 4 de diciembre de 2026. Alcance cerrado en el capítulo 6: no se ha generado ni modificado ningún capítulo posterior.

Los seis manuscritos actuales tienen dos dictámenes independientes 2A/2B de 10/10 y una auditoría global final de 10/10. Las puntuaciones proceden de las respuestas del proveedor; se han conservado también los dictámenes iniciales, las aclaraciones y los errores 503. Esto documenta las comprobaciones realizadas y no sustituye la lectura final del editor.

| Capítulo | Continuidad 2A | Literatura 2B | Word y PDF |
| --- | --- | --- | --- |
| 1. Tinta en los dedos y cascos de cartón | 10/10 | 10/10 | Coinciden con el manuscrito |
| 2. Líneas de carga | 10/10 | 10/10 | Coinciden con el manuscrito |
| 3. El arte de llegar tarde sin perder el estilo | 10/10 | 10/10 | Coinciden con el manuscrito |
| 4. Inventario de rutinas | 10/10 | 10/10 | Coinciden con el manuscrito |
| 5. Lluvia en el cristal del Faro | 10/10 | 10/10 | Coinciden con el manuscrito |
| 6. Doce inviernos en cinco minutos | 10/10 | 10/10 | Coinciden con el manuscrito |

## Construcción y estilo

Se mantiene la tercera persona focalizada y la alternancia Claire/Ethan. Claire conserva el humor cotidiano y la presión entre trabajo y familia; Ethan mantiene su introspección contenida. No se ha impuesto un mismo número de escenas, longitud o metáforas a todos los capítulos.

Los cambios de escena explícitos del manuscrito se conservan: dos en el capítulo 2 y uno en el 6. Se representan en ambos formatos como `* * *`, en un párrafo centrado, mediante caracteres de texto simples. No se añaden separadores artificiales a los demás capítulos. En Word se mantienen unidos al párrafo siguiente; en PDF se reserva espacio para que no queden sueltos al final de página. Se conservan las comillas latinas, las rayas de diálogo, las cursivas y las fuentes Unicode existentes.

El problema anterior era del exportador: Word descartaba los cortes y PDF reducía `***` a `*`. No había dos versiones distintas de la prosa por ese motivo.

## Correcciones aplicadas

- Capítulo 1: prosa intacta respecto al inicio de esta revisión.
- Capítulo 2: se explicitan las edades del recuerdo universitario, Ethan veinte y Claire diecinueve. Se retira una duración de viaje innecesaria e incorrecta de Boston a Nueva York.
- Capítulo 3: se elimina el trayecto de Zoe en coche durante un descanso de diez minutos, conservando el gesto de la bufanda y su humor. Se unifica el estacionamiento del coche. Claire reconoce la fachada renovada del Faro, coherente con su familiaridad con la cafetería y sus dueños en el capítulo 5.
- Capítulo 4: se retiran tres reiteraciones sobre el orden doméstico y la ausencia de discusiones que repetían lo mostrado en el capítulo 2. Se conservan el flashback, su miedo a perder la amistad de Claire, la visita a la cornisa, la aparición de Priya y los mensajes con Hannah.
- Capítulo 5: se corrige la posición del teléfono al principio de la escena, para que Claire pueda leer el correo mientras manipula la funda del portátil.
- Capítulo 6: se completa «tres años después» en la referencia temporal. Se conserva la carpeta de planos: es la microhistoria prevista por la escaleta y no una prueba de que Hannah conozca el reencuentro.

Las correcciones quedan guardadas en el historial de feedback de la aplicación. Al terminar esta revisión, los capítulos 2–6 quedaron pendientes de la lectura y validación humana de estas versiones. Después se recuperó el punto de trabajo anterior a petición del editor, como se documenta a continuación.

## Comprobaciones sobre los documentos

Se han creado y colocado los doce archivos actuales en `capitulos`: seis Word y seis PDF. Se ha comparado íntegramente el texto narrativo extraído de cada formato con el manuscrito y se han contrastado número, título y POV de las cabeceras. No faltan archivos ni hay diferencias de texto.

Se han renderizado los seis Word con Microsoft Word en modo de solo lectura y los seis PDF con Poppler. Se han inspeccionado las 73 páginas resultantes: 39 de la representación de Word y 34 de los PDF. No se han observado solapes ni recortes en esta inspección. Las diferencias de paginación entre formatos son normales y no significan texto ausente.

Son documentos de revisión editorial por capítulos. No se ha creado ni validado un EPUB/KPF final en Kindle Previewer. La compatibilidad del libro digital se comprueba sobre ese archivo final, con tamaños de pantalla y letra distintos, siguiendo la [guía de comprobación de KDP](https://kdp.amazon.com/en_US/help/topic/GGRXLC5USU4H67YM).

## Consumo y trazabilidad

- 34 respuestas con consumo medido: **425.234 tokens** en total, incluidas las revisiones iniciales, posteriores a las correcciones y las aclaraciones.
- 7 peticiones fallidas por 503 sin metadatos de tokens; las tentativas siguen registradas en el contador local de cuota.
- 0 llamadas al escritor Hydrogen. No se ha regenerado ningún capítulo completo.
- Equivalente orientativo con las tarifas de pago configuradas en la aplicación: 0,16819 €. No es una factura ni un cargo del nivel gratuito.
- La extracción, comparación y renderización de documentos se han hecho localmente, sin tokens de Gemini.
- Validaciones del programa: 44 pruebas superadas, comprobación de tipos y compilación correctas.

La copia previa completa, los cambios exactos, los dictámenes originales, las huellas de los manuscritos y las vistas de todas las páginas están en `data/reviews/cierre-1-6-2026-12-04T13-54-31-583Z`. La última lectura de los documentos se guarda en `data/reviews/documentos-libro-1.json`.

La aplicación ya está compilada y reiniciada. Para cargar estos resultados, recargar con Ctrl + F5. Al volver a consultar el informe global sin cambiar textos ni canon se reutiliza el guardado; los documentos se comprueban de nuevo localmente.

## Recuperación posterior del punto de trabajo

El 4 de diciembre de 2026, a petición expresa del editor, se restauraron las marcas históricas de validación de los capítulos 1–5 y sus fechas originales. El capítulo 6 permanece abierto, con 2A/2B 10/10 y pendiente de validación humana. No se registra una nueva lectura humana: se recupera el estado de trabajo anterior solicitado.

Se conservaron sin cambios los textos corregidos, el feedback, la biblia, la escaleta y todos los dictámenes actuales. La aplicación se abrió y comprobó mostrando **5/44 validados**, **6/44 redactados** y **capítulo 6 activo**, con auditoría global guardada de 10/10. Se conciliaron los eventos importados con los dictámenes finales para que un intento fallido antiguo no se presente como el resultado final.

La copia previa a esta recuperación y la verificación de contenido están en `data/recovery/restaurar-validaciones-2026-12-04T15-21-06-814Z`. La recuperación no consumió tokens ni modificó los Word/PDF.
