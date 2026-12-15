import test from "node:test";
import assert from "node:assert/strict";
import {
  CoordinadorPestanasTurnero,
  validarMensajeTurnero,
} from "../lib/turnero-coordinacion.ts";

class FakeHub {
  channels = new Map();

  createChannel(name) {
    const listeners = new Set();
    const channel = {
      addEventListener(type, listener) {
        if (type === "message") listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === "message") listeners.delete(listener);
      },
      postMessage: (message) => {
        for (const entry of this.channels.get(name) ?? []) {
          if (entry !== channel && !entry.closed) {
            queueMicrotask(() => {
              for (const listener of entry.listeners) listener({ data: structuredClone(message) });
            });
          }
        }
      },
      close: () => {
        channel.closed = true;
        this.channels.set(name, (this.channels.get(name) ?? []).filter((entry) => entry !== channel));
      },
      listeners,
      closed: false,
    };
    this.channels.set(name, [...(this.channels.get(name) ?? []), channel]);
    return channel;
  }

  send(name, message) {
    for (const entry of this.channels.get(name) ?? []) {
      if (!entry.closed) {
        queueMicrotask(() => {
          for (const listener of entry.listeners) listener({ data: structuredClone(message) });
        });
      }
    }
  }

  sendTo(channel, message) {
    if (!channel || channel.closed) return;
    queueMicrotask(() => {
      for (const listener of channel.listeners) listener({ data: structuredClone(message) });
    });
  }
}

class FakeLocks {
  held = new Set();
  acquisitions = [];

  request(name, options, callback) {
    assert.deepEqual(options, { mode: "exclusive", ifAvailable: true });
    this.acquisitions.push(name);
    if (this.held.has(name)) return Promise.resolve().then(() => callback(null));
    this.held.add(name);
    return Promise.resolve()
      .then(() => callback({ name }))
      .finally(() => this.held.delete(name));
  }
}

class FakeBrowser {
  listeners = new Map();
  timers = new Map();
  nextTimer = 1;
  visible = true;
  epoch = 0;

  constructor({ locks = new FakeLocks(), hub = new FakeHub(), hasLocks = true, hasChannel = true } = {}) {
    this.locks = hasLocks ? locks : undefined;
    this.hub = hub;
    this.channels = [];
    this.createChannel = hasChannel ? (name) => {
      const channel = hub.createChannel(name);
      this.channels.push({ name, channel });
      return channel;
    } : undefined;
  }

  environment() {
    return {
      locks: this.locks,
      createChannel: this.createChannel,
      visible: () => this.visible,
      addLifecycleListener: (type, listener) => {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
      },
      removeLifecycleListener: (type, listener) => this.listeners.get(type)?.delete(listener),
      setTimeout: (callback, delayMs) => this.addTimer(callback, delayMs, false),
      clearTimeout: (handle) => this.timers.delete(handle),
      setInterval: (callback, delayMs) => this.addTimer(callback, delayMs, true),
      clearInterval: (handle) => this.timers.delete(handle),
      createEpoch: () => `epoch-${++this.epoch}`,
    };
  }

  addTimer(callback, delayMs, interval) {
    const id = this.nextTimer++;
    this.timers.set(id, { callback, delayMs, interval });
    return id;
  }

  runTimers(delayMs) {
    for (const [id, timer] of [...this.timers]) {
      if (timer.delayMs !== delayMs) continue;
      if (!timer.interval) this.timers.delete(id);
      timer.callback();
    }
  }

  setVisibility(visible) {
    this.visible = visible;
    for (const listener of this.listeners.get("visibilitychange") ?? []) listener();
  }

  sendChannelMessage(name, message) {
    const entry = this.channels.find((item) => item.name === name);
    this.hub.sendTo(entry?.channel, message);
  }
}

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

function createCoordinator(scope, browser, events = []) {
  return new CoordinadorPestanasTurnero(scope, {
    environment: browser.environment(),
    heartbeatMs: 50,
    retryMs: 10,
    onEvent: (event) => events.push(event),
  });
}

function sharedTabs(count, options = {}) {
  const locks = new FakeLocks();
  const hub = new FakeHub();
  return Array.from({ length: count }, () => new FakeBrowser({ ...options, locks, hub }));
}

