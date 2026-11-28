const LaunchedStatusSchema = require("../../database/models/launchedStatus");

/**
 * @type {import("../../typings.d").Command}
 */
module.exports = async (client, interaction) => {
  const deleteMessage = interaction.options.getBoolean("supprimer_message") === true;
  const record = await LaunchedStatusSchema.findOneAndDelete({
    Guild: interaction.guild.id,
  }).lean();

  if (!record) {
    return client.errNormal(
      {
        error: "Aucun panneau de statut automatique n'est actif sur ce serveur.",
        type: "editreply",
      },
      interaction,
    );
  }

  if (deleteMessage) {
    const channel = await interaction.guild.channels
      .fetch(record.ChannelId)
      .catch(() => null);
    if (channel && channel.isTextBased()) {
      await channel.messages.delete(record.MessageId).catch(() => {});
    }
  }

  return client.succNormal(
    {
      text: "La mise à jour automatique du statut Launched a été arrêtée.",
      fields: [
        { name: "📺┆Ancien salon", value: `<#${record.ChannelId}>`, inline: true },
        {
          name: "🗑️┆Message supprimé",
          value: deleteMessage ? "Oui" : "Non",
          inline: true,
        },
      ],
      type: "editreply",
    },
    interaction,
  );
};
