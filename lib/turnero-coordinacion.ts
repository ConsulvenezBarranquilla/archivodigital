export type AlcanceTurnero = "visitas" | "analistas";

export type EstadoCoordinacionTurnero =
  | "leader"
  | "follower"
  | "unavailable"
  | "paused"
  | "stopped";

export type MotivoSnapshotTurnero =
  | "startup"
  | "leader_changed"
  | "sequence_gap"
  | "resume"
  | "reconnect"
  | "manual";

export type AccionInvalidacionTurnero =
  | "crear"
  | "llamar"
  | "iniciar_atencion"
  | "finalizar_atencion"
  | "atendido"
  | "reinicio_diario";

type Epoch = string;

type MensajeBase = {
  scope: AlcanceTurnero;
  epoch: Epoch | null;
};

export type MensajeTurnero =
  | (MensajeBase & { type: "LEADER_HELLO"; epoch: Epoch; sequence: 0 })
  | (MensajeBase & { type: "HEARTBEAT"; epoch: Epoch; sequence: number })
  | (MensajeBase & { type: "LEADER_CHALLENGE"; epoch: Epoch; challengeId: string })
  | (MensajeBase & { type: "LEADER_PROOF"; epoch: Epoch; challengeId: string; sequence: number })
  | (MensajeBase & {
      type: "EVENT_INVALIDATE";
      epoch: Epoch;
      sequence: number;
      queue: AlcanceTurnero;
      action?: AccionInvalidacionTurnero;
    })
  | (MensajeBase & {
      type: "SNAPSHOT_REQUIRED";
      reason: MotivoSnapshotTurnero;
    })
  | (MensajeBase & {
      type: "LEADER_RELEASING";
      epoch: Epoch;
      sequence: number;
    })
  | (MensajeBase & { type: "SESSION_CHANGED" })
  | (MensajeBase & { type: "SESSION_ENDED" });

export type EventoCoordinacionTurnero =
  | { type: "status"; status: EstadoCoordinacionTurnero }
  | { type: "message"; message: MensajeTurnero }
  | { type: "snapshot-required"; reason: MotivoSnapshotTurnero };

export interface CanalTurnero {
  postMessage(message: MensajeTurnero): void;
  close(): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

export interface LockManagerTurnero {
  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: unknown | null) => T | Promise<T>,
  ): Promise<T>;
}

export interface EntornoCoordinacionTurnero {
  locks?: LockManagerTurnero;
  createChannel?: (name: string) => CanalTurnero;
  visible: () => boolean;
  addLifecycleListener: (type: string, listener: () => void) => void;
  removeLifecycleListener: (type: string, listener: () => void) => void;
  setTimeout: (callback: () => void, delayMs: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  setInterval: (callback: () => void, delayMs: number) => unknown;
  clearInterval: (handle: unknown) => void;
  createEpoch: () => string;
}

export type OpcionesCoordinadorTurnero = {
  onEvent?: (event: EventoCoordinacionTurnero) => void;
  heartbeatMs?: number;
  retryMs?: number;
  environment?: EntornoCoordinacionTurnero | null;
};

const PREFIJO = "consulnet-turnero:private:v1";
const CANAL_SESION = `${PREFIJO}:session`;
const HEARTBEAT_MS = 5_000;
const RETRY_MS = 1_000;

const ACCIONES_VALIDAS = new Set<AccionInvalidacionTurnero>([
  "crear",
  "llamar",
  "iniciar_atencion",
  "finalizar_atencion",
  "atendido",
  "reinicio_diario",
]);

const MOTIVOS_SNAPSHOT_VALIDOS = new Set<MotivoSnapshotTurnero>([
  "startup",
  "leader_changed",
  "sequence_gap",
  "resume",
  "reconnect",
  "manual",
]);

function nombreControlado(scope: AlcanceTurnero, clase: "lock" | "channel") {
  return `${PREFIJO}:${clase}:${scope}`;
}

function objetoPlano(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tieneClavesExactas(value: Record<string, unknown>, required: string[], optional: string[] = []) {
  const keys = Object.keys(value);
  return required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key));
}

