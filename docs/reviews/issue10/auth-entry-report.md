# Issue10 — entrada verificada con recuperación

Base49ea4628382350bf47adfa68f0b38e69b59f53cb; rama fix/quitar-timeout-login-20261209. Wilean autorizó completar aviso+Reintentar tras reproducir condición de parada; Frijol confirmó ampliación en issuecomment7658546056. No main, despliegue, Supabase ni datos reales.

## Antes y después
AuthProvider tenía dos timers que liberaban isLoading sin resultado (bloques originales328–333 y408–413). getSession podía seguir pendiente con user=null y llevar a login, o el perfil seguir pendiente sin roles. Una copia temporal que solo quitó esos timers pasó5 escenarios normales, pero quedó esperando después de60s si getSession nunca concluía. Se reportó la condición antes de implementar; la ampliación fue autorizada expresamente.

Ahora:
- Sesión: espera controlada30s, AuthProvider:388. Solo un resultado válido o evento real puede cambiar identidad/sesión y habilitar la carga del perfil. Se revisa también error retornado por el SDK; no se interpreta como sesión vacía.
- Perfil: espera global45s, AuthProvider:353, compatible con las consultas individuales de10s existentes. Solo un perfil verificado, perfil offline válido ya admitido o ausencia de sesión realmente comprobada libera el gate.
- Plazo/rechazo/fallo muestra entryError, manteniendo isLoading=true: nunca autoriza contenido ni fuerza sesión=null. AuthGuard y LoginPage priorizan AuthRecovery antes de loading/redirección.
- Reintentar, AuthProvider:199, verifica otra vez getSession y perfil. Invalida espera/respuestas antiguas, evita reutilizar una promesa bloqueada y evita doble solicitud por doble clic.
- waitForAuthEntry es lógica de espera cancelable; rechaza con motivo timeout/cancelled y limpia su timer/listener. No accede a datos ni borra sesión, caché o IndexedDB. El aborto real de fetchRestWithTimeout se mantiene íntegro; hash SHA256 normalizado del cuerpo:b68aaa690ba0e434ba049d5ec178af754f399cf322c90278c318c2ccf11595a1. AUTH_TIMEOUT_MS=10000 sigue siendo necesario para ese aborto HTTP y no se elimina.
- Renovación de la misma cuenta sigue en segundo plano, sin desmontar la pantalla. Cambios reales de cuenta/signout invalidan las respuestas anteriores; se conservan permisos y protección de cuenta inactiva.
- Se mantiene el perfil offline existente cuando getSession ya entrega una sesión válida. NO se implementa reconstrucción/entrada offline nueva desde tokens guardados: Frijol lo reservó para otro Issue.

## Archivos y alcance
AuthProvider, AuthGuard, LoginPage, nuevos authEntryWait.ts y AuthRecovery.tsx; componente usa login-page/login-panel/login-form actuales, sin CSS nuevo. Prueba unitaria y navegador permanentes, registros en porteros existentes, docs y exclusión de despliegue de esta rama en vercel.json. Sin dependencias, cambios a ventas/stock/rutas/Sync de negocio, esquemas ni secretos.

## Pruebas antes de portero completo
- Helper primero rojo por ausencia del adaptador; luego3 grupos verdes: resolución/rechazo/plazo y resultado tardío; cancelación/reintento supersedido; hash del aborto HTTP y ausencia de cualquier timer que llame setIsLoading(false).
- AuthProvider/AuthGuard/LoginPage reales compilados con reloj, sesión, HTTP y caché ficticios; IndexedDB local de prueba y marca de sesión comparados antes/después, red real excluida.21 escenarios aprobados:normal;sesión>10s;perfil>10s con consultas de6s;sesión realmente vencida;offline con perfil válido;offline sin perfil;sesión bloqueada+retry+doble clic+respuesta vieja;rechazo;SDK error;cache bloqueada y respuesta vieja;escritura tardía sin roles;aborto HTTP legítimo;login directo;vista móvil390px;StrictMode/renovación sin desmontar;evento de sesión idéntica tras error;cambios rápidos A→B→A y anónimo→cuenta→anónimo;desmontaje sin aplicar respuesta tardía. También captura1440px en login directo. No son pruebas de un teléfono físico.
- La primera corrida detectó un fallo real: una escritura tardía de caché en el camino sin roles podía borrar el aviso tras el plazo (late cache write cleared the recovery error). Se añadió comprobación isCurrent después del await; la regresión volvió a pasar y se conservó el log rojo.
- TypeScript y lint iniciales aprobaron. Evidencias locales ignoradas:outputs/issue10/helper-*.log,typecheck-first.log,browser-first.log,browser-second.log,review-red.log,browser-third.log y outputs/auth-entry-browser/results.json,recovery-390.png,recovery-1440.png.

