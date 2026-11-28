const mongoose = require("mongoose");

const Schema = new mongoose.Schema({
  Guild: { type: String, required: true, unique: true },
  ChannelId: { type: String, required: true },
  MessageId: { type: String, required: true },
  IntervalSeconds: { type: Number, default: 60 },
  LastStatusKey: { type: String, default: "" },
  LastChangeAt: { type: Date, default: Date.now },
  LastCheckedAt: { type: Date, default: Date.now },
  LastReleaseTag: { type: String, default: null },
});

module.exports = mongoose.model("launchedStatus", Schema);
