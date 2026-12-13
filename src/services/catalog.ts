
import { config } from "../config.js";
import { portal } from "../portal/client.js";
import type { PortalPage } from "../types.js";

const typeMatchers: Record<string, RegExp> = {
  publicaciones: /publicacion|documento|descarga|anuario|panorama/i,
  anuarios: /anuario/i,
  censos: /censo/i,
  encuestas: /encuesta|cuestionario/i,
  noticias: /noticia|actualidad/i,
  territorios: /provincia|territor|municipio/i,
  estadisticas: /estadistica|indicador|tema/i,
  calendario: /calendario|difusion/i,
};

const TYPE_SEEDS: Record<string, string[]> = {
  publicaciones: [
    "/publicaciones/",
    "/publicaciones/anuarios/",
    "/publicaciones/panoramas/",
  ],
  anuarios: [
    "/publicaciones/anuarios/",
  ],
  censos: [
    "/publicaciones/censos/",
  ],
  encuestas: [
    "/publicaciones/encuestas/",
  ],
  noticias: [
    "/",
  ],
  territorios: [
    "/publicaciones/anuarios/",
    "/estadisticas-por-tema/",
  ],
  estadisticas: [
    "/estadisticas-por-tema/",
    "/publicaciones/anuarios/",
    "/tableros/",
  ],
  calendario: [
    "/",
    "/publicaciones/",
  ],
};

function getSeeds(type: string): string[] {
  const paths = TYPE_SEEDS[type.toLowerCase()] ?? ["/"];

  return [
    config.baseUrl.toString(),
    ...paths.map((path) => new URL(path, config.baseUrl).toString()),
  ];
}

export async function listContent(
  type: string,
  year?: number,
  limit = 20,
) {
  const seeds = getSeeds(type);

  const pages = await portal.crawl(
    seeds,
    config.maxPages,
  );

  const matcher =
    typeMatchers[type.toLowerCase()] ??
    new RegExp(type, "i");

  const yearText = year ? String(year) : "";

  return pages
    .filter((page) =>
      matcher.test(
        `${page.url} ${page.title} ${page.text.slice(0, 500)}`,
      ),
    )
    .filter(
      (page) =>
        !yearText ||
        page.text.includes(yearText) ||
        page.url.includes(yearText),
    )
    .slice(0, limit)
    .map((page) => ({
      title: page.title,
      url: page.url,
      section: page.section,
      excerpt: page.text.slice(0, 350),
    }));
}

export async function extractPageData(url: string) {
  const page = await portal.fetchResource(url);

  return {
    title: page.title,
    url: page.url,
    description: page.description,
    section: page.section,
    text: page.text.slice(0, 12_000),
    links: page.links,
    downloadLinks: page.links.filter((link) => link.type === "download"),
    navigationLinks: page.links.filter((link) => link.type === "navigation"),
    tables: page.tables.map((table) => ({
      ...(table.title ? { title: table.title } : {}),
      headers: table.headers,
      rows: table.rows.slice(0, 100),
    })),
    fetchedAt: page.fetchedAt,
  };
}

export function pageSummary(page: PortalPage) {
  return {
    title: page.title,
    url: page.url,
    section: page.section,
    fetchedAt: page.fetchedAt,
  };
}
