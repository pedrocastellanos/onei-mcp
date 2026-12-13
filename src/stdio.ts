import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createOneiMcpServer } from "./server.js";

serveStdio(createOneiMcpServer);
console.error("ONEI MCP iniciado por stdio.");
