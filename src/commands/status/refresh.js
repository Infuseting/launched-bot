const LaunchedStatusSchema = require("../../database/models/launchedStatus");

/**
 * @type {import("../../typings.d").Command}
 */
module.exports = async (client, interaction) => {
  const record = await LaunchedStatusSchema.findOne({
    Guild: interaction.guild.id,
  }).lean();

  if (!record) {
    return client.errNormal(
      {
        error: "Aucun panneau de statut n'est configuré sur ce serveur. Utilisez `/status setup`.",
        type: "editreply",
      },
      interaction,
    );
  }

  const result = await client.launchedStatus.refreshGuildPanel(record);
  if (!result.updated) {
    if (result.reason === "missing_channel" || result.reason === "missing_message") {
      return client.errNormal(
        {
          error:
            "Le message ou salon de statut suivi n'existe plus et a été retiré. Relancez `/status setup`.",
          type: "editreply",
        },
        interaction,
      );
    }
    return client.errNormal(
      {
        error: "Une actualisation est déjà en cours, réessayez dans quelques secondes.",
        type: "editreply",
      },
      interaction,
    );
  }

  const changeUnix = Math.floor(result.lastChangeAt.getTime() / 1000);
  return client.succNormal(
    {
      text: "L'embed de statut Launched a été mis à jour sur place (aucun message renvoyé).",
      fields: [
        { name: "📺┆Salon", value: `<#${result.channelId}>`, inline: true },
        {
          name: "🕒┆Dernier changement d'état",
          value: `<t:${changeUnix}:R>`,
          inline: true,
        },
      ],
      type: "editreply",
    },
    interaction,
  );
};
