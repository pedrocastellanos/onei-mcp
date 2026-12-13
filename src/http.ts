import "dotenv/config";
import { createServer } from "node:http";
import {
  toNodeHandler,
  localhostHostValidation,
  localhostOriginValidation,
} from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { config } from "./config.js";
import { createOneiMcpServer } from "./server.js";

const handler = createMcpHandler(createOneiMcpServer);
const nodeHandler = toNodeHandler(handler);
const validateHost = localhostHostValidation();
const validateOrigin = localhostOriginValidation();

const httpServer = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({ status: "ok", service: "onei-mcp", version: "1.0.0" }),
    );
    return;
  }
  if (req.url !== "/mcp") {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
    return;
  }
  if (config.apiToken) {
    const auth = req.headers.authorization ?? "";
    if (auth !== `Bearer ${config.apiToken}`) {
      res.writeHead(401, {
        "www-authenticate": "Bearer",
        "content-type": "application/json",
      });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
  }
  // Para un servicio publicado detrás de un proxy, configurar validación
  // de Host/Origin acorde al dominio y TLS del proxy inverso.
  if (config.host === "127.0.0.1" || config.host === "localhost") {
    if (!validateHost(req, res) || !validateOrigin(req, res)) return;
  }
  void nodeHandler(req, res);
});

httpServer.listen(config.port, config.host, () => {
  console.error(
    `ONEI MCP HTTP escuchando en http://${config.host}:${config.port}/mcp`,
  );
});

async function shutdown() {
  httpServer.close();
  await handler.close();
}
process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
