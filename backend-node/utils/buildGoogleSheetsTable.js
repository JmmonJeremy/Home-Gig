const { REPORT_TYPES } = require("./reportExport");

const {
  QUICK_SALE_COLUMNS,
  ORDER_COLUMNS,
  COMBINED_COLUMNS
} = require("./spreadsheetExportColumns");

// Automatic system column included in all Google Sheets exports.
const HOME_GIG_ADDED_AT_LABEL = "Added by - Date Time";

// Optional system column used to preserve worksheet movement history.
const HOME_GIG_MOVED_LABEL = "Moved by Home Gig";

// Validate the selected columns before building a Google Sheets table.
const validateGoogleSheetsColumns = (
  visibleColumns,
  originalColumns
) => {
  const createValidationError = (message) =>
    Object.assign(new Error(message), {
      code: "INVALID_SPREADSHEET_COLUMNS"
    });

  if (
    !Array.isArray(visibleColumns) ||
    visibleColumns.length === 0
  ) {
    throw createValidationError(
      "At least one spreadsheet column must be included."
    );
  }

  const validKeys = new Set(
    originalColumns.map(column => column.key)
  );

  const usedKeys = new Set();

  // Reserve the automatic Home Gig timestamp column name.
  const usedLabels = new Set([
    HOME_GIG_ADDED_AT_LABEL.toLowerCase(),
    HOME_GIG_MOVED_LABEL.toLowerCase()
  ]);

  for (const column of visibleColumns) {
    // Ensure the column belongs to the selected report type.
    if (!column || !validKeys.has(column.key)) {
      throw createValidationError(
        "The selected spreadsheet format contains an invalid column."
      );
    }

    // Prevent the same report field from appearing more than once.
    if (usedKeys.has(column.key)) {
      throw createValidationError(
        "The selected spreadsheet format contains a duplicate column."
      );
    }

    // Require every included column to have a valid heading.
    if (
      typeof column.label !== "string" ||
      !column.label.trim()
    ) {
      throw createValidationError(
        "Every included spreadsheet column must have a name."
      );
    }

    const normalizedLabel =
      column.label.trim().toLowerCase();

    // Prevent use of the reserved Home Gig column name.
    if (
      normalizedLabel ===
      HOME_GIG_ADDED_AT_LABEL.toLowerCase() ||
      normalizedLabel === HOME_GIG_MOVED_LABEL.toLowerCase()
    ) {
      throw createValidationError(
        `"${column.label.trim()}" is reserved for Home Gig. Please use a different column name.`
      );
    }

    // Prevent ambiguous column headings.
    if (usedLabels.has(normalizedLabel)) {
      throw createValidationError(
        `The column name "${column.label}" is used more than once. Please give each included column a unique name.`
      );
    }

    usedKeys.add(column.key);
    usedLabels.add(normalizedLabel);
  }
};

// Build a continuous Google Sheets table using the selected columns.
const buildGoogleSheetsTable = (
  report,
  visibleColumns,
  generatedAt
) => {
  let originalColumns;

  if (report.reportType === REPORT_TYPES.QUICK_SALES) {
    originalColumns = QUICK_SALE_COLUMNS;

  } else if (report.reportType === REPORT_TYPES.ORDERS) {
    originalColumns = ORDER_COLUMNS;

  } else if (report.reportType === REPORT_TYPES.COMBINED) {
    originalColumns = COMBINED_COLUMNS;

  } else {
    throw new Error("Invalid report type.");
  }

  // Validate the selected spreadsheet column configuration.
  validateGoogleSheetsColumns(
    visibleColumns,
    originalColumns
  );

  // Map the original column keys to their positions in each data row.
  const originalIndexes = new Map(
    originalColumns.map((column, index) => [
      column.key,
      index
    ])
  );

  // Build the selected headers and add the automatic timestamp header.
  const headerRow = [
    ...visibleColumns.map(column => column.label),
    HOME_GIG_ADDED_AT_LABEL
  ];

  // Apply the selected column order and append the export timestamp.
  const dataRows = report.dataRows.map(row => [
    ...visibleColumns.map(column =>
      row[originalIndexes.get(column.key)] ?? ""
    ),
    "Home Gig - " + generatedAt
  ]);

  return {
    headerRow,
    dataRows
  };
};

module.exports = {
  HOME_GIG_ADDED_AT_LABEL,
  HOME_GIG_MOVED_LABEL,
  buildGoogleSheetsTable
};