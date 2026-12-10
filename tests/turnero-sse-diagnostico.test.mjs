import test from "node:test";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { performance } from "node:perf_hooks";

const privatePath = new URL("../app/api/turnos/eventos/route.ts", import.meta.url);
const publicPath = new URL("../app/api/turnos/publico/eventos/route.ts", import.meta.url);
const privateSource = await readFile(privatePath, "utf8");
const publicSource = await readFile(publicPath, "utf8");

function fakeTimers() {
  let nextId = 0;
  const timers = new Map();
  return {
    timers,
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    fire(delay = 240_000) {
      const entry = [...timers.entries()].find(([, timer]) => timer.delay === delay);
      assert.ok(entry, `no se encontró temporizador de ${delay} ms`);
      timers.delete(entry[0]);
      entry[1].callback();
    },
  };
}

function captureConsole() {
  const summaries = [];
  const warnings = [];
  return {
    summaries,
    warnings,
    console: {
      info(message, details) { summaries.push({ message, details: structuredClone(details) }); },
      warn(...args) { warnings.push(args); },
      error() {},
    },
  };
}

function compileRoute(source, methodName, injections) {
  const withoutImports = source
    .replace(/^import[\s\S]*?;\s*/gm, "")
    .replace(/\bexport\s+(?=(?:const|async function))/g, "");
  const javascript = stripTypeScriptTypes(withoutImports, { mode: "strip" });
  const context = vm.createContext({
    ...injections,
    performance,
    Request,
    Response,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    structuredClone,
  });
  vm.runInContext(`${javascript}\nglobalThis.__handler = ${methodName};`, context);
  return context.__handler;
}

function readerFalso({ cancelar = "done", errorLiberacion = false } = {}) {
  const cola = [];
  let pendiente = null;
  let errorActual;
  let resolverCancelacionPendiente;
  let rechazarCancelacionPendiente;
  let cancelaciones = 0;
  let liberaciones = 0;
  const reader = {
    read() {
      if (cola.length) {
        const item = cola.shift();
        return item.__fakeError ? Promise.reject(item.error) : Promise.resolve(item);
      }
      return new Promise((resolve, reject) => { pendiente = { resolve, reject }; });
    },
    push(value) {
      const resultado = { value, done: false };
      if (pendiente) {
        const actual = pendiente;
        pendiente = null;
        actual.resolve(resultado);
      } else cola.push(resultado);
    },
    finish() {
      const resultado = { value: undefined, done: true };
      if (pendiente) {
        const actual = pendiente;
        pendiente = null;
        actual.resolve(resultado);
      } else cola.push(resultado);
    },
    fail(error) {
      errorActual = error;
      if (pendiente) {
        const actual = pendiente;
        pendiente = null;
        actual.reject(error);
      } else cola.push({ __fakeError: true, error });
    },
    async cancel() {
      cancelaciones++;
      if (cancelar === "same-error" && errorActual) throw errorActual;
      if (cancelar === "pending") {
        return new Promise((resolve, reject) => {
          resolverCancelacionPendiente = resolve;
          rechazarCancelacionPendiente = reject;
        });
      }
      if (pendiente) {
        const actual = pendiente;
        pendiente = null;
        if (cancelar === "reject") actual.reject(new Error("lectura interrumpida por cancelación"));
        else if (cancelar === "value") actual.resolve({ value: Uint8Array.of(0xfa, 0xfb), done: false });
        else actual.resolve({ value: undefined, done: true });
      }
    },
    releaseLock() {
      liberaciones++;
      if (errorLiberacion) throw new Error("releaseLock falló");
    },
    get cancelaciones() { return cancelaciones; },
    get liberaciones() { return liberaciones; },
    get tieneLecturaPendiente() { return Boolean(pendiente); },
    resolverCancelacion() { resolverCancelacionPendiente?.(); },
    rechazarCancelacion(error) { rechazarCancelacionPendiente?.(error); },
  };
  return reader;
}

