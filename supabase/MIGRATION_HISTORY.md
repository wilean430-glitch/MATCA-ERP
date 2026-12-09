# Historial de migraciones de MATCA

Esta revisión ordena archivos locales. No instala cambios ni modifica el historial o los datos de Supabase.

## Carpeta que utiliza la CLI

`supabase/migrations/` contiene las 73 migraciones registradas en el proyecto `kvccjejzoyboeombabhs` al preparar esta revisión. Sus versiones y nombres corresponden al historial remoto. Se conservaron los SQL originales equivalentes y se recuperaron los 13 archivos que faltaban, mediante `supabase migration fetch` en una carpeta aislada.

`supabase/migration-history.json` conserva la lista remota, comprobantes del contenido y la ubicación de cada uno de los 89 archivos originales. Las 52 diferencias de versión se resolvieron en los nombres locales; no se usó `migration repair`.

## Archivo histórico que NO se debe volver a aplicar

- `migration-archive/legacy/`: 28 archivos anteriores al historial remoto actual.
- `migration-archive/superseded/`: el borrador anterior de Reprogramaciones.

Los archivos se movieron sin borrar su contenido. No se deben copiar otra vez a `migrations/` ni pasar como pendientes a `db push`.

Reprogramaciones sigue instalada mediante `20261207191606_visit_recoveries_combined_compatible.sql`. Las pruebas de la versión antigua leen explícitamente su archivo histórico; las pruebas de compatibilidad siguen comprobando la versión vigente.

Los scripts antiguos `prepare-*`, `finalize-*`, `apply-*` y auditorías de revisiones anteriores son herramientas históricas, no el procedimiento para publicar migraciones. Pueden contener nombres de archivo antiguos; no deben ejecutarse para reconstruir esta carpeta.

## Comprobaciones antes de una futura actualización

1. `node scripts/test-migration-history.cjs`: comprueba nombres, duplicados, contenido instalado, conservación del archivo histórico y Reprogramaciones. También se ejecuta desde `npm run test:sync` y `npm run verify`.
2. `supabase migration list --linked`: compara las versiones locales con las remotas.
3. `supabase db push --linked --dry-run`: muestra pendientes sin aplicarlos. No quitar `--dry-run` sin la autorización correspondiente.
4. Ejecutar compilación y pruebas antes de guardar o subir cambios.

No se autoriza ninguna publicación por ejecutar estas comprobaciones. Esta revisión no ejecuta `db push` sin `--dry-run`, `db reset`, `db pull`, `migration repair`, SQL de escritura ni cambios de producción.

## Base histórica y próximos cambios

El historial remoto comienza en octubre de 2026 y presupone tablas creadas antes. Estas 73 migraciones **no son una receta para crear MATCA desde una base vacía**. Los 28 archivos antiguos se conservan como referencia; no se inventa ni se aplica una nueva base inicial.

Las migraciones futuras deben crearse con `supabase migration new`, tener una versión posterior al último registro y someterse a revisión. El verificador permite nuevos archivos posteriores y los informa como futuros, sin afirmar que ya están instalados. Los archivos ya instalados se mantienen inmutables; una corrección se realiza en otra migración.

La captura de `migration-history.json` es evidencia de esta revisión, no una conexión automática a producción. Las comprobaciones remotas de una publicación futura deben hacerse nuevamente.

Referencia: [gestión de migraciones de Supabase](https://supabase.com/docs/guides/deployment/database-migrations).
