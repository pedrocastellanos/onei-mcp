
import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { config } from "./config.js";
import { portal } from "./portal/client.js";
import { searchPortal } from "./services/search.js";
import {
  extractPageData,
  listContent,
} from "./services/catalog.js";

function asText(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

async function extractMultiplePages(urls: string[], query?: string) {
  const outcomes = await Promise.allSettled(
    urls.map(async (url) => {
      const page = await extractPageData(url);
      if (!query) return page;

      const terms = query
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .split(/[^a-z0-9]+/)
        .filter((term) => term.length > 2);

      return {
        ...page,
        tables: page.tables.map((table) => {
          const matchingRows = table.rows.filter((row) =>
            terms.some((term) =>
              row.join(" ").toLowerCase()
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .includes(term),
            ),
          );
          return {
            ...(table.title ? { title: table.title } : {}),
            headers: table.headers,
            rows: (matchingRows.length ? matchingRows : table.rows).slice(0, 25),
          };
        }),
      };
    }),
  );

  const pages = [];
  const errors = [];

  for (let index = 0; index < outcomes.length; index++) {
    const outcome = outcomes[index];

    if (outcome?.status === "fulfilled") {
      pages.push(outcome.value);
    } else {
      errors.push({
        url: urls[index],
        error:
          outcome?.status === "rejected"
            ? String(outcome.reason)
            : "Resultado vacío",
      });
    }
  }

  return { pages, errors };
}

export function createOneiMcpServer() {
  const server = new McpServer(
    {
      name: "onei-public-statistics",
      version: "1.1.0",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    },
  );

  // 1. Buscar en el portal.
  server.registerTool(
    "buscar_portal",
    {
      title: "Buscar en el portal ONEI",
      description:
        "Busca páginas y documentos PDF, Excel o CSV públicos de ONEI por palabras clave. Devuelve fragmentos y filas relacionadas de las tablas que puede extraer.",
      inputSchema: z.object({
        consulta: z.string().min(2).max(200),
        seccion: z
          .string()
          .optional()
          .describe(
            "Filtro opcional: publicaciones, estadísticas, noticias, territorios, etc.",
          ),
        max_resultados: z.number().int().min(1).max(30).default(10),
      }),
    },
    async ({ consulta, seccion, max_resultados }) =>
      asText(
        await searchPortal(
          consulta,
          seccion,
          max_resultados,
        ),
      ),
  );

  // 2. Listar contenidos.
  server.registerTool(
    "listar_contenidos",
    {
      title: "Listar contenidos ONEI",
      description:
        "Localiza publicaciones, anuarios, censos, encuestas, noticias, estadísticas, territorios o calendario.",
      inputSchema: z.object({
        tipo: z.enum([
          "publicaciones",
          "anuarios",
          "censos",
          "encuestas",
          "noticias",
          "territorios",
          "estadisticas",
          "calendario",
        ]),
        anio: z.number().int().min(1900).max(2200).optional(),
        limite: z.number().int().min(1).max(50).default(20),
      }),
    },
    async ({ tipo, anio, limite }) =>
      asText(
        await listContent(tipo, anio, limite),
      ),
  );

  // 3. Obtener página.
  server.registerTool(
    "obtener_pagina",
    {
      title: "Obtener ficha o página ONEI",
      description:
        "Extrae texto y tablas de una página HTML o de un documento PDF, Excel o CSV publicado en un host permitido.",
      inputSchema: z.object({
        url: z.string().url(),
      }),
    },
    async ({ url }) =>
      asText(await extractPageData(url)),
  );

  // 4. Consultar indicador.
  server.registerTool(
    "consultar_indicador",
    {
      title: "Buscar indicador estadístico",
      description:
        "Busca páginas HTML y documentos PDF, Excel o CSV relacionados con un indicador, territorio y período. No inventa valores.",
      inputSchema: z.object({
        indicador: z.string().min(2).max(200),
        territorio: z.string().optional(),
        periodo: z.string().optional(),
      }),
    },
    async ({ indicador, territorio, periodo }) => {
      const query = [
        indicador,
        territorio,
        periodo,
      ]
        .filter(Boolean)
        .join(" ");

      const found = await searchPortal(
        query,
        "estadísticas",
        10,
      );

      const urls = found.results
        .slice(0, 5)
        .map((item) => item.url);

      const { pages, errors } =
        await extractMultiplePages(urls, query);

      return asText({
        consulta: {
          indicador,
          territorio: territorio ?? null,
          periodo: periodo ?? null,
        },
        resultados: pages.map((page) => ({
          ...page,
          tables: page.tables.slice(0, 10),
        })),
        errores: errors,
        advertencia:
          "Los valores deben interpretarse con unidad, período, cobertura, metodología y notas de la fuente. Si no aparece una tabla verificable, no se debe inferir el dato.",
      });
    },
  );

  // 5. Consultar territorio.
  server.registerTool(
    "consultar_territorio",
    {
      title: "Consultar información territorial",
      description:
        "Busca información pública sobre un territorio en páginas HTML y documentos PDF, Excel o CSV enlazados. Devuelve la URL y filas de datos coincidentes cuando existen.",
      inputSchema: z.object({
        territorio: z.string().min(2).max(100),
        indicador: z.string().optional(),
      }),
    },
    async ({ territorio, indicador }) => {
      const result = await searchPortal(
        [territorio, indicador]
          .filter(Boolean)
          .join(" "),
        "territorios",
        15,
      );

      return asText(result);
    },
  );

  // 6. Buscar noticias.
  server.registerTool(
    "buscar_noticias",
    {
      title: "Buscar noticias ONEI",
      description:
        "Busca noticias públicas y devuelve enlaces y fragmentos.",
      inputSchema: z.object({
        consulta: z.string().min(2).max(200),
        limite: z.number().int().min(1).max(30).default(10),
      }),
    },
    async ({ consulta, limite }) =>
      asText(
        await searchPortal(
          consulta,
          "noticias",
          limite,
        ),
      ),
  );

  // 7. Consultar calendario.
  server.registerTool(
    "consultar_calendario",
    {
      title: "Consultar calendario de difusión",
      description:
        "Localiza páginas relacionadas con el calendario de difusión y muestra su contenido.",
      inputSchema: z.object({
        periodo: z
          .string()
          .optional()
          .describe("Año, mes o período que se desea localizar."),
      }),
    },
    async ({ periodo }) => {
      const results = await searchPortal(
        [
          "calendario difusión",
          periodo,
        ]
          .filter(Boolean)
          .join(" "),
        "calendario",
        10,
      );

      const urls = results.results
        .slice(0, 5)
        .map((item) => item.url);

      const { pages, errors } =
        await extractMultiplePages(
          urls,
          ["calendario difusión", periodo].filter(Boolean).join(" "),
        );

      return asText({
        ...results,
        paginas: pages,
        errores: errors,
      });
    },
  );

  // Recurso: página principal.
  server.registerResource(
    "portal-home",
    "onei://portal/home",
    {
      title: "Portal público ONEI",
      description:
        "Página principal y metadatos del portal público.",
      mimeType: "application/json",
    },
    async () => {
      const page = await portal.fetchPage(
        config.baseUrl,
      );

      return {
        contents: [
          {
            uri: "onei://portal/home",
            mimeType: "application/json",
            text: JSON.stringify(
              {
                title: page.title,
                url: page.url,
                description: page.description,
                fetchedAt: page.fetchedAt,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // Prompt estadístico.
  server.registerPrompt(
    "preguntar_a_onei",
    {
      title: "Consulta estadística ONEI",
      description:
        "Plantilla para formular una consulta verificable sobre datos oficiales.",
      argsSchema: {
        pregunta: z.string().min(5).max(1000),
      },
    },
    ({ pregunta }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Responde usando exclusivamente fuentes públicas ONEI recuperadas mediante las herramientas MCP, incluidos documentos PDF, Excel y CSV. ` +
              `Pregunta: ${pregunta}. ` +
              "Cita URL, período, unidad, territorio, metodología y notas disponibles. " +
              "Si no hay evidencia suficiente, indícalo explícitamente. No inventes cifras.",
          },
        },
      ],
    }),
  );

  return server;
}
