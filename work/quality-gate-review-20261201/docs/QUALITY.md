# MATCA: verificación central de calidad

Esta revisión implementa exclusivamente herramientas de pruebas. La base de aplicación es la versión publicada `2026.12.01-visit.start.1`. No autoriza publicar, cambiar datos reales ni aplicar SQL hospedado.

## Comando único

Desde esta carpeta candidata, ejecutar:

```powershell
npm run verify
```

Desde otra carpeta puede utilizarse `npm --prefix RUTA_ABSOLUTA_DE_ESTA_CARPETA run verify`. El verificador determina la carpeta candidata desde su propio archivo y ejecuta cada comprobación allí; no elige silenciosamente otro código según el directorio desde el que se invoque.

Utiliza las dependencias ya instaladas y no instala paquetes. El entorno no recibe credenciales de Supabase, Vercel o bases de datos. Las pruebas registradas utilizan fixtures, IndexedDB desechable o PGlite. Las pruebas de navegador sustituyen acceso remoto por datos ficticios y bloquean solicitudes externas. El guard existente rechaza lecturas de código de otra copia y solicitudes HTTP externas; únicamente permite loopback para los servidores de prueba. Este control complementa la revisión de los scripts; no es un aislamiento del sistema operativo frente a scripts maliciosos.

## Controles y evidencia

`scripts/quality-manifest.json` registra controles críticos con identificadores únicos: autopruebas del verificador, lint, TypeScript cliente/servidor, compilación, permisos sobre fixtures, regresiones existentes y pruebas nuevas de persistencia de visitas. La clasificación permite varias etiquetas por archivo; no suma etiquetas como si fueran pruebas distintas.

No se añaden automáticamente scripts históricos a la ejecución: pueden depender de una versión vieja, usar servicios reales o ser procedimientos de publicación. `quality:inventory` identifica los archivos de prueba por nombre, sus huellas, copias idénticas, clasificación estática y señales de revisión. Su inventario no demuestra que una prueba se haya ejecutado alguna vez ni certifica exhaustividad semántica. Las pruebas no conectadas no cuentan como aprobadas.

Los resultados se guardan en:

- `outputs/quality/report.json`: estados reales, duración, errores, huellas del código, versión y resultado del bloqueo.
- `outputs/quality/REPORT.md`: tabla legible con archivo/herramienta y resultado.
- `outputs/quality/inventory.json`: inventario de scripts en el proyecto y sus copias históricas, excluyendo dependencias, salidas, respaldos y archivos de Git.
- `outputs/quality/*.log`: salida completa de cada ejecución.

Cada control empieza pendiente. Solamente terminar con código cero lo convierte en aprobado. Un archivo ausente permanece pendiente y bloquea. Un error o tiempo agotado se registra como fallo. El verificador continúa con los demás controles para mostrar el diagnóstico completo. Ninguna omisión crítica es aceptable. No existe un parámetro para marcar pruebas fallidas como aprobadas.

## Tres niveles diferentes

1. Compilación y tipos: el código puede convertirse en una aplicación.
2. Pruebas automatizadas: los escenarios registrados se ejecutaron correctamente sobre esta copia.
3. Validación de dispositivo: trabajo real en Android, sin USB, durante una jornada. Sigue pendiente y este comando no la aprueba.

Un resultado automático aprobado permite revisar la candidata; no significa estabilidad absoluta ni autoriza publicación. `readyForPublication` permanece falso por diseño durante esta tarea.

## Bloqueo antes de publicar

```powershell
npm run quality:ready
```

Este control falla si el informe no existe, pertenece a otra candidata, faltan controles críticos, hay fallos o el código/herramientas cambiaron después de la ejecución. El ayudante existente `scripts/deploy-reviewed-release.cjs` del proyecto exige esta misma evidencia antes de enlazar o desplegar una candidata. No se ejecutó su publicación durante esta etapa.

El bloqueo se aplica al camino de publicación gestionado por ese ayudante. No configura políticas remotas de Vercel ni puede impedir que una persona use directamente otra CLI o el panel de Vercel. Tampoco reemplaza la autorización explícita del propietario.

## Cómo mantenerlo

Un nuevo caso de prueba se revisa primero para comprobar que usa datos ficticios, apunta al código actual y no conecta con producción. Después se registra en el manifiesto. Si cambia la lógica empresarial y una prueba falla, se documenta la incompatibilidad: esta autorización no permite modificar la función empresarial ni debilitar su prueba para obtener un resultado verde.

La prueba del propio verificador comprueba que los estados fallido, pendiente y omitido bloquean; que se rechaza código cambiado y evidencia ausente; y que se impiden solicitudes externas y lecturas de otras versiones.
