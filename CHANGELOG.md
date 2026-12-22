# Changelog

## [v1.2.0-final] - 2026-12-22
### Added
- **Despliegue online activo en Firebase App Hosting (`europe-west4`):** https://orquestador-saga--gen-lang-client-0346727712.europe-west4.hosted.app (`authMode: remote`, `authRequired: true`, `allowed_users/eltoni6699@gmail.com`).
- **Cloud Firestore (`eur3`), Firebase Storage (`US-EAST1`), Secret Manager (`GEMINI_API_KEY`, `GEMINI_API_KEY_FALLBACK`) y reglas L2 desplegadas.**
- **Barra de progreso en vivo (`src/App.tsx`):** porcentaje (`%`), contador de tiempo (`m:ss`), tono ámbar en reintentos `429`/`503`, botón `Ver log en vivo` y `Detener` para cualquier operación larga.
- **Guardado completo automático al exportar (`Phase2ProductionView.tsx`, `ExportAndCloseView.tsx`, `App.tsx`):** al descargar PDF/Word/EPUB se guarda automáticamente el proyecto en local y nube.
- **Indicador de sincronización en `Guardar en Proyecto` (`TopBar.tsx`):** verde (`Al día`) cuando está guardado y sincronizado, amarillo cuando hay cambios pendientes.
### Fixed
- Alineado `esbuild` a `^0.28.0` y movido `tsx` a `dependencies` en `package.json` para compatibilidad con `npm prune --production` de Cloud Build.

## [v1.1.0-final] - 2026-12-22
### Added
- **Sub-fase `v1.1c` (Acceso Remoto Google L2 + Sincronismo Anti-Machaque):**
  - Middleware de autenticación remota (`server/remoteAuthMiddleware.ts`) con verificación RS256 contra certificados X.509 de Google, `email_verified`, lista blanca `ALLOWED_GOOGLE_EMAILS`, normalización de rutas `/api/*`, `AbortSignal.timeout(15s)` y modo local 100 % sin login (`AUTH_MODE=local`).
  - Política pura de conflictos (`src/services/syncConflictPolicy.ts`) y `CloudSyncService` (`server/cloudSyncService.ts`) con protección `409 Conflict`, respaldo automático `pre-pull` en `data/recovery/`, límite `gunzipSync` (32 MB) y verificación de integridad `stateRevision`.
  - Reglas Firebase Nivel `L2` (`firestore.rules`, `storage.rules`) con denegación por defecto y lista blanca `allowed_users/{email}`.
  - Puerta de login remoto (`RemoteAuthGate.tsx`) y modal comparativo Local vs. Nube (`SyncConflictModal.tsx`) en estilo Frost Glassmorphism.
  - 12 pruebas nuevas en `tests/v11cAuthAndSync.test.ts` (total suite: **89/89** en verde).
- **Sub-fase `v1.1b` (Motor Multi-Universo):**
  - Dominio `src/types/universe.ts` y `server/universeRepository.ts` con índice ligero `L0/L1` (`Map` en memoria O(1)), migración idempotente de `claire-y-ethan` con respaldo SHA-256, validación estricta de IDs y escrituras atómicas con temporales `UUID`.
  - Reglas editoriales compartidas en `src/services/editorialControls.ts` (nombres propios de *Claire y Ethan* acotados a `claire-y-ethan`).
  - Selector de Universo y modal `UniverseCreateModal.tsx` en la cabecera.
- **Sub-fase `v1.1a` (Frost Glassmorphism IPO + EPUB 3.0 + Print 6×9" + Concept Art):**
  - Rediseño Frost Glassmorphism luminoso Zero-CDN (`index.html`, `src/index.css`), eje único centrado (`1160 px`), `Registro de Agentes` en cajón desplegable, `Cuota` compacta, `Feedback` en penúltima posición y Fase 2 centrada en `ES`.
  - Exportador **EPUB 3.0** (`src/utils/epubExport.ts`), **PDF Print 6×9"** (`src/utils/pdfExport.ts`) y galería local de **Concept Art** (`/api/concept-art/*`).
- Documentación completa e indexada en `README.md`.

## [v1.0.0-stable] - 2026-12-22
- Libro 1 capítulos 1–19 redactados y exportados (`.md`, `.docx`, `.pdf`).
- Respaldo automático de cuota gratuita (`GEMINI_API_KEY`) a clave de pago (`GEMINI_API_KEY_FALLBACK`) con reinicio diario y botones en rojo con coste aproximado.
- Guardado automático en `libros/` al exportar PDF y Word (`POST /api/export/save-local`).
- Excepciones formales (`cartela`, `nombre completo`, etc.) y rangos largos en `src/services/editorialControls.ts`.

## [v0.9.0-first-functional] - 2026-12-17
- Primera versión funcional en modo local con sincronización en `data/`, Bitácora Cronológica y Libro 1 Cap. 1–6.
