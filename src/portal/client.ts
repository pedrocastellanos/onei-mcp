import * as cheerio from "cheerio";
import {
  config,
  assertExtractableUrl,
  assertRequestUrl,
  extractableLinkUrl,
} from "../config.js";
import { parseDocument } from "../services/documents.js";
import type { PortalPage } from "../types.js";

interface CacheEntry {
  expires: number;
  page: PortalPage;
}

const cache = new Map<string, CacheEntry>();

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function sectionFromUrl(url: URL): string {
  const path = url.pathname.toLowerCase();

  const mappings: Array<[RegExp, string]> = [
    [/anuario/, "anuarios"],
    [/publicacion|documento|descarga|panorama/, "publicaciones"],
    [/censo/, "censos"],
    [/encuesta|cuestionario/, "encuestas"],
    [/estadistica|indicador/, "estadísticas"],
    [/provincia|territor|municipio/, "territorios"],
    [/noticia|actualidad/, "noticias"],
    [/calendario|difusion/, "calendario"],
    [/sen|sien|siet/, "sistema estadístico nacional"],
    [/faq|pregunta/, "preguntas frecuentes"],
  ];

  return mappings.find(([pattern]) => pattern.test(path))?.[1] ?? "general";
}

function cachePage(key: string, page: PortalPage): void {
  cache.set(key, {
    expires: Date.now() + config.cacheTtlMs,
    page,
  });

  if (cache.size <= 500) return;

  const now = Date.now();
  for (const [cacheKey, entry] of cache) {
    if (entry.expires <= now) cache.delete(cacheKey);
  }

  while (cache.size > 500) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

function filenameFromContentDisposition(value: string | null): string | undefined {
  const encoded = value?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) return decodeURIComponent(encoded.replace(/^"|"$/g, ""));

  return value?.match(/filename="?([^";]+)"?/i)?.[1];
}