/** Valida estrictamente el protocolo y rechaza cualquier campo de datos ajeno. */
export function validarMensajeTurnero(
  raw: unknown,
  scopeEsperado?: AlcanceTurnero,
): raw is MensajeTurnero {
  if (!objetoPlano(raw)) return false;
  if (raw.scope !== "visitas" && raw.scope !== "analistas") return false;
  if (scopeEsperado && raw.scope !== scopeEsperado) return false;

  switch (raw.type) {
    case "LEADER_HELLO":
      return tieneClavesExactas(raw, ["type", "scope", "epoch", "sequence"]) &&
        typeof raw.epoch === "string" && raw.epoch.length > 0 && raw.epoch.length <= 100 &&
        raw.sequence === 0;
    case "HEARTBEAT":
    case "LEADER_RELEASING":
      return tieneClavesExactas(raw, ["type", "scope", "epoch", "sequence"]) &&
        typeof raw.epoch === "string" && raw.epoch.length > 0 && raw.epoch.length <= 100 &&
        Number.isSafeInteger(raw.sequence) && Number(raw.sequence) >= 0;
    case "LEADER_CHALLENGE":
      return tieneClavesExactas(raw, ["type", "scope", "epoch", "challengeId"]) &&
        typeof raw.epoch === "string" && raw.epoch.length > 0 && raw.epoch.length <= 100 &&
        typeof raw.challengeId === "string" && raw.challengeId.length > 0 && raw.challengeId.length <= 100;
    case "LEADER_PROOF":
      return tieneClavesExactas(raw, ["type", "scope", "epoch", "challengeId", "sequence"]) &&
        typeof raw.epoch === "string" && raw.epoch.length > 0 && raw.epoch.length <= 100 &&
        typeof raw.challengeId === "string" && raw.challengeId.length > 0 && raw.challengeId.length <= 100 &&
        Number.isSafeInteger(raw.sequence) && Number(raw.sequence) >= 0;
    case "EVENT_INVALIDATE":
      return tieneClavesExactas(raw, ["type", "scope", "epoch", "sequence", "queue"], ["action"]) &&
        typeof raw.epoch === "string" && raw.epoch.length > 0 && raw.epoch.length <= 100 &&
        Number.isSafeInteger(raw.sequence) && Number(raw.sequence) > 0 &&
        raw.queue === raw.scope &&
        (raw.action === undefined || (typeof raw.action === "string" && ACCIONES_VALIDAS.has(raw.action as AccionInvalidacionTurnero)));
    case "SNAPSHOT_REQUIRED":
      return tieneClavesExactas(raw, ["type", "scope", "epoch", "reason"]) &&
        (raw.epoch === null || (typeof raw.epoch === "string" && raw.epoch.length > 0 && raw.epoch.length <= 100)) &&
        typeof raw.reason === "string" && MOTIVOS_SNAPSHOT_VALIDOS.has(raw.reason as MotivoSnapshotTurnero);
    case "SESSION_CHANGED":
    case "SESSION_ENDED":
      return tieneClavesExactas(raw, ["type", "scope", "epoch"]) && raw.epoch === null;
    default:
      return false;
  }
}

function crearEntornoNavegador(): EntornoCoordinacionTurnero | null {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof navigator === "undefined") {
    return null;
  }

  const locks = navigator.locks;
  const createChannel = typeof BroadcastChannel === "function"
    ? (name: string) => new BroadcastChannel(name)
    : undefined;
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) return null;

  return {
    locks,
    createChannel,
    visible: () => document.visibilityState === "visible",
    addLifecycleListener: (type, listener) => {
      if (type === "pagehide" || type === "pageshow") window.addEventListener(type, listener);
      else document.addEventListener(type, listener);
    },
    removeLifecycleListener: (type, listener) => {
      if (type === "pagehide" || type === "pageshow") window.removeEventListener(type, listener);
      else document.removeEventListener(type, listener);
    },
    setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    setInterval: (callback, delayMs) => window.setInterval(callback, delayMs),
    clearInterval: (handle) => window.clearInterval(handle as number),
    createEpoch: () => {
      const bytes = new Uint8Array(16);
      cryptoApi.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    },
  };
}

/**
 * Coordinates one private Turnero event stream per browser and queue scope.
 * It never transports turn records; consumers must continue using authorized
 * Next.js GET/POST routes for snapshots and mutations.
 */
