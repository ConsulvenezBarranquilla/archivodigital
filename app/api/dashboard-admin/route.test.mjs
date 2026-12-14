import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const routeSource = await readFile(new URL("./route.ts", import.meta.url), "utf8");

function firstFind(rows, keyIndex, key) {
  return rows.slice(1).find((row) => row[keyIndex] === key);
}

function oldResolvers({ cajaRows, detalleRows }) {
  return {
    firstDetail: (key) => firstFind(detalleRows, 0, key),
    firstCaja: (key) => firstFind(cajaRows, 1, key),
  };
}

function indexedResolvers({ cajaRows, detalleRows }) {
  const firstDetailByKey = new Map();
  detalleRows.slice(1).forEach((detail) => {
    if (!firstDetailByKey.has(detail[0])) firstDetailByKey.set(detail[0], detail);
  });

  const firstCajaByKey = new Map();
  cajaRows.slice(1).forEach((caja) => {
    if (!firstCajaByKey.has(caja[1])) firstCajaByKey.set(caja[1], caja);
  });

  return {
    firstDetail: (key) => firstDetailByKey.get(key),
    firstCaja: (key) => firstCajaByKey.get(key),
  };
}

// Pure fixture harness mirroring the route's current aggregation and response.
// The only injected difference is old .find resolution versus first-match Maps.
function calculateDashboard(rows, resolve, { hoy, anioActual, mesActual, anioFiltro = null, mesFiltro = null }) {
  const { cajaRows, detalleRows, gestionRows, visitasRows, registroRows } = rows;
  const aniosDisponibles = new Set();
  const mesesDisponibles = new Map();
  const nombresMeses = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ];
  let recibosHoy = 0;
  let usdHoy = 0;
  let recibosMes = 0;
  let usdMes = 0;
  let anuladosMes = 0;
  let actuacionesMes = 0;
  let caja1Recibos = 0;
  let caja1Usd = 0;
  let caja2Recibos = 0;
  let caja2Usd = 0;
  let actuacionesSGCHoy = 0;
  let actuacionesSGCMes = 0;
  let rentaSGCHoy = 0;
  let rentaSGCMes = 0;
  let visitasHoy = 0;
  let visitasMes = 0;
  let visitasAcumuladas = 0;
  let ciudadanosRegistrados = 0;
  let venezolanos = 0;
  let extranjeros = 0;
  const planillasHoySet = new Set();
  const planillasMesSet = new Set();
  const recibosRentaHoy = new Set();
  const recibosRentaMes = new Set();
  const ultimosMovimientos = [];
  const ultimasVisitas = [];

  cajaRows.slice(1).forEach((row) => {
    const fecha = row[0] || "";
    const totalUsd = Number(row[6] || 0);
    const caja = row[8] || "";
    const estado = row[10] || "";
    const fechaSolo = fecha.substring(0, 10);
    const anio = Number(fechaSolo.substring(0, 4));
    const mes = Number(fechaSolo.substring(5, 7));

    if (fechaSolo === hoy && estado === "GENERADO") {
      recibosHoy++;
      usdHoy += totalUsd;
      if (caja === "Caja 1") { caja1Recibos++; caja1Usd += totalUsd; }
      if (caja === "Caja 2") { caja2Recibos++; caja2Usd += totalUsd; }
    }
    if (mes === mesActual && anio === anioActual) {
      if (estado === "ANULADO") anuladosMes++;
      if (estado === "GENERADO") {
        recibosMes++;
        usdMes += totalUsd;
        actuacionesMes += (row[5] || "").split(";").filter((x) => x.trim() !== "").length;
      }
    }

    const correlativo = row[1] || "";
    const primerDetalle = resolve.firstDetail(correlativo);
    ultimosMovimientos.push({
      correlativo,
      nombre: row[3] || "",
      codigo: primerDetalle?.[1] || "",
      usd: totalUsd,
      caja,
      estado,
    });
  });

  gestionRows.slice(1).forEach((row) => {
    const correlativo = row[0] || "";
    const planilla = row[3] || "";
    const fechaPlanilla = row[4] || "";
    const estado = (row[6] || "").toString().trim().toUpperCase();
    if (estado !== "VINCULADO" || !planilla) return;

    const fechaSolo = fechaPlanilla.substring(0, 10);
    const anio = Number(fechaSolo.substring(0, 4));
    const mes = Number(fechaSolo.substring(5, 7));
    const caja = resolve.firstCaja(correlativo);
    const usd = Number(caja?.[6] || 0);

    if (fechaSolo === hoy) {
      actuacionesSGCHoy++;
      if (!recibosRentaHoy.has(correlativo)) {
        recibosRentaHoy.add(correlativo);
        rentaSGCHoy += usd;
      }
      planillasHoySet.add(planilla);
    }
    if (mes === mesActual && anio === anioActual) {
      actuacionesSGCMes++;
      if (!recibosRentaMes.has(correlativo)) {
        recibosRentaMes.add(correlativo);
        rentaSGCMes += usd;
      }
      planillasMesSet.add(planilla);
    }
  });

  const actuacionesMap = new Map();
  detalleRows.slice(1).forEach((detalle) => {
    const correlativo = detalle[0] || "";
    const recibo = resolve.firstCaja(correlativo);
    if (!recibo) return;
    const estado = (recibo[10] || "").toString().trim().toUpperCase();
    if (estado !== "GENERADO") return;

    const fecha = recibo[0] || "";
    const fechaSolo = fecha.substring(0, 10);
    const anio = fechaSolo.substring(0, 4);
    const mes = fechaSolo.substring(5, 7);
    aniosDisponibles.add(anio);
    if (!anioFiltro || anio === anioFiltro) {
      mesesDisponibles.set(mes, nombresMeses[Number(mes) - 1]);
    }
    if (anioFiltro && anio !== anioFiltro) return;
    if (mesFiltro && mes !== mesFiltro) return;

    const actuacion = detalle[2] || "";
    if (!actuacion) return;
    actuacionesMap.set(actuacion, (actuacionesMap.get(actuacion) || 0) + 1);
  });

  const topActuaciones = Array.from(actuacionesMap.entries())
    .map(([nombre, cantidad]) => ({ nombre, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad)
    .slice(0, 10);
  const anios = Array.from(aniosDisponibles).sort((a, b) => b.localeCompare(a));
  const meses = Array.from(mesesDisponibles.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([value, label]) => ({ value, label }));

  visitasRows.slice(1).forEach((row) => {
    const fechaTexto = row[0] || "";
    if (!fechaTexto) return;
    const fechaSolo = fechaTexto.substring(0, 10);
    const mesVisita = Number(fechaSolo.substring(5, 7));
    const anioVisita = Number(fechaSolo.substring(0, 4));
    visitasAcumuladas++;
    if (fechaSolo === hoy) visitasHoy++;
    if (mesVisita === mesActual && anioVisita === anioActual) visitasMes++;
    ultimasVisitas.push({
      fecha: fechaTexto,
      documento: row[1] || "",
      nombre: row[4] || "",
      tipo: row[5] || "",
    });
  });
  ultimasVisitas.reverse();

  registroRows.slice(1).forEach((row) => {
    const documento = row[0];
    if (!documento) return;
    ciudadanosRegistrados++;
    const nacionalidad = (row[5] || "").toString().trim().toUpperCase();
    if (nacionalidad === "VENEZOLANO") venezolanos++;
    else extranjeros++;
  });

  ultimosMovimientos.reverse();
  return {
    ok: true,
    recibosHoy,
    usdHoy,
    caja1: { recibos: caja1Recibos, usd: caja1Usd },
    caja2: { recibos: caja2Recibos, usd: caja2Usd },
    recibosMes,
    usdMes,
    rentaSGCHoy,
    rentaSGCMes,
    planillasHoy: planillasHoySet.size,
    planillasMes: planillasMesSet.size,
    actuacionesSGCHoy,
    actuacionesSGCMes,
    anuladosMes,
    actuacionesMes,
    topActuaciones,
    aniosDisponibles: anios,
    mesesDisponibles: meses,
    visitasHoy,
    visitasMes,
    visitasAcumuladas,
    ciudadanosRegistrados,
    venezolanos,
    extranjeros,
    ultimosMovimientos: ultimosMovimientos.slice(0, 10),
    ultimasVisitas: ultimasVisitas.slice(0, 10),
  };
}

function makeFixture() {
  const cajaRows = [["header"]];
  const detalleRows = [["header"]];
  const gestionRows = [["header"]];

  // Nine actuations rank above a two-way tie for the final top-ten position.
  for (let i = 1; i <= 11; i++) {
    const corr = `R${String(i).padStart(2, "0")}`;
    const date = i === 11 ? "2025-12-10" : "2026-12-10";
    cajaRows.push([date, corr, "", `Caja row ${i}`, "", "ACT; ;SEG", String(i * 10), "", i % 2 ? "Caja 1" : "Caja 2", "", "GENERADO"]);
    if (i <= 9) {
      detalleRows.push([corr, `COD-${i}`, `Act ${i}`]);
      detalleRows.push([corr, `COD-${i}-B`, `Act ${i}`]);
    } else if (i === 10) {
      detalleRows.push([corr, "COD-10", "Tie J"]);
    } else {
      detalleRows.push([corr, "COD-11", "Tie K"]);
    }
  }

  // Duplicate correlativo: first physical Caja row wins despite later status/value.
  cajaRows.push(["2026-12-10", "DUP", "", "Duplicate first", "", "", "25", "", "Caja 1", "", "GENERADO"]);
  cajaRows.push(["2026-12-10", "DUP", "", "Duplicate later", "", "", "900", "", "Caja 2", "", "ANULADO"]);
  detalleRows.push(["DUP", "DUP-FIRST", "Act 1"]);
  detalleRows.push(["DUP", "DUP-SECOND", "Act 2"]);

  // Falsy and empty keys exercise the unchanged lookup-side `|| ""`.
  for (const key of ["", undefined, null, 0]) {
    cajaRows.push(["2026-12-10", key, "", `key-${String(key)}`, "", "", "1", "", "Caja 1", "", "GENERADO"]);
    detalleRows.push([key, `KEY-${String(key)}`, `Key ${String(key)}`]);
    gestionRows.push([key, "", "", `Plan ${String(key)}`, "2026-12-10", "", "VINCULADO"]);
  }
  // Explicit missing columns create undefined source keys separately from null.
  cajaRows.push(["2026-12-10"]);
  detalleRows.push([]);
  gestionRows.push([]);

  gestionRows.push(
    ["DUP", "", "", "P-ONE", "2026-12-10", "", "VINCULADO"],
    ["DUP", "", "", "P-ONE", "2026-12-10", "", "VINCULADO"],
    ["DUP", "", "", "P-TWO", "2026-12-10", "", " vinculado "],
    ["DUP", "", "", "", "2026-12-10", "", "VINCULADO"],
    ["DUP", "", "", "P-OLD", "2025-12-10", "", "VINCULADO"],
    ["DUP", "", "", "P-NO", "2026-12-10", "", "PENDIENTE"],
    ["DUP", "", "", "P-SPACE", "2026-12-10", "", "VINCULADO"]
  );

  // >10 rows, blank dates, repeated and out-of-order dates.
  const visitasRows = [["header"]];
  const visitDates = [
    "2026-12-09", "", "2025-01-03", "2026-12-10", "2026-02-01", "2026-12-10",
    "2024-06-04", "2026-12-08", "2026-01-01", "2026-12-07", "2025-12-10",
    "2026-12-06", "2026-12-05", "2026-12-04", "2026-12-03",
  ];
  visitDates.forEach((date, i) => visitasRows.push([date, `DOC-${i}`, "", "", `Visita ${i}`, "Tipo", ""]));

  return {
    cajaRows,
    detalleRows,
    gestionRows,
    visitasRows,
    registroRows: [["header"], ["synthetic-1", "", "", "", "", "VENEZOLANO"], ["synthetic-2", "", "", "", "", " otra "], ["", "", "", "", "", ""]],
  };
}

function compareFullResponse(rows, filters = {}) {
  const context = { hoy: "2026-12-10", anioActual: 2026, mesActual: 12, ...filters };
  const reference = calculateDashboard(rows, oldResolvers(rows), context);
  const optimized = calculateDashboard(rows, indexedResolvers(rows), context);
  assert.deepEqual(optimized, reference);
  return optimized;
}

test("referencia find e índices producen la misma respuesta completa y respetan orden/selección", () => {
  const rows = makeFixture();
  const response = compareFullResponse(rows);

  assert.deepEqual(Object.keys(response), [
    "ok", "recibosHoy", "usdHoy", "caja1", "caja2", "recibosMes", "usdMes",
    "rentaSGCHoy", "rentaSGCMes", "planillasHoy", "planillasMes", "actuacionesSGCHoy",
    "actuacionesSGCMes", "anuladosMes", "actuacionesMes", "topActuaciones", "aniosDisponibles",
    "mesesDisponibles", "visitasHoy", "visitasMes", "visitasAcumuladas", "ciudadanosRegistrados",
    "venezolanos", "extranjeros", "ultimosMovimientos", "ultimasVisitas",
  ]);

  assert.deepEqual(response.topActuaciones.slice(-2), [
    { nombre: "Act 9", cantidad: 2 },
    { nombre: "Tie J", cantidad: 1 },
  ]);
  assert.equal(response.topActuaciones.length, 10);
  assert.deepEqual(response.topActuaciones.slice(0, 2), [
    { nombre: "Act 1", cantidad: 3 },
    { nombre: "Act 2", cantidad: 3 },
  ]);

  const expectedMovementRows = rows.cajaRows.slice(1).map((row) => row[3] || "").reverse().slice(0, 10);
  assert.deepEqual(response.ultimosMovimientos.map((item) => item.nombre), expectedMovementRows);
  const expectedVisits = rows.visitasRows.slice(1)
    .filter((row) => row[0] || "")
    .map((row) => row[4] || "")
    .reverse()
    .slice(0, 10);
  assert.deepEqual(response.ultimasVisitas.map((item) => item.nombre), expectedVisits);

  assert.equal(response.actuacionesSGCHoy, 8);
  assert.equal(response.planillasHoy, 7);
  assert.equal(response.rentaSGCHoy, 26);
  assert.equal(response.actuacionesSGCMes, 8);
  assert.equal(response.planillasMes, 7);
  assert.equal(response.rentaSGCMes, 26);
});

test("filtros de anio y mes conservan resultados de ambos algoritmos y reglas de fecha", () => {
  const rows = makeFixture();
  const unfiltered = compareFullResponse(rows);
  const yearFiltered = compareFullResponse(rows, { anioFiltro: "2025" });
  const monthFiltered = compareFullResponse(rows, { anioFiltro: "2025", mesFiltro: "12" });
  const nonMatching = compareFullResponse(rows, { anioFiltro: "2025", mesFiltro: "01" });

  assert.notDeepEqual(yearFiltered.topActuaciones, unfiltered.topActuaciones);
  assert.deepEqual(yearFiltered.aniosDisponibles, unfiltered.aniosDisponibles);
  assert.deepEqual(yearFiltered.mesesDisponibles, unfiltered.mesesDisponibles);
  assert.deepEqual(monthFiltered.topActuaciones, yearFiltered.topActuaciones);
  assert.deepEqual(nonMatching.topActuaciones, []);
  // Route filters affect detail charts, not the headline Caja/SGC totals.
  assert.equal(nonMatching.recibosHoy, unfiltered.recibosHoy);
  assert.equal(nonMatching.actuacionesSGCHoy, unfiltered.actuacionesSGCHoy);
  assert.equal(unfiltered.visitasHoy, 2);
  assert.equal(unfiltered.visitasMes, 9);
});

test("claves vacías, omitidas, null, cero y tipos/espacios conservan la semántica de consulta", () => {
  const rows = makeFixture();
  const old = oldResolvers(rows);
  const indexed = indexedResolvers(rows);

  for (const key of ["", undefined, null, 0, "0", " 0 "]) {
    assert.deepEqual(indexed.firstCaja(key), old.firstCaja(key));
    assert.deepEqual(indexed.firstDetail(key), old.firstDetail(key));
  }
  assert.equal(indexed.firstCaja(0), old.firstCaja(0));
  assert.equal(indexed.firstCaja("0"), old.firstCaja("0"));
  assert.notDeepEqual(indexed.firstCaja(0), indexed.firstCaja("0"));
  assert.equal(indexed.firstCaja(""), old.firstCaja(""));
  assert.equal(indexed.firstCaja(null), old.firstCaja(null));
});

test("la ruta usa los dos mapas y conserva las normalizaciones de clave en los tres puntos", () => {
  assert.match(routeSource, /const correlativo =\s*row\[1\] \|\| "";[\s\S]*?primerDetallePorCorrelativo\.get\(correlativo\)/);
  assert.match(routeSource, /const correlativo =\s*row\[0\] \|\| "";[\s\S]*?primeraCajaPorCorrelativo\.get\(correlativo\)/);
  assert.match(routeSource, /const correlativo =\s*detalle\[0\] \|\| "";[\s\S]*?primeraCajaPorCorrelativo\.get\(correlativo\)/);
  assert.match(routeSource, /if \(!primerDetallePorCorrelativo\.has\(correlativo\)\)/);
  assert.match(routeSource, /if \(!primeraCajaPorCorrelativo\.has\(correlativo\)\)/);
  assert.doesNotMatch(routeSource, /detalleRows\s*\.slice\(1\)\s*\.find/);
  assert.doesNotMatch(routeSource, /cajaRows\s*\.slice\(1\)\s*\.find/);
});
