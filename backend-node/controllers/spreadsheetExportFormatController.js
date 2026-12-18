
const mongoose = require("mongoose");
const SpreadsheetExportFormat = require("../models/SpreadsheetExportFormat");
const { REPORT_TYPES } = require("../utils/reportExport");

const {
  QUICK_SALE_COLUMNS,
  ORDER_COLUMNS,
  COMBINED_COLUMNS,
  getOriginalColumns
} = require("../utils/spreadsheetExportColumns");

const validReportTypes = Object.values(REPORT_TYPES);

// Validate the submitted columns.
const validateColumns = (columns, availableColumns) => {
  if (!Array.isArray(columns)) {
    return false;
  }

  const allowedKeys = new Set(
    availableColumns.map(column => column.key)
  );

  const usedKeys = new Set();

  for (const column of columns) {
    if (
      !column ||
      typeof column.key !== "string" ||
      !allowedKeys.has(column.key) ||
      usedKeys.has(column.key) ||
      typeof column.label !== "string" ||
      !column.label.trim() ||
      column.label.trim().length > 100 ||
      typeof column.included !== "boolean"
    ) {
      return false;
    }

    usedKeys.add(column.key);
  }

  // Every supported column must be represented,
  // even when it is hidden.
  if (usedKeys.size !== allowedKeys.size) {
    return false;
  }

  // At least one column must remain visible.
  return columns.some(column => column.included);
};

// Remove any unexpected properties from submitted columns.
const normalizeColumns = (columns) =>
  columns.map(column => ({
    key: column.key,
    label: column.label.trim(),
    included: column.included
  }));

// Validate and prepare a saved format.
const validateFormatData = (body, reportType) => {
  const {
    formatName,
    orderColumns,
    quickSaleColumns,
    combinedColumns,
    isDefault
  } = body || {};

  if (!validReportTypes.includes(reportType)) {
    return {
      error: "Invalid report type."
    };
  }

  if (
    typeof formatName !== "string" ||
    !formatName.trim() ||
    formatName.trim().length > 100 ||
    typeof isDefault !== "boolean"
  ) {
    return {
      error: "Invalid export format settings."
    };
  }

  const usesQuickSales = reportType === REPORT_TYPES.QUICK_SALES;
  const usesOrders = reportType === REPORT_TYPES.ORDERS;
  const usesCombined = reportType === REPORT_TYPES.COMBINED;

  if (
    (usesQuickSales &&
      !validateColumns(quickSaleColumns, QUICK_SALE_COLUMNS)) ||
    (usesOrders &&
      !validateColumns(orderColumns, ORDER_COLUMNS)) ||
    (usesCombined &&
      !validateColumns(combinedColumns, COMBINED_COLUMNS))
  ) {
    return {
      error: "Invalid column selection or order."
    };
  }

  const original = getOriginalColumns(reportType);

  return {
    data: {
      formatName: formatName.trim(),
      
      quickSaleColumns: usesQuickSales
        ? normalizeColumns(quickSaleColumns)
        : original.quickSaleColumns,

      orderColumns: usesOrders
        ? normalizeColumns(orderColumns)
        : original.orderColumns,

      combinedColumns: usesCombined
        ? normalizeColumns(combinedColumns)
        : original.combinedColumns,

      isDefault
    }
  };
};

// Execute default changes in a MongoDB transaction.
// This ensures only one custom format is designated
// as the default for each owner and report type.
const withDefaultTransaction = async (
  ownerId,
  reportType,
  operation
) => {
  const session = await mongoose.startSession();

  try {
    let result;

    await session.withTransaction(async () => {
      // Remove the previous default first.
      await SpreadsheetExportFormat.updateMany(
        {
          ownerId,
          reportType,
          isDefault: true
        },
        {
          $set: {
            isDefault: false
          }
        },
        { session }
      );

      // Create or update the new default.
      result = await operation(session);
    });

    return result;
  } finally {
    await session.endSession();
  }
};

// GET /api/reports/formats
// Retrieve all saved formats belonging to the owner.
const getSpreadsheetExportFormats = async (req, res) => {
  try {
    const savedFormats = await SpreadsheetExportFormat.find({
      ownerId: req.user._id
    })
      .sort({
        reportType: 1,
        formatName: 1,
        createdAt: 1
      })
      .lean();

    // A null ID means the original Home Gig format
    // is currently the default for that report type.
    const defaultFormatIds = {};

    for (const reportType of validReportTypes) {
      const defaultFormat = savedFormats.find(
        format =>
          format.reportType === reportType &&
          format.isDefault
      );

      defaultFormatIds[reportType] =
        defaultFormat ? defaultFormat._id : null;
    }

    res.status(200).json({
      originalColumns: {
        quickSaleColumns: QUICK_SALE_COLUMNS,
        orderColumns: ORDER_COLUMNS,        
        combinedColumns: COMBINED_COLUMNS
      },
      savedFormats,
      defaultFormatIds
    });
  } catch (error) {
    console.error(
      "Failed to retrieve spreadsheet export formats:",
      error.message
    );

    res.status(500).json({
      message: "Unable to retrieve spreadsheet export formats."
    });
  }
};

