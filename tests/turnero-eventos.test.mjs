import test from "node:test";
import assert from "node:assert/strict";
import {
  CoordinadorRecargasTurnero,
  clasificarRespuestaSSE,
  crearInvalidacionAutorizacionTurnero,
  debeActualizarPorEventoTurnero,
  debeActualizarPorMensajeTurnero,
  eventoCambioEstadoTurnero,
  eventoCreacionTurnero,
  eventoDispositivoTurnero,
  esRespuestaNoAutorizada,
  limpiarRecursosTurnero,
} from "../lib/turnero-eventos.ts";

test("creation and status event contracts carry the exact persisted/input queue", () => {
  for (const cola of ["visitas", "analistas"]) {
    assert.deepEqual(eventoCreacionTurnero(cola), { tipo: "actualizacion", cola });
    assert.deepEqual(eventoCambioEstadoTurnero("llamar", cola), {
      tipo: "actualizacion", accion: "llamar", cola,
    });
  }
});

test("legacy, unknown, incomplete and malformed events conservatively refresh", () => {
  for (const raw of [
    "{\"tipo\":\"actualizacion\"}",
    "{\"tipo\":\"otro\",\"cola\":\"visitas\"}",
    "{\"tipo\":\"actualizacion\",\"cola\":\"desconocida\"}",
    "{\"tipo\":\"actualizacion\",\"cola\":\"visitas\",\"accion\":3}",
    "{\"tipo\":\"actualizacion\",\"cola\":\"visitas\",\"accion\":\"otra\"}",
    "{ roto",
    null,
  ]) assert.equal(debeActualizarPorEventoTurnero(raw, "visitas"), true);
});

test("SSE authorization is permanent and connection requires a successful response with body", () => {
  assert.equal(clasificarRespuestaSSE(401, true), "autorizacion");
  assert.equal(clasificarRespuestaSSE(403, true), "autorizacion");
  assert.equal(clasificarRespuestaSSE(503, true), "reintentar");
  assert.equal(clasificarRespuestaSSE(200, false), "reintentar");
  assert.equal(clasificarRespuestaSSE(200, true), "conectado");
});

for (const status of [401, 403]) {
  test(`GET ${status} aborts the active SSE and GET and prevents future work`, async () => {
    const clock = temporizadoresFalsos();
    const sse = new AbortController();
    const get = new AbortController();
    let noAutorizado = false;
    let invalidaciones = 0;
    let getCount = 0;
    let reconexiones = 0;
    const coordinator = new CoordinadorRecargasTurnero(async () => { getCount++; }, clock.programar, clock.cancelar);
    coordinator.solicitar();
    clock.programar(() => { reconexiones++; }, 1000);
    const cleanup = {
      marcarNoAutorizado() { noAutorizado = true; },
      invalidarCiclo() { invalidaciones++; },
      abortarSSE() { sse.abort(); },
      abortarGET() { get.abort(); },
      limpiarTemporizadores() { for (const id of [...clock.callbacks.keys()]) clock.cancelar(id); },
      detenerRecargas() { coordinator.detener(); },
    };
    const invalidate = crearInvalidacionAutorizacionTurnero(cleanup);

    if (esRespuestaNoAutorizada(status)) invalidate();
    assert.equal(noAutorizado, true);
    assert.equal(sse.signal.aborted, true);
    assert.equal(get.signal.aborted, true);
    assert.equal(clock.callbacks.size, 0);
    assert.equal(invalidaciones, 1);
    assert.equal(invalidate(), false);
    coordinator.solicitar();
    assert.equal(clock.callbacks.size, 0);
    assert.equal(getCount, 0);
    assert.equal(reconexiones, 0);
  });
}

test("recoverable HTTP errors do not invalidate the connection or stop refreshes", async () => {
  const clock = temporizadoresFalsos();
  const sse = new AbortController();
  let gets = 0;
  const coordinator = new CoordinadorRecargasTurnero(async () => { gets++; }, clock.programar, clock.cancelar);
  const invalidate = crearInvalidacionAutorizacionTurnero({
    marcarNoAutorizado() {}, invalidarCiclo() {}, abortarSSE() { sse.abort(); },
    abortarGET() {}, limpiarTemporizadores() {}, detenerRecargas() { coordinator.detener(); },
  });
  if (esRespuestaNoAutorizada(503)) invalidate();
  assert.equal(sse.signal.aborted, false);
  coordinator.solicitar();
  clock.ejecutarUno();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gets, 1);
});

