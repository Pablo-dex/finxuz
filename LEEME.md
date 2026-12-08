# Finxuz Personal 2.0 — actualización de prueba

Sin compilación ni servidor propio. HTML/CSS/JS, GitHub Pages y Supabase Auth + PostgreSQL.

## Instalación (en este orden)
1. Exporta tu respaldo JSON desde Finxuz anterior y sincroniza toda su cola offline. Guarda una copia del repositorio y de las tablas antiguas. No borres datos ni el almacenamiento del navegador antes de sincronizar.
2. En Supabase, abre SQL Editor > New query y pega **database/migrations.sql**. Ejecuta el script. Crea una tabla nueva y una RPC; no borra las tablas existentes. Comprueba las políticas antiguas con las consultas al final: deben restringir SELECT/INSERT/UPDATE/DELETE a las filas del propietario, no tener políticas permisivas adicionales. No compartas cuentas hasta verificarlo.
3. En el repositorio reemplaza index.html, styles.css, app.js, sw.js y manifest.webmanifest. Conserva tus iconos assets/icon-192.png y assets/icon-512.png. Los archivos usan las rutas relativas requeridas por GitHub Pages. No subas copias de seguridad financieras al repositorio. La URL y clave pública anon del archivo original se conservan; jamás uses service_role o secret key en el frontend.
4. Haz commit/push y abre la página con internet. Cierra las pestañas y la PWA antigua para permitir que el service worker nuevo se active. Inicia sesión con tu cuenta existente. El primer acceso copia los datos de las cinco tablas antiguas a finxuz_state_v2. Verifica que el indicador diga Nube OK y compara saldos, pagos, cajitas e histórico con tu respaldo. Si falta alguna tabla antigua, esta migración necesita adaptarse.
5. Antes de operar, comprueba especialmente los pagos ya marcados: la versión anterior no guardaba el período del pago; se presupone que pertenecen al mes en que se migra. Si no es así, corrige antes de usar el sistema. Cada obligación representa el importe TOTAL mensual; para dos pagos quincenales usa dos obligaciones independientes.
6. Prueba en una cuenta de prueba antes de utilizar dinero real. No uses simultáneamente la versión vieja y la nueva: escriben en tablas distintas. El respaldo anterior permanece intacto, pero volver a la versión anterior no incluirá operaciones nuevas.

## Decisiones
- Cuota fija mensual / 4 (52 ciclos implican una reserva extra anual equivalente a un mes si siempre se cumple).
- Ingresos reales separados de fondos computables: un retiro de cajita aumenta fondos disponibles para desbloqueo, nunca la meta de ingresos. Las aportaciones reducen fondos computables. Los gastos operativos que exceden la cuota fija reducen margen. El colchón es dinero aparte del banco, no duplicado.
- Pagos se renuevan al cambiar el mes local, y la semana se archiva al abrir/reanudar la app o con el temporizador mientras está abierta. No hay tareas de fondo. No se fabrican semanas vacías entre visitas.
- El historial es de consulta; no se permite borrar/editar semanas cerradas. Conciliaciones explícitas en Ajustes, sin contarlas como ingresos. No hay cobros o suscripción; el acceso es por Supabase Auth. Si quieres limitar usuarios, desactiva registros públicos desde Auth y crea/invita usuarios manualmente.
- Una sola fila JSONB por usuario y revisión optimista; una operación guarda juntos saldos, movimientos, pagos y cajitas. El RPC verifica la identidad autenticada y no permite sobrescritura silenciosa desde otro dispositivo. Es una solución ligera para uso personal, no un libro contable inmutable ni un SaaS de producción. Los clientes pueden modificar sus propios datos; la validación contable es principalmente frontend.
- Caché local por cuenta en localStorage (no IndexedDB). No cifra datos locales; protege el dispositivo. El navegador puede borrar caché/localStorage y tiene límites de tamaño. Exporta respaldos regularmente y mantenlos privados. La app guarda el SDK fijado en caché al instalarse con conexión; sin una instalación correcta no garantiza inicio offline. No se cachean respuestas de API ni sesiones mediante el SW.
- Si hay conflicto de dispositivos, conserva cambios locales y no sobrescribe la nube. Exporta tu JSON, luego usa otro navegador o borra únicamente la copia local de esta cuenta tras respaldarla, vuelve a iniciar sesión y concilia los movimientos manualmente. Importar un respaldo reemplaza todos los datos de la cuenta (confirmación requerida); no fusiona. La nueva arquitectura no actualiza las tablas antiguas.
- La proyección usa aportaciones netas observadas por cajita en las últimas 12 semanas cerradas; no garantiza rentabilidad ni un ahorro mínimo. Las fechas de vencimiento escritas en nombres son todavía notas; no se interpretan automáticamente. La reserva semanal no garantiza cubrir cada vencimiento mensual.
- El histórico no se elimina automáticamente a los cinco años; la interfaz conserva la etiqueta histórica original. Exporta/archiva periódicamente si el volumen crece; el RPC limita cada snapshot a 4 MB y localStorage puede alcanzar su límite antes.

## Verificaciones realizadas
Sintaxis de ambos JavaScript con node --check; IDs únicos y pantallas hermanas mediante análisis HTML; pruebas unitarias de métricas en Node. No se ejecutó SQL en tu Supabase ni se probó en Safari/iPhone real. No se verificaron las políticas RLS de tus tablas anteriores, la versión real de tus datos, ni el comportamiento de red en tu proyecto. No es una certificación de seguridad.

## Pruebas manuales antes de compartir
- Ingreso 2,500, cuota fija 2,219, tope 500: margen 281 si no hay otros gastos ni transferencias. Gasto 100: margen 181. Aportar 100 a cajita reduce fondos computables; retiro devuelve disponibilidad sin aumentar meta de ingresos.
- Pago, desmarcar en la misma semana, cierre semanal, renovación mensual.
- Transferencia, retiro y reversión con saldo insuficiente. Confirmar que no se crea dinero ficticio.
- Abrir sin internet, registrar un gasto, reabrir y reconectar. Abrir dos dispositivos y comprobar que un conflicto no sobrescribe cambios.
- Iniciar sesión con dos cuentas diferentes; verificar que no vean datos ajenos.
- Verificar los botones de histórico, proyección, temas, teclado iOS y exportación/restauración JSON.