function upstream(reader) {
  return { ok: true, body: { getReader: () => reader, cancel: () => reader.cancel() } };
}

function entornoPrivado(reader, timerOptions = {}, overrides = {}) {
  const timers = fakeTimers();
  const logs = captureConsole();
  const handler = compileRoute(privateSource, "GET", {
    NextResponse: { json: (body, init = {}) => Response.json(body, init) },
    obtenerSesion: overrides.obtenerSesion ?? (async () => ({ rol: "admin" })),
    tienePermiso: () => true,
    CANAL_EVENTOS_TURNERO: "eventos-test",
    process: { env: { KV_REST_API_URL: "https://redis.invalid", KV_REST_API_TOKEN: "test-token" } },
    fetch: overrides.fetch ?? (async () => upstream(reader)),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    console: logs.console,
  });
  return { handler, timers, ...logs, ...timerOptions };
}

function entornoPublico(reader, obtenerLlamados) {
  const timers = fakeTimers();
  const logs = captureConsole();
  const handler = compileRoute(publicSource, "POST", {
    NextResponse: { json: (body, init = {}) => Response.json(body, init) },
    CANAL_EVENTOS_TURNERO: "eventos-test",
    solicitarVinculacionDispositivo: async () => ({ vinculado: true, codigo: "" }),
    obtenerLlamadosPublicos: obtenerLlamados,
    process: { env: { KV_REST_API_URL: "https://redis.invalid", KV_REST_API_TOKEN: "test-token" } },
    fetch: async () => upstream(reader),
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    console: logs.console,
  });
  return { handler, timers, ...logs };
}

function requestPublica(signal = new AbortController().signal) {
  return {
    signal,
    json: async () => ({
      deviceId: "12345678-1234-1234-1234-123456789012",
      token: "a".repeat(64),
    }),
  };
}

async function leerHastaFin(response) {
  const reader = response.body.getReader();
  const chunks = [];
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    chunks.push(result.value);
  }
  return chunks;
}

async function esperar(predicate, message = "condición asíncrona no alcanzada") {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(message);
}

function resumen(logs) {
  assert.equal(logs.summaries.length, 1, "debe registrarse un único resumen");
  return logs.summaries[0].details;
}

function eventosDe(estado) {
  return {
    tipo: "actualizacion",
    accion: "llamar",
    cola: "visitas",
    estado,
  };
}

