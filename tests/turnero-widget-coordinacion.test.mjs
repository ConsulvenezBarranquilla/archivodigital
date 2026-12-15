import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ControladorWidgetTurnero,
  GuardiaRevalidacionSesionTurnero,
  actualizarContextoSesionTurneroValidada,
  notificarSesionTurneroTrasLogin,
  revalidarSesionTurnero,
  sesionesCompatiblesTurnero,
} from "../lib/turnero-widget-coordinacion.ts";
import {
  CoordinadorPestanasTurnero,
  notificarCambioSesionTurnero,
} from "../lib/turnero-coordinacion.ts";

function crearWidget(scope, initialStatus = "follower") {
  const state = { streams: [], stops: 0, snapshots: 0, sessions: [], invalidations: 0, coordinator: null };
  const controller = new ControladorWidgetTurnero(scope, {
    createCoordinator(coordinatorScope, onEvent) {
      const coordinator = {
        scope: coordinatorScope,
        onEvent,
        iniciar() { onEvent({ type: "status", status: initialStatus }); },
        async detener() { onEvent({ type: "status", status: "stopped" }); },
        publicarInvalidacion(...args) { state.invalidations++; state.invalidationArgs = args; return true; },
        notificarCierreSesion() {},
        reanudarTrasValidarSesion() {},
      };
      state.coordinator = coordinator;
      return coordinator;
    },
    onStreamStart(mode) { state.streams.push(mode); },
    onStreamStop() { state.stops++; },
    onSnapshot() { state.snapshots++; },
    onSessionPause(message) { state.sessions.push(message.type); },
  });
  return { controller, state };
}

function emit(widget, event) {
  widget.state.coordinator.onEvent(event);
}

class MockHub {
  channels = new Map();
  createChannel(name) {
    const listeners = new Set();
    const channel = {
      addEventListener(_type, listener) { listeners.add(listener); },
      removeEventListener(_type, listener) { listeners.delete(listener); },
      postMessage: (message) => {
        for (const item of this.channels.get(name) ?? []) {
          if (item !== channel && !item.closed) queueMicrotask(() => item.listeners.forEach((listener) => listener({ data: structuredClone(message) })));
        }
      },
      close: () => { channel.closed = true; },
      listeners,
      closed: false,
    };
    this.channels.set(name, [...(this.channels.get(name) ?? []), channel]);
    return channel;
  }
}

class MockLocks {
  held = new Set();
  request(name, _options, callback) {
    if (this.held.has(name)) return Promise.resolve().then(() => callback(null));
    this.held.add(name);
    return Promise.resolve().then(() => callback({ name })).finally(() => this.held.delete(name));
  }
}

class MockBrowser {
  timers = new Map();
  listeners = new Map();
  nextTimer = 0;
  epoch = 0;
  constructor(locks, hub) { this.locks = locks; this.hub = hub; }
  environment() {
    return {
      locks: this.locks,
      createChannel: (name) => this.hub.createChannel(name),
      visible: () => true,
      addLifecycleListener: (type, listener) => {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
      },
      removeLifecycleListener: (type, listener) => this.listeners.get(type)?.delete(listener),
      setTimeout: (callback, delay) => this.addTimer(callback, delay, false),
      clearTimeout: (id) => this.timers.delete(id),
      setInterval: (callback, delay) => this.addTimer(callback, delay, true),
      clearInterval: (id) => this.timers.delete(id),
      createEpoch: () => `mock-${++this.epoch}`,
    };
  }
  addTimer(callback, delay, interval) {
    const id = ++this.nextTimer;
    this.timers.set(id, { callback, delay, interval });
    return id;
  }
  runTimers(delay) {
    for (const [id, timer] of [...this.timers]) {
      if (timer.delay !== delay) continue;
      if (!timer.interval) this.timers.delete(id);
      timer.callback();
    }
  }
}

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test("same-scope leader owns one SSE and followers wait for a confirmed leader snapshot", () => {
  const leader = crearWidget("visitas", "leader");
  const follower = crearWidget("visitas", "follower");
  leader.controller.iniciar();
  follower.controller.iniciar();

  assert.deepEqual(leader.state.streams, ["leader"]);
  assert.deepEqual(follower.state.streams, []);
  assert.equal(follower.state.snapshots, 0);
});