// POST /api/reports/formats
// Create a new saved format.
const createSpreadsheetExportFormat = async (req, res) => {
  try {
    const { reportType } = req.body || {};

    const validation = validateFormatData(
      req.body,
      reportType
    );

    if (validation.error) {
      return res.status(400).json({
        message: validation.error
      });
    }

    const newFormat = new SpreadsheetExportFormat({
      ownerId: req.user._id,
      reportType,
      ...validation.data
    });

    let savedFormat;

    if (validation.data.isDefault) {
      savedFormat = await withDefaultTransaction(
        req.user._id,
        reportType,
        async (session) => {
          return await newFormat.save({ session });
        }
      );
    } else {
      savedFormat = await newFormat.save();
    }

    res.status(201).json({
      message: "Spreadsheet export format created successfully.",
      savedFormat
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "A conflicting spreadsheet export format already exists."
      });
    }

    console.error(
      "Failed to create spreadsheet export format:",
      error.message
    );

    res.status(500).json({
      message: "Unable to create spreadsheet export format."
    });
  }
};

// PUT /api/reports/formats/:formatId
// Update an existing saved format.
const updateSpreadsheetExportFormat = async (req, res) => {
  try {
    const existingFormat = await SpreadsheetExportFormat.findOne({
      _id: req.params.formatId,
      ownerId: req.user._id
    });

    if (!existingFormat) {
      return res.status(404).json({
        message: "Spreadsheet export format not found."
      });
    }

    // The report type cannot be changed when updating a format.
    const reportType = existingFormat.reportType;

    const validation = validateFormatData(
      req.body,
      reportType
    );

    if (validation.error) {
      return res.status(400).json({
        message: validation.error
      });
    }

    const filter = {
      _id: existingFormat._id,
      ownerId: req.user._id
    };

    let updatedFormat;

    if (validation.data.isDefault) {
      updatedFormat = await withDefaultTransaction(
        req.user._id,
        reportType,
        async (session) => {
          const updated = await SpreadsheetExportFormat.findOneAndUpdate(
            filter,
            {
              $set: validation.data
            },
            {
              returnDocument: "after",
              runValidators: true,
              session
            }
          );

          if (!updated) {
            throw new Error("FORMAT_NOT_FOUND");
          }

          return updated;
        }
      );
    } else {
      updatedFormat = await SpreadsheetExportFormat.findOneAndUpdate(
        filter,
        {
          $set: validation.data
        },
        {
          returnDocument: "after",
          runValidators: true
        }
      );
    }

    if (!updatedFormat) {
      return res.status(404).json({
        message: "Spreadsheet export format not found."
      });
    }

    res.status(200).json({
      message: "Spreadsheet export format updated successfully.",
      savedFormat: updatedFormat
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "A conflicting spreadsheet export format already exists."
      });
    }

    if (error.message === "FORMAT_NOT_FOUND") {
      return res.status(404).json({
        message: "Spreadsheet export format not found."
      });
    }

    console.error(
      "Failed to update Google export format:",
      error.message
    );

    res.status(500).json({
      message: "Unable to update spreadsheet export format."
    });
  }
};

// DELETE /api/reports/formats/:formatId
// Delete one individual saved format.
const deleteSpreadsheetExportFormat = async (req, res) => {
  try {
    const deletedFormat = await SpreadsheetExportFormat.findOneAndDelete({
      _id: req.params.formatId,
      ownerId: req.user._id
    });

    if (!deletedFormat) {
      return res.status(404).json({
        message: "Spreadsheet export format not found."
      });
    }

    res.status(200).json({
      message: "spreadsheet export format deleted successfully.",
      formatId: deletedFormat._id,
      reportType: deletedFormat.reportType
    });
  } catch (error) {
    console.error(
      "Failed to delete spreadsheet export format:",
      error.message
    );

    res.status(500).json({
      message: "Unable to delete spreadsheet export format."
    });
  }
};

// POST /api/reports/formats/:reportType/restore-original
// Restore the original Home Gig format as the default.
// Previously saved custom formats are retained.
const restoreOriginalSpreadsheetExportFormat = async (req, res) => {
  try {
    const reportType = req.params.reportType;

    if (!validReportTypes.includes(reportType)) {
      return res.status(400).json({
        message: "Invalid report type."
      });
    }

    await SpreadsheetExportFormat.updateMany(
      {
        ownerId: req.user._id,
        reportType,
        isDefault: true
      },
      {
        $set: {
          isDefault: false
        }
      }
    );

    res.status(200).json({
      message: "Factory Setting restored.",
      reportType,
      originalFormat: getOriginalColumns(reportType),
      defaultFormatId: null
    });
  } catch (error) {
    console.error(
      "Failed to restore original Factory Setting format:",
      error.message
    );

    res.status(500).json({
      message: "Unable to restore Factory Setting."
    });
  }
};

module.exports = {
  getSpreadsheetExportFormats,
  createSpreadsheetExportFormat,
  updateSpreadsheetExportFormat,
  deleteSpreadsheetExportFormat,
  restoreOriginalSpreadsheetExportFormat
};
