import { NextRequest, NextResponse } from "next/server";
import { obtenerSesion } from "@/lib/auth";
import { tienePermiso } from "@/lib/permisos";

import {
  sheets,
  MODULO_CAJA_SHEET_ID,
  } from "@/lib/googleSheets";

  import {
  hoyISO,
} from "@/lib/fechas";

export async function GET(
  req: NextRequest
) {

  try {

    const sesion = await obtenerSesion();

    if (!sesion) {

      return NextResponse.json(
        {
          ok: false,
          error: "Sesión no válida o expirada.",
        },
        { status: 401 }
      );

    }

    const caja =
      req.nextUrl.searchParams.get(
        "caja"
      );

    if (caja !== "Caja 1" && caja !== "Caja 2") {

      return NextResponse.json(
        {
          ok: false,
          error: "Caja requerida o no válida.",
        },
        { status: 400 }
      );

    }

    if (!tienePermiso(sesion.rol, "caja")) {

      return NextResponse.json(
        {
          ok: false,
          error: "No tiene permiso para consultar el resumen de caja.",
        },
        { status: 403 }
      );

    }

    if (
      sesion.rol === "caja" &&
      ((sesion.caja !== "Caja 1" && sesion.caja !== "Caja 2") || sesion.caja !== caja)
    ) {

      return NextResponse.json(
        {
          ok: false,
          error: "No tiene permiso para consultar esta caja.",
        },
        { status: 403 }
      );

    }

    const hoy = hoyISO();

    const response =
      await sheets.spreadsheets.values.get({
        spreadsheetId:
          MODULO_CAJA_SHEET_ID,
        range: "Caja!A:N",
      });

    const rows =
      response.data.values || [];

    let recibosHoy = 0;
    let usdHoy = 0;
    let actuacionesHoy = 0;

    rows
      .slice(1)
      .forEach((row) => {

       const fecha =
  (row[0] || "")
    .substring(0, 10);

        const cajaFila =
          row[8];

        const estado =
          row[10];

        if (
          fecha === hoy &&
          cajaFila === caja &&
          estado === "GENERADO"
        ) {

          recibosHoy++;

          usdHoy += Number(
            row[6] || 0
          );

          actuacionesHoy +=
            (row[5] || "")
              .split(";")
              .filter(
  (x: string) =>
    x.trim() !== ""
)
              .length;

        }

      });

    return NextResponse.json({

      ok: true,

      recibosHoy,

      usdHoy,

      actuacionesHoy,

    });

  } catch {

    return NextResponse.json(
      {
        ok: false,
        error: "No fue posible obtener el resumen de caja.",
      },
      { status: 503 }
    );

  }

}
