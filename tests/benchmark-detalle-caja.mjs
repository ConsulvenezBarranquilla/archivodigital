import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import {
  indexarDetallesPendientes,
  indexarDetallesTramites,
} from "../lib/detalleCajaIndex.ts";

const cantidadRecibos = 1_000;
const detallesPorRecibo = 10;
const repeticiones = 5;

const filasDetallePendientes = Array.from(
  { length: cantidadRecibos * detallesPorRecibo },
  (_, indice) => [
    `R-${Math.floor(indice / detallesPorRecibo)}`,
    `C-${indice % 7}`,
    `Actuación ${indice % 11}`,
    indice,
  ]
);
const filasDetalleTramites = [
  ["Correlativo", "Código", "Actuación", "Monto"],
  ...filasDetallePendientes,
];
const recibos = Array.from(
  { length: cantidadRecibos },
  (_, indice) => `R-${indice}`
);

function pendientesAnterior() {
  return recibos.map((correlativo) =>
    filasDetallePendientes
      .map((fila, indice) => ({ fila, filaDetalle: indice + 2 }))
      .filter(({ fila }) => String(fila[0] || "").trim() === correlativo)
      .map(({ filaDetalle }) => filaDetalle)
  );
}

function pendientesIndexado() {
  const indice = indexarDetallesPendientes(filasDetallePendientes);
  return recibos.map((correlativo) =>
    (indice.get(correlativo) || []).map(({ filaDetalle }) => filaDetalle)
  );
}

function tramitesAnterior() {
  return recibos.map((correlativo) =>
    filasDetalleTramites
      .slice(1)
      .filter((fila) => fila[0] === correlativo)
      .map((fila) => ({ codigo: fila[1], actuacion: fila[2], monto: fila[3] }))
  );
}

function tramitesIndexado() {
  const indice = indexarDetallesTramites(filasDetalleTramites.slice(1));
  return recibos.map((correlativo) =>
    (indice.get(correlativo) || []).map((fila) => ({
      codigo: fila[1],
      actuacion: fila[2],
      monto: fila[3],
    }))
  );
}

function medir(funcion) {
  const tiempos = [];
  let resultado;

  for (let indice = 0; indice < repeticiones + 1; indice++) {
    const inicio = performance.now();
    resultado = funcion();
    const duracionMs = performance.now() - inicio;
    if (indice > 0) tiempos.push(duracionMs);
  }

  tiempos.sort((a, b) => a - b);
  return { medianaMs: tiempos[Math.floor(tiempos.length / 2)], resultado };
}

const anteriorPendientes = medir(pendientesAnterior);
const indexadoPendientes = medir(pendientesIndexado);
const anteriorTramites = medir(tramitesAnterior);
const indexadoTramites = medir(tramitesIndexado);

assert.deepEqual(indexadoPendientes.resultado, anteriorPendientes.resultado);
assert.deepEqual(indexadoTramites.resultado, anteriorTramites.resultado);

for (const resultado of [
  anteriorPendientes,
  indexadoPendientes,
  anteriorTramites,
  indexadoTramites,
]) {
  delete resultado.resultado;
}

console.log(
  JSON.stringify(
    {
      fixture: {
        recibos: cantidadRecibos,
        filasDetalle: filasDetallePendientes.length,
        filasDetallePorRecibo: detallesPorRecibo,
        repeticionesMedidas: repeticiones,
        resultadoEquivalente: true,
      },
      pendientes: {
        anterior: anteriorPendientes,
        indexado: indexadoPendientes,
      },
      tramites: {
        anterior: anteriorTramites,
        indexado: indexadoTramites,
      },
    },
    null,
    2
  )
);