test("two simultaneous tabs elect one leader and one follower", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const a = createCoordinator("visitas", browserA);
  const b = createCoordinator("visitas", browserB);
  a.iniciar();
  b.iniciar();
  await flush();

  assert.equal([a, b].filter((item) => item.estado === "leader").length, 1);
  assert.equal([a, b].filter((item) => item.estado === "follower").length, 1);
  assert.equal(browserA.locks.held.size, 1);

  await Promise.all([a.detener(), b.detener()]);
});

test("a new leader defers its initial snapshot until its SSE connection is reconciled", async () => {
  const browser = sharedTabs(1)[0];
  const events = [];
  const coordinator = createCoordinator("visitas", browser, events);

  coordinator.iniciar();
  await flush();

  assert.equal(coordinator.estado, "leader");
  assert.equal(events.some((event) => event.type === "snapshot-required" && event.reason === "startup"), false);
  await coordinator.detener();
});

test("three simultaneous tabs still have one leader", async () => {
  const browsers = sharedTabs(3);
  const tabs = browsers.map((browser) => createCoordinator("analistas", browser));
  tabs.forEach((tab) => tab.iniciar());
  await flush();

  assert.equal(tabs.filter((tab) => tab.estado === "leader").length, 1);
  assert.equal(browsers[0].locks.held.size, 1);

  await Promise.all(tabs.map((tab) => tab.detener()));
});

test("lock release allows a follower to become the next leader", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const a = createCoordinator("visitas", browserA);
  const b = createCoordinator("visitas", browserB);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;

  await leader.detener();
  browserA.runTimers(10);
  browserB.runTimers(10);
  await flush();

  assert.equal(follower.estado, "leader");
  await follower.detener();
});

test("closing a follower does not release the leader's lock", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const a = createCoordinator("visitas", browserA);
  const b = createCoordinator("visitas", browserB);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;

  await follower.detener();
  assert.equal(leader.estado, "leader");
  assert.equal(browserA.locks.held.size, 1);
  await leader.detener();
});

test("hiding the leader releases the lock and visible follower succeeds it", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const a = createCoordinator("visitas", browserA);
  const b = createCoordinator("visitas", browserB);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;

  const leaderBrowser = leader === a ? browserA : browserB;
  const followerBrowser = follower === a ? browserA : browserB;
  leaderBrowser.setVisibility(false);
  await flush();
  assert.equal(browserA.locks.held.size, 0);
  leaderBrowser.setVisibility(true);
  await flush();
  leaderBrowser.runTimers(10);
  followerBrowser.runTimers(10);
  await flush();

  assert.equal([a, b].filter((item) => item.estado === "leader").length, 1);
  await Promise.all([a.detener(), b.detener()]);
});

test("leader heartbeats do not let a follower steal an active lock", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const a = createCoordinator("visitas", browserA);
  const b = createCoordinator("visitas", browserB);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;

  browserA.runTimers(50);
  browserB.runTimers(50);
  await flush();
  browserA.runTimers(10);
  browserB.runTimers(10);
  await flush();
  assert.equal(leader.estado, "leader");
  assert.equal(follower.estado, "follower");
  assert.equal(browserA.locks.held.size, 1);

  await Promise.all([a.detener(), b.detener()]);
});

test("sequence duplicates and old messages are discarded; gaps request a snapshot", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const events = [];
  const a = createCoordinator("visitas", browserA, events);
  const b = createCoordinator("visitas", browserB, events);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;
  const browser = follower === a ? browserA : browserB;
  const channelName = "consulnet-turnero:private:v1:channel:visitas";
  assert.equal(follower.epoca, leader.epoca);
  assert.equal(leader.publicarInvalidacion("llamar"), true);
  await flush();
  const beforeOld = events.length;
  browser.sendChannelMessage(channelName, {
    type: "EVENT_INVALIDATE", scope: "visitas", epoch: leader.epoca,
    sequence: 1, queue: "visitas", action: "llamar",
  });
  await flush();
  assert.equal(events.length, beforeOld);

  browser.sendChannelMessage(channelName, { type: "HEARTBEAT", scope: "visitas", epoch: leader.epoca, sequence: 3 });
  await flush();
  assert.ok(events.some((event) => event.type === "snapshot-required" && event.reason === "sequence_gap"));
  const beforeOldEpoch = events.filter((event) => event.type === "snapshot-required").length;
  browser.sendChannelMessage(channelName, { type: "HEARTBEAT", scope: "visitas", epoch: "epoch-old", sequence: 99 });
  await flush();
  assert.equal(follower.epoca, leader.epoca);
  assert.equal(events.filter((event) => event.type === "snapshot-required").length, beforeOldEpoch);

  await Promise.all([a.detener(), b.detener()]);
});