test("initial SSE connection publishes only after the leader snapshot succeeds and followers fetch once", async () => {
  const leader = crearWidget("visitas", "leader");
  const follower = crearWidget("visitas", "follower");
  leader.controller.iniciar();
  follower.controller.iniciar();
  const order = [];

  assert.equal(await leader.controller.confirmarSnapshotYNotificarSeguidoras(async () => {
    order.push("snapshot");
    return true;
  }), true);
  order.push("published");
  emit(follower, { type: "message", message: { type: "EVENT_INVALIDATE", scope: "visitas", epoch: "leader-1", sequence: 1, queue: "visitas" } });

  assert.deepEqual(order, ["snapshot", "published"]);
  assert.equal(follower.state.snapshots, 1);
  assert.equal(leader.state.invalidations, 1);
  assert.deepEqual(leader.state.invalidationArgs, []);
});

test("each successful SSE reconnection publishes one invalidation, without a request loop", async () => {
  const leader = crearWidget("analistas", "leader");
  const follower = crearWidget("analistas", "follower");
  leader.controller.iniciar();
  follower.controller.iniciar();
  let gets = 0;
  const reconcile = () => leader.controller.confirmarSnapshotYNotificarSeguidoras(async () => { gets++; return true; });

  assert.equal(await reconcile(), true);
  emit(follower, { type: "message", message: { type: "EVENT_INVALIDATE", scope: "analistas", epoch: "leader-1", sequence: 1, queue: "analistas" } });
  assert.equal(await reconcile(), true);
  emit(follower, { type: "message", message: { type: "EVENT_INVALIDATE", scope: "analistas", epoch: "leader-1", sequence: 2, queue: "analistas" } });

  assert.equal(gets, 2);
  assert.equal(leader.state.invalidations, 2);
  assert.equal(follower.state.snapshots, 2);
});

test("failed snapshot does not invalidate, and scope leadership remains independent", async () => {
  const visits = crearWidget("visitas", "leader");
  const analysts = crearWidget("analistas", "leader");
  visits.controller.iniciar();
  analysts.controller.iniciar();
  assert.equal(await visits.controller.confirmarSnapshotYNotificarSeguidoras(async () => false), false);
  assert.equal(await analysts.controller.confirmarSnapshotYNotificarSeguidoras(async () => true), true);
  assert.equal(visits.state.invalidations, 0);
  assert.equal(analysts.state.invalidations, 1);
});

test("successor establishes its stream, loads its own snapshot, then reconciles its followers", async () => {
  const oldLeader = crearWidget("visitas", "leader");
  const successor = crearWidget("visitas", "follower");
  oldLeader.controller.iniciar();
  successor.controller.iniciar();
  emit(oldLeader, { type: "status", status: "follower" });
  emit(successor, { type: "status", status: "leader" });
  let snapshotLoaded = false;

  assert.equal(await successor.controller.confirmarSnapshotYNotificarSeguidoras(async () => {
    snapshotLoaded = true;
    return true;
  }), true);
  assert.equal(snapshotLoaded, true);
  assert.equal(successor.state.invalidations, 1);
  assert.equal(oldLeader.state.snapshots, 0);
});

test("a demoted or stopped leader cannot publish a delayed snapshot invalidation", async () => {
  const leader = crearWidget("visitas", "leader");
  leader.controller.iniciar();
  let finishSnapshot;
  const pending = leader.controller.confirmarSnapshotYNotificarSeguidoras(() => new Promise((resolve) => { finishSnapshot = resolve; }));
  emit(leader, { type: "status", status: "follower" });
  finishSnapshot(true);
  assert.equal(await pending, false);
  assert.equal(leader.state.invalidations, 0);
});

