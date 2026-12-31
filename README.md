# Mora Web

Sitio web de Mora — smart ring de lujo. Next.js 16 con configurador 3D (Three.js).

## Desarrollo local

```bash
npm install
cp .env.example .env.local
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000).

## Firebase

Proyecto: `mora-ring`  
Deploy: **Firebase App Hosting**

### Deploy manual

```bash
firebase login
firebase deploy --only apphosting
```

### Deploy automático (GitHub)

1. Conecta el repo `alejandroCol/mora-web` en [Firebase Console → App Hosting](https://console.firebase.google.com/project/mora-ring/apphosting).
2. Backend: `mora-web`
3. Rama: `main`
4. App root directory: `.` (raíz del repo)

Las variables de Firebase están en `apphosting.yaml` y `.env.local` para desarrollo.

## Super admin: cambiar talla por medidor

En «Editar venta», una pieza vendida con talla ofrece «Cambiar talla por medidor» si el pedido está pagado y no tiene envío ni guía (tampoco orden de envío), y la pieza no es obsequio ni accesorio (`canSwapToSizer`, `src/commerce/shipments.ts`). Al guardar, la unidad vuelve al inventario, el precio no cambia y la venta queda como una compra con medidor.

Una pieza con medidor se cambia por otro modelo o color también con medidor (elegir modelo/color y tocar «Medidor»): no mueve inventario ni cambia el precio. «Misma pieza» lo decide `samePiece` (`src/commerce/orderEdit.ts`): con SKU compara SKU; sin SKU, modelo y color.

Al poner la talla desde el admin en un pedido con guía de medidor sin enviar, la guía se descarta (hay que anularla en la transportadora; queda en el historial) y se crea la de anillos.
«Corregir el envío → Va el anillo, no el medidor» sí reutiliza esa guía. La talla que pone el cliente en `/talla` no toca guías.

## Super admin: listado de ventas

La tarjeta de cada venta muestra sus observaciones internas (`notes`), recortadas a 3 líneas. «Por despachar» se ordena por cuándo entró el pedido a la cola (creación o talla puesta, lo más reciente primero).

La tarjeta muestra además los artículos (incluidos los añadidos que van en el paquete) y la etiqueta «Actualizado» con fecha y hora de Bogotá. Las guías se ven desde el detalle, no desde la tarjeta. El listado se filtra por transportadora (`src/commerce/orderCarrier.ts`) y se ordena por fecha (más recientes o más antiguos), por alistado (alistados o sin alistar primero) o por número de venta (mayor a menor o menor a mayor).

El listado trae todas las ventas y las muestra de 60 en 60 («Ver más»). La búsqueda ignora pestaña, fecha y demás filtros, y encuentra por número, cédula, teléfono, nombre, correo o guía (`src/commerce/orderSearch.ts`).
Morita (con permiso de ventas) busca con `buscar_venta` en todo el historial y muestra hasta 5 tarjetas con «Ir a la venta». Los datos del cliente de la tarjeta no van al modelo; lo que se escribe en el chat sí.

## Super admin: entrega local (Cali y Jamundí)

Las ventas con destino Cali o Jamundí (Valle) se despachan con rótulo de Mora y domiciliario, sin transportadora (la regla está en `src/commerce/localDelivery.ts`). El número del rótulo es el del pedido más `-CALI` o `-JAMUNDI`; el del medidor, `-MEDIDOR`. El rótulo ya no se imprime solo al abrirlo: se usa el botón «Imprimir rótulo».

## Super admin: respaldo de guías por Heka

Si a una guía le toca Dropi y este responde sin precio para la ciudad (medidor o anillos), el panel cotiza en Heka, muestra el motivo de Dropi y crea la guía por Heka, que se cobra en Heka (`src/commerce/guideFallback.ts`, `POST /api/admin/orders/[id]/heka`: la cotización trae `fallbackReason` y al crear se envía `provider: "heka"`). Otros errores de Dropi no activan el respaldo. También aplica al anillo de una garantía que paga Mora; el de envío por cobrar va por Heka para que el cliente pague solo el flete (salvo que ya tenga orden en Dropi). No aplica a la guía extra ni al flete que se cotiza al crear una venta manual.

No hay respaldo si:

- el envío ya tiene guía u orden creada;
- hay una guía de ese envío sin confirmar, o una suelta (se creó y no quedó adjunta a la venta): revísala en la transportadora; si está, escribe su número en el pedido, y si no, créala allá y escribe el número;
- Heka está en modo demo (hay que pasarlo a producción en Ventas) o no está configurado;
- el envío es por cobrar.

**Guía sin confirmar:** si Dropi o Heka no confirman si crearon la guía, la ventana se cierra con «La guía pudo quedar creada», y queda en el historial y en `meta.guideUncertain` (por tramo). La marca no se borra sola, así que ese tramo sigue sin respaldo. Cuando Dropi sí da precio (o la guía va normalmente por Heka), el panel solo avisa y deja crear: revisa antes, porque se puede cobrar dos veces.

No requiere variables de entorno ni índices nuevos. Pruebas: `node --test src/commerce/guideFallback.test.ts`.

## Super admin: editar destino

«Editar destino» cambia departamento, ciudad, dirección y referencia de una venta que no esté cancelada ni entregada (`src/commerce/addressChange.ts`, `POST /api/admin/orders/[id]/address`). Una venta añadida que va con el envío de otra se edita desde la original, que le pasa el destino. No recalcula totales ni cambia el estado.

- **Guía nueva:** solo se puede descartar la actual si el paquete no ha salido, y hay que confirmarlo. A veces es obligatorio (orden de Dropi sin guía, o rótulo local con destino que ya no es local) y en algunas guías de medidor no se permite. Con el paquete en camino, la guía sigue con la dirección anterior.
- **Anular a mano:** la guía anterior no se anula sola; hazlo en la transportadora (si era rótulo de domiciliario, bótalo).
- **Cliente:** si ya se le había avisado, el correo de la guía nueva indica que reemplaza la anterior (y la dirección, si cambió).
- **Historial:** las guías descartadas quedan en `discardedGuides` y el cambio en el historial de la venta.

## Super admin: guía parcial (paquete aparte)

Al crear la guía de los anillos de una venta con dos o más, «¿Qué va en esta guía?» permite marcar cuáles salen ahora. Lo que se desmarque queda en «Por despachar» como paquete aparte (`MORA-X-B`, `-C`…), en cero y con su propia guía (`src/commerce/splitPackage.ts`, `src/server/splitPackage.ts`).

- **Cuándo:** pedido por despachar, con tallas completas y sin guía de anillos. No aplica a garantías, añadiduras que van con otro envío ni a un paquete que ya es aparte. Cases, combos y obsequios van en el primero.
- **La venta original** no cambia sus piezas (factura, inventario, totales); mientras esté repartida no se editan piezas ni envío.
- **Juntar:** «Volver a juntar», mientras ninguno haya salido ni tenga guía (las guías extra del aparte se descartan antes). Si la guía falla antes de llamar a la transportadora, se junta solo.
- **Cancelar:** desde la original; también cancela los paquetes que no han salido. Las guías se anulan a mano.

## Super admin: guía extra a otra dirección

En el detalle de la venta, «Crear nueva guía a nueva dirección» pide destinatario, teléfono, ciudad y dirección, cotiza y crea otra guía con lo que va en la caja. Si falta alguna talla, la guía es del medidor («Medidor de tallas»). No cambia estado, destino ni inventario, y no le escribe al cliente (`src/commerce/extraGuide.ts`, `src/server/extraGuide.ts`, `src/components/admin/ExtraGuides.tsx`).

- **Cuándo:** venta pagada, no cancelada, que no vaya con el envío de otra y sin otra guía extra a medias. Si no ha salido, sigue en «Por despachar».
- **Qué va:** los anillos de la caja; o, si falta la talla, el medidor (1 pieza, declarado $25.000). El tipo queda guardado en la guía (`kind`; sin él son anillos) y el reintento lo respeta aunque la talla ya esté confirmada.
- **Transportadora:** Dropi si está configurado (también en garantías); si no, Heka. El flete lo paga Mora y la app no lo registra como gasto.
- **Seguimiento:** «Rastrear», «Ver PDF» y «Actualizar estado» (no se actualiza sola).
- **Errores:** «Reintentar» solo aparece cuando no hay riesgo de cobrar dos veces. «Descartar» no anula en la transportadora: hazlo a mano.
- **Cliente:** «Cambiar guía en cliente» hace que en «Tu pedido» vea la guía extra en vez de la original (sin dirección, nombre ni teléfono); «Volver a la original» lo revierte. Los correos posteriores siguen con la original.
- **API:** `POST /api/admin/orders/[id]/extra-guide` (permiso `sales`), `action`: `quote`, `create`, `retry`, `refresh`, `discard` o `show-to-customer`.
- **Datos:** `extraGuides`, `extraGuideSeq` y `customerGuideId` en el pedido.

No requiere variables de entorno ni índices nuevos. Pruebas: `node --test src/commerce/splitPackage.test.ts src/commerce/extraGuide.test.ts`.

## Super admin: tallas reservadas sin stock (solo founder)

El founder puede poner una talla sin stock desde el detalle de la venta o en «Editar venta»: el panel pregunta si queda reservada. La línea guarda talla y SKU (`item.backorder`) pero no descuenta inventario; la venta lleva la etiqueta «Talla reservada (sin stock)» y la confirmación de guía lo avisa, sin bloquearla (`src/commerce/backorder.ts`, `src/server/backorders.ts`).

- **Cuándo:** pedido pagado y por despachar (`paid` o `sizer_transit`). No aplica a obsequios, venta manual nueva, checkout ni `/talla`.
- **Inventario:** el cuadro «Tallas reservadas» agrupa por referencia, con número de venta (enlace), clienta, talla y cantidad. Lo ve quien tenga acceso a Inventario.
- **Cubrir:** al guardar unidades de una referencia con reservas, se le pregunta al founder si las usa; también puede hacerlo después con «Cubrir». Cubre de la más antigua a la más nueva, solo líneas completas, descuenta las unidades, quita la marca y lo anota en el historial. Incluye ventas en camino o entregadas.
- **Cancelar, cambiar talla, editar o dividir:** una línea reservada no devuelve nada al inventario. Al cancelarla o cambiarle la talla, la reserva desaparece.
- **Ojo:** si se cancela una venta ya despachada con la reserva sin cubrir, esa unidad no se descuenta; ajusta el inventario a mano.
- **API:** `POST /api/admin/inventory/backorders` con `{ sku }` (solo founder). Las rutas `size` e `items` del pedido aceptan `allowBackorder` (solo founder, 403 si no); sin stock responden `code: "no_stock"` cuando se puede reservar.
- **Datos:** `items[].backorder` (`at`, `by`) y `meta.backorder` en el pedido.

No requiere variables de entorno ni índices nuevos. Pruebas: `node --test src/commerce/backorder.test.ts`.

## Super admin: añadir artículo con cobro

En «Editar venta», «Añadir artículo (con cobro)» vende anillos (con talla) y cases sin cambiar la venta original: se arma una lista (hasta 10 referencias, 5 por línea) y crea una sola venta pagada, enlazada con `meta.addonOf`, con un método de pago, un valor cobrado (entre $1.000 y el catálogo) y una factura DIAN (`src/server/addonSale.ts`, `src/commerce/addonSale.ts`).

- **Entrega:** con el envío de la original (pagada y sin salir; si ya tiene guía hay que confirmar que el paquete no ha salido, y esa guía no sube valor declarado ni peso) o aparte / en mano. En el listado la añadidura se ve dentro de la original; solo tiene tarjeta propia («Añadidura de MORA-x») si pide atención (`addonCardVisibility`).
- **Factura:** pide documento y correo. Si falla, la venta queda guardada y no se reintenta sola: emítela a mano en MATIAS, sin volver a crear la venta.
- **Duplicados:** reintentar la misma solicitud (`requestId`) devuelve la misma venta. Las mismas piezas, cantidades y valor en menos de 15 minutos responde 409 y pide confirmar que es otra compra.

## Super admin: venta manual

Al crear una venta, «Añadir datos desde texto» permite pegar un párrafo y «Tomar datos» llena cliente y entrega (no productos ni pago). No usa IA: `parseOrderText` (`src/crm/orderData.ts`) reutiliza la lectura del chat.
Si no está seguro de un dato, deja el campo vacío; revisa todo antes de guardar. Pruebas: `node --test src/crm/orderData.test.ts`.

## Comprobante de regalo

Página navideña en `/regalo/[token]` que el comprador le comparte a quien recibe el anillo. Tiene el estilo de tarjeta de papel lila, sin precio ni datos del pedido; la foto del anillo es la misma para todos los modelos y acabados. Mientras el pedido no esté entregado dice «está en camino» y «Llegará muy pronto para celebrar esta Navidad» (sin fecha). No tiene relación con las cortesías (`meta.gift`, colección `gifts`).

- **Quién lo tiene** (`giftReceiptRings`, `src/commerce/giftReceipt.ts`): pedidos `paid`, `sizer_transit`, `in_transit` o `delivered` que no sean cortesía (regalo o garantía). Hay un comprobante por línea de anillo del pedido (`?a=1`, `?a=2`… desde la segunda).
- **Dónde se obtiene:**
  - «Tu pedido»: abrir el comprobante o «Copiar link de regalo» (`POST /api/orders/gift-receipt`, basta el número de pedido).
  - Correo de pedido confirmado: tarjeta «¿Es un regalo?». Si el enlace falla o tarda más de 2,5 s, el correo sale sin ella.
  - Super admin, detalle de la venta: «Copiar link de regalo» y «Abrir» (`POST /api/admin/orders/[id]/gift-link`, permiso `sales`).
- **Token:** se crea la primera vez que se pide y se guarda en `orders.giftToken` y en `giftLinks/{token}` (solo Admin SDK; las reglas actuales ya niegan el acceso desde el cliente). El mismo token sirve para todo el pedido y deja de abrir si el pedido deja de ser elegible.
- **Imagen y PDF:** se generan en el navegador (canvas), en vertical (1080×1920) u horizontal (1920×1080); el PDF y la impresión van en A4. El servidor no guarda archivos.
- **Privacidad:** en `/regalo` no se carga Analytics, píxel ni atribución, y la página va con `noindex` y `referrer: no-referrer`. La vista previa al compartir usa la imagen genérica `public/brand/regalo-og.jpg`. Es la imagen de `drawGiftArt` a 1200×630 con `delivered` (sin «está en camino»).
- **Arte:** foto y decoraciones en `public/gift/` (recortes de la tarjeta de referencia, sin metadatos); textos e iconos se dibujan en código (`src/components/gift/giftStyle.ts`).

No requiere variables de entorno, índices ni reglas nuevas.

## Super admin: Sueños

Página `/superadmin/suenos` (grupo «Alcance» del menú). Modera y mide los relatos que la gente envía desde las apps. Detalle del backend (callables, modelo, topes): `app-backend/docs/suenos.md`.

- **Permiso:** `suenos` (`src/commerce/roles.ts`), incluido en superadmin. Las rutas `/api/admin/suenos` y `/api/admin/suenos/stats` lo exigen. La flag `suenos` de las apps se enciende aparte, en Developer (solo founder).
- **Pestañas:**
  - **Revisión:** cola de `pending`. Primero los reportados, luego los marcados (`flagged`: enlace, correo o teléfono) y luego los más antiguos. Se puede editar título y relato antes de publicar (queda `editedByStaff`).
  - **Publicados:** los `published`, con vistas, likes y reportes (con desglose por motivo, sin decir quién reportó).
  - **Analítica:** ver abajo.
- **Moderación:** acciones `publish`, `reject` y `unpublish` (`POST /api/admin/suenos`, en transacción). Rechazar y despublicar exigen elegir un motivo de la lista; la persona autora ve ese texto tal cual en «Mis sueños». Motivos al rechazar: pautas de la comunidad, datos personales, muy corto o confuso, lenguaje ofensivo, publicidad o repetido, otro. Al despublicar: lenguaje ofensivo, datos personales, publicidad o repetido, otro (`src/commerce/suenosNotes.ts`). Solo toca `status`, `publishedAt`, `reviewNote`, `editedByStaff` y los campos `lastAction`, `moderatedBy`, `moderatedAt`; nunca los contadores.
- **Analítica** (`/api/admin/suenos/stats?days=N`, 1 a 90, por defecto 7, días UTC):
  - Enviados, vistas, likes, publicados, aperturas de la lista, % que usó Morita y % que dictó por voz salen de `dreamStatsDaily/{día}`, que escribe el backend.
  - Tasa de aprobación, rechazados y tiempo medio en revisión salen de los sueños moderados en el rango (`moderatedAt`, hasta 1000).
  - Pendientes, reportes por motivo y los 10 más vistos y más gustados se calculan sobre los publicados y pendientes actuales. Vistas por sueño = vistas del rango entre publicados.
  - Las listas nunca leen el cuerpo; un sueño se abre por id. Costo del orden de 1 a 3 mil lecturas por apertura en el peor caso.
- **Índices:** `firestore.indexes.json` debe quedar idéntico al de `app-backend` (índices de `dreams`); se despliegan antes de abrir la flag.