export class CoordinadorPestanasTurnero {
  readonly scope: AlcanceTurnero;
  private readonly environment: EntornoCoordinacionTurnero | null;
  private readonly onEvent: (event: EventoCoordinacionTurnero) => void;
  private readonly heartbeatMs: number;
  private readonly retryMs: number;
  private channel: CanalTurnero | null = null;
  private sessionChannel: CanalTurnero | null = null;
  private status: EstadoCoordinacionTurnero = "stopped";
  private started = false;
  private visible = false;
  private pausedForSession = false;
  private releaseCurrentLock: (() => void) | null = null;
  private lockRequest: Promise<void> | null = null;
  private retryTimer: unknown = null;
  private heartbeatTimer: unknown = null;
  private currentEpoch: string | null = null;
  private sequence = 0;
  private lastSequence = -1;
  private snapshotIfAlreadyFollower = false;
  private readonly retiredEpochs = new Set<string>();
  private readonly pendingChallenges = new Map<string, { epoch: string; timer: unknown }>();

  private readonly onChannelMessage = (event: { data: unknown }) => this.receive(event.data);
  private readonly onSessionMessage = (event: { data: unknown }) => this.receiveSession(event.data);
  private readonly onVisibility = () => this.setVisibleState(this.environment?.visible() ?? false, "resume");
  private readonly onPageHide = () => this.setVisibleState(false, "pagehide");
  private readonly onPageShow = () => this.setVisibleState(this.environment?.visible() ?? false, "resume");
  private readonly onFreeze = () => this.setVisibleState(false, "freeze");
  private readonly onResume = () => this.setVisibleState(this.environment?.visible() ?? false, "resume");

  constructor(scope: AlcanceTurnero, options: OpcionesCoordinadorTurnero = {}) {
    this.scope = scope;
    this.environment = options.environment === undefined ? crearEntornoNavegador() : options.environment;
    this.onEvent = options.onEvent ?? (() => undefined);
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
    this.retryMs = options.retryMs ?? RETRY_MS;
  }

  get estado(): EstadoCoordinacionTurnero {
    return this.status;
  }

  get epoca(): string | null {
    return this.currentEpoch;
  }

  iniciar(): void {
    if (this.started) return;
    this.started = true;

    const environment = this.environment;
    if (!environment?.locks || !environment.createChannel) {
      this.setStatus("unavailable");
      return;
    }

    try {
      this.channel = environment.createChannel(nombreControlado(this.scope, "channel"));
      this.channel.addEventListener("message", this.onChannelMessage);
      this.sessionChannel = environment.createChannel(CANAL_SESION);
      this.sessionChannel.addEventListener("message", this.onSessionMessage);
    } catch {
      this.channel?.close();
      this.sessionChannel?.close();
      this.channel = null;
      this.sessionChannel = null;
      this.setStatus("unavailable");
      return;
    }

    environment.addLifecycleListener("visibilitychange", this.onVisibility);
    environment.addLifecycleListener("pagehide", this.onPageHide);
    environment.addLifecycleListener("pageshow", this.onPageShow);
    environment.addLifecycleListener("freeze", this.onFreeze);
    environment.addLifecycleListener("resume", this.onResume);

    this.visible = environment.visible();
    if (this.visible) this.tryAcquire();
    else this.setStatus("follower");
  }

  /** Requests the current leader to reconcile its authorized snapshot. */
  solicitarSnapshot(reason: MotivoSnapshotTurnero = "manual"): void {
    if (!this.started || this.pausedForSession || !this.channel || this.status === "unavailable") return;
    const message: MensajeTurnero = {
      type: "SNAPSHOT_REQUIRED",
      scope: this.scope,
      epoch: this.currentEpoch,
      reason,
    };
    this.post(message);
    this.emit({ type: "snapshot-required", reason });
  }

  /** Leaders broadcast invalidations only; turn data stays on authorized API routes. */
  publicarInvalidacion(action?: AccionInvalidacionTurnero): boolean {
    if (this.status !== "leader" || !this.currentEpoch) return false;
    this.sequence++;
    return this.post({
      type: "EVENT_INVALIDATE",
      scope: this.scope,
      epoch: this.currentEpoch,
      sequence: this.sequence,
      queue: this.scope,
      ...(action ? { action } : {}),
    });
  }

  notificarCambioSesion(): void {
    this.pauseForSession({ type: "SESSION_CHANGED", scope: this.scope, epoch: null });
  }

