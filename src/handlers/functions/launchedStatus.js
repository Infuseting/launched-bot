const Discord = require("discord.js");
const mongoose = require("mongoose");
const LaunchedStatusSchema = require("../../database/models/launchedStatus");

const DEFAULT_SITE_URL = "https://launched.infuseting.fr";
const DEFAULT_GITHUB_REPO = "Infuseting/launched";
const PROBE_TIMEOUT_MS = 8000;
const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;
const TICK_INTERVAL_MS = 15 * 1000;
const BUTTON_COOLDOWN_MS = 15 * 1000;

const COLORS = {
  online: "#57F287",
  degraded: "#F59E0B",
  offline: "#ED4245",
};

const STATE_BADGE = {
  online: "🟢 Opérationnel",
  degraded: "🟡 Dégradé",
  offline: "🔴 Hors ligne",
};

const STATE_SEVERITY = {
  online: 0,
  degraded: 1,
  offline: 2,
};

let releaseCache = {
  repo: null,
  version: null,
  checkedAt: 0,
};

function getSiteUrl() {
  const raw = (process.env.LAUNCHED_SITE_URL || DEFAULT_SITE_URL).trim();
  return raw.replace(/\/+$/, "");
}

function getGithubRepo() {
  return (process.env.LAUNCHED_GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
}

function formatDurationSeconds(seconds) {
  if (seconds < 60) return `${seconds} s`;
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return `${hours} h`;
  }
  if (seconds % 60 === 0) {
    return `${seconds / 60} min`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins} min ${rem} s`;
}

async function timedFetch(url, options = {}) {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return {
      ok: response.ok,
      status: response.status,
      latencyMs: Date.now() - started,
      response,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      response: null,
      error: error?.name === "TimeoutError" ? "Timeout" : error?.message || "Erreur réseau",
    };
  }
}

async function fetchLatestLauncherRelease() {
  const repo = getGithubRepo();
  const now = Date.now();
  if (
    releaseCache.repo === repo &&
    releaseCache.version &&
    now - releaseCache.checkedAt < RELEASE_CACHE_TTL_MS
  ) {
    return releaseCache.version;
  }

  const res = await timedFetch(
    `https://api.github.com/repos/${repo}/releases/latest`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "launched-bot-status",
      },
    },
  );
  if (res.ok && res.response) {
    try {
      const json = await res.response.json();
      if (typeof json?.tag_name === "string" && json.tag_name.trim()) {
        releaseCache = {
          repo,
          version: json.tag_name.trim(),
          checkedAt: now,
        };
        return releaseCache.version;
      }
    } catch {
      // Keep previously cached release version if JSON parsing fails.
    }
  }
  return releaseCache.repo === repo ? releaseCache.version : null;
}

async function checkSiteStatus(siteUrl) {
  const probe = await timedFetch(`${siteUrl}/`, { method: "GET" });
  if (probe.response) {
    if (probe.status >= 200 && probe.status < 400) {
      return {
        state: "online",
        latencyMs: probe.latencyMs,
        detail: `HTTP ${probe.status} (${probe.latencyMs} ms)`,
      };
    }
    if (probe.status >= 400 && probe.status < 500) {
      return {
        state: "degraded",
        latencyMs: probe.latencyMs,
        detail: `HTTP ${probe.status} (${probe.latencyMs} ms)`,
      };
    }
    return {
      state: "offline",
      latencyMs: probe.latencyMs,
      detail: `HTTP ${probe.status} (${probe.latencyMs} ms)`,
    };
  }

  return {
    state: "offline",
    latencyMs: probe.latencyMs,
    detail: probe.error || "Injoignable",
  };
}

