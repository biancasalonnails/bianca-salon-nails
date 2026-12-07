# Bianca Salon Nails
Sitio con solicitudes de citas pendientes, panel privado y galería.

Requiere Node.js 20+ y PostgreSQL. Variables obligatorias: DATABASE_URL, JWT_SECRET y ADMIN_PASSWORD_HASH.

Todas las citas se guardan pendientes. La clienta propone fecha y hora; administración puede modificarlas y confirmar o cancelar. Los domingos se aceptan como solicitudes especiales. El panel permite subir y eliminar fotos.

IMPORTANTE: esta versión guarda las fotos en `uploads`. En alojamientos con disco efímero pueden perderse al reiniciar o desplegar. Antes de publicar, configura almacenamiento persistente o un servicio de archivos externo para conservar la galería.
