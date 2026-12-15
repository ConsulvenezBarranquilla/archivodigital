export type ColaTurnero = "visitas" | "analistas";
export type ColaWidgetTurnero = ColaTurnero | undefined;

export type EventoActualizacionTurnero = {
  tipo: "actualizacion";
  cola: ColaTurnero;
  accion?: string;
};

export function eventoCreacionTurnero(cola: ColaTurnero): EventoActualizacionTurnero {
  return { tipo: "actualizacion", cola };
}

export function eventoCambioEstadoTurnero(
  accion: string,
  cola: ColaTurnero,
): EventoActualizacionTurnero {
  return { tipo: "actualizacion", accion, cola };
}

export function eventoDispositivoTurnero(deviceId: string) {
  return { tipo: "dispositivo", deviceId } as const;
}

/** Malformed and legacy events conservatively trigger a refresh. */
export function debeActualizarPorEventoTurnero(
  raw: unknown,
  colaWidget: ColaWidgetTurnero,
): boolean {
  let evento: unknown = raw;
  if (typeof raw === "string") {
    try {
      evento = JSON.parse(raw);
    } catch {
      return true;
    }
  }

  if (!evento || typeof evento !== "object" || Array.isArray(evento)) return true;

  const candidato = evento as Record<string, unknown>;
  if (candidato.tipo === "dispositivo") return true;
  if (candidato.tipo !== "actualizacion") return true;
  if (candidato.cola !== "visitas" && candidato.cola !== "analistas") return true;
  const accionesConocidas = new Set(["llamar", "iniciar_atencion", "finalizar_atencion", "atendido", "reinicio_diario"]);
  if (candidato.accion !== undefined && (typeof candidato.accion !== "string" || !accionesConocidas.has(candidato.accion))) return true;

  return colaWidget === undefined || candidato.cola === colaWidget;
}

/** Interprets a BroadcastChannel message; legacy/unknown messages refresh safely. */
export function debeActualizarPorMensajeTurnero(
  raw: unknown,
  colaWidget: ColaWidgetTurnero,
): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return true;
  const mensaje = raw as Record<string, unknown>;
  if (mensaje.tipo !== "cola-actualizada") return true;
  if (mensaje.cola === undefined) return true;
  if (mensaje.cola !== "visitas" && mensaje.cola !== "analistas") return true;
  return colaWidget === undefined || mensaje.cola === colaWidget;
}

export function clasificarRespuestaSSE(status: number, bodyValido: boolean): "autorizacion" | "reintentar" | "conectado" {
  if (status === 401 || status === 403) return "autorizacion";
  if (status >= 200 && status < 300 && bodyValido) return "conectado";
  return "reintentar";
}

export function esRespuestaNoAutorizada(status: number): boolean {
  return status === 401 || status === 403;
}

export type AccionesInvalidacionTurnero = {
  marcarNoAutorizado: () => void;
  invalidarCiclo: () => void;
  abortarSSE: () => void;
  abortarGET: () => void;
  limpiarTemporizadores: () => void;
  detenerRecargas: () => void;
};

export function limpiarRecursosTurnero(
  recursos: Pick<AccionesInvalidacionTurnero, "abortarSSE" | "abortarGET" | "limpiarTemporizadores" | "detenerRecargas">,
): void {
  recursos.abortarSSE();
  recursos.abortarGET();
  recursos.limpiarTemporizadores();
  recursos.detenerRecargas();
}

/** Runs authorization cleanup once, even if GET and SSE both reject together. */
export function crearInvalidacionAutorizacionTurnero(
  acciones: AccionesInvalidacionTurnero,
): () => boolean {
  let invalidada = false;
  return () => {
    if (invalidada) return false;
    invalidada = true;
    acciones.marcarNoAutorizado();
    acciones.invalidarCiclo();
    limpiarRecursosTurnero(acciones);
    return true;
  };
}

export type ProgramarTemporizador = (callback: () => void, delay: number) => unknown;
export type CancelarTemporizador = (handle: unknown) => void;

/** Debounces refreshes, deduplicates in-flight requests, and preserves one trailing refresh. */
export class CoordinadorRecargasTurnero {
  private timer: unknown = null;
  private enCurso = false;
  private pendiente = false;
  private detenido = false;
  private readonly cargar: () => Promise<boolean | void>;
  private readonly programar: ProgramarTemporizador;
  private readonly cancelar: CancelarTemporizador;
  private readonly demoraMs: number;
  private cargaEnCurso: Promise<boolean> | null = null;

  constructor(
    cargar: () => Promise<boolean | void>,
    programar: ProgramarTemporizador,
    cancelar: CancelarTemporizador,
    demoraMs = 100,
  ) {
    this.cargar = cargar;
    this.programar = programar;
    this.cancelar = cancelar;
    this.demoraMs = demoraMs;
  }

  solicitar(demoraMs = this.demoraMs) {
    if (this.detenido) return;
    if (this.enCurso) {
      this.pendiente = true;
      return;
    }
    if (this.timer !== null) return;
    this.timer = this.programar(() => {
      this.timer = null;
      void this.ejecutar();
    }, demoraMs);
  }

  async ejecutarAhora(): Promise<boolean> {
    if (this.detenido) return false;
    if (this.timer !== null) {
      this.cancelar(this.timer);
      this.timer = null;
    }
    if (this.enCurso) return this.cargaEnCurso ?? false;
    return this.ejecutar();
  }

  detener() {
    this.detenido = true;
    if (this.timer !== null) this.cancelar(this.timer);
    this.timer = null;
    this.pendiente = false;
  }

  private async ejecutar(): Promise<boolean> {
    if (this.detenido) return false;
    if (this.enCurso) {
      this.pendiente = true;
      return this.cargaEnCurso ?? false;
    }
    this.enCurso = true;
    const carga = (async () => {
      try {
        return (await this.cargar()) !== false;
      } catch {
        return false;
      }
    })();
    this.cargaEnCurso = carga;
    try {
      return await carga;
    } finally {
      this.enCurso = false;
      this.cargaEnCurso = null;
      if (!this.detenido && this.pendiente) {
        this.pendiente = false;
        this.solicitar();
      }
    }
  }
}
