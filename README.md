# Orquestador de Saga — Motor Editorial Multi-Universo (`v1.1`)

Estudio editorial para planificar, redactar, auditar con doble filtro (`2A` Continuidad + `2B` Literatura), exportar (Word, PDF, **EPUB 3.0**, **PDF físico 6×9"** y **Concept Art**) y gestionar múltiples universos literarios con respaldo híbrido **Local + Firebase**.

---

## Índice

1. [Acceso Rápido (Local y Remoto)](#1-acceso-rápido-local-y-remoto)
2. [Arranque, Reinicio y Compilación](#2-arranque-reinicio-y-compilación)
3. [Flujo de Trabajo IPO (Fase 2)](#3-flujo-de-trabajo-ipo-fase-2)
4. [Cuota Gratuita, Respaldo de Pago y Errores 503](#4-cuota-gratuita-respaldo-de-pago-y-errores-503)
5. [Exportación Automática, EPUB 3.0, Print 6×9" y Concept Art](#5-exportación-automática-epub-30-print-69-y-concept-art)
6. [Motor Multi-Universo y Estructura de Carpetas](#6-motor-multi-universo-y-estructura-de-carpetas)
7. [Acceso Remoto Protegido (Google L2) y Sincronismo Anti-Machaque](#7-acceso-remoto-protegido-google-l2-y-sincronismo-anti-machaque)
8. [Comprobación de Word/PDF y Contrastes Editoriales 2A/2B](#8-comprobación-de-wordpdf-y-contrastes-editoriales-2a2b)
9. [Pruebas, Verificación y Versiones (Tags en GitHub)](#9-pruebas-verificación-y-versiones-tags-en-github)
10. [Solución de Problemas](#10-solución-de-problemas)

---

## 1. Acceso Rápido (Local y Remoto)

| Entorno | Dirección Web | Puerto | Autenticación |
| --- | --- | --- | --- |
| **Local (tu PC)** | **http://localhost:3000** | **`3000`** *(configurable en `.env` con `PORT`)* | **Sin login** (`AUTH_MODE=local`, directo al estudio) |
| **Remoto / Online** | **https://orquestador-saga--gen-lang-client-0346727712.europe-west4.hosted.app** | `443` (HTTPS) | **Cuenta Google obligatoria** (`eltoni6699@gmail.com` · `AUTH_MODE=remote`) |

- **Consola Firebase reutilizable:** https://console.firebase.google.com/project/gen-lang-client-0346727712/overview
- **Comprobación rápida de salud del servidor local:** http://localhost:3000/api/health

---

## 2. Arranque, Reinicio y Compilación

### Abrir la aplicación en local
1. Abre la carpeta del proyecto.
2. Haz doble clic en **`Iniciar.cmd`** (o ejecuta `$env:NODE_ENV='production'; node --import tsx server.ts`).
3. Abre en el navegador: **http://localhost:3000** (puerto **`3000`**).

Si el servidor ya está funcionando, `Iniciar.cmd` abre la página sin duplicar el proceso. Cerrar la pestaña del navegador no detiene el servidor.

### Cuándo usar `Reiniciar.cmd`
- No hace falta reiniciar para redactar, revisar, validar ni exportar capítulos.
- Usa **`Reiniciar.cmd`** solo si actualizas el código del servidor (`server.ts`), cambias claves en `.env` o el proceso deja de responder. Después pulsa **`Ctrl + F5`** en el navegador.

### Después de modificar código del frontend
Los accesos directos sirven la versión compilada en `dist/`. Si cambias código de interfaz (`src/`), ejecuta antes:

```powershell
npm.cmd run build
```

Después reinicia el servidor y pulsa **`Ctrl + F5`** en el navegador.

---

## 3. Flujo de Trabajo IPO (Fase 2)

La interfaz usa estética **Frost Glassmorphism luminosa (Zero-CDN)** en un eje único centrado (`1160 px`) organizado por prioridad de uso:

1. **Cabecera cápsula flotante:** navegación entre vistas, selector de **Universo activo** y botón **Nuevo Universo**.
2. **Resumen de estado del libro:** título, capítulos validados, redactados en `ES`, volumen de palabras y capítulo activo en cola.
3. **Cuota gratuita y respaldo de pago (compacto):** estado actual (`0,00 €` gratuita vs. clave de pago), peticiones restantes hoy de `Hydrogen` y `Flash-Lite`, coste estimado por ronda y detalle plegable.
4. **Barra horizontal de capítulos:** navegación `← Anterior`, desplegable `Cap. N/44` con desbloqueo estricto 1 a 1 y `Siguiente →`.
5. **Escritorio del capítulo en 3 zonas IPO:**
   - **`1. INPUT · Canon, Esbozo y Directrices`:** sinopsis, microhistoria, semilla y esbozo del Agente 1.
   - **`2. PROCESS · Orquestación, Auditoría y Validación`:** indicador visual **`1. Redactar → 2. Revisar 2A+2B → 3. Validar 10/10`** con un único botón primario destacado y acciones secundarias agrupadas.
   - **`3. OUTPUT · Manuscrito (ES) y Exportación`:** lectura centrada (`max-w-[75ch]`), edición directa y descarga dual PDF + Word. *(Las traducciones a `EN`, `FR`, `PT`, `IT`, `DE` se generan al final en **Exportación y Cierre**.)*
6. **Feedback y Directrices del Editor** *(penúltima posición, plegado por defecto si está vacío)*.
7. **Coherencia global del libro y la escaleta (Cap. 1–N)** *(última posición)*.
8. **Registro de Agentes:** cajón deslizable accesible desde la píldora flotante **`Actividad`** (abajo a la derecha).

---

## 4. Cuota Gratuita, Respaldo de Pago y Errores 503

- **Prioridad gratuita diaria (`0,00 €`):** todas las llamadas intentan primero `GEMINI_API_KEY` (cuota gratuita de AI Studio: 20 peticiones/día `gemini-4-hydrogen` y 500 peticiones/día `gemini-3.1-flash-lite`).
- **Reinicio diario automático:** a medianoche hora del Pacífico (`America/Los_Angeles` ≈ **09:00 hora de Madrid**), el contador vuelve automáticamente a priorizar la clave gratuita.
- **Respaldo de pago automático (`GEMINI_API_KEY_FALLBACK`):** si la clave gratuita agota su cupo diario (`429`/`RPD`), el servidor conmuta automáticamente a la clave de respaldo configurada en `.env` (proyecto independiente).
  - Cuando una acción vaya a consumir la clave de pago, **el botón cambia a color rojo** e indica el coste aproximado por ronda (`Pago ~X,XX €/ronda`).
- **Saturación temporal `503`:** tanto el escritor (`gemini-4-hydrogen`) como los revisores y continuidad global (`gemini-3.1-flash-lite`) ejecutan hasta **3 reintentos espaciados (`30 s → 60 s → 120 s`)** conservando el progreso guardado si Google sigue saturado.

---

## 5. Exportación Automática, EPUB 3.0, Print 6×9" y Concept Art

- **Guardado automático al exportar e indicador de sincronización:** cada vez que descargas un `.pdf`, `.docx` o `.epub`, el archivo se guarda automáticamente en `libros/` (sobrescribiendo el anterior) **y además se guarda y sincroniza el proyecto completo** en local (y en la nube en modo remoto). El botón **`Guardar en Proyecto`** de la cabecera se muestra en **verde (`Al día`)** cuando todo está guardado y sincronizado, y en **amarillo** cuando hay cambios pendientes.
  - Capítulos individuales: `libros/libro-{N}/capitulos/` *(o `universes/<id>/libros/libro-{N}/capitulos/` en otros universos)*.
  - Libro completo y escaletas: `libros/libro-{N}/`.
- **Edición Digital (`EPUB 3.0`):** disponible en **Exportación y Cierre**, genera archivo `.epub` válido (`mimetype` sin compresión primero, `OPF`, `nav.xhtml`, `toc.xhtml`) preservando tipografía española (`« »`, `—` y `* * *`).
- **Edición Física (`Print 6×9"`):** genera PDF maquetado `152.4 × 228.6 mm` con *gutter* interior dinámico según páginas, márgenes espejados par/impar e inicio de capítulo en página impar (recto).
- **Arte Conceptual (`Concept Art`):** galería y plantillas de prompts en **Exportación y Cierre**, almacenados de forma atómica y segura en `libros/libro-{N}/concept-art/` con `metadata.json` UTF-8/UTC.

---

## 6. Motor Multi-Universo y Estructura de Carpetas

El sistema separa el **Motor Editorial** (reglas de calidad `2A/2B`, citas de evidencia, cuota, reintentos y exportadores) de los **Datos de cada Universo**:

```text
data/
├── orquestador_saga_claire_y_ethan_cloud.json   # Espejo compatible de claire-y-ethan
├── universes/
│   ├── index.json                               # Índice ligero L0/L1 (sin payloads pesados)
│   ├── claire-y-ethan/state.json                # Estado L2 de Trilogía Claire y Ethan
│   └── <nuevo-universo>/state.json              # Estado L2 aislado de nuevos universos
├── recovery/                                    # Respaldos automáticos pre-migración / pre-pull
└── reviews/                                     # Dictámenes 2A/2B y auditorías Word/PDF
libros/                                          # Manuscritos y exportaciones de claire-y-ethan
universes/<nuevo-universo>/libros/               # Manuscritos y exportaciones de otros universos
```

- Desde la cabecera puedes crear universos nuevos (`+ Nuevo Universo`) con ID validado (`^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])$`, rechazando nombres reservados de Windows). Cada universo hereda automáticamente las reglas editoriales universales sin arrastrar nombres propios de *Claire y Ethan*.

---

## 7. Acceso Remoto Protegido (Google L2) y Sincronismo Anti-Machaque

### Configuración en `.env` (ver `.env.example`)
- **En local (sin login):** `AUTH_MODE=local` *(o sin definir)*.
- **En despliegue online (protegido con Google):**
  - `AUTH_MODE=remote` *(fail-closed: rechaza erratas al arrancar)*.
  - `ALLOWED_GOOGLE_EMAILS=tu-correo@gmail.com` *(lista blanca estricta verificada en servidor)*.
  - `FIREBASE_PROJECT_ID=gen-lang-client-0346727712`
  - `FIREBASE_STORAGE_BUCKET=gen-lang-client-0346727712.firebasestorage.app`
  - `VITE_FIREBASE_*` *(configuración web del proyecto Firebase)*.
- **Reglas Firebase Nivel `L2`:** los archivos [`firestore.rules`](firestore.rules) y [`storage.rules`](storage.rules) deniegan todo por defecto, exigen `email_verified == true`, aislamiento por `uid` y presencia del correo en `allowed_users/{email}`.
- **Seguridad del token:** el ID Token de Google se guarda **solo en memoria** (`inMemoryPersistence`, renovado automáticamente con `onIdTokenChanged`, cero tokens o roles en `localStorage`).

### Puesta en marcha online en Firebase (`gen-lang-client-0346727712`)
El repositorio ya incluye `.firebaserc`, `firebase.json`, `apphosting.yaml`, `Dockerfile`, `.dockerignore`, `firestore.rules` y `storage.rules`:
1. **Activar Cloud Firestore** (y crear la base `(default)`): https://console.firebase.google.com/project/gen-lang-client-0346727712/firestore
   - Añade el documento de lista blanca `allowed_users/eltoni6699@gmail.com` (por ejemplo con `{ "allowed": true }`).
2. **Activar Firebase Storage:** https://console.firebase.google.com/project/gen-lang-client-0346727712/storage
   - Después despliega las reglas L2 desde PowerShell:
     ```powershell
     firebase.cmd deploy --only firestore:rules,storage:rules
     ```
3. **Conectar App Hosting** a la rama `feat/v1.1-ipo-universes-firebase` y cargar los secretos `GEMINI_API_KEY` y `GEMINI_API_KEY_FALLBACK`: https://console.firebase.google.com/project/gen-lang-client-0346727712/apphosting
   - Con esto tendrás la URL HTTPS pública protegida exclusivamente por `eltoni6699@gmail.com` (`AUTH_MODE=remote`).

### Sincronismo de versiones anti-machaque (`409 Conflict`)
- Endpoints: `GET /api/sync/status?universeId=<id>` y `POST /api/sync/reconcile`.
- Antes de subir o descargar entre Local y Nube, compara `localRevision`, `remoteRevision`, `lastSyncedRevision` y progreso de capítulos/validaciones:
  - Si ambos han cambiado o una copia local menos avanzada intenta sobrescribir una versión más avanzada, el servidor bloquea con **`409 Conflict`** y abre el modal **Local vs. Nube** para elegir explícitamente qué versión conservar (creando respaldo automático en `data/recovery/` antes de descargar).

---

## 8. Comprobación de Word/PDF y Contrastes Editoriales 2A/2B

- **Comprobar Word y PDF · 0 tokens:** lee los `.docx` y `.pdf` de `libros/libro-N/capitulos/`, comprueba huella SHA-256, palabras y diferencias con el manuscrito actual.
- **Revisar Word/PDF + coherencia global · IA:** solo llama a Flash-Lite si todos los archivos existen y coinciden, reutilizando informes cuando no hay cambios.
- **Contrastes documentados `2A`/`2B`:** `2A` verifica cronología, conocimiento del POV y escaleta; `2B` verifica nombres y estilo, citando identificadores reales `M` (manuscrito) y `S` (fuentes). Se eximen automáticamente contextos formales acreditados (firmas, cartelas de exposición, correos oficiales, rótulos).

---

## 9. Pruebas, Verificación y Versiones (Tags en GitHub)

### Comandos de verificación
```powershell
npm.cmd run lint                    # Comprobación estricta TypeScript (tsc --noEmit)
npx.cmd tsx --test tests/*.test.ts  # Suite completa (89/89 pruebas reales en sandbox)
npm.cmd run build                   # Compilación de producción en dist/
```

### Puntos de referencia (Tags en GitHub)
- **`v0.9.0-first-functional`:** primera versión funcional en modo local (Libro 1 Cap. 1–6).
- **`v1.0.0-stable`:** estado estable previo a la transformación `v1.1` (Libro 1 Cap. 1–19, respaldo gratuita/pago, guardado automático en `libros/`).
- **`v1.1.0-ipo-universes`:** hito `v1.1a + v1.1b` (Frost Glassmorphism Zero-CDN, IPO centrado, EPUB 3.0, Print 6×9", Concept Art y Motor Multi-Universo).
- **`v1.1.0-final`:** añade `v1.1c` (acceso remoto Google L2, sincronismo anti-machaque `409`, reglas Firebase L2 y documentación completa).
- **`v1.2.0-final`** *(rama `feat/v1.1-ipo-universes-firebase`)*: web online activa en Firebase App Hosting (`https://orquestador-saga--gen-lang-client-0346727712.europe-west4.hosted.app`), barra de progreso en vivo con `%` y tiempo `m:ss`, guardado automático completo al descargar e indicador verde/amarillo en **`Guardar en Proyecto`**.

---

## 10. Solución de Problemas

1. **No abre http://localhost:3000:** ejecuta `Iniciar.cmd`; si el proceso no responde, ejecuta `Reiniciar.cmd`.
2. **El puerto `3000` está ocupado por otra terminal:** detén el proceso previo con `Ctrl + C` antes de usar `Iniciar.cmd`.
3. **No ves cambios visuales tras actualizar el código:** ejecuta `npm.cmd run build`, reinicia el servidor y pulsa **`Ctrl + F5`**.
4. **Logs del servidor:** disponibles en `.runtime/server.log` y `.runtime/server-error.log`.
