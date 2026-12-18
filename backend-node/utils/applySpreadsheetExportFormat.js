const { REPORT_TYPES } = require("./reportExport");
const {
  QUICK_SALE_COLUMNS,
  ORDER_COLUMNS,
  COMBINED_COLUMNS
} = require("./spreadsheetExportColumns");

// Convert the original report rows to a custom column layout.
const applySpreadsheetExportFormat = (report, savedFormat) => {
  if (!savedFormat) {
    return report.rows;
  }

  const rows = report.rows;
  const formattedRows = rows.slice(0, 4).map(row => [...row]);

  const usesQuickSales = report.reportType === REPORT_TYPES.QUICK_SALES;
  const usesOrders = report.reportType === REPORT_TYPES.ORDERS; 
  const usesCombined = report.reportType === REPORT_TYPES.COMBINED;

  const formatSection = (headerName, originalColumns, selectedColumns) => {
    const headerIndex = rows.findIndex(
      row => row[0] === headerName
    );

    if (headerIndex === -1) {
      throw new Error(`Missing report section: ${headerName}`);
    }

    const selected = selectedColumns.filter(
      column => column.included
    );

    const originalIndexes = new Map(
      originalColumns.map((column, index) => [
        column.key,
        index
      ])
    );

    const sectionRows = [
      selected.map(column => column.label)
    ];

    for (let index = headerIndex + 1; index < rows.length; index++) {
      const row = rows[index];

      // Blank rows mark the end of each data section.
      if (row.length === 0) {
        break;
      }

      // The Quick Sales total is handled separately.
      if (row[0] === "Total Money Received") {
        break;
      }

      sectionRows.push(
        selected.map(column => row[originalIndexes.get(column.key)])
      );
    }

    return sectionRows;
  };

  // Quick Sales section.
  if (usesQuickSales) {

    formattedRows.push(
      ...formatSection(
        "Date Purchased",
        QUICK_SALE_COLUMNS,
        savedFormat.quickSaleColumns
      )
    );

    // Preserve the total when Money Received is included.
    const selectedQuickSaleColumns =
      savedFormat.quickSaleColumns.filter(column => column.included);

    const moneyReceivedIndex = selectedQuickSaleColumns.findIndex(
      column => column.key === "moneyReceived"
    );

    if (moneyReceivedIndex !== -1) {
      const originalTotalRow = rows.find(
        row => row[0] === "Total Money Received"
      );

      if (originalTotalRow) {
        formattedRows.push([]);

        const totalRow = Array(
          Math.max(selectedQuickSaleColumns.length, 2)
        ).fill("");

        const labelIndex = moneyReceivedIndex === 0 ? 1 : 0;

        totalRow[labelIndex] = "Total Money Received";
        totalRow[moneyReceivedIndex] = originalTotalRow[3];

        formattedRows.push(totalRow);
      }
    }
  }

  // Orders & Payments section.
  if (usesOrders) {
    formattedRows.push(
      ...formatSection(
        "Order #",
        ORDER_COLUMNS,
        savedFormat.orderColumns
      )
    );
  }

  // Unified Quick Sales + Orders & Payments section.
  if (usesCombined) {

    const combinedColumns = savedFormat.combinedColumns || [];

    // Prevent outdated combined formats from producing empty exports.
    if (!combinedColumns.some(column => column.included)) {
      throw new Error(
        "The selected combined format must be updated."
      );
    }

    formattedRows.push(
      ...formatSection(
        "Purchase Date",
        COMBINED_COLUMNS,
        combinedColumns
      )
    );

  }

  return formattedRows;
};

module.exports = {
  applySpreadsheetExportFormat
};