test("widget unmount cleanup aborts streams and GETs and clears timers", () => {
  const clock = temporizadoresFalsos();
  const sse = new AbortController();
  const get = new AbortController();
  const coordinator = new CoordinadorRecargasTurnero(async () => {}, clock.programar, clock.cancelar);
  coordinator.solicitar();
  clock.programar(() => {}, 1000);
  limpiarRecursosTurnero({
    abortarSSE() { sse.abort(); },
    abortarGET() { get.abort(); },
    limpiarTemporizadores() { for (const id of [...clock.callbacks.keys()]) clock.cancelar(id); },
    detenerRecargas() { coordinator.detener(); },
  });
  assert.equal(sse.signal.aborted, true);
  assert.equal(get.signal.aborted, true);
  assert.equal(clock.callbacks.size, 0);
});

test("only a valid different-queue update is ignored; devices preserve refresh behavior", () => {
  assert.equal(debeActualizarPorEventoTurnero({ tipo: "actualizacion", cola: "analistas" }, "visitas"), false);
  assert.equal(debeActualizarPorEventoTurnero({ tipo: "actualizacion", cola: "visitas" }, "visitas"), true);
  assert.equal(debeActualizarPorEventoTurnero({ tipo: "actualizacion", cola: "analistas" }, undefined), true);
  assert.equal(debeActualizarPorEventoTurnero({ tipo: "dispositivo", deviceId: "x" }, "visitas"), true);
});

test("public call and device link/unlink event formats remain compatible", () => {
  assert.deepEqual(eventoCambioEstadoTurnero("llamar", "visitas"), {
    tipo: "actualizacion", accion: "llamar", cola: "visitas",
  });
  assert.deepEqual(eventoDispositivoTurnero("device-1"), {
    tipo: "dispositivo", deviceId: "device-1",
  });
  assert.equal(debeActualizarPorEventoTurnero(eventoDispositivoTurnero("device-1"), "analistas"), true);
});

test("old and new BroadcastChannel messages are safe", () => {
  assert.equal(debeActualizarPorMensajeTurnero({ tipo: "cola-actualizada", cola: "analistas" }, "visitas"), false);
  assert.equal(debeActualizarPorMensajeTurnero({ tipo: "cola-actualizada", cola: "visitas" }, "visitas"), true);
  assert.equal(debeActualizarPorMensajeTurnero({ tipo: "cola-actualizada" }, "visitas"), true);
  assert.equal(debeActualizarPorMensajeTurnero({ tipo: "otro" }, "visitas"), true);
  assert.equal(debeActualizarPorMensajeTurnero({ tipo: "cola-actualizada", cola: "visitas" }, undefined), true);
});

function temporizadoresFalsos() {
  let siguiente = 0;
  const callbacks = new Map();
  return {
    callbacks,
    programar(callback, delay) {
      const id = ++siguiente;
      callbacks.set(id, { callback, delay });
      return id;
    },
    cancelar(id) { callbacks.delete(id); },
    ejecutarUno() {
      const [id, item] = callbacks.entries().next().value ?? [];
      if (!item) return false;
      callbacks.delete(id);
      item.callback();
      return true;
    },
  };
}

test("consecutive refresh requests debounce into one GET", async () => {
  const clock = temporizadoresFalsos();
  let gets = 0;
  const coordinator = new CoordinadorRecargasTurnero(async () => { gets++; }, clock.programar, clock.cancelar);
  coordinator.solicitar();
  coordinator.solicitar();
  coordinator.solicitar();
  assert.equal(clock.callbacks.size, 1);
  clock.ejecutarUno();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gets, 1);
});

test("an event during a GET schedules exactly one trailing grouped GET", async () => {
  const clock = temporizadoresFalsos();
  let release;
  let gets = 0;
  const coordinator = new CoordinadorRecargasTurnero(
    () => {
      gets++;
      return gets === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
    },
    clock.programar,
    clock.cancelar,
  );
  coordinator.solicitar();
  clock.ejecutarUno();
  await Promise.resolve();
  coordinator.solicitar();
  coordinator.solicitar();
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clock.callbacks.size, 1);
  clock.ejecutarUno();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gets, 2);
  coordinator.detener();
});

test("visibility suspension cancels queued refreshes and a resumed coordinator can resync", async () => {
  const clock = temporizadoresFalsos();
  let gets = 0;
  const first = new CoordinadorRecargasTurnero(async () => { gets++; }, clock.programar, clock.cancelar);
  first.solicitar();
  first.detener();
  assert.equal(clock.callbacks.size, 0);
  assert.equal(await first.ejecutarAhora(), false);
  const resumed = new CoordinadorRecargasTurnero(async () => { gets++; }, clock.programar, clock.cancelar);
  assert.equal(await resumed.ejecutarAhora(), true);
  assert.equal(gets, 1);
  resumed.detener();
});
