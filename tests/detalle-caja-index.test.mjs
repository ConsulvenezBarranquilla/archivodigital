import assert from "node:assert/strict";
import test from "node:test";

import {
  indexarDetallesPendientes,
  indexarDetallesTramites,
} from "../lib/detalleCajaIndex.ts";

function filtrarPendientesComoAntes(filasDetalle, correlativo) {
  return filasDetalle
    .map((fila, indice) => ({ fila, filaDetalle: indice + 2 }))
    .filter(({ fila }) => String(fila[0] || "").trim() === correlativo);
}

function filtrarTramitesComoAntes(filasDetalle, correlativo) {
  return filasDetalle
    .slice(1)
    .filter((fila) => fila[0] === correlativo);
}

test("pendientes mantiene normalización, orden, filas y duplicados", () => {
  const filasDetalle = [
    [" 0007 ", "A", "primera"],
    [7, "B", "número"],
    ["7", "C", "texto"],
    ["0007", "A", "duplicada"],
    ["", "E", "vacía"],
    [null, "F", "nula"],
    [undefined, "G", "indefinida"],
    [0, "H", "cero falsy"],
    [false, "I", "falso falsy"],
    [" 8 ", "J", "otro recibo"],
  ];
  const indice = indexarDetallesPendientes(filasDetalle);

  for (const correlativo of ["0007", "7", "8", "", "sin coincidencia"]) {
    assert.deepEqual(
      indice.get(correlativo) || [],
      filtrarPendientesComoAntes(filasDetalle, correlativo),
      `correlativo ${JSON.stringify(correlativo)}`
    );
  }

  assert.deepEqual(
    indice.get("0007"),
    [
      { fila: filasDetalle[0], filaDetalle: 2 },
      { fila: filasDetalle[3], filaDetalle: 5 },
    ]
  );
  assert.deepEqual(indice.get(""), filtrarPendientesComoAntes(filasDetalle, ""));
});

test("pendientes reutiliza la misma asociación para movimientos repetidos", () => {
  const filasDetalle = [
    ["R-1", "A"],
    ["R-2", "B"],
    ["R-1", "A"],
  ];
  const indice = indexarDetallesPendientes(filasDetalle);

  for (const correlativo of ["R-1", "R-2", "R-1", "R-sin-detalles"]) {
    assert.deepEqual(
      indice.get(correlativo) || [],
      filtrarPendientesComoAntes(filasDetalle, correlativo)
    );
  }
});

test("trámites conserva comparación estricta, orden y detalles duplicados", () => {
  const reciboObjeto = { id: "objeto" };
  const filasDetalle = [
    ["encabezado", "código"],
    [7, "número"],
    ["7", "texto"],
    [" 7 ", "espacios"],
    [7, "duplicado número"],
    ["0", "cero texto"],
    [0, "cero número"],
    [null, "nulo"],
    [undefined, "indefinido"],
    ["", "vacío"],
    [reciboObjeto, "objeto"],
    [Number.NaN, "NaN no coincide con ==="],
  ];
  const filasSinEncabezado = filasDetalle.slice(1);
  const indice = indexarDetallesTramites(filasSinEncabezado);

  for (const correlativo of [
    7,
    "7",
    " 7 ",
    0,
    "0",
    null,
    undefined,
    "",
    reciboObjeto,
    Number.NaN,
    "sin coincidencia",
  ]) {
    assert.deepEqual(
      indice.get(correlativo) || [],
      filtrarTramitesComoAntes(filasDetalle, correlativo),
      `correlativo ${String(correlativo)}`
    );
  }
});

test("ambos índices devuelven lista vacía si no hay coincidencias", () => {
  assert.deepEqual(indexarDetallesPendientes([]).get("R-1") || [], []);
  assert.deepEqual(indexarDetallesTramites([]).get("R-1") || [], []);
});
