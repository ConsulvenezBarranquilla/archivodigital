type FilaDetalle = readonly unknown[];

export type DetallePendienteIndexado<T extends FilaDetalle = FilaDetalle> = {
  fila: T;
  filaDetalle: number;
};

/**
 * Reproduce la clave que usa /api/sgc/pendientes:
 * String(valor || "").trim(). Los índices de fila parten de la fila 2 de
 * Sheets porque el llamador entrega las filas después de quitar el encabezado.
 */
export function indexarDetallesPendientes<T extends FilaDetalle>(
  filasDetalle: readonly T[]
): Map<string, DetallePendienteIndexado<T>[]> {
  const indice = new Map<string, DetallePendienteIndexado<T>[]>();

  filasDetalle.forEach((fila, indiceFila) => {
    const correlativo = String(fila[0] || "").trim();
    const grupo = indice.get(correlativo);
    const detalle = { fila, filaDetalle: indiceFila + 2 };

    if (grupo) {
      grupo.push(detalle);
    } else {
      indice.set(correlativo, [detalle]);
    }
  });

  return indice;
}

/**
 * Reproduce la asociación estricta d[0] === correlativo de
 * /api/tramites-ciudadano. El llamador entrega las filas sin encabezado.
 */
export function indexarDetallesTramites<T extends FilaDetalle>(
  filasDetalle: readonly T[]
): Map<unknown, T[]> {
  const indice = new Map<unknown, T[]>();

  for (const fila of filasDetalle) {
    const correlativo = fila[0];

    // NaN no es igual a sí mismo con ===; no coincide con ninguna fila en
    // el filtro original, así que no debe convertirse en una clave buscable.
    if (typeof correlativo === "number" && Number.isNaN(correlativo)) {
      continue;
    }

    const grupo = indice.get(correlativo);

    if (grupo) {
      grupo.push(fila);
    } else {
      indice.set(correlativo, [fila]);
    }
  }

  return indice;
}