test("widget reconciles and broadcasts after every valid leader SSE connection, including reconnects", () => {
  const source = readFileSync(new URL("../components/turnero/TurnosWidget.tsx", import.meta.url), "utf8");
  const eventsStart = source.indexOf("const eventos = async");
  const eventsEnd = source.indexOf("const iniciarActividad =", eventsStart);
  const loop = source.slice(eventsStart, eventsEnd);
  const validSseGuard = loop.indexOf('estadoSSE !== "conectado"');
  const reconciliation = loop.indexOf("confirmarSnapshotYNotificarSeguidoras(cargar)");
  const retryWait = loop.indexOf("await esperar(demoraMs)");
  assert.ok(validSseGuard >= 0 && reconciliation > validSseGuard);
  assert.ok(retryWait > reconciliation);
  assert.equal(loop.split("confirmarSnapshotYNotificarSeguidoras(cargar)").length - 1, 1);
});

test("two widget controllers using mocked Web Locks and BroadcastChannel never overlap SSE during succession", async () => {
  const locks = new MockLocks();
  const hub = new MockHub();
  const browsers = [new MockBrowser(locks, hub), new MockBrowser(locks, hub)];
  let activeStreams = 0;
  let maximumStreams = 0;
  const widgets = browsers.map((browser) => {
    const state = { coordinator: null, starts: 0 };
    const controller = new ControladorWidgetTurnero("visitas", {
      createCoordinator(scope, onEvent) {
        const coordinator = new CoordinadorPestanasTurnero(scope, {
          environment: browser.environment(),
          heartbeatMs: 50,
          retryMs: 10,
          onEvent,
        });
        state.coordinator = coordinator;
        return coordinator;
      },
      onStreamStart() {
        activeStreams++;
        maximumStreams = Math.max(maximumStreams, activeStreams);
        state.starts++;
      },
      onStreamStop() { activeStreams--; },
      onSnapshot() {},
      onSessionPause() {},
    });
    return { browser, state, controller };
  });

  widgets.forEach(({ controller }) => controller.iniciar());
  await flush();
  assert.equal(widgets.filter(({ state }) => state.coordinator.estado === "leader").length, 1);
  assert.equal(activeStreams, 1);

  const leader = widgets.find(({ state }) => state.coordinator.estado === "leader");
  const follower = widgets.find((widget) => widget !== leader);
  await leader.controller.detener();
  await flush();
  follower.browser.runTimers(10);
  await flush();

  assert.equal(follower.state.coordinator.estado, "leader");
  assert.equal(activeStreams, 1);
  assert.equal(maximumStreams, 1);
  await follower.controller.detener();
  assert.equal(activeStreams, 0);
});

test("visitas and analistas have independent stream ownership", () => {
  const visits = crearWidget("visitas", "leader");
  const analysts = crearWidget("analistas", "leader");
  visits.controller.iniciar();
  analysts.controller.iniciar();

  assert.deepEqual(visits.state.streams, ["leader"]);
  assert.deepEqual(analysts.state.streams, ["leader"]);
});

test("leader release stops its stream and successor starts one stream", () => {
  const first = crearWidget("visitas", "leader");
  const second = crearWidget("visitas", "follower");
  first.controller.iniciar();
  second.controller.iniciar();
  first.state.coordinator.onEvent({ type: "status", status: "follower" });
  second.state.coordinator.onEvent({ type: "status", status: "leader" });

  assert.equal(first.state.stops, 1);
  assert.deepEqual(second.state.streams, ["leader"]);
});

test("fallback opens a per-tab stream and snapshots locally", () => {
  const widget = crearWidget("visitas", "unavailable");
  widget.controller.iniciar();

  assert.deepEqual(widget.state.streams, ["fallback"]);
  assert.equal(widget.state.snapshots, 1);
});

test("invalidations and sequence gaps request local snapshots", () => {
  const widget = crearWidget("analistas", "follower");
  widget.controller.iniciar();
  const afterStartup = widget.state.snapshots;
  emit(widget, { type: "message", message: { type: "EVENT_INVALIDATE", scope: "analistas", epoch: "e", sequence: 1, queue: "analistas" } });
  emit(widget, { type: "snapshot-required", reason: "sequence_gap" });
  assert.equal(widget.state.snapshots, afterStartup + 2);
});

