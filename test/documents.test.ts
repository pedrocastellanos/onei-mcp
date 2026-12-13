import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import { OneiPortalClient } from "../src/portal/client.js";
import { parseDocument } from "../src/services/documents.js";

function createPdf(text: string): Buffer {
  const content = `BT /F1 14 Tf ${text
    .split("\n")
    .map(
      (line, index) =>
        `1 0 0 1 50 ${720 - index * 16} Tm (${line.replace(/[\\()]/g, "\\$&")}) Tj`,
    )
    .join("\n")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content, "ascii")} >>\nstream\n${content}\nendstream`,
  ];

  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(document, "ascii"));
    document += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(document, "ascii");
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  document += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(document, "ascii");
}

test("extracts searchable text and rows from an Excel workbook", async () => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Población");
  worksheet.addRows([
    ["Provincia", "Habitantes", "Año"],
    ["Villa Clara", 827000, 2025],
  ]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

  const result = await parseDocument(
    buffer,
    new URL("https://www.onei.gob.cu/poblacion.xlsx"),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );

  assert.match(result.text, /Villa Clara/);
  assert.deepEqual(result.tables[0]?.rows[0], ["Villa Clara", "827000", "2025"]);
});

test("extracts searchable text from a PDF", async () => {
  const result = await parseDocument(
    createPdf(
      "3.4 - Poblacion residente por provincia\nUnidad\nCUBA/PROVINCIAS | 2020 | 2021\nVilla Clara | 775 091 | 752 654",
    ),
    new URL("https://www.onei.gob.cu/poblacion.pdf"),
    "application/pdf",
  );

  assert.match(result.text, /Villa Clara/);
  assert.equal(result.tables[0]?.title, "3.4 - Poblacion residente por provincia");
  assert.deepEqual(result.tables[0]?.headers, [
    "CUBA/PROVINCIAS",
    "2020",
    "2021",
  ]);
  assert.deepEqual(result.tables[0]?.rows[0], [
    "Villa Clara",
    "775 091",
    "752 654",
  ]);
});

test("extracts rows from legacy XLS workbooks, including multiple sheets", async () => {
  const workbook = XLSX.utils.book_new();
  const population = XLSX.utils.aoa_to_sheet([
    ["Provincia", "Habitantes"],
    ["Villa Clara", 642629],
  ]);
  population.B2 = { t: "n", v: 642629, f: "321314.5*2" };
  XLSX.utils.book_append_sheet(workbook, population, "Población");
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["Año", "Total"],
      [2025, 642629],
    ]),
    "Resumen",
  );
  const buffer = Buffer.from(
    XLSX.write(workbook, { bookType: "xls", type: "buffer" }),
  );

  const result = await parseDocument(
    buffer,
    new URL("https://www.onei.gob.cu/public.php/download"),
    "application/vnd.ms-excel",
  );

  assert.equal(result.tables[0]?.title, "Población");
  assert.deepEqual(result.tables[0]?.rows[0], ["Villa Clara", "642629"]);
  assert.deepEqual(result.tables[1]?.rows[0], ["2025", "642629"]);
});

test("parses semicolon CSV without splitting decimal commas or quoted delimiters", async () => {
  const result = await parseDocument(
    Buffer.from(
      "\uFEFFProvincia;Indicador;Valor\r\nVilla Clara;\"Población; total\";1,25\r\n",
      "utf8",
    ),
    new URL("https://www.onei.gob.cu/poblacion.csv"),
    "text/csv; charset=utf-8",
  );

  assert.deepEqual(result.tables[0]?.headers, [
    "Provincia",
    "Indicador",
    "Valor",
  ]);
  assert.deepEqual(result.tables[0]?.rows[0], [
    "Villa Clara",
    "Población; total",
    "1,25",
  ]);
});

test("decodes legacy CSV encodings and parses quoted comma-separated fields", async () => {
  const buffer = Buffer.from(
    "Provincia,Indicador,Valor\r\nCórdoba,\"Población, total\",\"1,25\"\r\n",
    "latin1",
  );

  const result = await parseDocument(
    buffer,
    new URL("https://www.onei.gob.cu/indicador.csv"),
    "text/csv; charset=windows-1252",
  );

  assert.deepEqual(result.tables[0]?.rows[0], [
    "Córdoba",
    "Población, total",
    "1,25",
  ]);
});

test("fetchResource downloads and parses a CSV URL", async () => {
  const originalFetch = globalThis.fetch;
  const csvUrl = "https://www.onei.gob.cu/poblacion-directa.csv";
  const requests: string[] = [];

  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new Response(
      "Provincia;Habitantes\nVilla Clara;642629\n",
      { headers: { "content-type": "text/csv; charset=utf-8" } },
    );
  };

  try {
    const page = await new OneiPortalClient().fetchResource(csvUrl);

    assert.deepEqual(requests, [csvUrl]);
    assert.deepEqual(page.tables[0]?.rows[0], ["Villa Clara", "642629"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolves an approved Nextcloud share link to its downloadable workbook", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Población").addRows([
    ["Provincia", "Habitantes"],
    ["Villa Clara", 827000],
  ]);
  const workbookBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const shareUrl = "https://cloud.minem.cu/s/test-data-share";
  const requests: string[] = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input) => {
    const requestUrl = String(input);
    requests.push(requestUrl);

    if (requestUrl === shareUrl) {
      return new Response("Nextcloud share", {
        headers: { "content-type": "text/html; charset=UTF-8" },
      });
    }

    if (requestUrl === `${shareUrl}/download`) {
      return new Response(null, {
        status: 303,
        headers: {
          location:
            "http://cloud.minem.cu/public.php/dav/files/test-data-share/?accept=zip",
        },
      });
    }

    return new Response(workbookBuffer, {
      headers: {
        "content-type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="poblacion.xlsx"',
      },
    });
  };

  try {
    const page = await new OneiPortalClient().fetchDocument(shareUrl);

    assert.deepEqual(requests, [
      shareUrl,
      `${shareUrl}/download`,
      "https://cloud.minem.cu/public.php/dav/files/test-data-share/?accept=zip",
    ]);
    assert.equal(page.url, shareUrl);
    assert.equal(page.title, "poblacion.xlsx");
    assert.match(page.text, /Villa Clara/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
