// Identify report rows that already appear in an existing worksheet.
const findPotentialDuplicateRows = (
  existingRows,
  dataRows,
  columnCount,
  headerRowIndex = 0
) => {
  // Compare report values without the automatic export timestamp.
  const createRowKey = row =>
    JSON.stringify(
      Array.from(
        { length: columnCount },
        (_, index) => row[index] ?? ""
      )
    );

  // Exclude introductory metadata, the actual header row,
  // and completely empty worksheet rows.
  const existingRowKeys = new Set(
    existingRows
      .slice(headerRowIndex + 1)
      .filter(row =>
        row.some(value => value !== "" && value != null)
      )
      .map(createRowKey)
  );

  // Identify each potentially duplicate report row.
  const duplicateRows = [];

  dataRows.forEach((row, rowIndex) => {
    if (existingRowKeys.has(createRowKey(row))) {
      duplicateRows.push({
        rowIndex,
        values: row.slice(0, columnCount)
      });
    }
  });

  return {
    matchingRowCount: duplicateRows.length,
    totalRowCount: dataRows.length,
    duplicateRows
  };
};

module.exports = {
  findPotentialDuplicateRows
};