async function checkLauncherStatus(siteUrl) {
  const [readyProbe, sessionsProbe, releaseVersion] = await Promise.all([
    timedFetch(`${siteUrl}/api/auth/launcher/ready`, { method: "GET" }),
    timedFetch(`${siteUrl}/sessions`, { method: "GET" }),
    fetchLatestLauncherRelease(),
  ]);

  let readyOk = false;
  if (readyProbe.response && readyProbe.ok) {
    try {
      const json = await readyProbe.response.json();
      readyOk = Boolean(json?.ready);
    } catch {
      readyOk = false;
    }
  }

  let sessionsCount = null;
  let sessionsOk = false;
  if (sessionsProbe.response && sessionsProbe.ok) {
    try {
      const list = await sessionsProbe.response.json();
      if (Array.isArray(list)) {
        sessionsOk = true;
        sessionsCount = list.length;
      }
    } catch {
      sessionsOk = false;
    }
  }

  const latencyMs = readyProbe.latencyMs;

  let state = "offline";
  let summary = readyProbe.error || `HTTP ${readyProbe.status || "?"}`;

  if (readyOk && sessionsOk) {
    state = "online";
    summary = `Auth & Sessions OK (${latencyMs} ms)`;
  } else if (readyOk || sessionsOk || readyProbe.status === 503) {
    state = "degraded";
    summary = readyOk
      ? `Flux sessions indisponible (${sessionsProbe.status || sessionsProbe.error})`
      : `Auth / BDD indisponible (HTTP ${readyProbe.status || readyProbe.error})`;
  } else if (readyProbe.response) {
    state = "offline";
    summary = `API Launcher HTTP ${readyProbe.status}`;
  }

  return {
    state,
    latencyMs,
    version: releaseVersion,
    sessionsCount,
    detail: summary,
  };
}

function checkBotStatus(client) {
  const wsReady = Boolean(client?.isReady?.() && client?.ws?.status === 0);
  const mongoReady = mongoose.connection.readyState === 1;
  const wsPing =
    typeof client?.ws?.ping === "number" && client.ws.ping >= 0
      ? Math.round(client.ws.ping)
      : null;
  const uptimeMs = typeof client?.uptime === "number" ? client.uptime : 0;
  const startedAtUnix = uptimeMs > 0 ? Math.floor((Date.now() - uptimeMs) / 1000) : null;

  let state = "offline";
  if (wsReady && mongoReady) {
    state = "online";
  } else if (wsReady || mongoReady) {
    state = "degraded";
  }

  return {
    state,
    wsPing,
    mongoReady,
    startedAtUnix,
  };
}

function computeStatusKey(snapshot) {
  return [
    snapshot.launcher.state,
    snapshot.bot.state,
    snapshot.site.state,
    snapshot.launcher.version || "",
  ].join("|");
}

function resolveOverallState(snapshot) {
  const severities = [
    STATE_SEVERITY[snapshot.launcher.state],
    STATE_SEVERITY[snapshot.bot.state],
    STATE_SEVERITY[snapshot.site.state],
  ];
  const worst = Math.max(...severities);
  if (worst === 0) return "online";
  if (worst === 1) return "degraded";
  return "offline";
}

