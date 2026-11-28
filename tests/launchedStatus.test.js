const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const mongooseState = {
  readyState: 1,
  updates: [],
  deletes: [],
};

class FakeEmbedBuilder {
  constructor() {
    this.data = { fields: [] };
  }
  setTitle(title) {
    this.data.title = title;
    return this;
  }
  setDescription(description) {
    this.data.description = description;
    return this;
  }
  setColor(color) {
    this.data.color = typeof color === "string" ? parseInt(color.slice(1), 16) : color;
    return this;
  }
  addFields(...fields) {
    this.data.fields.push(...fields.flat());
    return this;
  }
  setFooter(footer) {
    this.data.footer = footer;
    return this;
  }
  setTimestamp(date) {
    this.data.timestamp = date instanceof Date ? date.toISOString() : date;
    return this;
  }
  setThumbnail(url) {
    this.data.thumbnail = { url };
    return this;
  }
  toJSON() {
    return this.data;
  }
}

class FakeActionRowBuilder {
  constructor() {
    this.components = [];
  }
  addComponents(...items) {
    this.components.push(...items.flat());
    return this;
  }
}

class FakeButtonBuilder {
  constructor() {
    this.data = {};
  }
  setCustomId(id) {
    this.data.customId = id;
    return this;
  }
  setLabel(label) {
    this.data.label = label;
    return this;
  }
  setEmoji(emoji) {
    this.data.emoji = emoji;
    return this;
  }
  setStyle(style) {
    this.data.style = style;
    return this;
  }
  setURL(url) {
    this.data.url = url;
    return this;
  }
}

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "discord.js") {
    return {
      EmbedBuilder: FakeEmbedBuilder,
      ActionRowBuilder: FakeActionRowBuilder,
      ButtonBuilder: FakeButtonBuilder,
      ButtonStyle: { Secondary: 2, Link: 5 },
      Events: { ClientReady: "ready" },
      MessageFlags: { Ephemeral: 64 },
    };
  }
  if (request === "mongoose") {
    return {
      Schema: class FakeSchema {},
      model: () => ({
        updateOne: async (filter, update) => {
          mongooseState.updates.push({ filter, update });
        },
        deleteOne: async (filter) => {
          mongooseState.deletes.push(filter);
        },
      }),
      connection: {
        get readyState() {
          return mongooseState.readyState;
        },
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const handlerModule = require("../src/handlers/functions/launchedStatus");
const { helpers } = handlerModule;

test.after(() => {
  Module._load = originalLoad;
});

test("buildStatusEmbed includes Launcher, Bot, Site fields and Discord relative timestamps", () => {
  const checkedAt = new Date("2026-11-28T22:00:00Z");
  const lastChangeAt = new Date("2026-11-28T20:00:00Z");
  const embed = helpers.buildStatusEmbed(
    {
      launcher: {
        state: "online",
        latencyMs: 42,
        version: "v26.1.4",
        sessionsCount: 3,
        detail: "Auth & Sessions OK (42 ms)",
      },
      bot: {
        state: "online",
        wsPing: 28,
        mongoReady: true,
        startedAtUnix: Math.floor(lastChangeAt.getTime() / 1000),
      },
      site: {
        state: "online",
        latencyMs: 31,
        detail: "HTTP 200 (31 ms)",
      },
    },
    {
      siteUrl: "https://launched.infuseting.fr",
      checkedAt,
      lastChangeAt,
      intervalSeconds: 60,
    },
  );

  const json = embed.toJSON();
  assert.equal(json.color, 0x57f287);
  assert.equal(json.fields.length, 4);
  assert.match(json.fields[0].name, /Launcher/);
  assert.match(json.fields[0].value, /v26\.1\.4/);
  assert.match(json.fields[1].name, /Bot/);
  assert.match(json.fields[2].name, /Site/);

  const changeUnix = Math.floor(lastChangeAt.getTime() / 1000);
  const checkedUnix = Math.floor(checkedAt.getTime() / 1000);
  assert.ok(json.fields[3].value.includes(`<t:${changeUnix}:f>`));
  assert.ok(json.fields[3].value.includes(`<t:${changeUnix}:R>`));
  assert.ok(json.fields[3].value.includes(`<t:${checkedUnix}:R>`));
});

test("resolveOverallState escalates to degraded or offline based on worst service", () => {
  assert.equal(
    helpers.resolveOverallState({
      launcher: { state: "online" },
      bot: { state: "degraded" },
      site: { state: "online" },
    }),
    "degraded",
  );
  assert.equal(
    helpers.resolveOverallState({
      launcher: { state: "offline" },
      bot: { state: "online" },
      site: { state: "degraded" },
    }),
    "offline",
  );
});

test("computeStatusKey detects changes in service states and launcher version", () => {
  const base = helpers.computeStatusKey({
    launcher: { state: "online", version: "v26.1.4" },
    bot: { state: "online" },
    site: { state: "online" },
  });
  const same = helpers.computeStatusKey({
    launcher: { state: "online", version: "v26.1.4" },
    bot: { state: "online" },
    site: { state: "online" },
  });
  const versionBump = helpers.computeStatusKey({
    launcher: { state: "online", version: "v26.1.5" },
    bot: { state: "online" },
    site: { state: "online" },
  });
  const outage = helpers.computeStatusKey({
    launcher: { state: "online", version: "v26.1.4" },
    bot: { state: "online" },
    site: { state: "offline" },
  });

  assert.equal(base, same);
  assert.notEqual(base, versionBump);
  assert.notEqual(base, outage);
});

test("refreshGuildPanel edits the tracked message without resending and preserves LastChangeAt when state is unchanged", async (t) => {
  mongooseState.updates.length = 0;
  let edits = 0;
  let sends = 0;

  const mockMessage = {
    edit: async () => {
      edits++;
      return mockMessage;
    },
  };
  const mockChannel = {
    isTextBased: () => true,
    send: async () => {
      sends++;
    },
    messages: {
      fetch: async (id) => {
        assert.equal(id, "msg-1");
        return mockMessage;
      },
    },
  };
  const mockClient = {
    isReady: () => true,
    ws: { status: 0, ping: 19 },
    uptime: 120_000,
    user: { displayAvatarURL: () => "https://cdn.example/avatar.png" },
    guilds: {
      cache: new Map([
        [
          "guild-1",
          {
            channels: {
              cache: new Map([["chan-1", mockChannel]]),
              fetch: async () => mockChannel,
            },
          },
        ],
      ]),
    },
  };

  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/auth/launcher/ready")) {
      return Response.json({ ready: true });
    }
    if (String(url).includes("/sessions")) {
      return Response.json([{ slug: "test" }]);
    }
    if (String(url).includes("api.github.com")) {
      return Response.json({ tag_name: "v26.1.4" });
    }
    return new Response("ok", { status: 200 });
  });

  await handlerModule(mockClient);

  const initialChange = new Date("2026-11-28T10:00:00Z");
  const unchangedResult = await mockClient.launchedStatus.refreshGuildPanel({
    Guild: "guild-1",
    ChannelId: "chan-1",
    MessageId: "msg-1",
    IntervalSeconds: 60,
    LastStatusKey: "online|online|online|v26.1.4",
    LastChangeAt: initialChange,
  });

  assert.equal(unchangedResult.updated, true);
  assert.equal(unchangedResult.changed, false);
  assert.equal(unchangedResult.lastChangeAt.getTime(), initialChange.getTime());
  assert.equal(edits, 1);
  assert.equal(sends, 0);

  const changedResult = await mockClient.launchedStatus.refreshGuildPanel({
    Guild: "guild-1",
    ChannelId: "chan-1",
    MessageId: "msg-1",
    IntervalSeconds: 60,
    LastStatusKey: "offline|online|offline|v26.1.4",
    LastChangeAt: initialChange,
  });

  assert.equal(changedResult.updated, true);
  assert.equal(changedResult.changed, true);
  assert.ok(changedResult.lastChangeAt.getTime() > initialChange.getTime());
  assert.equal(edits, 2);
  assert.equal(sends, 0);
});


