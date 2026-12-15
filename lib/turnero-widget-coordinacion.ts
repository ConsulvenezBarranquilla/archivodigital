import type {
  AlcanceTurnero,
  CoordinadorPestanasTurnero,
  EventoCoordinacionTurnero,
  MensajeTurnero,
} from "./turnero-coordinacion.ts";

export type ModoStreamWidgetTurnero = "leader" | "fallback";

export type ContextoSesionTurnero = {
  usuario: string;
  nombre?: string;
  rol: string;
  caja?: string;
};

export type ResultadoRevalidacionSesionTurnero =
  | { estado: "compatible"; sesion: ContextoSesionTurnero }
  | { estado: "no_autenticada" | "contexto_cambiado" | "error" | "cancelada" };

function normalizarSesionTurnero(value: unknown): ContextoSesionTurnero | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.ok !== true || data.autenticado !== true) return null;
  if (typeof data.usuario !== "string" || !data.usuario.trim()) return null;
  if (typeof data.rol !== "string" || !data.rol.trim()) return null;
  return {
    usuario: data.usuario.trim(),
    nombre: typeof data.nombre === "string" ? data.nombre : undefined,
    rol: data.rol.trim().toLowerCase(),
    caja: typeof data.caja === "string" && data.caja.trim() ? data.caja.trim() : undefined,
  };
}

export function sesionesCompatiblesTurnero(
  previous: ContextoSesionTurnero,
  current: ContextoSesionTurnero,
): boolean {
  return previous.usuario.trim().toUpperCase() === current.usuario.trim().toUpperCase() &&
    previous.rol.trim().toLowerCase() === current.rol.trim().toLowerCase();
}

export function actualizarContextoSesionTurneroValidada<T extends ContextoSesionTurnero>(
  previous: T,
  current: ContextoSesionTurnero,
): T {
  if (!sesionesCompatiblesTurnero(previous, current)) return previous;
  return {
    ...previous,
    nombre: current.nombre ?? previous.nombre,
    caja: current.caja,
  } as T;
}

/** Revalidates server auth and its user/role/cash-desk context without browser storage. */
export async function revalidarSesionTurnero(
  previous: ContextoSesionTurnero,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<ResultadoRevalidacionSesionTurnero> {
  try {
    const response = await fetcher("/api/session", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal,
    });
    if (signal.aborted) return { estado: "cancelada" };
    if (response.status === 401 || response.status === 403) return { estado: "no_autenticada" };
    if (!response.ok) return { estado: "error" };

    const current = normalizarSesionTurnero(await response.json());
    if (signal.aborted) return { estado: "cancelada" };
    if (!current) return { estado: "no_autenticada" };
    if (!sesionesCompatiblesTurnero(previous, current)) return { estado: "contexto_cambiado" };
    return { estado: "compatible", sesion: current };
  } catch {
    return { estado: signal.aborted ? "cancelada" : "error" };
  }
}

export function notificarSesionTurneroTrasLogin(
  requiereSeleccionCaja: boolean,
  seleccionCajaExitosa: boolean,
  notificar: () => void,
): boolean {
  if (requiereSeleccionCaja && !seleccionCajaExitosa) return false;
  notificar();
  return true;
}

export class GuardiaRevalidacionSesionTurnero {
  private revision = 0;
  private controller: AbortController | null = null;

  iniciar(): { revision: number; signal: AbortSignal } {
    this.invalidar();
    const controller = new AbortController();
    this.controller = controller;
    return { revision: this.revision, signal: controller.signal };
  }

  vigente(revision: number): boolean {
    return revision === this.revision && !this.controller?.signal.aborted;
  }

  invalidar(): void {
    this.revision++;
    this.controller?.abort();
    this.controller = null;
  }
}

type OpcionesControladorWidgetTurnero = {
  onStreamStart: (mode: ModoStreamWidgetTurnero) => void;
  onStreamStop: () => void;
  onSnapshot: () => void;
  onSessionPause: (message: Extract<MensajeTurnero, { type: "SESSION_CHANGED" | "SESSION_ENDED" }>) => void;
  createCoordinator: (
    scope: AlcanceTurnero,
    onEvent: (event: EventoCoordinacionTurnero) => void,
  ) => CoordinadorPestanasTurnero;
};

/** Couples widget stream ownership to the tab coordinator without moving turn data between tabs. */
export class ControladorWidgetTurnero {
  private readonly scope: AlcanceTurnero;
  private readonly options: OpcionesControladorWidgetTurnero;
  private coordinator: CoordinadorPestanasTurnero | null = null;
  private streamMode: ModoStreamWidgetTurnero | null = null;
  private status: string | null = null;
  private started = false;
  private stopping = false;

  constructor(scope: AlcanceTurnero, options: OpcionesControladorWidgetTurnero) {
    this.scope = scope;
    this.options = options;
  }

  iniciar(): void {
    if (this.started) return;
    this.started = true;
    this.stopping = false;
    this.coordinator = this.options.createCoordinator(
      this.scope,
      (event) => this.receive(event),
    );
    this.coordinator.iniciar();
  }

  async detener(): Promise<void> {
    if (!this.started) return;
    this.stopping = true;
    this.started = false;
    this.stopStream();
    const coordinator = this.coordinator;
    this.coordinator = null;
    await coordinator?.detener();
    this.status = "stopped";
  }

  publicarInvalidacion(): boolean {
    return this.coordinator?.publicarInvalidacion() ?? false;
  }

  /** Publish a generic resync signal only after this leader's authorized snapshot succeeds. */
  async confirmarSnapshotYNotificarSeguidoras(
    confirmarSnapshot: () => Promise<boolean>,
  ): Promise<boolean> {
    if (!this.started || this.stopping || this.status !== "leader" || this.streamMode !== "leader") return false;
    if (!(await confirmarSnapshot())) return false;
    if (!this.started || this.stopping || this.status !== "leader" || this.streamMode !== "leader") return false;
    return this.publicarInvalidacion();
  }

  notificarCierreSesion(): void {
    this.coordinator?.notificarCierreSesion();
  }

  reanudarTrasValidarSesion(): void {
    this.coordinator?.reanudarTrasValidarSesion();
  }

  private receive(event: EventoCoordinacionTurnero): void {
    if (!this.started || this.stopping) return;

    if (event.type === "status") {
      if (event.status === this.status) return;
      this.status = event.status;
      if (event.status === "leader") {
        this.setStreamMode("leader");
      } else if (event.status === "follower") {
        this.stopStream();
      } else if (event.status === "unavailable") {
        this.setStreamMode("fallback");
        this.options.onSnapshot();
      } else {
        this.stopStream();
      }
      return;
    }

    if (event.type === "snapshot-required") {
      this.options.onSnapshot();
      return;
    }

    const message = event.message;
    if (message.type === "EVENT_INVALIDATE") {
      this.options.onSnapshot();
    } else if (message.type === "SNAPSHOT_REQUIRED" && this.status === "leader") {
      this.options.onSnapshot();
    } else if (message.type === "SESSION_CHANGED" || message.type === "SESSION_ENDED") {
      this.stopStream();
      this.options.onSessionPause(message);
    }
  }

  private setStreamMode(mode: ModoStreamWidgetTurnero): void {
    if (this.streamMode === mode) return;
    this.stopStream();
    this.streamMode = mode;
    this.options.onStreamStart(mode);
  }

  private stopStream(): void {
    if (this.streamMode === null) return;
    this.streamMode = null;
    this.options.onStreamStop();
  }
}