test("session change and session end stop streams and notify the widget", () => {
  for (const type of ["SESSION_CHANGED", "SESSION_ENDED"]) {
    const widget = crearWidget("visitas", "leader");
    widget.controller.iniciar();
    emit(widget, { type: "status", status: "paused" });
    emit(widget, { type: "message", message: { type, scope: "visitas", epoch: null } });
    assert.equal(widget.state.stops, 1);
    assert.deepEqual(widget.state.sessions, [type]);
  }
});

test("stopping a widget releases stream and coordinator", async () => {
  const widget = crearWidget("visitas", "leader");
  widget.controller.iniciar();
  await widget.controller.detener();
  assert.equal(widget.state.stops, 1);
  assert.equal(widget.controller.publicarInvalidacion(), false);
});

test("login and logout notifications contain only the session transition and private scope", () => {
  const OriginalBroadcastChannel = globalThis.BroadcastChannel;
  const channels = [];
  globalThis.BroadcastChannel = class {
    constructor(name) { this.name = name; this.messages = []; channels.push(this); }
    postMessage(message) { this.messages.push(message); }
    close() { this.closed = true; }
  };

  try {
    assert.equal(notificarCambioSesionTurnero("SESSION_CHANGED"), true);
    assert.equal(notificarCambioSesionTurnero("SESSION_ENDED"), true);
    assert.equal(channels.length, 2);
    for (const [index, type] of ["SESSION_CHANGED", "SESSION_ENDED"].entries()) {
      assert.equal(channels[index].closed, true);
      assert.deepEqual(channels[index].messages, [
        { type, scope: "visitas", epoch: null },
      ]);
    }
  } finally {
    globalThis.BroadcastChannel = OriginalBroadcastChannel;
  }
});