test("launcher reports degraded when authentication works but sessions fail", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/auth/launcher/ready")) return Response.json({ ready: true });
    if (String(url).includes("/sessions")) return Response.json({ error: "Unavailable" }, { status: 500 });
    if (String(url).includes("api.github.com")) return Response.json({ tag_name: "v26.1.5" });
    return new Response("ok");
  });
  const client = { isReady: () => true, ws: { status: 0, ping: 10 } };
  await handlerModule(client);
  const { snapshot } = await client.launchedStatus.collectAllStatuses();
  assert.equal(snapshot.launcher.state, "degraded");
  assert.match(snapshot.launcher.detail, /sessions indisponible/i);
  assert.equal(snapshot.site.state, "online");
});

test("launcher distinguishes invalid readiness payloads and total outages", async (t) => {
  let authWorks = false;
  let sessionsWork = true;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).includes("/api/auth/launcher/ready")) return new Response(authWorks ? '{"ready":true}' : 'invalid json');
    if (String(url).includes("/sessions")) return sessionsWork ? Response.json([]) : new Response("error", {status:500});
    return new Response("error", {status:500});
  });
  const client = { isReady: () => true, ws: { status: 0, ping: 10 } };
  await handlerModule(client);
  assert.equal((await client.launchedStatus.collectAllStatuses()).snapshot.launcher.state, "degraded");
  sessionsWork = false;
  assert.equal((await client.launchedStatus.collectAllStatuses()).snapshot.launcher.state, "offline");
  authWorks = true;
  assert.equal((await client.launchedStatus.collectAllStatuses()).snapshot.launcher.state, "degraded");
});
