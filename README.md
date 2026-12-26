# Asistente WhatsApp Exitus Credit (sin IA)

Proyecto inicial para Railway + GitHub. Incluye:
- WhatsApp mediante Baileys y vinculación por QR.
- Solo responde a chats privados entrantes; ignora grupos y mensajes propios.
- Formulario conversacional con preguntas editables desde panel web.
- Preguntas de texto y de opciones numeradas.
- Panel privado con contraseña.
- Carga de imágenes y PDF informativos (máximo 12 MB por archivo); se envían al cliente cuando escribe INFO.
- Imagen de bienvenida configurable desde el panel; se envía automáticamente al primer mensaje de cada número.
- Aviso privado al administrador por cada respuesta y resumen completo al finalizar el formulario.
- Registro de prospectos y exportación CSV.
- Los archivos que envíen los clientes NO se descargan ni se guardan.

## Importante antes de usar
Este proyecto usa Baileys, una integración no oficial de WhatsApp Web. No está respaldada por Meta y puede desconectarse o provocar restricciones del número. Confirma que tu actividad y automatización cumplen las políticas vigentes de WhatsApp y las reglas internas de Exitus Credit. Para producción comercial, solicita autorización de la empresa y consulta la opción oficial de WhatsApp Business Platform.

Este bot no es un canal oficial de Exitus Credit ni aprueba créditos. Es un asistente de orientación inicial. No promete montos, tasas, plazos ni depósitos. La oferta final solo la confirma la financiera.

## 1. Crear repositorio
1. Descomprime el ZIP.
2. Sube todos los archivos a un repositorio nuevo en GitHub.
3. No subas `data/`, credenciales, archivos `.env` ni QR.

## 2. Crear servicio en Railway
1. En Railway crea un proyecto desde tu repositorio GitHub.
2. En Settings / Variables agrega:
   - `ADMIN_PASSWORD` = contraseña larga y única (mínimo 12 caracteres).
   - `DATA_DIR` = `/app/data`
   - `PORT` = `8080` (debe coincidir con el puerto del dominio público)
   - `ADMIN_NOTIFY_NUMBER` = número que recibirá avisos por WhatsApp, en formato internacional sin `+`. Para recibirlos en el número del bot, coloca `522949413486`. Esta variable habilita avisos por cada respuesta y el resumen final.
3. Agrega un Volume y monta su ruta en `/app/data`.
4. Railway instalará dependencias con `npm install` y ejecutará `npm start`.
5. En Settings / Networking, genera el dominio público usando el puerto `8080`.

## 3. Vincular WhatsApp
1. Abre el dominio Railway.
2. Inicia sesión en `/admin/` con `ADMIN_PASSWORD`.
3. En WhatsApp del número que deseas vincular: Dispositivos vinculados > Vincular dispositivo.
4. Escanea el QR mostrado en el panel.
5. Mantén el volumen montado para conservar la sesión.

## 4. Panel
Desde el panel puedes cambiar:
- Saludo y cierre.
- Mensaje INFO.
- Aviso de privacidad.
- Preguntas, tipo, opciones, obligatoriedad, activación y orden.
- Imagen de bienvenida automática (una vez por número).
- Imágenes/PDF informativos.
- Revisar prospectos y descargar CSV.

Comandos que entiende el cliente:
- HOLA / INICIO: inicia o reinicia el formulario.
- INFO / INFORMES / REQUISITOS: muestra información general.
- CANCELAR: detiene el formulario.

## Seguridad y datos personales
- No pidas ni almacenes INE, CURP, RFC, CLABE, estados de cuenta, contraseñas ni documentos sensibles en este bot.
- Las fotos/PDF que envíe un cliente se rechazan con un aviso; no se descargan.
- Los archivos que subas al panel son solo materiales informativos generales.
- El panel debe tener una contraseña fuerte y no debes compartirla.
- Agrega el aviso de privacidad oficial y el enlace correcto de carga documental que te autorice la empresa antes de operar.
- La lista de montos máximos que se había mencionado en conversaciones anteriores no está validada por la página pública consultada; por eso no se programa como promesa ni se muestra como oferta.

## Datos públicos usados como punto de partida
La página pública de Exitus Credit menciona como perfiles generales jubilados/pensionados de IMSS, ISSSTE, PEMEX y CFE, además de empleados activos de IMSS y SEP. Menciona identificación oficial vigente y cuenta bancaria a nombre del solicitante, y señala que la aprobación depende de evaluación.
Consulta siempre:
- https://www.exituscredit.com/
- https://www.exituscredit.com/pages/credito-jubilados.html

## Limitaciones de esta versión
- Sin IA: solo sigue el formulario configurado y reconoce comandos básicos.
- Los documentos informativos se guardan en el volumen y se envían cuando el cliente escribe INFO. Puedes configurar textos y preguntas desde el panel. El envío automático condicionado a una respuesta concreta puede añadirse en una siguiente mejora.
- Los leads quedan en `data/db.json` y en el CSV exportado.
- El administrador recibe un mensaje por cada respuesta del cliente y otro resumen cuando finaliza. Requiere `ADMIN_NOTIFY_NUMBER` configurado en Railway.
