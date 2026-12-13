
import { config } from "../config.js";
import { portal } from "../portal/client.js";
import type { PortalPage, SearchResult } from "../types.js";

const STOP = new Set([
  "de", "la", "el", "los", "las", "en", "un", "una",
  "y", "por", "para", "del", "con", "sobre", "que",
  "como", "una", "uno", "hay", "cuantos", "cuantas",
]);

const QUERY_SYNONYMS: Record<string, string[]> = {
  habitante: ["poblacion", "demografica", "residente"],
  habitantes: ["poblacion", "demografica", "residente"],
  poblacion: ["habitantes", "demografica"],
  poblaciones: ["habitantes", "demografica"],
};

const MAX_DOCUMENTS_PER_SEARCH = 3;

const SECTION_SEEDS: Record<string, string[]> = {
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

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOP.has(token));
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function findTermPosition(text: string, term: string): number {
  const normalizedPosition = normalizeText(text).indexOf(term);
  if (normalizedPosition < 0) return -1;

  let normalizedOffset = 0;
  let originalOffset = 0;
  for (const character of text) {
    if (normalizedOffset >= normalizedPosition) return originalOffset;
    normalizedOffset += normalizeText(character).length;
    originalOffset += character.length;
  }

  return originalOffset;
}

function expandedTokens(query: string): string[] {
  const expanded = new Set(tokens(query));

  for (const token of expanded) {
    for (const synonym of QUERY_SYNONYMS[token] ?? []) {
      expanded.add(synonym);
    }
  }

  return [...expanded];
}

function documentLinkScore(
  link: PortalPage["links"][number],
  query: string,
): number {
  const metadata = new Set(
    tokens(
      [
        link.text,
        link.url,
        link.context,
        link.publication,
        link.chapterName,
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );

  return expandedTokens(query).reduce(
    (score, term) => score + (metadata.has(term) ? 1 : 0),
    0,
  );
}

function matchingTables(
  page: PortalPage,
  query: string,
): NonNullable<SearchResult["tables"]> {
  const terms = new Set(expandedTokens(query));

  const candidates = page.tables
    .map((table) => ({
      table,
      matchingRows: table.rows.filter((row) =>
        row.some((cell) => tokens(cell).some((term) => terms.has(term))),
      ),
      titleScore: tokens(table.title ?? "").filter((term) => terms.has(term)).length,
    }))
    .filter((candidate) => candidate.matchingRows.length > 0);

  if (candidates.length === 0) {
    const firstTable = page.tables[0];
    return firstTable
      ? [{
          ...(firstTable.title ? { title: firstTable.title } : {}),
          headers: firstTable.headers,
          rows: firstTable.rows.slice(0, 25),
        }]
      : [];
  }

  const bestTitleScore = Math.max(
    ...candidates.map((candidate) => candidate.titleScore),
  );
  return candidates
    .filter((candidate) => candidate.titleScore === bestTitleScore)
    .map((candidate) => ({
      ...(candidate.table.title ? { title: candidate.table.title } : {}),
      headers: candidate.table.headers,
      rows: candidate.matchingRows.slice(0, 25),
    }));
}

function rank(
  page: PortalPage,
  query: string,
  section?: string,
): SearchResult | null {
  const terms = expandedTokens(query);

  if (terms.length === 0) return null;

  const title = tokens(page.title);
  const body = tokens(`${page.description} ${page.text}`);
  const path = tokens(page.url);

  let score = 0;

  for (const term of terms) {
    if (title.includes(term)) score += 5;
    if (path.includes(term)) score += 3;

    score += body.filter((token) => token === term).length * 0.25;
  }

  if (
    section &&
    page.section.toLowerCase().includes(section.toLowerCase())
  ) {
    score += 4;
  }

  if (score <= 0) return null;

  const queryTerms = tokens(query).filter((term) => !/^\d+$/.test(term));
  const position =
    [...queryTerms]
      .reverse()
      .map((term) => findTermPosition(page.text, term))
      .find((index) => index >= 0) ??
    terms
      .map((term) => findTermPosition(page.text, term))
      .find((index) => index >= 0) ??
    0;

  const excerptStart = Math.max(0, position - 160);

  const excerpt = page.text.slice(
    excerptStart,
    excerptStart + 700,
  );

  return {
    title: page.title,
    url: page.url,
    section: page.section,
    excerpt,
    score: Number(score.toFixed(2)),
    ...(page.tables.length > 0
      ? { tables: matchingTables(page, query) }
      : {}),
  };
}

function getSeeds(section?: string): string[] {
  const key = section?.toLowerCase() ?? "general";

  const paths = SECTION_SEEDS[key] ?? ["/"];

  return [
    config.baseUrl.toString(),
    ...paths.map((path) => new URL(path, config.baseUrl).toString()),
  ];
}

export async function searchPortal(
  query: string,
  section?: string,
  maxResults = 10,
) {
  const seeds = getSeeds(section);

  const pages = await portal.crawl(
    seeds,
    config.maxPages,
  );

  const documentLinks = pages
    .flatMap((page) =>
      page.links
        .filter((link) => link.type === "download")
        .map((link) => ({
          link,
          section: page.section,
          score: documentLinkScore(link, query),
        })),
    )
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .filter(
      (item, index, list) =>
        list.findIndex((other) => other.link.url === item.link.url) === index,
    )
    .slice(0, MAX_DOCUMENTS_PER_SEARCH);

  const documentPages: PortalPage[] = [];
  const documentErrors: Array<{ url: string; error: string }> = [];
  for (const candidate of documentLinks) {
    try {
      const document = await portal.fetchDocument(
        candidate.link.url,
        [
          candidate.link.publication,
          candidate.link.chapterName,
        ]
          .filter(Boolean)
          .join(" — ") || candidate.link.text,
      );
      documentPages.push({ ...document, section: candidate.section });
    } catch (error) {
      documentErrors.push({
        url: candidate.link.url,
        error: String(error),
      });
    }
  }

  const results = [...pages, ...documentPages]
    .map((page) => rank(page, query, section))
    .filter((value): value is SearchResult => Boolean(value))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults);

  return {
    query,
    section: section ?? null,
    results,
    pagesScanned: pages.length,
    documentsScanned: documentPages.length,
    documentErrors,
    note:
      pages.length === 0
        ? "No se pudieron rastrear páginas. Verifique la conectividad, la URL y los permisos del portal."
        : "Resultados calculados sobre páginas HTML y hasta tres documentos PDF, Excel o CSV enlazados que coinciden con la consulta. La cobertura depende de los enlaces accesibles y las secciones rastreadas.",
  };
}
