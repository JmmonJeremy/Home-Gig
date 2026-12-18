
const mongoose = require("mongoose");

const columnSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      trim: true
    },
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100
    },
    included: {
      type: Boolean,
      default: true
    }
  },
  { _id: false }
);

const spreadsheetExportFormatSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },

    reportType: {
      type: String,
      enum: [
        "Quick Sales",
        "Orders & Payments",
        "Quick Sales + Orders & Payments"
      ],
      required: true
    },

    formatName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
      default: "My Custom Format"
    },

    quickSaleColumns: {
      type: [columnSchema],
      default: []
    },

    orderColumns: {
      type: [columnSchema],
      default: []
    },

    combinedColumns: {
      type: [columnSchema],
      default: []
    },

    isDefault: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

// Allow multiple saved formats for each owner and report type.
spreadsheetExportFormatSchema.index(
  {
    ownerId: 1,
    reportType: 1,
    createdAt: -1
  },
  {
    name: "owner_report_created"
  }
);

// Only one saved format can be the default
// for each owner and report type.
spreadsheetExportFormatSchema.index(
  {
    ownerId: 1,
    reportType: 1,
    isDefault: 1
  },
  {
    unique: true,
    partialFilterExpression: {
      isDefault: true
    },
    name: "one_default_spreadsheet_export_format_per_report_type"
  }
);

module.exports = mongoose.model(
  "SpreadsheetExportFormat",
  spreadsheetExportFormatSchema
);
