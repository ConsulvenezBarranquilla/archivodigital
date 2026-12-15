
import { NextRequest, NextResponse } from "next/server";
import { performance } from "node:perf_hooks";
import {
  CANAL_EVENTOS_TURNERO,
  obtenerLlamadosPublicos,
  solicitarVinculacionDispositivo,
  type MedicionSseTurnero,
} from "@/lib/turnero";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DURACION_STREAM_MS = 240_000;
const LIMITE_ESPERA_LIMPIEZA_MS = 1_000;

type MotivoCierreSse = "timeout" | "cancelacion_cliente" | "eof" | "error" | "desvinculacion";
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
  if (motivo === "limite_de_duracion") return "timeout";
  if (motivo === "cliente_cancelado") return "cancelacion_cliente";
  if (motivo === "upstream_eof") return "eof";
  if (motivo === "dispositivo_desvinculado") return "desvinculacion";
  return "error";
}

function claveEventoDiagnostico(evento: EventoTurnero) {
  const tipo = evento.tipo === "actualizacion" || evento.tipo === "dispositivo"
    ? evento.tipo
    : "otro";
  const cola = evento.cola === "visitas" || evento.cola === "analistas"
    ? evento.cola
    : "sin_cola";
  return `${tipo}:${cola}`;
}

type EventoTurnero = {
  tipo?: string;
  cola?: string;
  deviceId?: string;
  accion?: string;
};

function extraerMensajeRedis(data: string) {
  if (!data.startsWith("message,")) return "";

  const primerSeparador = data.indexOf(",");
  const segundoSeparador = data.indexOf(
    ",",
    primerSeparador + 1
  );

  return segundoSeparador < 0
    ? ""
    : data.slice(segundoSeparador + 1);
}

