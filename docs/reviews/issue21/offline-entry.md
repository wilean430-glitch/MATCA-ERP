# Issue21: entrada con sesión guardada

Rama feat/entrar-sin-internet-20261214 desde origin/main e2244fe. Autorizado por Wilean; no merge, despliegue ni Supabase.

## Plan y alcance
1. Leer exclusivamente la persistencia existente de Supabase del proyecto actual. Sin otra copia de credenciales, contraseñas ni cambios de esquema.
2. Admitir offline solamente sesión vigente (expires_at y exp del token) con identidad coincidente y perfil activo guardado del mismo usuario. Esto no verifica firmas JWT sin red ni sustituye la autorización del servidor: conserva la frontera de confianza del almacenamiento local del SDK y el perfil de este dispositivo. Un dispositivo modificado o su reloj alterado no equivale a verificación del servidor.
3. Mantener espera acotada, Reintentar, cancelación y separación de cuentas del Paso7. Con señal se usa el SDK; al recuperar señal después de entrada offline se revalida sesión y perfil, sin conceder acceso por caché si esa revalidación falla. Revocaciones remotas solo pueden conocerse con red. Sesión vencida requiere reconectar.
4. Pruebas ficticias del helper, AuthProvider real en navegador, venta local real en IndexedDB con servidor ficticio y portero completo.

Archivos: AuthProvider.tsx, nuevo offlineSession.ts, pruebas test-offline-session.cjs y test-offline-entry-sync.cjs, extensión test-auth-entry-browser.mjs, manifiestos existentes, vercel.json (solo bloqueo de despliegue de esta rama), este informe. Sin cambios funcionales a ventas, inventario, rutas o Reportes, sin migraciones ni dependencias.

## Evidencia inicial
Helper: rojo por archivo ausente; luego verde. Primera prueba navegador:29 casos aprobados, incluidos los21 previos. Regresión de rechazo401 al reconectar: roja (no aparecía Reintentar porque restauraba caché); corrección exige perfil del servidor al recuperar conexión. Venta ficticia/items/cobro con repositorios y motorSync reales + IndexedDB: persiste tras reapertura y se sincroniza una sola vez. No es un teléfono físico ni Supabase real.

## Validación final
Candidato final: npm run build aprobado (incluye TypeScript), npm run lint aprobado, npm run test:sync122 aprobadas/0 fallidas/sourceUnchanged=true; navegador33/33 en browser-background-green.log. Prueba de los verificadores test-quality-gate.cjs y test-verification-tooling.cjs aprobada. Evidencias ignoradas en outputs/issue21: build-candidate.log, lint-candidate.log, sync-candidate.log, helper-final.log, browser-background-green.log, quality-gate.log y tooling.log. No se ejecutó npm run verify completo en esta tarea: no se presentan sus demás pruebas visuales como aprobadas. No es prueba física Android.

Las regresiones rojas de rechazo, reapertura tras rechazo, vencimiento durante carga y remontaje se conservaron. Fueron problemas detectados y corregidos antes de subir, no pruebas omitidas. Ningún timeout se amplió y no se desactivó ningún control. Los avisos de tamaño de chunks/anotación de dependencia en build no impidieron la compilación; no se cambiaron esos módulos fuera de alcance.

## Prueba en teléfono antes de dar por cerrado
Con una sesión ya iniciada y datos descargados: modo avión, cerrar/abrir MATCA, abrir perfil, registrar venta ficticia en entorno de prueba, volver a abrir y comprobar persistencia; quitar modo avión y confirmar sincronización única. Probar también sesión vencida/sin perfil guardado (Reintentar). No hacer ventas de prueba en producción. Requiere tener la PWA y sus archivos previamente disponibles: la primera descarga de la app necesita conexión. Sincronizar y actualizar la sesión antes de salir; offline no extiende su vigencia.

## Protección adicional detectada durante pruebas
La prueba31 mostró que un401 al reconectar podía olvidarse al reabrir offline. Se prepara una marca local no secreta de rechazo, separada por proyecto y usuario. No contiene contraseña ni token; se borra solamente tras comprobar perfil y permisos con el servidor. La lectura offline y el evento del SDK consultan esa marca. Se conserva el fallo rojo para revisión. No se desactiva ninguna prueba ni se amplían plazos.


## Continuidad y vigencia comprobadas
Regresión de sesión vencida durante lectura lenta del perfil: roja y corregida con comprobación posterior a la lectura. Regresión de reconexión: detectó2 montajes frente a1 (la pantalla se reiniciaba); ahora la misma cuenta se valida en segundo plano con espera acotada y cancelación. Cambio de cuenta, rechazo o error siguen bloqueando el acceso. Navegador33/33 sobre este candidato, incluido el conteo de montajes. Evidencias locales: expiry-red.log, reconnect-mount-red.log, browser-background-green.log. Las ejecuciones de Sync previas122/122 no sustituyen la repetición sobre este último cambio.

