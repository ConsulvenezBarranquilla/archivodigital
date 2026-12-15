
import { NextResponse } from "next/server";
import { performance } from "node:perf_hooks";
import { obtenerSesion, type UsuarioSesion } from "@/lib/auth";
import { tienePermiso } from "@/lib/permisos";
import { CANAL_EVENTOS_TURNERO } from "@/lib/turnero";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DURACION_STREAM_MS = 240_000;
const LIMITE_ESPERA_LIMPIEZA_MS = 1_000;

type MotivoCierreSse = "timeout" | "cancelacion_cliente" | "eof" | "error";
type EstadoMedicion = "iniciada" | "completada" | "fallida";
type AcumuladorOperacion = {
  iniciadas: number;
  completadas: number;
  fallidas: number;
  pendientes: number;
  duracionCompletadasMs: number;
  duracionFallidasMs: number;
};

function nuevoAcumuladorOperacion(): AcumuladorOperacion {
  return { iniciadas: 0, completadas: 0, fallidas: 0, pendientes: 0, duracionCompletadasMs: 0, duracionFallidasMs: 0 };
}

function motivoCierreSse(motivo: string): MotivoCierreSse {
  if (motivo === "timeout") return "timeout";
  if (motivo === "client_cancel") return "cancelacion_cliente";
  if (motivo === "eof") return "eof";
  return "error";
}

function permisoCola(rol: string) {
  return (
    rol === "admin" ||
    (rol === "recepcion" && tienePermiso(rol, "recepcion")) ||
    (rol === "caja" && tienePermiso(rol, "caja")) ||
    (rol === "analista" && tienePermiso(rol, "atencion"))
  );
}

