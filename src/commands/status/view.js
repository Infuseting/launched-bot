const LaunchedStatusSchema = require("../../database/models/launchedStatus");

/**
 * @type {import("../../typings.d").Command}
 */
module.exports = async (client, interaction) => {
  const now = new Date();
  const [{ siteUrl, snapshot }, existing] = await Promise.all([
    client.launchedStatus.collectAllStatuses(),
    LaunchedStatusSchema.findOne({ Guild: interaction.guild.id }).lean(),
  ]);

  const statusKey = client.launchedStatus.computeStatusKey(snapshot);
  const lastChangeAt =
    existing && existing.LastStatusKey === statusKey && existing.LastChangeAt
      ? existing.LastChangeAt
      : now;

  const embed = client.launchedStatus.buildStatusEmbed(snapshot, {
    siteUrl,
    checkedAt: now,
    lastChangeAt,
    intervalSeconds: existing?.IntervalSeconds || null,
  });

  return interaction.editReply({
    embeds: [embed],
    components: client.launchedStatus.buildStatusComponents(siteUrl, false),
  });
};
