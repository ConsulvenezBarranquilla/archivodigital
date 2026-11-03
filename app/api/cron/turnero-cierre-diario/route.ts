import { cerrarTurnosAnalistaNoAtendidos } from "@/lib/turnero";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("CRON_SECRET no está configurado.");
    return Response.json({ ok: false, error: "Configuración incompleta del cron." }, { status: 500 });
  }

  const authorization = request.headers.get("authorization");
  if (authorization !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }

  try {
    const resultado = await cerrarTurnosAnalistaNoAtendidos();
    return Response.json({ ok: true, ...resultado });
  } catch (error) {
    console.error("Error en el cierre diario de la cola de analistas:", error);
    return Response.json({ ok: false, error: "No fue posible ejecutar el cierre diario." }, { status: 500 });
  }
}
