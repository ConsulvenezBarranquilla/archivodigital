import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("./route.ts", import.meta.url), "utf8");

function loadRoute(session, { failSheets = false } = {}) {
  let sheetReads = 0;
  const routeModule = { exports: {} };
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mockRequire = (specifier) => {
    if (specifier === "next/server") {
      return { NextResponse: { json: (body, init = {}) => ({ status: init.status ?? 200, body }) } };
    }
    if (specifier === "@/lib/auth") return { obtenerSesion: async () => session };
    if (specifier === "@/lib/permisos") {
      return { tienePermiso: (rol, permiso) => ["admin", "caja"].includes(rol) && permiso === "caja" };
    }
    if (specifier === "@/lib/fechas") return { hoyISO: () => "2026-12-14" };
    if (specifier === "@/lib/googleSheets") {
      return {
        MODULO_CAJA_SHEET_ID: "local-fixture",
        sheets: { spreadsheets: { values: { get: async () => {
          sheetReads++;
          if (failSheets) throw new Error("internal spreadsheet detail");
          return { data: { values: [
            ["fecha", "correlativo", "", "", "", "actuaciones", "usd", "", "caja", "", "estado"],
            ["2026-12-14", "R1", "", "", "", "ACT;SEG", "12", "", "Caja 1", "", "GENERADO"],
            ["2026-12-14", "R2", "", "", "", "ACT", "7", "", "Caja 2", "", "GENERADO"],
          ] } };
        } } } },
      };
    }
    throw new Error(`Unexpected import in test harness: ${specifier}`);
  };
  new Function("require", "module", "exports", compiled)(mockRequire, routeModule, routeModule.exports);
  return { GET: routeModule.exports.GET, get sheetReads() { return sheetReads; } };
}

function request(caja) {
  const params = new URLSearchParams();
  if (caja !== undefined) params.set("caja", caja);
  return { nextUrl: { searchParams: params } };
}

function session(rol, caja) {
  return { usuario: "fixture", nombre: "Fixture", rol, caja, sessionId: "local" };
}

for (const rol of ["recepcion", "analista", "consultas"]) {
  test(`resumen-caja deniega rol ${rol} antes de consultar Sheets`, async () => {
    const route = loadRoute(session(rol, undefined));
    const response = await route.GET(request("Caja 1"));
    assert.equal(response.status, 403);
    assert.equal(route.sheetReads, 0);
  });
}

test("resumen-caja devuelve 401 sin sesión válida y no consulta Sheets", async () => {
  const route = loadRoute(null);
  const response = await route.GET(request("Caja 1"));
  assert.equal(response.status, 401);
  assert.equal(route.sheetReads, 0);
});

for (const caja of [undefined, "", "Caja 3"]) {
  test(`resumen-caja devuelve 400 para caja ${String(caja)} antes de consultar Sheets`, async () => {
    const route = loadRoute(session("admin"));
    const response = await route.GET(request(caja));
    assert.equal(response.status, 400);
    assert.equal(route.sheetReads, 0);
  });
}

for (const caja of ["Caja 1", "Caja 2"]) {
  test(`admin puede consultar ${caja} sin cambiar la sesión`, async () => {
    const adminSession = session("admin");
    const route = loadRoute(adminSession);
    const response = await route.GET(request(caja));
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, caja === "Caja 1"
      ? { ok: true, recibosHoy: 1, usdHoy: 12, actuacionesHoy: 2 }
      : { ok: true, recibosHoy: 1, usdHoy: 7, actuacionesHoy: 1 });
    assert.equal(route.sheetReads, 1);
    assert.equal(adminSession.caja, undefined);
  });
}

test("caja consulta únicamente su caja asignada", async () => {
  const route = loadRoute(session("caja", "Caja 1"));
  const response = await route.GET(request("Caja 1"));
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true, recibosHoy: 1, usdHoy: 12, actuacionesHoy: 2 });
  assert.equal(route.sheetReads, 1);
});

test("caja no puede consultar otra caja o carecer de asignación válida", async () => {
  for (const cajaAsignada of ["Caja 1", undefined, "Caja 3"]) {
    const route = loadRoute(session("caja", cajaAsignada));
    const requested = cajaAsignada === "Caja 1" ? "Caja 2" : "Caja 1";
    const response = await route.GET(request(requested));
    assert.equal(response.status, 403);
    assert.equal(route.sheetReads, 0);
  }
});

test("resumen-caja no expone detalles de errores internos", async () => {
  const route = loadRoute(session("admin"), { failSheets: true });
  const response = await route.GET(request("Caja 1"));
  assert.equal(response.status, 503);
  assert.doesNotMatch(response.body.error, /spreadsheet detail/);
});
