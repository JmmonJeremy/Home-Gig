// Extract a Google Spreadsheet ID from its URL.
const extractSpreadsheetId = (spreadsheetUrl) => {
  try {
    const url = new URL(spreadsheetUrl);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "docs.google.com" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    const match = url.pathname.match(
      /^\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)(?:\/|$)/
    );

    return match ? match[1] : null;
  } catch {
    return null;
  }
};

// Validate worksheet names.
const isValidWorksheetName = (name) => {
  return (
    typeof name === "string" &&
    name.trim().length > 0 &&
    name.trim().length <= 100 &&
    !/[:\\/?*\[\]]/.test(name)
  );
};

// Convert a Google Spreadsheet URL to its standard format.
const normalizeSpreadsheetUrl = (spreadsheetUrl) => {
  if (typeof spreadsheetUrl !== "string") {
    return null;
  }

  const spreadsheetId = extractSpreadsheetId(
    spreadsheetUrl.trim()
  );

  if (!spreadsheetId) {
    return null;
  }

  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
};

module.exports = {
  extractSpreadsheetId,
  isValidWorksheetName,
  normalizeSpreadsheetUrl
};