  notificarCierreSesion(): void {
    this.pauseForSession({ type: "SESSION_ENDED", scope: this.scope, epoch: null });
  }

  /** Call after the consumer has revalidated the new session with Next.js. */
  reanudarTrasValidarSesion(): void {
    if (!this.started || !this.pausedForSession) return;
    this.pausedForSession = false;
    this.snapshotIfAlreadyFollower = true;
    if (this.visible) this.tryAcquire();
    else this.setStatus("follower");
  }

  async detener(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    this.pausedForSession = false;
    this.snapshotIfAlreadyFollower = false;
    this.clearRetry();
    this.removeLifecycleListeners();
    this.releaseLeader("closed");
    this.clearPendingChallenges();

    const pending = this.lockRequest;
    if (pending) await pending.catch(() => undefined);

    this.channel?.removeEventListener("message", this.onChannelMessage);
    this.channel?.close();
    this.sessionChannel?.removeEventListener("message", this.onSessionMessage);
    this.sessionChannel?.close();
    this.channel = null;
    this.sessionChannel = null;
    this.currentEpoch = null;
    this.lastSequence = -1;
    this.setStatus("stopped");
  }

  private setVisibleState(visible: boolean, reason: string): void {
    if (!this.started || visible === this.visible) return;
    this.visible = visible;
    if (!visible) {
      this.clearRetry();
      this.releaseLeader(reason);
      this.setStatus(this.pausedForSession ? "paused" : "follower");
      return;
    }

    if (this.pausedForSession) {
      this.setStatus("paused");
      return;
    }
    this.snapshotIfAlreadyFollower = true;
    this.tryAcquire();
  }

  private tryAcquire(): void {
    if (!this.started || !this.visible || this.pausedForSession || this.status === "unavailable" || this.lockRequest) return;
    const environment = this.environment;
    if (!environment?.locks || !this.channel) {
      this.snapshotIfAlreadyFollower = false;
      this.setStatus("unavailable");
      return;
    }

    let request: Promise<void>;
    try {
      request = environment.locks.request(
        nombreControlado(this.scope, "lock"),
        { mode: "exclusive", ifAvailable: true },
        async (lock) => {
          if (!lock) {
            if (this.started && this.visible && !this.pausedForSession) {
              if (this.status === "follower" && this.snapshotIfAlreadyFollower) {
                this.requestSnapshotLocal("resume");
              } else {
                this.setStatus("follower");
              }
              this.snapshotIfAlreadyFollower = false;
              this.scheduleRetry();
            }
            return;
          }
          if (!this.started || !this.visible || this.pausedForSession) return;
          this.snapshotIfAlreadyFollower = false;
          await this.becomeLeader(environment);
        },
      );
    } catch {
      this.snapshotIfAlreadyFollower = false;
      this.setStatus("unavailable");
      return;
    }

    this.lockRequest = Promise.resolve(request).then(() => undefined).catch(() => {
      if (this.started) {
        this.snapshotIfAlreadyFollower = false;
        this.setStatus("unavailable");
      }
    }).finally(() => {
      this.lockRequest = null;
      if (this.started && this.visible && !this.pausedForSession && this.status !== "leader" && this.status !== "unavailable") {
        this.scheduleRetry();
      }
    });
  }

  private async becomeLeader(environment: EntornoCoordinacionTurnero): Promise<void> {
    let release!: () => void;
    const lifetime = new Promise<void>((resolve) => { release = resolve; });
    this.releaseCurrentLock = release;
    this.currentEpoch = environment.createEpoch();
    this.sequence = 0;
    this.lastSequence = 0;
    this.setStatus("leader");
    this.post({ type: "LEADER_HELLO", scope: this.scope, epoch: this.currentEpoch, sequence: 0 });
    this.heartbeatTimer = environment.setInterval(() => this.sendHeartbeat(), this.heartbeatMs);

    try {
      await lifetime;
    } finally {
      if (this.heartbeatTimer !== null) environment.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
      this.releaseCurrentLock = null;
      this.currentEpoch = null;
      this.lastSequence = -1;
    }
  }

  private sendHeartbeat(): void {
    if (this.status !== "leader" || !this.currentEpoch) return;
    this.sequence++;
    this.post({
      type: "HEARTBEAT",
      scope: this.scope,
      epoch: this.currentEpoch,
      sequence: this.sequence,
    });
  }

