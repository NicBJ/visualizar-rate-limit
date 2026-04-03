# visualizar-r-l

TUI minimalista para ver las dos ventanas de rate limit de Codex usando la página oficial:

`https://chatgpt.com/codex/settings/usage`

## Qué hace

- Muestra el uso en dos barras dentro de la terminal.
- Puede refrescar automáticamente en modo `watch`.
- Reutiliza una sesión real de Chrome para evitar el challenge anti-bot que bloquea el modo headless directo.

## Requisitos

- Linux
- Node.js 20+
- Google Chrome o Chromium
- Una cuenta con acceso a la página de usage de Codex

## Instalación

### Opción 1: desde npm

```bash
npm install -g visualizar-rate-limit
```

### Opción 2: desde git

```bash
git clone git@github.com:NicBJ/visualizar-rate-limit.git
cd visualizar-rate-limit
./scripts/install.sh
```

El instalador hace dos cosas:

- instala dependencias con `npm install`
- crea un symlink en `~/.local/bin/visualizar-r-l`

## Uso rápido

1. Inicia la sesión de Chrome en background:

```bash
visualizar-r-l login
```

2. Inicia sesión en ChatGPT si hace falta y deja abierta la ventana de usage que lanzó el comando.

3. Consulta el estado:

```bash
visualizar-r-l
```

4. Refresco continuo:

```bash
visualizar-r-l watch
```

## Comandos

```bash
visualizar-r-l
visualizar-r-l watch
visualizar-r-l login
visualizar-r-l status
visualizar-r-l stop
visualizar-r-l doctor
visualizar-r-l raw
visualizar-r-l debug
```

## Configuración

Variables soportadas:

```bash
VRL_REFRESH_SECONDS=15 visualizar-r-l watch
VRL_DEBUG_PORT=9223 visualizar-r-l login
VRL_PROFILE_DIR="$HOME/.config/visualizar-r-l-profile" visualizar-r-l login
VRL_STATE_ROOT="$HOME/.local/state/visualizar-r-l" visualizar-r-l status
CHROME_BIN=/usr/bin/google-chrome visualizar-r-l login
```

## Cómo funciona

`visualizar-r-l login` abre Chrome con un perfil persistente y DevTools remoto.

Luego `visualizar-r-l` se conecta a esa sesión visible y lee el contenido de `chatgpt.com/codex/settings/usage`. Esto evita el challenge "Just a moment..." que suele aparecer cuando se intenta automatizar la página con un navegador headless aislado.

## Solución de problemas

### `visualizar-r-l` no muestra nada útil

Ejecuta:

```bash
visualizar-r-l debug
```

### La sesión dejó de responder

```bash
visualizar-r-l stop
visualizar-r-l login
```

### Verificación local

```bash
visualizar-r-l doctor
```

## Publicación

Antes de publicar en npm:

```bash
npm run pack:dry
```

Luego:

```bash
npm publish
```
