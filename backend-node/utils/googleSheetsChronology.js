// Convert supported spreadsheet dates to comparable calendar dates.
const normalizePurchaseDate = value => {

  // Google Sheets may represent dates as numeric serial values.
  if (typeof value === "number") {
    if (
      !Number.isFinite(value) ||
      value < 2 ||
      value >= 2958466
    ) {
      return null;
    }

    return new Date(
      Date.UTC(1899, 11, 30) +
      Math.floor(value) * 86400000
    ).toISOString().slice(0, 10);
  }

  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim();

  // Recognize ISO dates and ISO date-time values.
  const match = text.match(
    /^(\d{4}-\d{2}-\d{2})(?:T.+)?$/
  );

  if (!match || !Number.isFinite(Date.parse(text))) {
    return null;
  }

  const date = match[1];

  // Reject invalid calendar dates.
  return new Date(date + "T00:00:00.000Z")
    .toISOString().slice(0, 10) === date
      ? date
      : null;
};

// Determine whether appending records would create a date conflict.
const inspectChronologicalConflict = (
  existingRows,
  rowsForExport,
  headerRowIndex,
  dateColumnIndex
) => {

  // Chronology cannot be checked when the date column is excluded.
  if (dateColumnIndex < 0 || rowsForExport.length === 0) {
    return null;
  }

  // Exclude metadata, column headings, and empty rows.
  const existingDataRows = existingRows
    .slice(headerRowIndex + 1)
    .filter(row =>
      row.some(value => value !== "" && value != null)
    );

  const existingDates = existingDataRows
    .map(row => normalizePurchaseDate(row[dateColumnIndex]))
    .filter(Boolean);

  const incomingDates = rowsForExport
    .map(row => normalizePurchaseDate(row[dateColumnIndex]))
    .filter(Boolean);

  // Do not guess when there are no recognizable dates to compare.
  if (!existingDates.length || !incomingDates.length) {
    return null;
  }

  const latestExistingDate = existingDates.reduce(
    (latest, date) => date > latest ? date : latest
  );

  const earliestIncomingDate = incomingDates.reduce(
    (earliest, date) => date < earliest ? date : earliest
  );

  // Detect records already stored out of chronological order.
  const existingOutOfOrder = existingDates.some(
    (date, index) =>
      index > 0 && date < existingDates[index - 1]
  );

  // Detect incoming records older than existing records.
  const incomingBeforeExisting =
    earliestIncomingDate < latestExistingDate;

  if (!existingOutOfOrder && !incomingBeforeExisting) {
    return null;
  }

  return {
    latestExistingDate,
    earliestIncomingDate,
    existingOutOfOrder,
    incomingBeforeExisting,
    unrecognizedExistingDateCount:
      existingDataRows.length - existingDates.length,
    unrecognizedIncomingDateCount:
      rowsForExport.length - incomingDates.length
  };
};

// Calculate the row movements needed to arrange records chronologically.
const buildChronologicalMovePlan = (
  existingRows,
  rowsForExport,
  headerRowIndex,
  dateColumnIndex
) => {

  // Verify that the report header and date column are identifiable.
  if (
    !Number.isInteger(headerRowIndex) ||
    headerRowIndex < 0 ||
    headerRowIndex >= existingRows.length ||
    !Number.isInteger(dateColumnIndex) ||
    dateColumnIndex < 0
  ) {
    return {
      canSort: false,
      reason:
        "The report header or purchase date column could not be identified."
    };
  }

  // Protect all metadata and column headings above the data.
  const firstDataRowIndex = headerRowIndex + 1;

  // Represent existing records and incoming records by their original positions.
  const records = [
    ...existingRows.slice(firstDataRowIndex),
    ...rowsForExport
  ].map((row, index) => ({
    originalRowIndex: firstDataRowIndex + index,
    date: normalizePurchaseDate(row[dateColumnIndex])
  }));

  // Do not automatically sort worksheets containing unrecognized dates.
  if (records.some(record => !record.date)) {
    return {
      canSort: false,
      reason:
        "The worksheet includes blank rows or records with unrecognized purchase dates."
    };
  }

  // Sort records chronologically while preserving equal-date ordering.
  const sortedRecords = [...records].sort((a, b) =>
    a.date.localeCompare(b.date) ||
    a.originalRowIndex - b.originalRowIndex
  );

  // Simulate moving records without modifying existing worksheet data.
  const currentOrder = [...records];
  const moves = [];

  for (
    let targetIndex = 0;
    targetIndex < sortedRecords.length;
    targetIndex++
  ) {
    const sourceIndex = currentOrder.findIndex(
      record =>
        record.originalRowIndex ===
        sortedRecords[targetIndex].originalRowIndex
    );

    // Records already in their correct positions do not need moving.
    if (sourceIndex === targetIndex) {
      continue;
    }

    moves.push({
      sourceIndex: firstDataRowIndex + sourceIndex,
      destinationIndex: firstDataRowIndex + targetIndex
    });

    // Simulate the movement before calculating the next movement.
    const [record] = currentOrder.splice(sourceIndex, 1);

    currentOrder.splice(targetIndex, 0, record);
  }

  // Identify all records whose final worksheet row numbers have changed.
  const movements = sortedRecords
    .map((record, index) => ({
      fromRow: record.originalRowIndex + 1,
      toRow: firstDataRowIndex + index + 1
    }))
    .filter(record => record.fromRow !== record.toRow);

  return {
    canSort: true,
    moves,
    movements,
    recordCount: records.length
  };
};

module.exports = {
  inspectChronologicalConflict,
  buildChronologicalMovePlan
};