# Orquestador de la trilogía Claire y Ethan

## Abrir la aplicación

1. Abre esta carpeta del proyecto.
2. Haz doble clic en **Iniciar.cmd**.
3. Se iniciará el servidor en segundo plano y se abrirá **http://localhost:3000**.

Si el servidor ya está funcionando, `Iniciar.cmd` abre la página sin duplicarlo. También puedes abrir directamente esa dirección en el navegador.

Puedes crear accesos directos a **Iniciar.cmd** y **Reiniciar.cmd** en el escritorio. Conserva los archivos originales en la carpeta del proyecto.

## ¿Tengo que reiniciar normalmente?

**No.** Para generar capítulos, revisarlos, introducir feedback, aplicar correcciones, validar y exportar archivos no hace falta reiniciar el servidor.

Cerrar la pestaña o el navegador no detiene el servidor. Puedes volver a abrir la dirección de la aplicación cuando quieras. Tras apagar o reiniciar el ordenador, utiliza **Iniciar.cmd** para levantarlo de nuevo.

## Cuándo utilizar Reiniciar.cmd

Haz doble clic en **Reiniciar.cmd** cuando:

- Se haya actualizado el código del servidor.
- Cambies la clave de Gemini u otra configuración del archivo `.env`.
- El proceso local se haya quedado bloqueado o deje de responder.

Espera a que termine cualquier generación o revisión antes de reiniciar. Después, recarga la página con **Ctrl + F5**.

**Actualizar la página y reiniciar el servidor son acciones diferentes:** Ctrl + F5 vuelve a cargar la página; `Reiniciar.cmd` detiene y arranca el proceso del proyecto.

## Después de actualizar el código de la página

Los accesos sirven la versión compilada de la aplicación. Si se ha cambiado el código de la interfaz, primero hay que actualizar esa compilación, salvo que ya se haya hecho al instalar el cambio.

Abre PowerShell en esta carpeta y ejecuta:

```powershell
npm run build
```

Después haz doble clic en **Reiniciar.cmd** y pulsa **Ctrl + F5** en el navegador. Este paso de compilación solo corresponde a actualizaciones del programa; no a cambios en capítulos, escaletas o feedback realizados desde la aplicación.

## Errores de Gemini y límites gratuitos

- **503 por saturación del escritor:** por preferencia del editor, la escritura y las correcciones conservan Hydrogen y no cambian automáticamente a Flash-Lite. Se permiten hasta tres reintentos con la misma petición: tras 30, 60 y 120 segundos (cuatro intentos en total). La cuenta atrás permite cancelar. Si sigue saturado, se conserva el progreso y se puede reanudar más tarde; no hay bucles ilimitados. Cada intento se registra conservadoramente en la cuota local, aunque no haya tokens medidos. Los errores de clave y cuota diaria agotada no provocan estos reintentos.
- **Revisores:** continúan con Flash-Lite y los dos dictámenes obligatorios. Ante un 503 tienen un único reintento, tras 30 segundos, y conservan los pasos ya completados. Reiniciar el servidor no elimina la saturación de Google ni repone peticiones.
- **Límite por minuto:** respeta la cuenta atrás de la aplicación.
- **Cuota diaria agotada:** espera al reinicio de la cuota indicado en el panel. Reiniciar la aplicación o el ordenador no recupera esa cuota.

## Si no abre

1. Prueba **Iniciar.cmd**.
2. Si indica que el proceso existe pero no responde, utiliza **Reiniciar.cmd**.
3. Si el puerto 3000 pertenece a un servidor abierto manualmente en otra terminal, detén ese servidor con **Ctrl + C** antes de usar los accesos.
4. Los registros de diagnóstico están en `.runtime/server.log` y `.runtime/server-error.log`.

La clave de Gemini permanece en `.env`; no hace falta copiarla para abrir la aplicación.

## Revisar los Word y PDF y la coherencia del conjunto