  private releaseLeader(reason: string): void {
    if (this.status !== "leader" || !this.currentEpoch) return;
    this.sequence++;
    this.post({
      type: "LEADER_RELEASING",
      scope: this.scope,
      epoch: this.currentEpoch,
      sequence: this.sequence,
    });
    const release = this.releaseCurrentLock;
    this.releaseCurrentLock = null;
    if (this.heartbeatTimer !== null && this.environment) {
      this.environment.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    release?.();
    this.currentEpoch = null;
    this.lastSequence = -1;
    void reason;
  }

  private receive(raw: unknown): void {
    if (!validarMensajeTurnero(raw, this.scope)) return;
    const message = raw as MensajeTurnero;

    if (message.type === "SESSION_CHANGED" || message.type === "SESSION_ENDED") {
      this.pauseForSession(message, false);
      return;
    }

    // A coordinator paused for auth cannot change epochs or emit work from
    // ordinary messages. Only reanudarTrasValidarSesion clears this gate.
    if (this.pausedForSession) return;

    if (message.type === "LEADER_CHALLENGE") {
      if (this.status === "leader" && this.currentEpoch === message.epoch && this.releaseCurrentLock) {
        this.post({
          type: "LEADER_PROOF",
          scope: this.scope,
          epoch: message.epoch,
          challengeId: message.challengeId,
          sequence: this.sequence,
        });
      }
      return;
    }

    if (message.type === "LEADER_PROOF") {
      this.confirmLeaderEpoch(message);
      return;
    }

    if (message.type === "SNAPSHOT_REQUIRED") {
      if (this.status === "leader" && message.epoch === this.currentEpoch) {
        this.emit({ type: "message", message });
      }
      return;
    }

    if (message.type === "LEADER_HELLO") {
      this.challengeLeaderEpoch(message.epoch);
      return;
    }

    if (message.epoch !== this.currentEpoch || this.currentEpoch === null) {
      if (message.type !== "LEADER_RELEASING") this.challengeLeaderEpoch(message.epoch);
      else if (this.currentEpoch === null && this.visible) this.scheduleRetry();
      return;
    }

    if (message.sequence <= this.lastSequence) return;
    const hasGap = message.sequence !== this.lastSequence + 1;
    this.lastSequence = message.sequence;

    if (message.type === "LEADER_RELEASING") {
      this.retireEpoch(message.epoch);
      this.currentEpoch = null;
      this.lastSequence = -1;
      this.emit({ type: "message", message });
      if (this.visible && !this.pausedForSession) this.scheduleRetry();
      return;
    }

    if (hasGap) this.emit({ type: "snapshot-required", reason: "sequence_gap" });
    else this.emit({ type: "message", message });
  }

  private receiveSession(raw: unknown): void {
    if (!validarMensajeTurnero(raw)) return;
    const message = raw as MensajeTurnero;
    if (message.type !== "SESSION_CHANGED" && message.type !== "SESSION_ENDED") return;
    this.pauseForSession(message, false);
  }

  private challengeLeaderEpoch(epoch: string): void {
    if (
      this.pausedForSession ||
      this.status === "leader" ||
      epoch === this.currentEpoch ||
      this.retiredEpochs.has(epoch) ||
      !this.channel ||
      !this.environment
    ) return;

    if ([...this.pendingChallenges.values()].some((pending) => pending.epoch === epoch)) return;
    if (this.pendingChallenges.size >= 8) this.clearPendingChallenges();

    let challengeId: string;
    try {
      challengeId = this.environment.createEpoch();
    } catch {
      return;
    }
    const timer = this.environment.setTimeout(() => {
      this.pendingChallenges.delete(challengeId);
    }, this.retryMs * 3);
    this.pendingChallenges.set(challengeId, { epoch, timer });
    this.post({
      type: "LEADER_CHALLENGE",
      scope: this.scope,
      epoch,
      challengeId,
    });
  }

  private confirmLeaderEpoch(message: Extract<MensajeTurnero, { type: "LEADER_PROOF" }>): void {
    const pending = this.pendingChallenges.get(message.challengeId);
    if (!pending || pending.epoch !== message.epoch || this.status === "leader" || this.pausedForSession) return;

    this.clearPendingChallenges();
    if (this.currentEpoch && this.currentEpoch !== message.epoch) this.retireEpoch(this.currentEpoch);
    this.currentEpoch = message.epoch;
    this.lastSequence = message.sequence;
    this.setStatus("follower");
    this.emit({ type: "message", message });
  }

  private retireEpoch(epoch: string): void {
    this.retiredEpochs.add(epoch);
    if (this.retiredEpochs.size > 32) {
      const oldest = this.retiredEpochs.values().next().value;
      if (oldest !== undefined) this.retiredEpochs.delete(oldest);
    }
    for (const [challengeId, pending] of this.pendingChallenges) {
      if (pending.epoch === epoch) {
        this.environment?.clearTimeout(pending.timer);
        this.pendingChallenges.delete(challengeId);
      }
    }
  }

  private clearPendingChallenges(): void {
    for (const pending of this.pendingChallenges.values()) {
      this.environment?.clearTimeout(pending.timer);
    }
    this.pendingChallenges.clear();
  }

  private pauseForSession(
    message: Extract<MensajeTurnero, { type: "SESSION_CHANGED" | "SESSION_ENDED" }>,
    announce = true,
  ): void {
    if (announce && this.sessionChannel && this.status !== "unavailable") {
      try {
        this.sessionChannel.postMessage(message);
      } catch {
        this.failCommunication();
      }
    }
    this.pausedForSession = true;
    this.clearRetry();
    this.clearPendingChallenges();
    this.releaseLeader(message.type === "SESSION_ENDED" ? "session_ended" : "session_changed");
    this.setStatus("paused");
    this.emit({ type: "message", message });
  }

  private requestSnapshotLocal(reason: MotivoSnapshotTurnero): void {
    this.emit({ type: "snapshot-required", reason });
  }

  private scheduleRetry(): void {
    if (!this.environment || this.retryTimer !== null || !this.started || !this.visible || this.pausedForSession) return;
    this.retryTimer = this.environment.setTimeout(() => {
      this.retryTimer = null;
      this.tryAcquire();
    }, this.retryMs);
  }

  private clearRetry(): void {
    if (this.retryTimer === null || !this.environment) return;
    this.environment.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private removeLifecycleListeners(): void {
    const environment = this.environment;
    if (!environment) return;
    environment.removeLifecycleListener("visibilitychange", this.onVisibility);
    environment.removeLifecycleListener("pagehide", this.onPageHide);
    environment.removeLifecycleListener("pageshow", this.onPageShow);
    environment.removeLifecycleListener("freeze", this.onFreeze);
    environment.removeLifecycleListener("resume", this.onResume);
  }

  private post(message: MensajeTurnero): boolean {
    if (!this.channel || !validarMensajeTurnero(message, this.scope)) return false;
    try {
      this.channel.postMessage(message);
      return true;
    } catch {
      this.failCommunication();
      return false;
    }
  }

  private failCommunication(): void {
    this.clearRetry();
    if (this.heartbeatTimer !== null && this.environment) {
      this.environment.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    const release = this.releaseCurrentLock;
    this.releaseCurrentLock = null;
    release?.();
    this.currentEpoch = null;
    this.lastSequence = -1;
    this.setStatus("unavailable");
  }

  private setStatus(status: EstadoCoordinacionTurnero): void {
    if (this.status === status) return;
    this.status = status;
    this.emit({ type: "status", status });
  }

  private emit(event: EventoCoordinacionTurnero): void {
    try {
      this.onEvent(event);
    } catch {
      // A consumer callback must not break lock ownership or message handling.
    }
  }
}

export function crearCoordinadorTurnero(
  scope: AlcanceTurnero,
  options: OpcionesCoordinadorTurnero = {},
): CoordinadorPestanasTurnero {
  return new CoordinadorPestanasTurnero(scope, options);
}

/** Broadcasts a credential-free session transition to active private scopes. */
export function notificarCambioSesionTurnero(
  type: "SESSION_CHANGED" | "SESSION_ENDED",
): boolean {
  if (typeof BroadcastChannel !== "function") return false;
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(CANAL_SESION);
    // The session channel is deliberately global; one credential-free marker
    // reaches coordinators for both scopes without duplicate session work.
    channel.postMessage({ type, scope: "visitas", epoch: null } satisfies MensajeTurnero);
    return true;
  } catch {
    return false;
  } finally {
    channel?.close();
  }
}