export class OneiPortalClient {
  private async fetchSafe(
    initialUrl: URL,
    allowExtractableHost = false,
  ): Promise<Response> {
    const validateUrl = allowExtractableHost
      ? assertExtractableUrl
      : assertRequestUrl;
    let currentUrl = validateUrl(initialUrl);

    for (
      let redirectCount = 0;
      redirectCount <= config.maxRedirects;
      redirectCount++
    ) {
      const response = await fetch(currentUrl, {
        method: "GET",
        headers: {
          "user-agent": config.userAgent,
          accept:
            "text/html,application/xhtml+xml,application/pdf,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
        signal: AbortSignal.timeout(config.timeoutMs),
        redirect: "manual",
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");

        if (!location) {
          throw new Error(`Redirección HTTP ${response.status} sin destino.`);
        }

        if (redirectCount === config.maxRedirects) {
          throw new Error("Se superó el máximo de redirecciones.");
        }

        const redirectUrl = new URL(location, currentUrl);
        if (
          redirectUrl.protocol === "http:" &&
          redirectUrl.hostname.toLowerCase() ===
            currentUrl.hostname.toLowerCase()
        ) {
          redirectUrl.protocol = "https:";
        }
        currentUrl = validateUrl(redirectUrl);

        continue;
      }

      return response;
    }

    throw new Error("No se pudo completar la petición.");
  }

  async fetchPage(input: string | URL): Promise<PortalPage> {
    const url = assertRequestUrl(input);
    const key = url.toString();

    const hit = cache.get(key);

    if (hit && hit.expires > Date.now()) {
      return hit.page;
    }

    try {
      const response = await this.fetchSafe(url);

      if (!response.ok) {
        throw new Error(`ONEI respondió HTTP ${response.status} para ${url}`);
      }

      const finalUrl = assertRequestUrl(response.url || url);

      const contentType = response.headers.get("content-type") ?? "";

      if (
        !contentType.includes("text/html") &&
        !contentType.includes("application/xhtml")
      ) {
        throw new Error(
          `El recurso no es HTML (${contentType || "tipo desconocido"}).`,
        );
      }

      const contentLength = Number(response.headers.get("content-length") ?? 0);

      if (contentLength > config.maxResponseBytes) {
        throw new Error(
          `La respuesta supera el límite de ${config.maxResponseBytes} bytes.`,
        );
      }

      const html = await response.text();

      if (Buffer.byteLength(html, "utf8") > config.maxResponseBytes) {
        throw new Error(
          "El contenido descargado supera el tamaño máximo permitido.",
        );
      }

      const $ = cheerio.load(html);

      $("script, style, noscript, svg, nav, footer, header, form").remove();

      const title = clean(
        $("h1").first().text() ||
          $("title").first().text() ||
          finalUrl.pathname,
      );

      const description = clean(
        $('meta[name="description"]').attr("content") ?? "",
      );

      const text = clean(
        $("main").text() || $("#content").text() || $("body").text(),
      ).slice(0, 60_000);

      const links = $("a[href]")
        .map((_, element) => {
          const href = $(element).attr("href");

          if (!href) return null;

          try {
            const target = extractableLinkUrl(href, finalUrl);
            const text = clean($(element).text());
            const isDownload = /^descargar$/i.test(text) ||
              /\.(pdf|xlsx?|csv|zip|docx?|pptx?)(?:$|[?#])/i.test(target.pathname);
            let context = clean($(element).parent().text());
            let ancestor = $(element).parent();
            for (let depth = 0; depth < 4 && ancestor.length; depth++) {
              if (/\b\d{1,2}\s+.+\s+Descargar/i.test(context) || /Anuario Estad[ií]stico de Cuba/i.test(context)) break;
              ancestor = ancestor.parent();
              if (ancestor.length) context = clean(ancestor.text());
            }
            const chapter = context.match(/(?:cap[ií]tulo\s*)?(\d{1,2})\s+(.+?)\s+Descargar/i);
            const anuario = context.match(/Anuario Estad[ií]stico de Cuba\s+(\d{4})/i) ??
              clean($("main").text() || $("body").text()).match(/Anuario Estad[ií]stico de Cuba\s+(\d{4})/i);

            return {
              text,
              url: target.toString(),
              type: isDownload ? "download" as const : "navigation" as const,
              domain: target.hostname,
              ...(isDownload ? { context: context.slice(0, 600) } : {}),
              ...(isDownload && anuario ? {
                publication: `Anuario Estadístico de Cuba ${anuario[1]}`,
                year: Number(anuario[1]),
              } : {}),
              ...(isDownload && chapter ? {
                chapterNumber: chapter[1]!.padStart(2, "0"),
                chapterName: clean(chapter[2]!).replace(/\s+$/, ""),
              } : {}),
            };
          } catch {
            return null;
          }
        })
        .get()
        .filter((value): value is NonNullable<typeof value> => Boolean(value));

      const tables: PortalPage["tables"] = $("table")
        .map((_, table) => {
          const tableElement = $(table);

          const firstRow = tableElement.find("tr").first();

          const headers: string[] = firstRow
            .find("th")
            .map((_, cell) => $(cell).text().trim())
            .get();

          const rows: string[][] = tableElement
            .find("tr")
            .slice(headers.length > 0 ? 1 : 0)
            .toArray()
            .map((row) =>
              $(row)
                .find("th, td")
                .map((_, cell) => $(cell).text().trim())
                .get(),
            );

          return {
            headers,
            rows,
          };
        })
        .get();

      const page: PortalPage = {
        url: finalUrl.toString(),
        title,
        description,
        text,
        section: sectionFromUrl(finalUrl),
        links: [...new Map(links.map((link) => [link.url, link])).values()].slice(0, 300),
        tables,
        fetchedAt: new Date().toISOString(),
      };

      cachePage(key, page);

      return page;
    } catch (error) {
      console.error(`[ONEI] Error al consultar ${key}:`, error);

      throw error;
    }
  }

  async fetchDocument(
    input: string | URL,
    titleOverride?: string,
  ): Promise<PortalPage> {
    const url = assertExtractableUrl(input);
    const key = url.toString();
    const hit = cache.get(key);

    if (hit && hit.expires > Date.now()) return hit.page;

    try {
      let response = await this.fetchSafe(url, true);

      if (
        response.headers.get("content-type")?.includes("text/html") &&
        url.hostname === "cloud.minem.cu" &&
        /^\/s\/[^/]+\/?$/.test(url.pathname)
      ) {
        await response.body?.cancel();
        const downloadUrl = new URL(
          `${url.pathname.replace(/\/$/, "")}/download`,
          url.origin,
        );
        response = await this.fetchSafe(downloadUrl, true);
      }

      if (!response.ok) {
        throw new Error(`ONEI respondió HTTP ${response.status} para ${url}`);
      }

      const finalUrl = assertExtractableUrl(response.url || url);
      const contentType = response.headers.get("content-type") ?? "";
      const contentLength = Number(response.headers.get("content-length") ?? 0);

      if (contentLength > config.maxResponseBytes) {
        throw new Error(
          `El documento supera el límite de ${config.maxResponseBytes} bytes.`,
        );
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > config.maxResponseBytes) {
        throw new Error(
          `El documento descargado supera el límite de ${config.maxResponseBytes} bytes.`,
        );
      }

      const document = await parseDocument(
        buffer,
        finalUrl,
        contentType,
        titleOverride ??
          filenameFromContentDisposition(
            response.headers.get("content-disposition"),
          ),
      );
      const page: PortalPage = {
        url: key,
        title: document.title,
        description: contentType,
        text: document.text.slice(0, 60_000),
        section: sectionFromUrl(finalUrl),
        links: [],
        tables: document.tables,
        fetchedAt: new Date().toISOString(),
      };

      cachePage(key, page);
      return page;
    } catch (error) {
      console.error(`[ONEI] Error al leer documento ${key}:`, error);
      throw error;
    }
  }

  async fetchResource(input: string | URL): Promise<PortalPage> {
    const url = assertExtractableUrl(input);
    const pathname = url.pathname.toLowerCase();
    const isDocument =
      /\.(pdf|xls|xlsx|xlsm|csv)$/.test(pathname) ||
      !config.requestHosts.includes(url.hostname.toLowerCase());

    return isDocument ? this.fetchDocument(url) : this.fetchPage(url);
  }

  async getSitemapUrls(): Promise<string[]> {
    const sitemap = new URL("/sitemap.xml", config.baseUrl);

    try {
      const response = await this.fetchSafe(sitemap);

      if (!response.ok) return [];

      const xml = await response.text();

      const matches = [...xml.matchAll(/<loc>\s*(.*?)\s*<\/loc>/g)];

      return matches
        .map((match) => {
          try {
            return assertRequestUrl(match[1]!).toString();
          } catch {
            return "";
          }
        })
        .filter(Boolean)
        .slice(0, config.maxPages);
    } catch (error) {
      console.error("[ONEI] No se pudo consultar el sitemap:", error);
      return [];
    }
  }

  async crawl(
    seedUrls?: string[],
    limit = config.maxPages,
  ): Promise<PortalPage[]> {
    const maxPages = Math.min(Math.max(1, limit), config.maxPages);

    const seeds = seedUrls?.length ? seedUrls : [config.baseUrl.toString()];

    const queue = [
      ...new Set(seeds.map((url) => assertRequestUrl(url).toString())),
    ];

    const visited = new Set<string>();
    const pages: PortalPage[] = [];

    while (queue.length > 0 && pages.length < maxPages) {
      const batch: string[] = [];

      while (
        queue.length > 0 &&
        batch.length < config.crawlConcurrency &&
        pages.length + batch.length < maxPages
      ) {
        const next = queue.shift()!;

        if (visited.has(next)) continue;

        visited.add(next);
        batch.push(next);
      }

      if (batch.length === 0) break;

      const outcomes = await Promise.allSettled(
        batch.map((url) => this.fetchPage(url)),
      );

      for (let index = 0; index < outcomes.length; index++) {
        const outcome = outcomes[index];

        if (!outcome || outcome.status === "rejected") {
          console.error(
            `[ONEI] Página omitida: ${batch[index]}`,
            outcome?.status === "rejected" ? outcome.reason : "Resultado vacío",
          );
          continue;
        }

        const page = outcome.value;
        pages.push(page);

        for (const link of page.links.filter((item) => item.type === "navigation" && config.requestHosts.includes(item.domain))) {
          const url = link.url;
          if (
            !visited.has(url) &&
            !queue.includes(url) &&
            pages.length + queue.length < maxPages * 3
          ) {
            queue.push(url);
          }
        }
      }
    }

    return pages;
  }
}

export const portal = new OneiPortalClient();
