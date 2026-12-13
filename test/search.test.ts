import assert from "node:assert/strict";
import test from "node:test";
import { portal } from "../src/portal/client.js";
import { searchPortal } from "../src/services/search.js";
import type { PortalPage } from "../src/types.js";

test("searches linked Excel data for a natural-language population question", async () => {
  const landingPage: PortalPage = {
    url: "https://www.onei.gob.cu/publicaciones/anuarios/",
    title: "Anuario Estadístico",
    description: "",
    text: "Anuario Estadístico de Cuba",
    section: "anuarios",
    links: [
      {
        text: "Descargar",
        url: "https://cloud.minem.cu/poblacion.xlsx",
        type: "download",
        domain: "cloud.minem.cu",
        context: "Capítulo 03 Población Descargar",
        chapterName: "Población",
      },
    ],
    tables: [],
    fetchedAt: "2026-01-01T00:00:00.000Z",
  };
  const workbookPage: PortalPage = {
    url: "https://cloud.minem.cu/poblacion.xlsx",
    title: "Anuario — Población",
    description:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    text: `${"Información censal de la población por años. ".repeat(30)}\nProvincia\tHabitantes\nVilla Clara\t827000`,
    section: "anuarios",
    links: [],
    tables: [
      {
        title: "3.4 - Población residente por provincia",
        headers: ["Provincia", "Habitantes"],
        rows: [["Villa Clara", "827000"]],
      },
      {
        title: "3.8 - Población efectiva según edad laboral",
        headers: ["Provincia", "Habitantes"],
        rows: [["Villa Clara", "372491"]],
      },
    ],
    fetchedAt: "2026-01-01T00:00:00.000Z",
  };
  const originalCrawl = portal.crawl;
  const originalFetchDocument = portal.fetchDocument;

  portal.crawl = async () => [landingPage];
  portal.fetchDocument = async () => workbookPage;

  try {
    const result = await searchPortal(
      "¿Cuántos habitantes hay en la provincia de Villa Clara?",
      "territorios",
    );
    const documentResult = result.results.find(
      (item) => item.url === workbookPage.url,
    );

    assert.ok(documentResult);
    assert.match(documentResult.excerpt, /Villa Clara/);
    assert.deepEqual(documentResult.tables?.[0]?.rows, [
      ["Villa Clara", "827000"],
    ]);
    assert.equal(
      documentResult.tables?.[0]?.title,
      "3.4 - Población residente por provincia",
    );
    assert.equal(documentResult.tables?.length, 1);
  } finally {
    portal.crawl = originalCrawl;
    portal.fetchDocument = originalFetchDocument;
  }
});