export async function GET(request: Request) {
  const inicioHandler = performance.now();
  const modoClienteSolicitado = request.headers.get("x-turnero-client-mode");
  const modoCliente = modoClienteSolicitado === "leader" || modoClienteSolicitado === "fallback"
    ? modoClienteSolicitado
    : "desconocido";
  const intentoClienteSolicitado = Number(request.headers.get("x-turnero-connection-attempt"));
  const intentoCliente = Number.isSafeInteger(intentoClienteSolicitado) && intentoClienteSolicitado >= 1 && intentoClienteSolicitado <= 100_000
    ? intentoClienteSolicitado
    : null;
  let inicioStream: number | null = null;
  let duracionHandlerMs: number | null = null;
  const redisOperaciones: Record<string, AcumuladorOperacion> = {};
  const metricas = {
    duracionAutenticacionMs: 0,
    bytesLeidos: 0,
    bytesEncolados: 0,
    erroresProcesamiento: 0,
    erroresLimpieza: 0,
  };
  let resumenEmitido = false;
  const registrarRedis = (operacion: string, estado: EstadoMedicion, duracionOperacionMs?: number) => {
    const actual = redisOperaciones[operacion] || (redisOperaciones[operacion] = nuevoAcumuladorOperacion());
    if (estado === "iniciada") {
      actual.iniciadas++;
      actual.pendientes++;
    } else {
      if (actual.pendientes > 0) actual.pendientes--;
      if (estado === "completada") {
        actual.completadas++;
        actual.duracionCompletadasMs += duracionOperacionMs || 0;
      } else {
        actual.fallidas++;
        actual.duracionFallidasMs += duracionOperacionMs || 0;
      }
    }
  };
  const registrarResumen = (
    motivo: MotivoCierreSse,
    limpieza: { incompleta?: boolean; pendientes?: string[] } = {}
  ) => {
    if (resumenEmitido) return;
    resumenEmitido = true;
    try {
      console.info("Turnero SSE diagnóstico", {
        ruta: "privada",
        modoCliente,
        intentoCliente,
        duracionHandlerMs: duracionHandlerMs ?? performance.now() - inicioHandler,
        duracionStreamMs: inicioStream === null ? null : performance.now() - inicioStream,
        motivoCierre: motivo,
        limpiezaIncompleta: limpieza.incompleta ?? false,
        limpiezaPendiente: limpieza.pendientes ?? [],
        clasificacionEventos: "desactivada_para_preservar_coste_y_transparencia",
        unidadTiempoRedis: "duracion_operacion_incluye_espera_red_no_cpu",
        relacionDuraciones: "duracionAutenticacionMs_contiene_operaciones_session; redis_session_es_subintervalo_no_sumar",
        redisOperaciones,
        duracionAutenticacionMs: metricas.duracionAutenticacionMs,
        bytesLeidos: metricas.bytesLeidos,
        bytesEncolados: metricas.bytesEncolados,
        erroresProcesamiento: metricas.erroresProcesamiento,
        erroresLimpieza: metricas.erroresLimpieza,
      });
    } catch {
      // El logging diagnóstico no debe cambiar el resultado del stream.
    }
  };

  let sesion: UsuarioSesion | null = null;

  try {
    const inicioAutenticacion = performance.now();
    let falloAutenticacion = false;
    let errorAutenticacion: unknown;
    try {
      sesion = await obtenerSesion((operacion, estado, duracionOperacionMs) => {
        registrarRedis(operacion, estado, duracionOperacionMs);
      });
    } catch (error) {
      falloAutenticacion = true;
      errorAutenticacion = error;
    } finally {
      metricas.duracionAutenticacionMs = performance.now() - inicioAutenticacion;
    }
    if (falloAutenticacion) throw errorAutenticacion;
  } catch (error) {
    const cancelado = request.signal.aborted;
    if (!cancelado) metricas.erroresProcesamiento++;
    registrarResumen(cancelado ? "cancelacion_cliente" : "error");
    console.warn("Turnero interno: falló la verificación de sesión", {
      tipo: error instanceof Error ? error.name : "unknown",
    });

    return NextResponse.json({ ok: false }, { status: 503 });
  }

  if (!sesion) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  if (!permisoCola(sesion.rol)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;

  if (!url || !token) {
    metricas.erroresProcesamiento++;
    registrarResumen("error");
    console.error("Turnero interno: configuración Redis incompleta", {
      urlConfigurada: Boolean(url),
      tokenConfigurado: Boolean(token),
    });

    return NextResponse.json({ ok: false }, { status: 503 });
  }

  if (request.signal.aborted) {
    registrarResumen("cancelacion_cliente");
    return new Response(null, { status: 204 });
  }

  let upstream: Response;

  const inicioSuscripcion = performance.now();
  registrarRedis("upstream_subscribe_open", "iniciada");
  try {
    upstream = await fetch(
      `${url.replace(/\/$/, "")}/subscribe/${encodeURIComponent(
        CANAL_EVENTOS_TURNERO
      )}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "text/event-stream",
        },
        cache: "no-store",
        signal: request.signal,
      }
    );
  } catch (error) {
    const cancelado = request.signal.aborted;
    if (!cancelado) metricas.erroresProcesamiento++;
    registrarRedis("upstream_subscribe_open", "fallida", performance.now() - inicioSuscripcion);
    registrarResumen(cancelado ? "cancelacion_cliente" : "error");
    console.warn("Turnero interno: no fue posible iniciar la suscripción", {
      tipo: error instanceof Error ? error.name : "unknown",
      cancelado: request.signal.aborted,
    });

    return NextResponse.json(
      { ok: false },
      { status: request.signal.aborted ? 499 : 503 }
    );
  }
  registrarRedis(
    "upstream_subscribe_open",
    upstream.ok && Boolean(upstream.body) ? "completada" : "fallida",
    performance.now() - inicioSuscripcion
  );

  if (!upstream.ok || !upstream.body) {
    metricas.erroresProcesamiento++;
    console.warn("Turnero interno: suscripción Redis rechazada", {
      status: upstream.status,
    });

    await upstream.body?.cancel().catch(() => {
      metricas.erroresLimpieza++;
    });
    registrarResumen("error");

    return NextResponse.json({ ok: false }, { status: 503 });
  }

  const reader = upstream.body.getReader();

  let terminado = false;
  let intentoLiberarReader = false;
  let lecturaEnCurso: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
  let limiteStream: ReturnType<typeof setTimeout> | undefined;
  let manejarAbort: (() => void) | null = null;

  const liberarReader = () => {
    if (intentoLiberarReader) return;
    intentoLiberarReader = true;
    try {
      reader.releaseLock();
    } catch {
      if (!resumenEmitido) metricas.erroresLimpieza++;
    }
  };

  const registrarErrorLimpieza = (error: unknown, errorLectura?: { error: unknown }) => {
    if (errorLectura && Object.is(error, errorLectura.error)) return;
    if (!resumenEmitido) metricas.erroresLimpieza++;
  };

  const cerrar = async (
    motivo: "timeout" | "client_cancel" | "eof" | "error",
    controller?: ReadableStreamDefaultController<Uint8Array>,
    errorLectura?: { error: unknown }
  ) => {
    if (terminado) return;

    terminado = true;

    if (limiteStream) {
      clearTimeout(limiteStream);
      limiteStream = undefined;
    }
    if (manejarAbort) {
      request.signal.removeEventListener("abort", manejarAbort);
      manejarAbort = null;
    }

    try {
      controller?.close();
    } catch {
      metricas.erroresLimpieza++;
      // El cliente pudo cerrar previamente la conexión.
    }

    const lecturaPendiente = lecturaEnCurso;
    let cancelacionTerminada = false;
    let lecturaTerminada = !lecturaPendiente;
    let cancelacion: Promise<void>;
    try {
      cancelacion = Promise.resolve(reader.cancel()).then(
        () => { cancelacionTerminada = true; },
        (error) => {
          cancelacionTerminada = true;
          registrarErrorLimpieza(error, errorLectura);
        }
      );
    } catch (error) {
      cancelacionTerminada = true;
      registrarErrorLimpieza(error, errorLectura);
      cancelacion = Promise.resolve();
    }
    const lectura = lecturaPendiente
      ? lecturaPendiente.then(
          () => { lecturaTerminada = true; },
          (error) => {
            lecturaTerminada = true;
            // El rechazo de read posterior al inicio del cierre suele ser consecuencia
            // de cancel(); el error original de lectura ya se contabiliza en su catch.
            if (!terminado) registrarErrorLimpieza(error, errorLectura);
          }
        )
      : Promise.resolve();
    const limpieza = Promise.all([cancelacion, lectura]).then(() => {
      liberarReader();
    });
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const limite = new Promise<"limite">((resolve) => {
      temporizador = setTimeout(() => resolve("limite"), LIMITE_ESPERA_LIMPIEZA_MS);
    });
    const resultado = await Promise.race([limpieza.then(() => "completa" as const), limite]);
    if (temporizador !== undefined) clearTimeout(temporizador);
    if (resultado === "completa") {
      registrarResumen(motivoCierreSse(motivo));
      return;
    }
    registrarResumen(motivoCierreSse(motivo), {
      incompleta: true,
      pendientes: [
        ...(!cancelacionTerminada ? ["cancelacion_upstream"] : []),
        ...(!lecturaTerminada ? ["lectura_upstream"] : []),
      ],
    });
    // La limpieza sigue observada y podrá liberar el reader si termina más tarde.
    void limpieza.catch(() => undefined);
  };

  inicioStream = performance.now();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      limiteStream = setTimeout(() => {
        void cerrar("timeout", controller);
      }, DURACION_STREAM_MS);
    },

    async pull(controller) {
      if (terminado) return;
      const lectura = reader.read();
      lecturaEnCurso = lectura;
      try {
        const { value, done } = await lectura;
        if (lecturaEnCurso === lectura) lecturaEnCurso = null;
        if (done) {
          await cerrar("eof", controller);
          return;
        }
        if (!value || terminado) return;
        metricas.bytesLeidos += value.byteLength;
        controller.enqueue(value);
        metricas.bytesEncolados += value.byteLength;
      } catch (error) {
        if (lecturaEnCurso === lectura) lecturaEnCurso = null;
        if (!request.signal.aborted && !terminado) metricas.erroresProcesamiento++;
        if (!request.signal.aborted && !terminado) {
          console.warn("Turnero interno: error durante stream", {
            tipo: error instanceof Error ? error.name : "unknown",
          });
        }
        await cerrar(request.signal.aborted ? "client_cancel" : "error", controller, { error });
      }
    },

    async cancel() {
      await cerrar("client_cancel");
    },
  });

  manejarAbort = () => { void cerrar("client_cancel"); };
  request.signal.addEventListener("abort", manejarAbort, { once: true });
  if (request.signal.aborted) void cerrar("client_cancel");

  const response = new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
  duracionHandlerMs = performance.now() - inicioHandler;
  return response;
}
