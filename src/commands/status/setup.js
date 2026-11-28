const Discord = require("discord.js");
const LaunchedStatusSchema = require("../../database/models/launchedStatus");

/**
 * @type {import("../../typings.d").Command}
 */
module.exports = async (client, interaction) => {
  const targetChannel =
    interaction.options.getChannel("channel") || interaction.channel;
  const intervalSeconds = interaction.options.getInteger("interval") ?? 60;

  if (!targetChannel || !targetChannel.isTextBased()) {
    return client.errNormal(
      {
        error: "Le salon sélectionné doit être un salon textuel.",
        type: "editreply",
      },
      interaction,
    );
  }

  const me = interaction.guild.members.me;
  const botPerms = me ? targetChannel.permissionsFor(me) : null;
  const requiredPerms = [
    Discord.PermissionsBitField.Flags.ViewChannel,
    Discord.PermissionsBitField.Flags.SendMessages,
    Discord.PermissionsBitField.Flags.EmbedLinks,
    Discord.PermissionsBitField.Flags.ReadMessageHistory,
  ];
  if (!botPerms || !botPerms.has(requiredPerms)) {
    return client.errNormal(
      {
        error: `Permissions manquantes dans ${targetChannel} (Voir le salon, Envoyer des messages, Intégrer des liens, Voir l'historique).`,
        type: "editreply",
      },
      interaction,
    );
  }

  const now = new Date();
  const { siteUrl, snapshot } = await client.launchedStatus.collectAllStatuses();
  const statusKey = client.launchedStatus.computeStatusKey(snapshot);
  const existing = await LaunchedStatusSchema.findOne({
    Guild: interaction.guild.id,
  });

  // Reuse existing panel message when reconfiguring the same channel to avoid duplicate embeds.
  let reusableMessage = null;
  let lastChangeAt = now;
  if (existing && existing.ChannelId === targetChannel.id) {
    reusableMessage = await targetChannel.messages
      .fetch(existing.MessageId)
      .catch(() => null);
    if (reusableMessage && existing.LastStatusKey === statusKey && existing.LastChangeAt) {
      lastChangeAt = existing.LastChangeAt;
    }
  }

  const embed = client.launchedStatus.buildStatusEmbed(snapshot, {
    siteUrl,
    checkedAt: now,
    lastChangeAt,
    intervalSeconds,
  });
  const components = client.launchedStatus.buildStatusComponents(siteUrl, true);

  let panelMessage;
  if (reusableMessage) {
    panelMessage = await reusableMessage.edit({ embeds: [embed], components });
  } else {
    panelMessage = await targetChannel.send({ embeds: [embed], components });
  }

  await LaunchedStatusSchema.findOneAndUpdate(
    { Guild: interaction.guild.id },
    {
      Guild: interaction.guild.id,
      ChannelId: targetChannel.id,
      MessageId: panelMessage.id,
      IntervalSeconds: intervalSeconds,
      LastStatusKey: statusKey,
      LastChangeAt: lastChangeAt,
      LastCheckedAt: now,
      LastReleaseTag: snapshot.launcher.version,
    },
    { upsert: true, new: true },
  );

  return client.succNormal(
    {
      text: reusableMessage
        ? "Le panneau de statut Launched a été reconfiguré sans renvoyer de nouveau message."
        : "Le panneau de statut en direct Launched a été installé.",
      fields: [
        { name: "📺┆Salon", value: `${targetChannel}`, inline: true },
        {
          name: "⏱️┆Fréquence",
          value: `Toutes les **${client.launchedStatus.formatDurationSeconds(intervalSeconds)}**`,
          inline: true,
        },
        {
          name: "🔗┆Message suivi",
          value: `[Voir le message](${panelMessage.url})`,
          inline: true,
        },
      ],
      type: "editreply",
    },
    interaction,
  );
};