En Fase 2, **Comprobar Word y PDF · 0 tokens** lee completos los `.docx` (Word / exportación de Google Docs) y los PDF locales de `libros/libro-N/capitulos`. Muestra nombre, tamaño, modificación, huella SHA-256, palabras y páginas del PDF, así como archivos ausentes, errores y diferencias con el manuscrito actual. Los ficheros deben conservar los nombres `libro-1-capitulo-01-es.docx` y `libro-1-capitulo-01-es.pdf`, cambiando libro y capítulo según corresponda. Los enlaces `.gdoc` requieren exportación a Word; no contienen el texto del documento remoto.

**Revisar Word/PDF + coherencia global · IA** realiza primero esa comprobación. Si faltan archivos o difieren, muestra el detalle y se detiene sin gastar llamadas a Gemini. Si coinciden, Flash-Lite revisa cronología, nombres, relaciones, causalidad y avance con la biblia y la escaleta. Recibe una sola copia del texto leído y contrastado, sin duplicar Word y PDF en el prompt. Los informes anteriores se reutilizan cuando el manuscrito y el canon siguen iguales; los archivos se vuelven a comprobar en cada pulsación.

Exporta los capítulos que falten y guarda los documentos en esa carpeta: una descarga en `Descargas` no sustituye los archivos del proyecto. No se regeneran ni sobrescriben documentos al revisar. Se conserva la última comprobación en `data/reviews/documentos-libro-N.json`.

Esta lectura comprueba texto y cabeceras; no certifica por sí sola la maquetación visual. La revisión global con IA tampoco sustituye a los dos revisores 2A/2B de cada capítulo ni garantiza la ausencia absoluta de errores. Una comprobación local rápida puede leer todos los archivos sin tokens; la revisión narrativa indica expresamente las llamadas y el consumo.

## Guardado protegido y contrastes editoriales

Cada página guarda contra la revisión exacta del proyecto que cargó. Si otra página o un proceso ha cambiado el archivo, el servidor rechaza la sobrescritura y pide «Recargar del Proyecto». No reintenta ni mezcla capítulos automáticamente. Antes de recargar se conserva una copia del estado anterior del navegador en `orquestador_recovery_before_project_reload` de localStorage. La carpeta del proyecto es la fuente principal; tener más borradores en la caché no permite reemplazar sus directrices.

Los revisores reciben el plan específico completo del capítulo y hasta tres sinopsis relacionadas, además del contexto acotado y las directrices activas. La regla nueva de nombres sustituye las excepciones de la antigua; esta se conserva como historial inactivo. Los controles locales señalan apellidos redundantes y la contradicción conocida de la presentación de Mark con el canon de 2007, sin editar la prosa ni consumir Gemini. Son heurísticas conservadoras: requieren resolver la incidencia, no reescribir todo el capítulo.

Un dictamen nuevo debe documentar sus contrastes con citas reales del manuscrito y de las fuentes recibidas: 2A comprueba cronología, conocimiento del POV y escaleta; 2B, nombres y estilo. Citas inexistentes, contrastes incompletos o dudas de fuentes impiden certificar. La falta de fuentes no desencadena una reescritura automática. Los contrastes se consultan en la tarjeta del capítulo. Esto mejora la trazabilidad; no garantiza que una IA detecte todos los errores semánticos.

Los capítulos ya validados por el editor conservan su aprobación. Para validar un borrador con dictámenes anteriores a estos controles, usa «Revisar 2A + 2B (sin reescribir)»: conserva el texto, pero consume las dos llamadas de revisión. No hace falta regenerar el capítulo. La comprobación Word/PDF sigue siendo independiente y requiere exportaciones actualizadas.

Las pruebas de los revisores seleccionan referencias numeradas del manuscrito (M) y de las fuentes (S); el servidor las resuelve al texto original. También acepta citas literales con diferencias solo de espacios o formato editorial, nunca paráfrasis ni fechas diferentes. Una revisión no verificable se muestra como «sin dictamen válido», conserva el consumo y no habilita la regeneración con notas del Crítico. Usa «Reintentar revisión 2A/2B sin reescribir». Las respuestas nuevas se archivan antes de validarlas en `data/reviews/respuestas/`, junto con sus fuentes y consumo, para poder diagnosticarlas sin perder la salida recibida.