test("session revalidation requires an authenticated no-cache server response", async () => {
  const requests = [];
  const result = await revalidarSesionTurnero(
    { usuario: "operador1", rol: "caja", caja: "Caja 1" },
    new AbortController().signal,
    async (url, options) => {
      requests.push({ url, options });
      return Response.json({
        ok: true,
        autenticado: true,
        usuario: "OPERADOR1",
        rol: "CAJA",
        caja: "Caja 1",
      });
    },
  );

  assert.equal(result.estado, "compatible");
  assert.deepEqual(result.sesion, {
    usuario: "OPERADOR1", nombre: undefined, rol: "caja", caja: "Caja 1",
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/session");
  assert.equal(requests[0].options.cache, "no-store");
  assert.equal(requests[0].options.credentials, "include");
});

test("session revalidation accepts server-confirmed cash-desk changes but rejects user and role changes", async () => {
  const previous = { usuario: "operador1", rol: "caja", caja: "Caja 1" };
  assert.equal(sesionesCompatiblesTurnero(previous, { usuario: "operador2", rol: "caja", caja: "Caja 1" }), false);
  assert.equal(sesionesCompatiblesTurnero(previous, { usuario: "operador1", rol: "admin", caja: "Caja 1" }), false);
  assert.equal(sesionesCompatiblesTurnero(previous, { usuario: "operador1", rol: "caja", caja: "Caja 2" }), true);

  for (const current of [
    { ok: true, autenticado: true, usuario: "operador2", rol: "caja", caja: "Caja 1" },
    { ok: true, autenticado: true, usuario: "operador1", rol: "admin", caja: "Caja 1" },
  ]) {
    assert.deepEqual(await revalidarSesionTurnero(previous, new AbortController().signal, async () => Response.json(current)), { estado: "contexto_cambiado" });
  }

  const cajaCambiada = await revalidarSesionTurnero(previous, new AbortController().signal, async () =>
    Response.json({ ok: true, autenticado: true, usuario: "OPERADOR1", nombre: "Operador", rol: "CAJA", caja: "Caja 2" }));
  assert.deepEqual(cajaCambiada, {
    estado: "compatible",
    sesion: { usuario: "OPERADOR1", nombre: "Operador", rol: "caja", caja: "Caja 2" },
  });
});

test("admin cash-desk round trips keep the shared context equal to each server session", async () => {
  let context = { usuario: "admin1", nombre: "Administradora", rol: "admin", caja: "Caja 1" };
  const serverBoxes = ["Caja 2", "Caja 1", "Caja 2", "Caja 1"];
  const requests = [];

  for (const caja of serverBoxes) {
    const result = await revalidarSesionTurnero(context, new AbortController().signal, async (url, options) => {
      requests.push({ url, options });
      return Response.json({ ok: true, autenticado: true, ...context, caja });
    });
    assert.equal(result.estado, "compatible");
    context = actualizarContextoSesionTurneroValidada(context, result.sesion);
    assert.equal(context.caja, caja);
    assert.equal(requests.at(-1).url, "/api/session");
    assert.equal(requests.at(-1).options.cache, "no-store");
  }
  assert.equal(requests.length, serverBoxes.length);
});

test("context update rejects a different identity or role and accepts only the validated server box", async () => {
  const previous = { usuario: "admin1", nombre: "Admin", rol: "admin", caja: "Caja 1" };
  const fakeBroadcastValue = { usuario: "admin1", nombre: "Admin", rol: "admin", caja: "Caja 2" };
  assert.deepEqual(actualizarContextoSesionTurneroValidada(previous, {
    usuario: "intruso", nombre: "Admin", rol: "admin", caja: "Caja 2",
  }), previous);
  assert.deepEqual(actualizarContextoSesionTurneroValidada(previous, {
    usuario: "admin1", nombre: "Admin", rol: "caja", caja: "Caja 2",
  }), previous);

  const result = await revalidarSesionTurnero(previous, new AbortController().signal, async () =>
    Response.json({ ok: true, autenticado: true, usuario: "admin1", nombre: "Admin", rol: "admin", caja: "Caja 1" }));
  assert.equal(result.estado, "compatible");
  assert.notEqual(fakeBroadcastValue.caja, actualizarContextoSesionTurneroValidada(previous, result.sesion).caja);
});

test("two tabs independently refresh context from the authorized session endpoint", async () => {
  const previous = { usuario: "admin1", nombre: "Admin", rol: "admin", caja: "Caja 1" };
  const fetchCalls = [];
  const updateCalls = [];
  const refreshTab = async (tab) => {
    const result = await revalidarSesionTurnero(previous, new AbortController().signal, async (url, options) => {
      fetchCalls.push({ tab, url, options });
      return Response.json({ ok: true, autenticado: true, ...previous, caja: "Caja 2" });
    });
    if (result.estado === "compatible") {
      updateCalls.push({ tab, context: actualizarContextoSesionTurneroValidada(previous, result.sesion) });
    }
  };

  await Promise.all([refreshTab("tab-a"), refreshTab("tab-b")]);
  assert.deepEqual(fetchCalls.map(({ tab, url }) => [tab, url]), [
    ["tab-a", "/api/session"], ["tab-b", "/api/session"],
  ]);
  assert.deepEqual(updateCalls.map(({ tab, context }) => [tab, context.caja]), [
    ["tab-a", "Caja 2"], ["tab-b", "Caja 2"],
  ]);
});

test("session revalidation does not resume for unauthenticated or failed requests", async () => {
  const previous = { usuario: "operador1", rol: "recepcion" };
  const unauthorized = await revalidarSesionTurnero(previous, new AbortController().signal, async () =>
    Response.json({ ok: false, autenticado: false }, { status: 401 }));
  const failure = await revalidarSesionTurnero(previous, new AbortController().signal, async () =>
    Response.json({ ok: false }, { status: 500 }));

  assert.deepEqual(unauthorized, { estado: "no_autenticada" });
  assert.deepEqual(failure, { estado: "error" });
});

test("late session validation cannot revive an invalidated request", () => {
  const guard = new GuardiaRevalidacionSesionTurnero();
  const previous = guard.iniciar();
  const latest = guard.iniciar();
  assert.equal(previous.signal.aborted, true);
  assert.equal(guard.vigente(previous.revision), false);
  assert.equal(guard.vigente(latest.revision), true);
  guard.invalidar();
  assert.equal(latest.signal.aborted, true);
  assert.equal(guard.vigente(latest.revision), false);
});

test("a late /api/session response is discarded after logout invalidates its signal", async () => {
  const guard = new GuardiaRevalidacionSesionTurnero();
  const attempt = guard.iniciar();
  let resolveResponse;
  const pending = revalidarSesionTurnero(
    { usuario: "operador1", rol: "recepcion" },
    attempt.signal,
    () => new Promise((resolve) => { resolveResponse = resolve; }),
  );
  guard.invalidar();
  resolveResponse(Response.json({ ok: true, autenticado: true, usuario: "operador1", rol: "recepcion" }));

  assert.deepEqual(await pending, { estado: "cancelada" });
  assert.equal(guard.vigente(attempt.revision), false);
});

test("Caja login waits for successful selection; direct login and successful selection notify once", () => {
  let notifications = 0;
  const notify = () => { notifications++; };
  assert.equal(notificarSesionTurneroTrasLogin(true, false, notify), false);
  assert.equal(notifications, 0);
  assert.equal(notificarSesionTurneroTrasLogin(true, true, notify), true);
  assert.equal(notifications, 1);
  assert.equal(notificarSesionTurneroTrasLogin(false, false, notify), true);
  assert.equal(notifications, 2);
});

test("admin Caja change notifies exactly once and only after the server success guard", () => {
  // The page handler is component-local; assert its real source ordering without a browser runtime.
  const source = readFileSync(new URL("../app/caja/page.tsx", import.meta.url), "utf8");
  const start = source.indexOf("async function cambiarCaja(");
  const end = source.indexOf("function solicitarCambioCaja(", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const handler = source.slice(start, end);
  const serverRequest = handler.indexOf('"/api/seleccionar-caja"');
  const responseBody = handler.indexOf("await response.json()");
  const checkResponse = handler.indexOf("!response.ok");
  const checkData = handler.indexOf("!esRespuestaSeleccionCaja(data)", checkResponse);
  const failureReturn = handler.indexOf("return;", checkResponse);
  const updateContext = handler.indexOf("actualizarUsuarioSistema(nuevoUsuario)");
  const notify = handler.indexOf('notificarCambioSesionTurnero("SESSION_CHANGED")');
  const catchHandler = handler.indexOf("} catch (error)");

  assert.ok(serverRequest >= 0 && responseBody > serverRequest);
  assert.ok(checkResponse > responseBody && checkData > checkResponse);
  assert.ok(failureReturn > checkData);
  assert.ok(updateContext > failureReturn);
  const notifyAfterUpdate = handler.indexOf('notificarCambioSesionTurnero("SESSION_CHANGED")', updateContext);
  assert.ok(notifyAfterUpdate > updateContext);
  assert.match(handler, /caja:\s*data\.caja/);
  assert.doesNotMatch(handler, /setCajaOverride/);
  assert.ok(catchHandler > notify);
  assert.equal(handler.split('notificarCambioSesionTurnero("SESSION_CHANGED")').length - 1, 2);
});

test("cash-desk selection keeps the existing admin, session, and reservation checks on the server", () => {
  const route = readFileSync(new URL("../app/api/seleccionar-caja/route.ts", import.meta.url), "utf8");

  assert.match(route, /const sesion = await obtenerSesion\(\)/);
  assert.match(route, /sesion\.rol !== "caja"[\s\S]*sesion\.rol !== "admin"/);
  assert.match(route, /if \(sesion\.rol === "admin"\)/);
  assert.match(route, /if \(!sesion\.sessionId\)/);
  assert.match(route, /await reservarCaja\(/);
  assert.match(route, /if \(!reserva\.disponible\)/);
  assert.match(route, /await actualizarCajaSesion\(caja\)/);
});
