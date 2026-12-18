const mongoose = require("mongoose");

// Individual saved Google Spreadsheet destinations.
const savedDestinationSchema = new mongoose.Schema(
  {
    spreadsheetUrl: {
      type: String,
      required: true,
      trim: true
    },

    worksheetName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100
    }
  },
  { timestamps: true }
);

// Google Sheets configuration for each business owner.
const googleSheetsConfigurationSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true
    },

    defaultDestination: {
      type: String,
      enum: ["new", "existing"],
      default: "new"
    },

    defaultSavedDestinationId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },

    savedDestinations: {
      type: [savedDestinationSchema],
      default: []
    }
  },
  { timestamps: true, optimisticConcurrency: true }
);

module.exports = mongoose.model(
  "GoogleSheetsConfiguration",
  googleSheetsConfigurationSchema
);