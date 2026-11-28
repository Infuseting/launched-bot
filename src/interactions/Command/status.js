const Discord = require("discord.js");
const { SlashCommandBuilder, ChannelType } = require("discord.js");

const ADMIN_SUBCOMMANDS = new Set(["setup", "refresh", "stop"]);

module.exports = {
  data: new SlashCommandBuilder()
    .setName("status")
    .setDescription("Afficher et maintenir l'embed de statut en direct des services Launched")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("help")
        .setDescription("Afficher l'aide des commandes de statut Launched"),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("setup")
        .setDescription(
          "Installer ou reconfigurer l'embed auto-actualisé (modifié sans spam)",
        )
        .addChannelOption((option) =>
          option
            .setName("channel")
            .setDescription("Salon où afficher l'embed de statut (défaut : salon actuel)")
            .setRequired(false)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        )
        .addIntegerOption((option) =>
          option
            .setName("interval")
            .setDescription(
              "Intervalle d'actualisation en secondes (30 à 3600, défaut : 60)",
            )
            .setRequired(false)
            .setMinValue(30)
            .setMaxValue(3600),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("refresh")
        .setDescription("Forcer la mise à jour immédiate de l'embed de statut"),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("stop")
        .setDescription("Arrêter la mise à jour automatique du statut")
        .addBooleanOption((option) =>
          option
            .setName("supprimer_message")
            .setDescription("Supprimer aussi le message d'embed existant")
            .setRequired(false),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("view")
        .setDescription("Consulter l'état instantané de Launcher, Bot et Site")
        .addBooleanOption((option) =>
          option
            .setName("publique")
            .setDescription("Afficher la réponse publiquement dans le salon (défaut : privé)")
            .setRequired(false),
        ),
    ),

  /**
   * @param {import("../../typings.d").Client} client
   * @param {Discord.ChatInputCommandInteraction} interaction
   * @param {String[]} args
   */
  run: async (client, interaction, args) => {
    const subcommand = interaction.options.getSubcommand();
    const isPublicView =
      subcommand === "view" && interaction.options.getBoolean("publique") === true;

    await interaction.deferReply({
      flags: isPublicView ? undefined : Discord.MessageFlags.Ephemeral,
      withResponse: true,
    });

    if (ADMIN_SUBCOMMANDS.has(subcommand)) {
      const perms = await client.checkUserPerms(
        {
          flags: [Discord.PermissionsBitField.Flags.ManageGuild],
          perms: [Discord.PermissionsBitField.Flags.ManageGuild],
        },
        interaction,
      );
      if (perms === false) return;
    }

    client.loadSubcommands(client, interaction, args);
  },
};
