# Issue10 — espera de entrada y recuperación: Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans task-by-task.

**Goal:** Quitar los dos desbloqueos silenciosos de10s y ofrecer error/reintento si la comprobación no termina, sin borrar sesión ni datos.
**Architecture:** Un plazo lógico por fase con cancelación y guardas de respuesta vieja. AuthProvider solo libera acceso tras verificar sesión y perfil; error recuperable bloquea contenido y conserva ruta. Componente compartido en AuthGuard/LoginPage con estilo MATCA existente.
**Spec:** Issue10 y ampliación autorizada por Wilean en este chat; confirmación Frijol issuecomment7658546056. Base49ea4628382350bf47adfa68f0b38e69b59f53cb; rama fix/quitar-timeout-login-20261209, worktree aislado existente. Sin main ni despliegue.

## Archivos antes de editar
- src/app/providers/AuthProvider.tsx: resolver getSession/error SDK; separar pendiente/error/resultado válido; reintento completo, invalidación de respuestas antiguas; conservar fetchRestWithTimeout íntegro y AUTH_TIMEOUT_MS porque lo usa.
- src/features/auth/authEntryWait.ts: espera lógica cancelable, error fijo de plazo, sin datos ni repositorios.
- src/features/auth/AuthRecovery.tsx: aviso y botón compartidos con login-page/login-panel/login-form; sin CSS nuevo ni cambios de negocio.
- src/features/auth/AuthGuard.tsx y src/pages/LoginPage.tsx: error antes de loading/redirect; solo sesión realmente ausente puede llevar a login. Ruta y formularios conservados.
- scripts/test-auth-entry.cjs y scripts/test-auth-entry-browser.mjs: helper y flujos reales con servicios/caché/reloj ficticios. Registrar unidad en test:sync/manifiesto y navegador en manifiesto local; no introducir dependencia de navegador en CI que hoy no lo instala.
- vercel.json: bloquear solo despliegue de esta rama.
- Este plan e informe docs/reviews/issue10/auth-entry-report.md: decisiones y evidencia.

## Decisiones y límites
- Sesión30s, perfil45s; permiten>10s legítimos y hasta3 peticiones de10s en perfil. Agotar plazo produce error visible, nunca sesión=null ficticia ni setIsLoading(false) por reloj. No borrar tokens/cachés/IndexedDB ni recargar página automáticamente.
- Error del SDK, rechazo, perfil fallido o caché bloqueada son recuperables y no equivalen a sesión vencida. Reintentar invalida intento anterior, no reutiliza promesa bloqueada y no permite que respuestas viejas cambien cuenta/roles.
- Renovación del mismo usuario sigue en segundo plano, sin reinstalar páginas por carga global; cierre de sesión/cambio real de cuenta siguen invalidando identidad. Conserva restricciones de cuenta inactiva y roles.
- No implementar nuevo acceso offline a partir de sesión guardada: ese es otro Issue según Frijol. Mantener el perfil offline autenticado existente.
- Sin Supabase, migraciones, secretos, dependencias, ventas, inventario, Sync de negocio o cambios de datos reales.

## Pasos
- [ ] Reproducir fallo antes del código (entrada lenta y espera sin fin ya reproducidas en fixture temporal, aún sin editar producción).
- [ ] Agregar regresión roja de espera/reintento y helper.
- [ ] Implementar fases y aviso mínimo; probar normal/lenta/vencida/offline/error/reintento/SDK error/caché bloqueada/respuesta vieja/StrictMode/doble clic/desmontaje/renovación.
- [ ] Revisión independiente y correcciones concretas con pruebas.
- [ ] Build→test:sync→lint, antes del commit/push; hook sin bypass. UI ficticia móvil/escritorio.
- [ ] Commit coherente pequeño, push rama, PR para Frijol y reporte Issue10 con CI. No merge ni deploy, no cerrar Issue.

Ruling de revisión: distinguir generación de identidad validada de usuario nullable; null también puede ser resultado verificado. Un evento de sesión igual solo omite perfil si su generación ya está validada; en caso contrario empieza una comprobación acotada explícita. Reproducido en rojo y cubierto con3 casos verdes.
