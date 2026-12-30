# Súper en casa 🛒

Lista de compras compartida para dos personas, en tiempo real.

- Uno escribe la lista en casa y el otro la ve al momento en su celular (y al revés).
- En la tienda tocas un producto de la lista (por ejemplo, la leche), le tomas foto a la etiqueta y la app lee el **precio**.
- Arriba siempre ves el **total que vas a pagar en caja** y en qué súper estás: **Migros, Coop, Aldi, Denner** o cualquier otra tienda que añadas con **+ Otra**.
- Si un producto no tiene etiqueta, tocas su nombre y escribes el precio a mano (por ejemplo, después de preguntar en caja).
- Con **+** pides una unidad más; tocando la cantidad (2×) quitas una.
- Pones cuánto dinero llevas (💰) y la app te avisa antes de añadir algo que te haría pasarte.
- En el **carrito** marcas con ✔ lo que ya tienes en la mano; arriba sale cuántos faltan y los que faltan quedan primero.
- **Eliminar deslizando:** en el carrito y en el historial, desliza una fila a la izquierda y toca **Eliminar**.
- **Comparar precios:** con lo que ya compraron antes, la app avisa en letra pequeña si un producto salió más barato en otro súper («💡 Más barato en Aldi: 1.95»).
- Al pagar guardas la compra, y en el **historial** ves cuánto gastaron en el mes en cada súper.
- Cada producto muestra quién lo añadió y quién lo compró.

Funciona en el navegador del celular (Android o iPhone) y se puede instalar como app desde el menú del navegador → "Añadir a pantalla de inicio".

---

## 1. Publicar la app (GitHub Pages)

1. En el repositorio entra en **Settings → Pages**.
2. En *Source* elige **Deploy from a branch**, rama **main**, carpeta **/ (root)** → **Save**.
3. Al cabo de un minuto la app queda en `https://rito3d.github.io/supermecado/`.

## 2. Compartir en tiempo real (Firebase, gratis)

✅ Ya está configurado: proyecto `super-en-casa-50327`, base de datos en Zúrich, reglas publicadas y la configuración puesta en `app.js`. Lo de abajo solo sirve si algún día hay que rehacerlo.

1. Entra en <https://console.firebase.google.com> con tu cuenta de Google → **Crear proyecto** (ej. `super-en-casa`). Google Analytics no hace falta.
2. Menú **Compilación → Firestore Database → Crear base de datos** → ubicación `eur3 (Europe)` → modo **producción**.
3. En la pestaña **Reglas** pega el contenido del archivo [`firestore.rules`](firestore.rules) de este repositorio y pulsa **Publicar**.
4. Vuelve a **Configuración del proyecto** (el engranaje) → **Tus apps** → icono **`</>`** (Web) → ponle un nombre → **Registrar app**.
5. Copia el bloque `const firebaseConfig = { ... }` que aparece y pégalo en `app.js`, en la línea `const FIREBASE_CONFIG = null;` (en lugar de `null`). Así los dos celulares se conectan solos y no hay que pegarlo en la app.

## 3. Configurar los dos celulares

En cada celular abre la app y completa:

| Campo | Qué poner |
|---|---|
| Tu nombre / Nombre de tu esposa | Los mismos dos nombres en los dos celulares |
| Código de la casa | El **mismo** en los dos, mínimo 8 caracteres, difícil de adivinar (ej. `casa-tobies-7k3p`) |
| ¿Quién usa este celular? | Cada uno elige su nombre |

Arriba verás **● En vivo con …** cuando está conectado.

Los ajustes se cambian desde la pestaña **Historial → Ajustes**. El engranaje de arriba sirve para poner el presupuesto.

## Cómo funciona el escaneo

La foto solo sirve para leer el **precio**. La lectura se hace en el mismo celular con [Tesseract.js](https://github.com/naptha/tesseract.js). El lector se descarga al abrir la app con señal y queda guardado para usarlo sin ella.

- Si ya compraron el producto en esa tienda, el precio registrado aparece solo y la app dice si **subió, bajó o sigue igual**.
- La foto cambia el precio **únicamente si la lectura es segura**. Si hay duda, queda el precio anterior (avisándolo) o el campo vacío, y salen botones con los posibles precios.
- **Toca el precio en la foto** (o márcalo con el dedo) para leer solo esa parte.
- Toma la foto de cerca, con la etiqueta entera, recta y bien iluminada. Revisa siempre el precio antes de añadirlo.

## Archivos

- `index.html`, `style.css`, `app.js`: la app.
- `sw.js`, `manifest.json`, `icon.svg`: para instalarla y que abra aunque haya poca señal.
- `firestore.rules`: reglas de seguridad para Firebase.
