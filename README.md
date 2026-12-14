# MATCA ERP

Sistema privado de MATCA para ventas, inventario, rutas, producción y reportes. Usa React18, Vite, TypeScript, Supabase y PWA; se publica mediante Vercel cuando Wilean lo autoriza.

## Preparar el entorno

Usar Node.js24, como el CI, y npm. Instalar las dependencias fijadas en package-lock.json:

```sh
npm ci
```

Configurar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY únicamente en el entorno local o de hosting. No versionar archivos .env ni claves. No usar credenciales ni datos de clientes en pruebas. La configuración de Vite revisada es vite.config.ts.

## Comandos disponibles

| Comando | Uso |
|---|---|
| npm run dev | Servidor de desarrollo; configuración del proyecto en puerto5173. |
| npm run build | Comprueba tipos de cliente/servidor y genera dist mediante scripts/build-candidate.mjs. |
| npm run test:sync | Ejecuta las regresiones registradas de sincronización y negocio con fixtures. |
| npm run lint | Revisa los errores de código configurados para src, api y server. |
| npm run typecheck | Comprueba TypeScript sin generar la aplicación. |
| npm run preview | Sirve la compilación local para revisión. |
| npm run verify | Verificador amplio de calidad; sus resultados no sustituyen una prueba física. |

## Cómo trabajar sin romper lo anterior

- Trabajar en una rama aparte; nunca directamente en main.
- Un tema por commit pequeño. Antes de cada commit y push, ejecutar build y test:sync; ejecutar también lint. Si falla un control, corregirlo antes de subir.
- El CI se ejecuta en cada push y en cada PR hacia main. Mantener también el hook pre-push instalado por npm ci mediante prepare; no saltarlo.
- Abrir PR para revisión de Frijol. Nada se une a main ni se publica sin el va explícito de Wilean. Subir una rama no autoriza desplegarla.
- No usar --force ni reescribir la historia. No borrar los respaldos locales; work, outputs y .npm-cache quedan fuera de Git.
- Los cambios de base van en migraciones nuevas, revisadas antes de aplicarlas. No modificar datos reales ni aplicar SQL manual de producción.
- Las funciones de Supabase y las migraciones requieren autorización separada para desplegarse/aplicarse; un PR no las publica.

## Qué significa pasar las pruebas

Compilar, pasar las regresiones y funcionar en un Android real son comprobaciones diferentes. Los logs de pruebas locales se guardan bajo outputs, que no se sube a Git. No dar por estabilizada la aplicación solo porque compila.

La entrada offline requiere la PWA previamente descargada, una sesión vigente ya iniciada en ese dispositivo y el perfil local correspondiente. No extiende la vigencia ni permite entrar con credenciales inexistentes. Al volver la conexión se comprueba el acceso y se sincroniza el trabajo pendiente.

Consultar AGENTS.md y las instrucciones del Issue asignado para el alcance, las restricciones y el reporte a Frijol.