test("a new leader epoch waits for the leader's confirmed snapshot before refreshing followers", async () => {
  const browsers = sharedTabs(3);
  const events = [];
  const tabs = browsers.map((browser) => createCoordinator("analistas", browser, events));
  tabs.forEach((tab) => tab.iniciar());
  await flush();
  const previousLeader = tabs.find((tab) => tab.estado === "leader");
  const previousEpoch = previousLeader.epoca;
  await previousLeader.detener();
  browsers.forEach((browser) => browser.runTimers(10));
  await flush();

  const nextLeader = tabs.find((tab) => tab.estado === "leader");
  const observer = tabs.find((tab) => tab !== previousLeader && tab !== nextLeader);
  assert.ok(nextLeader);
  assert.notEqual(nextLeader.epoca, previousEpoch);
  assert.equal(observer.estado, "follower");
  assert.equal(observer.epoca, nextLeader.epoca);
  assert.equal(events.some((event) => event.type === "snapshot-required" && event.reason === "leader_changed"), false);
  await Promise.all(tabs.filter((tab) => tab !== previousLeader).map((tab) => tab.detener()));
});

test("a paused follower ignores ordinary invalidation and leader messages", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const events = [];
  const a = createCoordinator("visitas", browserA, events);
  const b = createCoordinator("visitas", browserB, events);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;
  follower.notificarCierreSesion();
  await flush();
  assert.equal(follower.estado, "paused");
  const before = events.filter((event) => event.type === "snapshot-required").length;

  const channelName = "consulnet-turnero:private:v1:channel:visitas";
  browserA.hub.send(channelName, {
    type: "EVENT_INVALIDATE", scope: "visitas", epoch: "untrusted-epoch",
    sequence: 9, queue: "visitas", action: "llamar",
  });
  browserA.hub.send(channelName, {
    type: "LEADER_HELLO", scope: "visitas", epoch: "untrusted-epoch", sequence: 0,
  });
  await flush();

  assert.equal(follower.estado, "paused");
  assert.notEqual(follower.epoca, "untrusted-epoch");
  assert.equal(events.filter((event) => event.type === "snapshot-required").length, before);
  assert.equal(events.filter((event) => event.type === "message" && event.message.type === "EVENT_INVALIDATE").length, 0);
  await Promise.all([a.detener(), b.detener()]);
});

test("resume after session validation is the only way out of the paused state", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const events = [];
  const a = createCoordinator("visitas", browserA, events);
  const b = createCoordinator("visitas", browserB, events);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;
  follower.notificarCambioSesion();
  await flush();
  assert.equal(follower.estado, "paused");

  follower.reanudarTrasValidarSesion();
  await flush();
  assert.ok(follower.estado === "follower" || follower.estado === "leader");
  assert.equal(events.some((event) => event.type === "snapshot-required" && event.reason === "resume"), false);

  await Promise.all([a.detener(), b.detener()]);
});

test("a delayed hello from a retired leader cannot replace the confirmed epoch", async () => {
  const browsers = sharedTabs(3);
  const events = [];
  const tabs = browsers.map((browser) => createCoordinator("analistas", browser, events));
  tabs.forEach((tab) => tab.iniciar());
  await flush();
  const oldLeader = tabs.find((tab) => tab.estado === "leader");
  const oldEpoch = oldLeader.epoca;
  await oldLeader.detener();
  browsers.forEach((browser) => browser.runTimers(10));
  await flush();
  const currentLeader = tabs.find((tab) => tab.estado === "leader");
  const observer = tabs.find((tab) => tab !== oldLeader && tab !== currentLeader);
  assert.ok(currentLeader);
  assert.notEqual(currentLeader.epoca, oldEpoch);
  assert.equal(observer.epoca, currentLeader.epoca);
  const snapshotsBeforeStaleHello = events.filter((event) => event.type === "snapshot-required").length;

  browsers[0].hub.send("consulnet-turnero:private:v1:channel:analistas", {
    type: "LEADER_HELLO", scope: "analistas", epoch: oldEpoch, sequence: 0,
  });
  await flush();

  assert.equal(observer.epoca, currentLeader.epoca);
  assert.equal(events.filter((event) => event.type === "snapshot-required").length, snapshotsBeforeStaleHello);
  await Promise.all(tabs.filter((tab) => tab !== oldLeader).map((tab) => tab.detener()));
});