test("privada: retransmite chunks fragmentados byte por byte y mide leídos/encolados", async () => {
  const chunks = [Uint8Array.of(0x64, 0x61), Uint8Array.of(0x74, 0x61, 0x3a), Uint8Array.of(0xff, 0x00, 0x0a)];
  const reader = readerFalso();
  for (const chunk of chunks) reader.push(chunk);
  reader.finish();
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  const retransmitidos = await leerHastaFin(response);
  await esperar(() => env.summaries.length === 1);

  assert.deepEqual(retransmitidos.map((chunk) => [...chunk]), chunks.map((chunk) => [...chunk]));
  const metrics = resumen(env);
  assert.equal(metrics.bytesLeidos, chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
  assert.equal(metrics.bytesEncolados, metrics.bytesLeidos);
  assert.equal(metrics.motivoCierre, "eof");
  assert.equal(reader.liberaciones, 1);
});

test("privada: cuenta bytes devueltos por read aunque el timeout cierre antes del enqueue", async () => {
  const reader = readerFalso({ cancelar: "value" });
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  await esperar(() => reader.tieneLecturaPendiente);
  env.timers.fire();
  await leerHastaFin(response);
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.equal(metrics.motivoCierre, "timeout");
  assert.equal(metrics.bytesLeidos, 2);
  assert.equal(metrics.bytesEncolados, 0);
  assert.equal(reader.liberaciones, 1);
});

test("privada: el resumen vence el límite si cancelación y read quedan pendientes", async () => {
  const reader = readerFalso({ cancelar: "pending" });
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  await esperar(() => reader.tieneLecturaPendiente);

  env.timers.fire(240_000);
  await esperar(() => env.timers.timers.size === 1);
  env.timers.fire(1_000);
  await esperar(() => env.summaries.length === 1);
  await leerHastaFin(response);

  const snapshot = structuredClone(resumen(env));
  assert.equal(snapshot.limpiezaIncompleta, true);
  assert.deepEqual(snapshot.limpiezaPendiente, ["cancelacion_upstream", "lectura_upstream"]);

  reader.finish();
  reader.rechazarCancelacion(new Error("cancelación tardía"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(env.summaries[0].details, snapshot);
  assert.equal(reader.liberaciones, 1);
});

test("privada: la cancelación del cliente cierra y resume una lectura pendiente", async () => {
  const reader = readerFalso();
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  const cliente = response.body.getReader();
  await esperar(() => reader.tieneLecturaPendiente);
  await cliente.cancel();
  await esperar(() => env.summaries.length === 1);

  assert.equal(resumen(env).motivoCierre, "cancelacion_cliente");
  assert.equal(reader.cancelaciones, 1);
  assert.equal(reader.liberaciones, 1);
});

test("privada: un error real de lectura conserva el motivo y cuenta releaseLock fallido", async () => {
  const reader = readerFalso({ errorLiberacion: true });
  reader.fail(new Error("fallo upstream"));
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  await leerHastaFin(response);
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.equal(metrics.motivoCierre, "error");
  assert.equal(metrics.erroresProcesamiento, 1);
  assert.equal(metrics.erroresLimpieza, 1);
  assert.equal(reader.liberaciones, 1);
  assert.ok(env.warnings.some(([message]) => String(message).includes("error durante stream")));
});

test("privada: el mismo fallo de lectura y cancelación no se cuenta dos veces", async () => {
  const error = new Error("fallo upstream compartido");
  const reader = readerFalso({ cancelar: "same-error" });
  reader.fail(error);
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  await leerHastaFin(response);
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.equal(metrics.erroresProcesamiento, 1);
  assert.equal(metrics.erroresLimpieza, 0);
});

test("privada: mide autenticación fallida y conserva la respuesta 503", async () => {
  const reader = readerFalso();
  const env = entornoPrivado(reader, {}, {
    obtenerSesion: async () => { throw new Error("sesión simulada falló"); },
  });
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.deepEqual(body, { ok: false });
  const metrics = resumen(env);
  assert.ok(Number.isFinite(metrics.duracionAutenticacionMs));
  assert.ok(metrics.duracionAutenticacionMs >= 0);
});

test("privada: registra duración de autenticación exitosa", async () => {
  const reader = readerFalso();
  reader.finish();
  const env = entornoPrivado(reader);
  const response = await env.handler(new Request("http://localhost/api/turnos/eventos"));
  await leerHastaFin(response);
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.ok(Number.isFinite(metrics.duracionAutenticacionMs));
  assert.ok(metrics.duracionAutenticacionMs >= 0);
});

test("privada: no ejecuta decodificación ni parseo diagnóstico", () => {
  assert.doesNotMatch(privateSource, /new TextDecoder|JSON\.parse|observarChunkSse/);
  assert.match(privateSource, /controller\.enqueue\(value\)/);
});

test("pública: cancelación durante read no se cuenta como error de procesamiento", async () => {
  const reader = readerFalso({ cancelar: "reject" });
  const env = entornoPublico(reader, async () => []);
  const abort = new AbortController();
  const response = await env.handler(requestPublica(abort.signal));
  const cliente = response.body.getReader();
  await cliente.read(); // Estado inicial.
  await esperar(() => reader.tieneLecturaPendiente);
  abort.abort();
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.equal(metrics.motivoCierre, "cancelacion_cliente");
  assert.equal(metrics.erroresProcesamiento, 0);
  assert.equal(metrics.erroresLimpieza, 0);
});

test("pública: emite resumen acotado con cancelación y lectura upstream pendientes", async () => {
  const reader = readerFalso({ cancelar: "pending" });
  const env = entornoPublico(reader, async () => []);
  const response = await env.handler(requestPublica());
  const cliente = response.body.getReader();
  await cliente.read();
  await esperar(() => reader.tieneLecturaPendiente);

  env.timers.fire(240_000);
  await esperar(() => env.timers.timers.size === 1);
  env.timers.fire(1_000);
  await esperar(() => env.summaries.length === 1);
  while (!(await cliente.read()).done) { /* drenar el stream cerrado */ }

  const snapshot = structuredClone(resumen(env));
  assert.equal(snapshot.limpiezaIncompleta, true);
  assert.deepEqual(snapshot.limpiezaPendiente, ["cancelacion_upstream", "lectura_upstream"]);

  reader.fail(new Error("lectura tardía"));
  reader.rechazarCancelacion(new Error("cancelación tardía"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(env.summaries[0].details, snapshot);
  assert.equal(reader.liberaciones, 1);
});

test("pública: timeout con Redis pendiente registra snapshot y no lo modifica al finalizar después", async () => {
  const reader = readerFalso();
  let calls = 0;
  let observerPendiente;
  let resolverOperacion;
  let marcarIniciada;
  const operacionIniciada = new Promise((resolve) => { marcarIniciada = resolve; });
  const env = entornoPublico(reader, (observer) => {
    calls++;
    if (calls === 1) {
      observer({ categoria: "redis", operacion: "public_calls_lrange", estado: "iniciada" });
      observer({ categoria: "redis", operacion: "public_calls_lrange", estado: "completada", duracionOperacionMs: 2 });
      return Promise.resolve([]);
    }
    observerPendiente = observer;
    observer({ categoria: "redis", operacion: "public_calls_lrange", estado: "iniciada" });
    marcarIniciada();
    return new Promise((resolve) => { resolverOperacion = resolve; });
  });
  const response = await env.handler(requestPublica());
  const cliente = response.body.getReader();
  await cliente.read(); // Estado inicial.

  const frame = new TextEncoder().encode(`data: message,canal,${JSON.stringify(eventosDe("llamar"))}\n\n`);
  const corte = Math.floor(frame.byteLength / 2);
  reader.push(frame.slice(0, corte));
  await esperar(() => !reader.tieneLecturaPendiente);
  await esperar(() => reader.tieneLecturaPendiente);
  reader.push(frame.slice(corte));
  await operacionIniciada;
  env.timers.fire();
  await esperar(() => env.summaries.length === 1);

  const snapshot = resumen(env);
  assert.equal(snapshot.motivoCierre, "timeout");
  assert.equal(snapshot.eventosRecibidos, 1);
  assert.equal(snapshot.eventosLlamar, 1);
  assert.equal(snapshot.procesamientoEventos.iniciadas, 1);
  assert.equal(snapshot.procesamientoEventos.pendientes, 1);
  assert.equal(snapshot.llamadasObtenerLlamadosPublicos.iniciadas, 2);
  assert.equal(snapshot.llamadasObtenerLlamadosPublicos.completadas, 1);
  assert.equal(snapshot.llamadasObtenerLlamadosPublicos.pendientes, 1);
  assert.deepEqual(snapshot.redisOperaciones.public_calls_lrange, {
    iniciadas: 2,
    completadas: 1,
    fallidas: 0,
    pendientes: 1,
    duracionCompletadasMs: 2,
    duracionFallidasMs: 0,
  });

  observerPendiente({ categoria: "redis", operacion: "public_calls_lrange", estado: "completada", duracionOperacionMs: 9 });
  resolverOperacion([]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(env.summaries[0].details, snapshot);
});

test("pública: un error de procesamiento tardío no cambia el resumen emitido", async () => {
  const reader = readerFalso();
  let calls = 0;
  let rechazarOperacion;
  let indicarPendiente;
  const pendiente = new Promise((resolve) => { indicarPendiente = resolve; });
  const env = entornoPublico(reader, (observer) => {
    calls++;
    if (calls === 1) return Promise.resolve([]);
    observer({ categoria: "redis", operacion: "public_calls_lrange", estado: "iniciada" });
    indicarPendiente();
    return new Promise((resolve, reject) => { rechazarOperacion = reject; });
  });
  const response = await env.handler(requestPublica());
  const cliente = response.body.getReader();
  await cliente.read();
  const frame = new TextEncoder().encode(`data: message,canal,${JSON.stringify(eventosDe("llamar"))}\n\n`);
  reader.push(frame);
  await pendiente;

  env.timers.fire(240_000);
  await esperar(() => env.timers.timers.size === 1);
  env.timers.fire(1_000);
  await esperar(() => env.summaries.length === 1);
  const snapshot = structuredClone(resumen(env));

  rechazarOperacion(new Error("fallo de Redis tardío"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(env.summaries[0].details, snapshot);
  assert.equal(snapshot.procesamientoEventos.pendientes, 1);
  assert.equal(snapshot.erroresProcesamiento, 0);
});

test("pública: errores de lectura, cancelación con la misma excepción y releaseLock se separan", async () => {
  const reader = readerFalso({ errorLiberacion: true, cancelar: "same-error" });
  reader.fail(new Error("fallo upstream"));
  const env = entornoPublico(reader, async () => []);
  const response = await env.handler(requestPublica());
  await leerHastaFin(response);
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.equal(metrics.motivoCierre, "error");
  assert.equal(metrics.erroresProcesamiento, 1);
  assert.equal(metrics.erroresLimpieza, 1);
  assert.equal(reader.liberaciones, 1);
  assert.ok(env.warnings.some(([message]) => String(message).includes("error leyendo stream")));
});

test("pública: una operación fallida se cuenta una vez y no deja pendientes", async () => {
  const reader = readerFalso();
  let calls = 0;
  const env = entornoPublico(reader, (observer) => {
    calls++;
    if (calls === 1) return Promise.resolve([]);
    observer({ categoria: "redis", operacion: "public_calls_lrange", estado: "iniciada" });
    observer({ categoria: "redis", operacion: "public_calls_lrange", estado: "fallida", duracionOperacionMs: 4 });
    return Promise.reject(new Error("Redis simulado falló"));
  });
  const response = await env.handler(requestPublica());
  const cliente = response.body.getReader();
  await cliente.read();
  const frame = new TextEncoder().encode(`data: message,canal,${JSON.stringify(eventosDe("llamar"))}\n\n`);
  reader.push(frame);
  await esperar(() => calls === 2);
  await esperar(() => reader.tieneLecturaPendiente);
  env.timers.fire();
  await esperar(() => env.summaries.length === 1);

  const metrics = resumen(env);
  assert.equal(metrics.redisOperaciones.public_calls_lrange.iniciadas, 1);
  assert.equal(metrics.redisOperaciones.public_calls_lrange.fallidas, 1);
  assert.equal(metrics.redisOperaciones.public_calls_lrange.pendientes, 0);
  assert.equal(metrics.llamadasObtenerLlamadosPublicos.iniciadas, 2);
  assert.equal(metrics.llamadasObtenerLlamadosPublicos.fallidas, 1);
  assert.equal(metrics.llamadasObtenerLlamadosPublicos.pendientes, 0);
  assert.equal(metrics.procesamientoEventos.fallidas, 1);
  assert.equal(metrics.procesamientoEventos.pendientes, 0);
  assert.equal(metrics.erroresProcesamiento, 1);
});
