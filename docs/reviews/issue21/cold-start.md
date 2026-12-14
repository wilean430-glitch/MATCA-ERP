# Issue21: recuperación en arranque frío de PWA

Base main65c8ac6; rama fix/offline-cold-start-20261214. Wilean autorizó corrección, pruebas y PR; sin merge, despliegue ni Supabase.

## Diagnóstico y límites
El fallo del teléfono reportado por Frijol es login con Failed to fetch tras reabrir sin red. No se ha inspeccionado el almacenamiento ni el proceso del Android de Wilean: no se afirma saber si allí faltaba una sesión, estaba vencida, había otra partición/origen o falló una renovación. No se reconstruyen credenciales inexistentes.
Se reprodujeron dos defectos de main con SDK real, repositorioAuth/IndexedDB real y service worker de producción compilado: con navigator.onLine=true y red caída, una sesión ausente termina en login; una sesión aún vigente dentro del margen de renovación del SDK no recupera el perfil. Las pruebas anteriores sustituían el SDK y bloqueaban service workers, por eso no demostraban el arranque real de PWA. También se revisó el SDK: SIGNED_OUT puede emitirse al descartar almacenamiento inválido durante inicialización, sin acción del usuario.

## Corrección
- Ante sesión nula, comprobar que el servidorAuth responde antes de ofrecer login; comprobación cancelable de5s. Endpoint público documentado: https://supabase.com/kb/troubleshooting/how-do-i-check-gotrueapi-version-of-a-supabase-project-lQAnOR . No envía correo, contraseña o token de usuario; usa la clave pública ya configurada.
- Ante fallo de transporte/plazo del SDK, confirmar red caída y restaurar solamente la sesión vigente que todavía exista y no tenga marca de rechazo. Nunca extender vigencia ni rescatar una sesión eliminada por el SDK.
- Cargar el perfil local solo del mismo usuario y conservar los bloqueos401/403. Un rechazo real no se clasifica como caída de red.
- Distinguir el SIGNED_OUT de inicialización de una salida posterior. Sin sesión utilizable y sin red se muestra Reintentar; no se habilita contenido.
- Login que pierde red reinicia la comprobación segura, sin mostrar Failed to fetch. Reconexión/foco comprueba salud antes de interrumpir trabajo offline; sin recuperar red conserva el trabajo válido.

Archivos de app: AuthProvider.tsx, LoginPage.tsx, nuevo authConnectivity.ts. Pruebas y registros en porteros existentes; vercel.json excluye solo esta rama. Sin cambios funcionales a ventas, inventario, Reportes, esquemas o dependencias. Sin credenciales nuevas, .env ni datos reales.

## Evidencia
pwa-red.log y near-refresh-red.log conservan fallos del candidato base. Se corrigió primero el montaje de la prueba (registroPWA antes del await de sembrado) para usar el mismo orden del arranque de main. La prueba usa navegador persistente: inicia con SDK real y servidor falso, instala el service worker real con sus assets, cierra todo el navegador y vuelve a abrir el mismo almacenamiento sin red. Se preserva una venta y su cola ficticia. No es un teléfono Android físico ni un Supabase real.
Primera pasada corregida:4 casos PWA y33 regresiones de navegador aprobadas. Se añaden sesión vencida y login que pierde red. Los verificadores finales aún están pendientes; se completarán antes de commit/push. No se cuenta npm run verify completo si no se ejecuta.

## Prueba pendiente de campo
Wilean debe probar desde el mismo icono/PWA y origen donde inició sesión: sincronizar con red, modo avión, cerrar y reabrir, comprobar perfil y avance; reconectar y verificar sincronización sin duplicar. Si falta sesión o venció, debe pedir conexión/Reintentar. Si persiste, obtener diagnóstico de versión/origen/estado de sesión sin exportar tokens ni contraseñas. Issue21 permanece abierto hasta esa confirmación.

## Resultado final antes del commit
- npm run build aprobado, incluyendo TypeScript; npm run lint aprobado.
- npm run test:sync123 aprobadas,0 fallidas,sourceUnchanged=true (sync.log).
- Regresiones previas33/33 en browser-final.log.
- PWA6/6 con SDK real y navegador cerrado/reabierto en pwa-verified.log; repetida6/6 con el mismo preload de seguridad del verificador central en pwa-guarded.log. Se comprobaron cero pageerror no controlados y preservación de venta/cola. La invocación inicial del preload falló por escape de ruta en NODE_OPTIONS; se corrigió la invocación, sin cambiar el guard.
- Verificadores quality-gate y tooling aprobados. No se ejecutó npm run verify completo: no se cuentan sus demás pruebas visuales como aprobadas.
- El SDK y SW son reales; Auth REST responde con datos ficticios, no con Supabase de producción. Android físico continúa pendiente.
- No se amplió ningún timeout existente ni se desactivó ninguna prueba. El nuevo probe tiene5s; la prueba PWA nueva tiene límite240s por sus seis procesos de arranque.
Evidencias locales ignoradas bajo outputs/cold-start y outputs/cold-pwa. El resultado del hook de push y GitHub CI se reporta por separado en el Issue.
