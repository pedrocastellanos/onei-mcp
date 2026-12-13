import assert from "node:assert/strict";
import test from "node:test";
import { portal } from "../src/portal/client.js";

test("extrae los 13 enlaces reales de descarga del Anuario 2025", async () => {
  const page = await portal.fetchPage(
    "https://www.onei.gob.cu/publicaciones/anuarios/",
  );
  const chapters = page.links.filter(
    (link) => link.type === "download" && link.publication === "Anuario Estadístico de Cuba 2025",
  );

  assert.equal(chapters.length, 13, "ONEI debe exponer los trece capítulos publicados");
  assert.deepEqual(
    chapters.map((chapter) => chapter.chapterNumber),
    ["01", "03", "04", "08", "11", "12", "13", "14", "16", "17", "18", "20", "21"],
  );
  for (const chapter of chapters) {
    assert.equal(chapter.text.toLowerCase(), "descargar");
    assert.ok(chapter.chapterNumber, `falta el número de capítulo: ${chapter.url}`);
    assert.ok(chapter.chapterName, `falta el nombre de capítulo: ${chapter.url}`);
    assert.equal(new URL(chapter.url).hostname, "cloud.minem.cu");
    assert.equal(new URL(chapter.url).protocol, "https:");
  }
  assert.equal(new Set(chapters.map((chapter) => chapter.url)).size, 13);
});