function respuestaSinVinculo(estado: {
  vinculado: boolean;
  codigo?: string;
}) {
  return NextResponse.json(
    {
      tipo: "estado",
      ...estado,
      llamados: [],
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}

export async function POST(request: NextRequest) {
  const inicioHandler = performance.now();
  const intentoClienteSolicitado = Number(request.headers?.get("x-turnero-connection-attempt"));
  const intentoCliente = Number.isSafeInteger(intentoClienteSolicitado) && intentoClienteSolicitado >= 1 && intentoClienteSolicitado <= 100_000
    ? intentoClienteSolicitado
    : null;
  let inicioStream: number | null = null;
  let duracionHandlerMs: number | null = null;
  const redisOperaciones: Record<string, AcumuladorOperacion> = {};
  const parseoJson: Record<string, AcumuladorOperacion> = {};
  const transformaciones: Record<string, AcumuladorOperacion> = {};
  const eventosPorTipoYCola: Record<string, number> = {};
  const llamadasObtenerLlamadosPublicos = nuevoAcumuladorOperacion();
  const procesamientoEventos = nuevoAcumuladorOperacion();
  const metricas = {
    eventosRecibidos: 0,
    eventosLlamar: 0,
    bytesLeidos: 0,
    bytesEncolados: 0,
    serializacionAcumuladaMs: 0,
    codificacionAcumuladaMs: 0,
    erroresProcesamiento: 0,
    erroresLimpieza: 0,
  };
  let resumenEmitido = false;
  const aplicarMedicion = (
    acumulador: AcumuladorOperacion,
    estado: EstadoMedicion,
    duracionOperacionMs?: number
  ) => {
    if (estado === "iniciada") {
      acumulador.iniciadas++;
      acumulador.pendientes++;
    } else {
      if (acumulador.pendientes > 0) acumulador.pendientes--;
      if (estado === "completada") {
        acumulador.completadas++;
        acumulador.duracionCompletadasMs += duracionOperacionMs || 0;
      } else {
        acumulador.fallidas++;
        acumulador.duracionFallidasMs += duracionOperacionMs || 0;
      }
    }
  };
  const observarTurnero = (medicion: MedicionSseTurnero) => {
    if (resumenEmitido) return;
    if (medicion.categoria === "redis") {
      const actual = redisOperaciones[medicion.operacion] || (redisOperaciones[medicion.operacion] = nuevoAcumuladorOperacion());
      aplicarMedicion(actual, medicion.estado, medicion.duracionOperacionMs);
    } else if (medicion.categoria === "json_parse") {
      const actual = parseoJson[medicion.operacion] || (parseoJson[medicion.operacion] = nuevoAcumuladorOperacion());
      aplicarMedicion(actual, medicion.estado, medicion.duracionOperacionMs);
    } else {
      const actual = transformaciones[medicion.operacion] || (transformaciones[medicion.operacion] = nuevoAcumuladorOperacion());
      aplicarMedicion(actual, medicion.estado, medicion.duracionOperacionMs);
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
        ruta: "publica",
        intentoCliente,
        duracionHandlerMs: duracionHandlerMs ?? performance.now() - inicioHandler,
        duracionStreamMs: inicioStream === null ? null : performance.now() - inicioStream,
        motivoCierre: motivo,
        limpiezaIncompleta: limpieza.incompleta ?? false,
        limpiezaPendiente: limpieza.pendientes ?? [],
        eventosRecibidos: metricas.eventosRecibidos,
        formatoClasificacionEventos: "LF_CRLF; CR_aislado_no_soportado",
        procesamientoEventos,
        eventosPorTipoYCola,
        eventosLlamar: metricas.eventosLlamar,
        llamadasObtenerLlamadosPublicos,
        unidadTiempoRedis: "duracion_operacion_incluye_espera_red_no_cpu",
        relacionDuraciones: "todas_las_acumuladas_son_subintervalos_de_duracionStreamMs; json_parse_y_transformacion_son_separados; serializacion_y_codificacion_secuenciales",
        redisOperaciones,
        parseoJsonAcumulado: parseoJson,
        transformacionesAcumuladas: transformaciones,
        serializacionAcumuladaMs: metricas.serializacionAcumuladaMs,
        codificacionAcumuladaMs: metricas.codificacionAcumuladaMs,
        bytesLeidos: metricas.bytesLeidos,
        bytesEncolados: metricas.bytesEncolados,
        erroresProcesamiento: metricas.erroresProcesamiento,
        erroresLimpieza: metricas.erroresLimpieza,
      });
    } catch {
      // El logging diagnóstico no debe cambiar el resultado del stream.
    }
  };

  const obtenerLlamadosInstrumentados = async () => {
    if (resumenEmitido) return obtenerLlamadosPublicos(observarTurnero);
    aplicarMedicion(llamadasObtenerLlamadosPublicos, "iniciada");
    try {
      const resultado = await obtenerLlamadosPublicos(observarTurnero);
      if (!resumenEmitido) aplicarMedicion(llamadasObtenerLlamadosPublicos, "completada");
      return resultado;
    } catch (error) {
      if (!resumenEmitido) aplicarMedicion(llamadasObtenerLlamadosPublicos, "fallida");
      throw error;
    }
  };

  let deviceId = "";
  let tokenDispositivo = "";

  try {
    const body = await request.json();

    deviceId =
      typeof body.deviceId === "string"
        ? body.deviceId
        : "";

    tokenDispositivo =
      typeof body.token === "string"
        ? body.token
        : "";

    if (
      !/^[a-f0-9-]{36}$/i.test(deviceId) ||
      !/^[a-f0-9]{64}$/i.test(tokenDispositivo)
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: "Dispositivo no valido.",
        },
        { status: 401 }
      );
    }

    const estadoInicial =
      await solicitarVinculacionDispositivo(
        deviceId,
        tokenDispositivo,
        observarTurnero
      );

    if (!estadoInicial.vinculado) {
      return respuestaSinVinculo(estadoInicial);
    }

    const url = process.env.KV_REST_API_URL;
    const redisToken = process.env.KV_REST_API_TOKEN;

    if (!url || !redisToken) {
      metricas.erroresProcesamiento++;
      registrarResumen("error");
      console.error(
        "Turnero público: configuración Redis incompleta",
        {
          urlConfigurada: Boolean(url),
          tokenConfigurado: Boolean(redisToken),
        }
      );

      return NextResponse.json(
        { ok: false },
        { status: 503 }
      );
    }

    if (request.signal.aborted) {
      registrarResumen("cancelacion_cliente");
      return new Response(null, { status: 204 });
    }

    // Abrir la suscripción a Redis.
    const inicioSuscripcion = performance.now();
    let upstream: Response;
    const medicionSuscripcion = redisOperaciones.upstream_subscribe_open ||
      (redisOperaciones.upstream_subscribe_open = nuevoAcumuladorOperacion());
    aplicarMedicion(medicionSuscripcion, "iniciada");
    let estadoSuscripcion: "completada" | "fallida" = "fallida";
    try {
      upstream = await fetch(
      `${url.replace(/\/$/, "")}/subscribe/${encodeURIComponent(
        CANAL_EVENTOS_TURNERO
      )}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          Accept: "text/event-stream",
        },
        cache: "no-store",
        signal: request.signal,
      }
      );
      estadoSuscripcion = upstream.ok && Boolean(upstream.body) ? "completada" : "fallida";
    } finally {
      aplicarMedicion(medicionSuscripcion, estadoSuscripcion, performance.now() - inicioSuscripcion);
    }

    if (!upstream.ok || !upstream.body) {
      metricas.erroresProcesamiento++;
      console.warn(
        "Turnero público: suscripción Redis rechazada",
        {
          status: upstream.status,
        }
      );

      await upstream.body?.cancel().catch(() => {
        metricas.erroresLimpieza++;
      });
      registrarResumen("error");

      return NextResponse.json(
        { ok: false },
        { status: 503 }
      );
    }

    // Segunda validación para no perder un evento de vinculación
    // durante la apertura de la suscripción.
    const estadoActual =
      await solicitarVinculacionDispositivo(
        deviceId,
        tokenDispositivo,
        observarTurnero
      );

    if (!estadoActual.vinculado) {
      await upstream.body.cancel().catch(() => {
        metricas.erroresLimpieza++;
      });
      registrarResumen("desvinculacion");

      return respuestaSinVinculo(estadoActual);
    }

    const llamadosIniciales =
      await obtenerLlamadosInstrumentados();

    if (request.signal.aborted) {
      await upstream.body.cancel().catch(() => {
        metricas.erroresLimpieza++;
      });
      registrarResumen("cancelacion_cliente");

      return new Response(null, { status: 204 });
    }

    const reader = upstream.body.getReader();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    let cerrado = false;
    let dispositivoVinculado = true;
    let limiteStream: ReturnType<typeof setTimeout> | null =
      null;
    let lecturaEnCurso: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;

    let buffer = "";
    const lineasPendientes: string[] = [];
    const MAX_BUFFER_SSE = 64 * 1024;
    let manejarAbort: (() => void) | null = null;
    let manejarPull: (() => Promise<void>) | null = null;

    let controllerRef:
      | ReadableStreamDefaultController<Uint8Array>
      | null = null;

    let cierreEnCurso: Promise<void> | null = null;
    let intentoLiberarReader = false;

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

    inicioStream = performance.now();

    const cerrarStream = (
      motivo: string,
      errorLectura?: { error: unknown }
    ): Promise<void> => {
      if (cierreEnCurso) {
        return cierreEnCurso;
      }

      cerrado = true;

      cierreEnCurso = (async () => {
        if (limiteStream !== null) {
          clearTimeout(limiteStream);
          limiteStream = null;
        }
        if (manejarAbort) {
          request.signal.removeEventListener("abort", manejarAbort);
          manejarAbort = null;
        }
        buffer = "";
        lineasPendientes.length = 0;

        try {
          controllerRef?.close();
        } catch {
          metricas.erroresLimpieza++;
          // El cliente ya pudo cerrar la conexión.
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
                // El rechazo de read posterior al inicio del cierre suele derivarse
                // de cancel(); el error original de lectura ya se cuenta en su catch.
                if (!cerrado) registrarErrorLimpieza(error, errorLectura);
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
      })();

      return cierreEnCurso;
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller;

        const enviar = (data: unknown) => {
          if (cerrado) return;

          try {
            const inicioSerializacion = performance.now();
            let serializado: string | undefined;
            try {
              serializado = JSON.stringify(data);
            } finally {
              metricas.serializacionAcumuladaMs += performance.now() - inicioSerializacion;
            }

            const inicioCodificacion = performance.now();
            let bytes: Uint8Array;
            try {
              bytes = encoder.encode(`data: ${serializado}\n\n`);
            } finally {
              metricas.codificacionAcumuladaMs += performance.now() - inicioCodificacion;
            }

            controller.enqueue(bytes);
            metricas.bytesEncolados += bytes.byteLength;
          } catch {
            metricas.erroresProcesamiento++;
            void cerrarStream("error_envio");
          }
        };

        const procesarEvento = async (
          evento: EventoTurnero
        ) => {
          if (cerrado) return;

          // El dispositivo puede vincularse o desvincularse
          // mientras mantiene abierta la pantalla.
          if (
            evento.tipo === "dispositivo" &&
            evento.deviceId === deviceId
          ) {
            const estado =
              await solicitarVinculacionDispositivo(
                deviceId,
                tokenDispositivo,
                observarTurnero
              );

            if (cerrado) return;

            dispositivoVinculado = estado.vinculado;

            if (!estado.vinculado) {
              enviar({
                tipo: "estado",
                ...estado,
                llamados: [],
              });

              await cerrarStream(
                "dispositivo_desvinculado"
              );

              return;
            }

            const llamados =
              await obtenerLlamadosInstrumentados();

            if (cerrado) return;

            enviar({
              tipo: "estado",
              vinculado: true,
              codigo: "",
              llamados,
            });

            return;
          }

          // Actualizaciones de llamados.
          if (
            evento.tipo === "actualizacion" &&
            evento.accion === "llamar" &&
            dispositivoVinculado
          ) {
            const llamados =
              await obtenerLlamadosInstrumentados();

            if (cerrado) return;

            enviar({
              tipo: "llamados",
              llamados,
            });
          }
        };

        const procesarLinea = async (linea: string) => {
          if (!linea.startsWith("data:")) return;
          metricas.eventosRecibidos++;

          const contenido = extraerMensajeRedis(
            linea.slice(5).trimStart()
          );

          if (!contenido) return;

          let evento: EventoTurnero;

          const inicioParseo = performance.now();
          const acumuladorParseo = parseoJson.redis_event || (parseoJson.redis_event = nuevoAcumuladorOperacion());
          aplicarMedicion(acumuladorParseo, "iniciada");
          try {
            evento = JSON.parse(
              contenido
            ) as EventoTurnero;
          } catch {
            aplicarMedicion(acumuladorParseo, "fallida", performance.now() - inicioParseo);
            metricas.erroresProcesamiento++;
            // Ignorar mensajes Redis que no sean JSON válido.
            return;
          }
          aplicarMedicion(acumuladorParseo, "completada", performance.now() - inicioParseo);
          const claveEvento = claveEventoDiagnostico(evento);
          eventosPorTipoYCola[claveEvento] = (eventosPorTipoYCola[claveEvento] || 0) + 1;
          if (evento.tipo === "actualizacion" && evento.accion === "llamar") {
            metricas.eventosLlamar++;
          }

          try {
            aplicarMedicion(procesamientoEventos, "iniciada");
            await procesarEvento(evento);
            if (!resumenEmitido) aplicarMedicion(procesamientoEventos, "completada");
          } catch (error) {
            metricas.erroresProcesamiento++;
            if (!resumenEmitido) aplicarMedicion(procesamientoEventos, "fallida");
            console.warn(
              "Turnero público: error procesando evento",
              {
                tipo:
                  error instanceof Error
                    ? error.name
                    : "unknown",
              }
            );
          }
        };

        const leerLinea = async (): Promise<string | null> => {
          try {
            while (!cerrado && lineasPendientes.length === 0) {
              const lectura = reader.read();
              lecturaEnCurso = lectura;
              let resultado: ReadableStreamReadResult<Uint8Array>;
              try {
                resultado = await lectura;
              } finally {
                if (lecturaEnCurso === lectura) lecturaEnCurso = null;
              }
              const { value, done } = resultado;

              if (done) {
                if (buffer.length) {
                  lineasPendientes.push(buffer);
                  buffer = "";
                } else {
                  await cerrarStream("upstream_eof");
                  return null;
                }
                continue;
              }

              metricas.bytesLeidos += value.byteLength;

              buffer += decoder.decode(value, {
                stream: true,
              });

              // Mantener el parser funcional actual: admite LF y CRLF; CR aislado
              // no se reconoce para no alterar el tratamiento existente del stream.
              const lineas = buffer.split(/\r?\n/);
              buffer = lineas.pop() ?? "";
              lineasPendientes.push(...lineas);
              const caracteresPendientes = buffer.length + lineasPendientes.reduce((total, linea) => total + linea.length, 0);
              if (caracteresPendientes > MAX_BUFFER_SSE) {
                throw new Error("SSE pending data exceeds the permitted buffer size");
              }
            }
            return lineasPendientes.shift() ?? null;
          } catch (error) {
            if (!request.signal.aborted && !cerrado) metricas.erroresProcesamiento++;
            if (!request.signal.aborted && !cerrado) {
              console.warn(
                "Turnero público: error leyendo stream",
                {
                  tipo:
                    error instanceof Error
                      ? error.name
                      : "unknown",
                }
              );
            }

            await cerrarStream(
              request.signal.aborted ? "cliente_cancelado" : "error_lectura",
              { error }
            );
            return null;
          }
        };

        // Enviar el estado inicial al navegador.
        enviar({
          tipo: "estado",
          ...estadoActual,
          llamados: llamadosIniciales,
        });

        // Limitar la duración de cada conexión.
        limiteStream = setTimeout(() => {
          void cerrarStream("limite_de_duracion");
        }, DURACION_STREAM_MS);
        manejarPull = async () => {
          while (!cerrado && (controllerRef?.desiredSize ?? 0) > 0) {
            const bytesAntes = metricas.bytesEncolados;
            const linea = await leerLinea();
            if (linea === null || cerrado) return;
            await procesarLinea(linea);
            if (metricas.bytesEncolados > bytesAntes) return;
          }
        };
      },

      async pull() {
        await manejarPull?.();
      },

      async cancel() {
        await cerrarStream("cliente_cancelado");
      },
    });

    // Si Next.js detecta la cancelación de la petición,
    // cerrar también la suscripción de Redis.
    manejarAbort = () => {
      void cerrarStream("cliente_cancelado");
    };

    request.signal.addEventListener(
      "abort",
      manejarAbort,
      { once: true }
    );

    if (request.signal.aborted) {
      void cerrarStream("cliente_cancelado");
    }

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
  } catch (error) {
    const cancelado = request.signal.aborted;
    if (!cancelado) metricas.erroresProcesamiento++;
    registrarResumen(cancelado ? "cancelacion_cliente" : "error");
    console.warn(
      "Turnero público: no fue posible iniciar el stream",
      {
        tipo:
          error instanceof Error
            ? error.name
            : "unknown",
      }
    );

    return NextResponse.json(
      {
        ok: false,
        error: "No fue posible conectar con el turnero.",
      },
      { status: 503 }
    );
  }
}
