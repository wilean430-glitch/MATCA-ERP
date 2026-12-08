# AGENTS.md — MATCA-ERP

## Regla de inicio (lo primero en cada sesión)

1. Revisa los Issues abiertos en GitHub (wilean430-glitch/MATCA-ERP). Son
   las tareas que deja Frijol (Muse). Empieza por el Issue abierto más
   antiguo, salvo que un Issue diga que es urgente (P0).
2. Si no hay Issues abiertos, no inventes trabajo: pregunta a Wilean qué
   sigue, o sigue el plan de estabilización (ver "Orden de trabajo").
3. Cuando termines una tarea, deja el resultado escrito en el Issue (rama,
   commits, build, pruebas) y, si aplica, abre un Pull Request. No cierres
   el Issue tú: lo cierra Frijol después de verificar.

## Comunicación

- Frijol (Muse) supervisa desde GitHub: lee el repo, crea Issues con la
  tarea exacta, revisa PRs y deja comentarios. No escribe código.
- Wilean autoriza los merges a main. Nunca juntes nada con main sin que él
  diga "va".
- Codex ejecuta en la laptop de la empresa: corre build y pruebas, trabaja
  en ramas, sube el resultado.

## Reglas de trabajo (nunca se rompen)

- Un cambio = una rama nueva. Nunca trabajes directo en main.
- Commits pequeños, uno por cambio, con mensaje claro.
- Antes de cada push: `npm run build` y `npm run test:sync` deben pasar.
  Si fallan, no subas.
- Nunca `--force`, nunca reescribas historia.
- Nunca toques `.env`, nunca subas secretos o contraseñas.
- No apliques SQL manual a producción. Las migraciones van en archivos y
  se revisan antes.
- No desactives pruebas para que el build pase.
- No uses datos reales de clientes para probar.
- No declares un problema resuelto sin evidencia (build + pruebas +
  verificación).

## Orden de trabajo (estabilización)

1. CI (portero): GitHub Actions con build + typecheck + lint + test:sync.
   Rama `chore/github-actions-ci-20261208`. No juntar con main hasta
   revisar la primera corrida.
2. Paso 3: re-encolar movimientos de inventario (`syncProcessor.ts`).
3. Paso 2: cerrar (migraciones en Supabase).
4. Paso 4: validar stock en el servidor al crear la venta.
5. Paso 5: ErrorBoundary + captura local de errores.
6. Monitoreo (Sentry) + clasificación P0–P3.
7. Monitoreo operativo, RUNBOOK de recuperación, Pasos 6–8, Playwright
   al final.

## Reporte al terminar

En el Issue o PR escribe: rama, hash de commits, resultado de build y
pruebas, enlace a la primera corrida de CI si aplica, qué quedó pendiente
y qué debe probar Wilean en el teléfono. Si algo falló, escribe el error
exacto.

## Datos del proyecto

- Repo: wilean430-glitch/MATCA-ERP. App: React 18 + Vite + TypeScript +
  Supabase + Vercel (PWA).
- La venta en campo se hace en Operación o en una visita; `/ventas` es solo
  para Administrador y redirige. Reportes solo los ven Administrador y
  Supervisor.
