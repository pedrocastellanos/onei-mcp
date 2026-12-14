# ONEI MCP — TypeScript

Servidor **Model Context Protocol** para exponer herramientas de consulta sobre la información pública del Portal ONEI.

El proyecto se basa en el manual de usuario MUP-ONEI-2026: buscador, publicaciones, anuarios, censos, encuestas, estadísticas temáticas, provincias, SEN/SIEN/SIET, noticias y calendario de difusión. El manual describe la experiencia pública, pero **no especifica APIs internas ni endpoints de datos**. Por eso este MVP rastrea el HTML del dominio configurado y extrae texto/tablas de documentos PDF, hojas Excel XLS/XLSX/XLSM y CSV enlazados.

## Requisitos

- Node.js 20+
- pnpm
- Acceso de red al portal ONEI

## Instalación

```bash
cp .env.example .env
pnpm install
```

Verifica `ONEI_BASE_URL` y `ONEI_ALLOWED_HOSTS` en `.env`. Los valores iniciales apuntan a `https://www.onei.gob.cu/`; confirma el dominio y las políticas de acceso antes del despliegue.

## Ejecutar en local (stdio)

```bash
pnpm start:stdio
```

En un cliente MCP que lance procesos locales, configura `pnpm` con `start:stdio` y el directorio de este proyecto como `cwd`. En producción compila y ejecuta `node dist/stdio.js`.

Ejemplo genérico de configuración de cliente:

```json
{
  "mcpServers": {
    "onei": {
      "command": "node",
      "args": ["/ruta/absoluta/onei-mcp-typescript/dist/stdio.js"]
    }
  }
}
```

## Ejecutar como servicio HTTP remoto

```bash
pnpm start:http
```

Endpoint MCP: `http://127.0.0.1:3333/mcp`  
Health check: `http://127.0.0.1:3333/health`

Para probar desde otro equipo, usa `HOST=0.0.0.0`, habilita `MCP_API_TOKEN` y coloca el servicio detrás de un proxy TLS (HTTPS). En Dokploy, configura el puerto interno del servicio como `3333` y el protocolo del upstream como HTTP; el Dockerfile ya establece `HOST=0.0.0.0` para que el proxy pueda alcanzar el proceso dentro del contenedor. No publiques el puerto directamente en Internet sin autenticación y TLS.

## Herramientas MCP incluidas

| Herramienta | Uso |
|---|---|
| `buscar_portal` | Busca páginas y documentos PDF/Excel/CSV; incluye filas coincidentes de tablas extraídas |
| `listar_contenidos` | Localiza publicaciones, anuarios, censos, encuestas, noticias, territorios, estadísticas y calendario |
| `obtener_pagina` | Extrae texto/tablas de HTML, PDF o Excel en hosts permitidos |
| `consultar_indicador` | Busca fichas y documentos asociados a un indicador; no fabrica cifras |
| `consultar_territorio` | Busca datos territoriales en páginas y documentos enlazados |
| `buscar_noticias` | Busca noticias públicas |
| `consultar_calendario` | Localiza el calendario de difusión |

Además:
- Recurso `onei://portal/home`
- Prompt `preguntar_a_onei`

## Arquitectura

```text
Cliente MCP
   ├── stdio (local)
   └── Streamable HTTP (remoto)
           |
     MCP TypeScript SDK v2
           |
     Herramientas ONEI
           |
     Servicios de búsqueda/catálogo
           |
     Conector HTTP + parsers HTML/PDF/Excel
           |
     Portal público ONEI
```

## Desarrollo

```bash
pnpm typecheck
pnpm build
pnpm start:prod:stdio
# o
pnpm start:prod:http
```

## Docker

```bash
docker build -t onei-mcp .
docker run --rm --env-file .env -p 3333:3333 onei-mcp
```

El contenedor HTTP debe publicarse detrás de HTTPS y con token configurado.

## Referencias técnicas

- [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/)
- [Primer servidor](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server)
- [Servicio HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http)
- [Servicio stdio](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio)