test("visitas and analistas use independent locks and channels", async () => {
  const browser = new FakeBrowser();
  const visits = createCoordinator("visitas", browser);
  const analysts = createCoordinator("analistas", browser);
  visits.iniciar();
  analysts.iniciar();
  await flush();

  assert.equal(visits.estado, "leader");
  assert.equal(analysts.estado, "leader");
  assert.deepEqual(new Set(browser.locks.acquisitions), new Set([
    "consulnet-turnero:private:v1:lock:visitas",
    "consulnet-turnero:private:v1:lock:analistas",
  ]));

  await Promise.all([visits.detener(), analysts.detener()]);
});

test("session end pauses leader and follower without echoing messages", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const a = createCoordinator("visitas", browserA);
  const b = createCoordinator("visitas", browserB);
  a.iniciar();
  b.iniciar();
  await flush();
  const leader = a.estado === "leader" ? a : b;
  const follower = leader === a ? b : a;

  follower.notificarCierreSesion();
  await flush();
  assert.equal(leader.estado, "paused");
  assert.equal(follower.estado, "paused");
  assert.equal(browserA.locks.held.size, 0);

  await Promise.all([a.detener(), b.detener()]);
});

test("session messages cross private scopes but never carry turn data", async () => {
  const [browserA, browserB] = sharedTabs(2);
  const visitsEvents = [];
  const analystsEvents = [];
  const visits = createCoordinator("visitas", browserA, visitsEvents);
  const analysts = createCoordinator("analistas", browserB, analystsEvents);
  visits.iniciar();
  analysts.iniciar();
  await flush();

  visits.notificarCambioSesion();
  await flush();
  assert.equal(visits.estado, "paused");
  assert.equal(analysts.estado, "paused");
  assert.ok(analystsEvents.some((event) => event.type === "message" && event.message.type === "SESSION_CHANGED"));

  await Promise.all([visits.detener(), analysts.detener()]);
});

test("missing Web Locks or BroadcastChannel uses the unsupported fallback", () => {
  const noLocks = new FakeBrowser({ hasLocks: false });
  const a = createCoordinator("visitas", noLocks);
  a.iniciar();
  assert.equal(a.estado, "unavailable");

  const noChannel = new FakeBrowser({ hasChannel: false });
  const b = createCoordinator("visitas", noChannel);
  b.iniciar();
  assert.equal(b.estado, "unavailable");

  void a.detener();
  void b.detener();
});

test("invalid messages, wrong scopes, and messages with turn data are rejected", () => {
  assert.equal(validarMensajeTurnero({ type: "LEADER_HELLO", scope: "visitas", epoch: "e", sequence: 0 }, "visitas"), true);
  assert.equal(validarMensajeTurnero({ type: "LEADER_HELLO", scope: "analistas", epoch: "e", sequence: 0 }, "visitas"), false);
  assert.equal(validarMensajeTurnero({ type: "LEADER_HELLO", scope: "visitas", epoch: "e", sequence: 1 }, "visitas"), false);
  assert.equal(validarMensajeTurnero({ type: "EVENT_INVALIDATE", scope: "visitas", epoch: "e", sequence: 1, queue: "analistas" }, "visitas"), false);
  assert.equal(validarMensajeTurnero({ type: "EVENT_INVALIDATE", scope: "visitas", epoch: "e", sequence: 1, queue: "visitas", document: "private" }, "visitas"), false);
  assert.equal(validarMensajeTurnero({ type: "SESSION_CHANGED", scope: "visitas", epoch: null, caja: "Caja 2" }, "visitas"), false);
  assert.equal(validarMensajeTurnero(null, "visitas"), false);
});

test("explicit snapshot requests notify the consumer and are scope-bound", async () => {
  const browser = new FakeBrowser();
  const events = [];
  const follower = createCoordinator("visitas", browser, events);
  follower.iniciar();
  follower.solicitarSnapshot("manual");
  await flush();

  assert.ok(events.some((event) => event.type === "snapshot-required" && event.reason === "manual"));
  await follower.detener();
});
