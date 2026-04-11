# Visualizar-Rate-Limit!

![Banner de visualizar-r-l](banner_visualizar.png)

Una CLI liviana para ver los rate limits de **Codex** y **Claude/Anthropic** sin salir de la terminal. Si eres de los que revisan su uso con `tmux`, `weechat` o cualquier terminal de la vieja escuela, este mini panel te da barras limpias y un `watch` para mantener el pulso del consumo.

## Qué se ve

![Ejemplo de uso de visualizar-r-l](ejemplo2.png)

1. **Codex**: ventanas de 5h y semanal con colores verde/amarillo/rojo.
2. **Claude**: ventanas de 5h, semanal y por modelo con colores naranja/amarillo/rojo.
3. **Reset inline**: cada barra muestra cuándo se renueva la cuota.
4. **Modo `watch`**: refresca el panel cada `45s` automáticamente.

## Instalación

### Desde npm

```bash
npm install -g visualizar-rate-limit
```

### Desde git

```bash
git clone git@github.com:NicBJ/visualizar-rate-limit.git
cd visualizar-rate-limit
npm install -g .
```

## Flujo básico

### Codex (ChatGPT/OpenAI)

```bash
visualizar-r-l auth set           # Guarda OAuth token + session ID
visualizar-r-l                    # Muestra las barras una vez
visualizar-r-l watch              # Monitorea cada 45 segundos
```

Alternativa legacy con Chrome:

```bash
visualizar-r-l login              # Abre Chrome en background
visualizar-r-l                    # Usa la sesión del navegador
```

### Claude (Anthropic)

```bash
visualizar-r-l login              # Abre Chrome en background (si no está corriendo)
visualizar-r-l claude auth grab   # Extrae sessionKey automáticamente desde Chrome
visualizar-r-l claude             # Muestra rate limits de Claude
visualizar-r-l claude watch       # Monitorea Claude cada 45 segundos
```

Alternativa manual:

```bash
visualizar-r-l claude auth set    # Pega la sessionKey manualmente
```

### Vista combinada

Si tienes ambos configurados, `visualizar-r-l` y `visualizar-r-l watch` muestran Codex + Claude juntos.

## Todos los comandos

```
visualizar-r-l                     Codex (+ Claude si está configurado)
visualizar-r-l watch               Refresh continuo
visualizar-r-l auth set            Credenciales Codex
visualizar-r-l auth status         Estado auth Codex
visualizar-r-l auth clear          Borrar auth Codex

visualizar-r-l claude              Solo Claude
visualizar-r-l claude watch        Refresh continuo Claude
visualizar-r-l claude auth grab    Extrae sessionKey desde Chrome
visualizar-r-l claude auth set     Credenciales Claude manual
visualizar-r-l claude auth status  Estado auth Claude
visualizar-r-l claude auth clear   Borrar auth Claude

visualizar-r-l login               Chrome en background
visualizar-r-l status              Estado de la sesión Chrome
visualizar-r-l stop                Cierra Chrome background
visualizar-r-l doctor              Verifica dependencias
visualizar-r-l raw / debug         JSON crudo / con trazas
visualizar-r-l help                Ayuda
```

## Variables de entorno

### Codex

| Variable | Descripción |
|---|---|
| `VRL_ACCESS_TOKEN` | OAuth bearer token |
| `VRL_SESSION_ID` | Session ID |
| `VRL_LANGUAGE` | Idioma para headers (default `en-US`) |

### Claude

| Variable | Descripción |
|---|---|
| `VRL_CLAUDE_SESSION_KEY` | Cookie `sessionKey` de claude.ai |
| `VRL_CLAUDE_ORG_ID` | UUID de la organización (auto-detectado) |

### Generales

| Variable | Descripción |
|---|---|
| `CHROME_BIN` | Ruta al binario de Chrome/Chromium |
| `VRL_PROFILE_DIR` | Directorio de perfil persistente |
| `VRL_DEBUG_PORT` | Puerto DevTools (default `9223`) |
| `VRL_REFRESH_SECONDS` | Intervalo del modo watch (default `45`) |