## Verificación final
El portero completo npm run verify terminó aprobado:135 aprobadas,0 fallidas,0 pendientes,0 omitidas,sourceUnchanged=true,833245 ms. Incluye lint, TypeScript, compilación y las regresiones de navegador. Evidencia: outputs/issue10/verify-final.log y outputs/quality/report.json. Los controles explícitos build/test:sync previos a commits y hook se registran aparte. La suite unitaria se registra en test:sync (ahora120 suites); la de navegador en el manifiesto local (ahora135 checks), siguiendo la separación existente: CI no instala navegador y no se le añade dependencia nueva.

## Revisión y prueba posterior
Revisión independiente encontró un evento de sesión idéntica que podía borrar el error sin repetir perfil, dejando otra espera. Se reprodujo (timeout de la comprobación de acceso), se cambió el gate a generación de identidad validada y se fuerza comprobación acotada si falta validar esa generación. Las3 regresiones nuevas pasaron. El revisor confirmó resuelto el caso de identidad solicitado. Tras autorización de merge/publicación, Wilean prueba en teléfono con conexión lenta: espera por sesión/perfil, error visible si no concluye, Reintentar conserva la ruta y el avance. Una sesión realmente vencida pide login. Este PR no se une, publica ni cierra automáticamente.

## Fallo de calendario del portero encontrado
La primera ejecución verify terminó134 aprobadas/1 fallida,0 pendientes u omitidas,sourceUnchanged=true. Error exacto: locator.click: Timeout30000ms, buscando dialog→button Mañana (test-route-close-review-browser.mjs:42). Era sábado: RecoveryDateChoice correctamente muestra Próximo día laborable cuando mañana es domingo. El fixture sustituye por completo AuthProvider, de modo que esta falla de fecha no ejecuta la nueva entrada. Se ajusta solo la prueba para ambos rótulos válidos y se refuerza comprobando aria-pressed y envío habilitado; no se cambia código de Reprogramaciones. Se conserva evidencia roja en outputs/issue10/verify-first-failed.json y calendar-fixture-first-failed.log.

## Comprobación adicional del SDK y repetición de fallos
Se comprobó en GoTrueClient._emitInitialSession que un error puede emitir INITIAL_SESSION con sesión null. Una regresión primero falló al no aparecer Reintentar. Ahora ese evento ambiguo espera el resultado explícito de getSession; dos casos distinguen error y sesión realmente vacía. El navegador aprobó los21 escenarios en initial-session-green.log.
Una ejecución completa de Sync tuvo116 aprobadas y4 fallidas: tres ETIMEDOUT y una comparación de proyección. Se repitieron individualmente con los límites existentes: current-journey-visit, server-conflict-contract, local-recovery y sync-snapshot-projection aprobaron. No se modificó Sync ni se ampliaron plazos. La causa de esos fallos no quedó demostrada; la aprobación final depende de repetir la batería completa.

## Controles explícitos y revisión final
Primer commit2e141f7 (solo fixture de calendario): npm run build exit0; npm run test:sync120 aprobadas,0 fallidas,sourceUnchanged=true. Logs build-commit1.log y sync-commit1.log. El revisor independiente comprobó también la nueva guarda INITIAL_SESSION-null y no encontró problema concreto; revisión solo lectura, sin sustituir las pruebas.

Segundo control previo al commit funcional: npm run build exit0; npm run test:sync120 aprobadas,0 fallidas,sourceUnchanged=true. Evidencias build-commit2.log y sync-commit2.log. No se hicieron cambios de código entre las validaciones finales.
