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
      return { tienePermiso: (rol, permiso) => rol === "admin" && permiso === "admin" };
    }
    if (specifier === "@/lib/fechas") return { hoyISO: () => "2026-12-14" };
    if (specifier === "@/lib/googleSheets") {
      return {
        MODULO_CAJA_SHEET_ID: "local-fixture",
        REGISTRO_CONSULAR_SHEET_ID: "local-fixture",
        sheets: { spreadsheets: { values: { get: async () => {
          sheetReads++;
          if (failSheets) throw new Error("internal spreadsheet detail");
          return { data: { values: [[]] } };
        } } } },
      };
    }
    throw new Error(`Unexpected import in test harness: ${specifier}`);
  };
  new Function("require", "module", "exports", compiled)(mockRequire, routeModule, routeModule.exports);
  return { GET: routeModule.exports.GET, get sheetReads() { return sheetReads; } };
}

const deniedRoles = ["caja", "recepcion", "analista", "consultas"];

for (const rol of deniedRoles) {
  test(`dashboard-admin deniega rol ${rol} antes de leer Google Sheets`, async () => {
    const route = loadRoute({ usuario: "fixture", nombre: "Fixture", rol, sessionId: "local" });
    const response = await route.GET({ url: "http://localhost/api/dashboard-admin" });
    assert.equal(response.status, 403);
    assert.equal(route.sheetReads, 0);
  });
}

for (const estado of ["inexistente", "inválida"]) {
  test(`dashboard-admin deniega sesión ${estado} antes de leer Google Sheets`, async () => {
    const route = loadRoute(null);
    const response = await route.GET({ url: "http://localhost/api/dashboard-admin" });
    assert.equal(response.status, 401);
    assert.equal(route.sheetReads, 0);
  });
}

test("dashboard-admin permite admin y conserva la estructura exitosa", async () => {
  const route = loadRoute({ usuario: "admin", nombre: "Admin", rol: "admin", sessionId: "local" });
  const response = await route.GET({ url: "http://localhost/api/dashboard-admin" });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body), [
    "ok", "recibosHoy", "usdHoy", "caja1", "caja2", "recibosMes", "usdMes",
    "rentaSGCHoy", "rentaSGCMes", "planillasHoy", "planillasMes", "actuacionesSGCHoy",
    "actuacionesSGCMes", "anuladosMes", "actuacionesMes", "topActuaciones", "aniosDisponibles",
    "mesesDisponibles", "visitasHoy", "visitasMes", "visitasAcumuladas", "ciudadanosRegistrados",
    "venezolanos", "extranjeros", "ultimosMovimientos", "ultimasVisitas",
  ]);
  assert.equal(route.sheetReads, 5);
});

test("dashboard-admin no expone detalles de errores internos", async () => {
  const route = loadRoute({ usuario: "admin", nombre: "Admin", rol: "admin", sessionId: "local" }, { failSheets: true });
  const response = await route.GET({ url: "http://localhost/api/dashboard-admin" });
  assert.equal(response.status, 500);
  assert.doesNotMatch(response.body.error, /spreadsheet detail/);
});