function buildStatusEmbed(snapshot, options = {}) {
  const checkedAt = options.checkedAt instanceof Date ? options.checkedAt : new Date();
  const lastChangeAt =
    options.lastChangeAt instanceof Date ? options.lastChangeAt : checkedAt;
  const intervalSeconds = options.intervalSeconds || null;
  const siteUrl = options.siteUrl || getSiteUrl();

  const checkedUnix = Math.floor(checkedAt.getTime() / 1000);
  const changeUnix = Math.floor(lastChangeAt.getTime() / 1000);
  const overall = resolveOverallState(snapshot);

  const summaryLine =
    overall === "online"
      ? "✅ **Tous les services Launched sont opérationnels.**"
      : overall === "degraded"
        ? "⚠️ **Certains services Launched fonctionnent en mode dégradé.**"
        : "🚨 **Un ou plusieurs services Launched sont actuellement hors ligne.**";

  const launcherLines = [
    `**État :** ${STATE_BADGE[snapshot.launcher.state]}`,
    `**API :** ${snapshot.launcher.detail}`,
    snapshot.launcher.version ? `**Version :** \`${snapshot.launcher.version}\`` : null,
    snapshot.launcher.sessionsCount !== null
      ? `**Sessions publiques :** ${snapshot.launcher.sessionsCount}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const botLines = [
    `**État :** ${STATE_BADGE[snapshot.bot.state]}`,
    `**Ping Discord :** ${snapshot.bot.wsPing !== null ? `${snapshot.bot.wsPing} ms` : "N/A"}`,
    `**Base MongoDB :** ${snapshot.bot.mongoReady ? "Connectée" : "Déconnectée"}`,
    snapshot.bot.startedAtUnix ? `**En ligne :** <t:${snapshot.bot.startedAtUnix}:R>` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const siteLines = [
    `**État :** ${STATE_BADGE[snapshot.site.state]}`,
    `**Réponse :** ${snapshot.site.detail}`,
    `**URL :** ${siteUrl}`,
  ].join("\n");

  const trackingLines = [
    `**Dernière mise à jour :** <t:${changeUnix}:f> (<t:${changeUnix}:R>)`,
    `**Dernier contrôle :** <t:${checkedUnix}:R> (<t:${checkedUnix}:T>)`,
    intervalSeconds
      ? `**Fréquence :** mise à jour automatique toutes les **${formatDurationSeconds(intervalSeconds)}** (message édité sans spam)`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const embed = new Discord.EmbedBuilder()
    .setTitle("📡・Statut des services Launched")
    .setDescription(summaryLine)
    .setColor(COLORS[overall])
    .addFields(
      { name: "🚀┆Launcher", value: launcherLines, inline: true },
      { name: "🤖┆Bot Discord", value: botLines, inline: true },
      { name: "🌐┆Site Web", value: siteLines, inline: true },
      { name: "🕒┆Suivi & Actualisation", value: trackingLines, inline: false },
    )
    .setFooter({
      text: "Launched Status • Édition en direct sans nouveau message",
    })
    .setTimestamp(checkedAt);

  const avatarUrl = options.avatarURL || null;
  if (avatarUrl) {
    embed.setThumbnail(avatarUrl);
  }

  return embed;
}

function buildStatusComponents(siteUrl = getSiteUrl(), includeRefresh = true) {
  const row = new Discord.ActionRowBuilder();
  if (includeRefresh) {
    row.addComponents(
      new Discord.ButtonBuilder()
        .setCustomId("Launched_status_refresh")
        .setLabel("Actualiser")
        .setEmoji("🔄")
        .setStyle(Discord.ButtonStyle.Secondary),
    );
  }
  row.addComponents(
    new Discord.ButtonBuilder()
      .setLabel("Ouvrir le site")
      .setEmoji("🌐")
      .setStyle(Discord.ButtonStyle.Link)
      .setURL(siteUrl),
  );
  return [row];
}

async function collectAllStatuses(client) {
  const siteUrl = getSiteUrl();
  const [launcher, site] = await Promise.all([
    checkLauncherStatus(siteUrl),
    checkSiteStatus(siteUrl),
  ]);
  const bot = checkBotStatus(client);
  return { siteUrl, snapshot: { launcher, bot, site } };
}

module.exports = async (client) => {
  const inFlightGuilds = new Set();
  const buttonCooldowns = new Map();

  async function refreshGuildPanel(record, options = {}) {
    if (!record || inFlightGuilds.has(record.Guild)) {
      return { updated: false, reason: "busy" };
    }

    const guild = client.guilds.cache.get(record.Guild);
    if (!guild) {
      return { updated: false, reason: "not_on_shard" };
    }

    inFlightGuilds.add(record.Guild);
    try {
      const channel =
        guild.channels.cache.get(record.ChannelId) ||
        (await guild.channels.fetch(record.ChannelId).catch(() => null));

      if (!channel || !channel.isTextBased()) {
        await LaunchedStatusSchema.deleteOne({ Guild: record.Guild }).catch(() => {});
        return { updated: false, reason: "missing_channel" };
      }

      let message;
      try {
        message = await channel.messages.fetch(record.MessageId);
      } catch (err) {
        if (err?.code === 10008 || err?.code === 10003) {
          await LaunchedStatusSchema.deleteOne({ Guild: record.Guild }).catch(() => {});
          return { updated: false, reason: "missing_message" };
        }
        throw err;
      }

      const now = new Date();
      const { siteUrl, snapshot } = await collectAllStatuses(client);
      const nextKey = computeStatusKey(snapshot);
      const hasChanged = !record.LastStatusKey || record.LastStatusKey !== nextKey;
      const lastChangeAt = hasChanged ? now : record.LastChangeAt || now;

      const embed = buildStatusEmbed(snapshot, {
        siteUrl,
        checkedAt: now,
        lastChangeAt,
        intervalSeconds: record.IntervalSeconds || 60,
        avatarURL: client.user?.displayAvatarURL({ size: 256 }),
      });

      await message.edit({
        embeds: [embed],
        components: buildStatusComponents(siteUrl, true),
      });

      await LaunchedStatusSchema.updateOne(
        { Guild: record.Guild },
        {
          $set: {
            LastStatusKey: nextKey,
            LastChangeAt: lastChangeAt,
            LastCheckedAt: now,
            LastReleaseTag: snapshot.launcher.version,
          },
        },
      );

      return {
        updated: true,
        changed: hasChanged,
        channelId: record.ChannelId,
        messageId: record.MessageId,
        checkedAt: now,
        lastChangeAt,
      };
    } finally {
      inFlightGuilds.delete(record.Guild);
    }
  }

  async function runScheduledTick(force = false) {
    if (mongoose.connection.readyState !== 1 || !client.isReady()) return;

    const records = await LaunchedStatusSchema.find({}).lean();
    const now = Date.now();

    for (const record of records) {
      if (!client.guilds.cache.has(record.Guild)) continue;
      const intervalMs = Math.max(30, record.IntervalSeconds || 60) * 1000;
      const lastChecked = record.LastCheckedAt ? new Date(record.LastCheckedAt).getTime() : 0;
      if (!force && now - lastChecked < intervalMs) continue;

      await refreshGuildPanel(record).catch((err) => {
        console.warn(
          `[LaunchedStatus] Failed updating guild ${record.Guild}:`,
          err?.message || err,
        );
      });
    }
  }

  client.launchedStatus = {
    collectAllStatuses: () => collectAllStatuses(client),
    computeStatusKey,
    buildStatusEmbed: (snapshot, options = {}) =>
      buildStatusEmbed(snapshot, {
        avatarURL: client.user?.displayAvatarURL({ size: 256 }),
        ...options,
      }),
    buildStatusComponents,
    refreshGuildPanel,
    formatDurationSeconds,
    handleRefreshButton: async (interaction) => {
      if (!interaction.guildId) return;
      const now = Date.now();
      const cooldownUntil = buttonCooldowns.get(interaction.guildId) || 0;
      if (now < cooldownUntil) {
        const retryUnix = Math.ceil(cooldownUntil / 1000);
        return interaction.reply({
          content: `⏳ Actualisation récente déjà effectuée. Prochaine actualisation manuelle possible <t:${retryUnix}:R>.`,
          flags: Discord.MessageFlags.Ephemeral,
        });
      }

      buttonCooldowns.set(interaction.guildId, now + BUTTON_COOLDOWN_MS);
      await interaction.deferUpdate();

      const record = await LaunchedStatusSchema.findOne({ Guild: interaction.guildId }).lean();
      if (!record) return;
      await refreshGuildPanel(record).catch((err) => {
        console.warn("[LaunchedStatus] Button refresh error:", err?.message || err);
      });
    },
  };

  if (typeof client.once === "function") {
    client.once(Discord.Events.ClientReady, () => {
      const tick = (force) => {
        void runScheduledTick(force).catch((err) => {
          console.warn("[LaunchedStatus] Scheduled check failed:", err?.message || err);
        });
      };
      setTimeout(() => tick(true), 5000);
      setInterval(() => tick(false), TICK_INTERVAL_MS).unref?.();
    });
  }
};

module.exports.helpers = {
  buildStatusEmbed,
  buildStatusComponents,
  computeStatusKey,
  resolveOverallState,
  formatDurationSeconds,
};
