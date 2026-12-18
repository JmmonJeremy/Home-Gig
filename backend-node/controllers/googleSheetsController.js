const crypto = require("crypto");
const { google } = require("googleapis");
const { createOAuth2Client, GOOGLE_SHEETS_SCOPE } = require("../config/googleOAuth");
const GoogleConnection = require("../models/GoogleConnection");
const SpreadsheetExportFormat = require("../models/SpreadsheetExportFormat");
const GoogleOAuthState = require("../models/GoogleOAuthState");
const { buildReportExport, REPORT_TYPES } = require("../utils/reportExport");
const { buildGoogleSheetsTable, HOME_GIG_ADDED_AT_LABEL, HOME_GIG_MOVED_LABEL } = require("../utils/buildGoogleSheetsTable");
const { inspectWorksheetCompatibility, detectWorksheetReportType } = require("../utils/googleSheetsCompatibility");
const { inspectChronologicalConflict, buildChronologicalMovePlan } = require("../utils/googleSheetsChronology");
const { findPotentialDuplicateRows } = require("../utils/googleSheetsDuplicates");
const { QUICK_SALE_COLUMNS, ORDER_COLUMNS, COMBINED_COLUMNS } = require("../utils/spreadsheetExportColumns");
const { encryptToken, decryptToken } = require("../utils/tokenEncryption");
const { extractSpreadsheetId, isValidWorksheetName } = require("../utils/googleSheetsValidation");

const STATE_COOKIE_NAME = "hg_google_oauth_state";
const STATE_EXPIRATION_MINUTES = 10;

// Only allow Home Gig frontend origins.
const getAllowedFrontendOrigins = () => {
  return [
    "http://localhost:4200",
    "http://localhost:8085",
    process.env.CLIENT_URL
  ]
    .filter(Boolean)
    .map((origin) => {
      try {
        return new URL(origin).origin;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

// Cookie settings differ between local development and production.
const getStateCookieOptions = () => {
  const isProduction = process.env.NODE_ENV === "production";

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    path: "/api/google-sheets/callback",
    maxAge: STATE_EXPIRATION_MINUTES * 60 * 1000
  };
};

// Read a cookie without requiring an additional package.
const getCookieValue = (req, name) => {
  const cookies = (req.headers.cookie || "").split(";");

  const cookie = cookies.find((item) =>
    item.trim().startsWith(`${name}=`)
  );

  return cookie
    ? cookie.trim().substring(name.length + 1)
    : null;
};

// Compare state values safely.
const safelyCompareState = (first, second) => {
  const firstBuffer = Buffer.from(first);
  const secondBuffer = Buffer.from(second);

  return (
    firstBuffer.length === secondBuffer.length &&
    crypto.timingSafeEqual(firstBuffer, secondBuffer)
  );
};

// Hash the state before storing it in MongoDB.
const hashState = (state) => {
  return crypto
    .createHash("sha256")
    .update(state)
    .digest("hex");
};

// Return the user to the Reports page.
const redirectToReports = (res, frontendOrigin, status) => {
  const redirectUrl = new URL("/reports", frontendOrigin);

  redirectUrl.searchParams.set("googleConnection", status);

  return res.redirect(redirectUrl.toString());
};

// Generate a descriptive spreadsheet title for the selected report.
const buildSpreadsheetTitle = (reportType, startDate, endDate) => {
  const baseTitle = `Home Gig ${reportType}`;

  if (startDate && endDate) {
    return `${baseTitle} ${startDate} to ${endDate}`;
  }

  if (startDate) {
    return `${baseTitle} from ${startDate}`;
  }

  if (endDate) {
    return `${baseTitle} through ${endDate}`;
  }

  return baseTitle;
};

// Suggest an expanded spreadsheet title based only on
// the report records actually being appended.
const getSuggestedSpreadsheetTitle = (
  title,
  report,
  dataRows,
  rowsForExport
) => {
  const range = title.match(
    /\b(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b/
  );

  const validDate = value =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;

  // Only suggest changes to recognizable date ranges.
  if (
    !range ||
    !validDate(range[1]) ||
    !validDate(range[2]) ||
    range[1] > range[2]
  ) {
    return null;
  }

  let firstDate = range[1];
  let lastDate = range[2];

  // Orders use column 4 for the purchase date.
  // Quick Sales and combined reports use column 1.
  const dateIndex =
    report.reportType === REPORT_TYPES.ORDERS ? 3 : 0;

  // Identify the rows retained after duplicate review.
  const includedRows = new Set(rowsForExport);

  report.dataRows.forEach((row, index) => {
    if (!includedRows.has(dataRows[index])) {
      return;
    }

    const date = String(row[dateIndex] ?? "").slice(0, 10);

    if (!validDate(date)) {
      return;
    }

    if (date < firstDate) {
      firstDate = date;
    }

    if (date > lastDate) {
      lastDate = date;
    }
  });

  // No suggestion is needed if the date range is unchanged.
  if (
    firstDate === range[1] &&
    lastDate === range[2]
  ) {
    return null;
  }

  // Preserve the remainder of the spreadsheet title.
  return title.replace(
    range[0],
    `${firstDate} to ${lastDate}`
  );
};

// Get the default worksheet name for a report.
const getDefaultWorksheetName = (reportType) => {
  if (reportType === REPORT_TYPES.QUICK_SALES) {
    return "Quick Sales";
  }

  if (reportType === REPORT_TYPES.COMBINED) {
    return "Orders and Quick Sales";
  }

  return "Orders & Payments";
};



// Escape worksheet names for Google Sheets A1 notation.
const quoteWorksheetName = (name) => {
  return `'${name.replace(/'/g, "''")}'`;
};

// Create an authenticated Google Sheets API client using
// the business owner's saved Google connection.
const getAuthenticatedSheetsClient = async (userId) => {
  const connection = await GoogleConnection.findOne({
    userId
  }).select(
    "+refreshTokenEncrypted +refreshTokenIv +refreshTokenAuthTag"
  );

  if (!connection) {
    return null;
  }

  const refreshToken = decryptToken(
    connection.refreshTokenEncrypted,
    connection.refreshTokenIv,
    connection.refreshTokenAuthTag
  );

  const oauth2Client = createOAuth2Client();

  oauth2Client.setCredentials({
    refresh_token: refreshToken
  });

  return google.sheets({
    version: "v4",
    auth: oauth2Client
  });
};
// --------------------------------------------------
// START GOOGLE AUTHORIZATION
// POST /api/google-sheets/connect
// --------------------------------------------------

const startGoogleAuthorization = async (req, res) => {
  try {
    const frontendOrigin = req.get("origin");

    const allowedOrigins = getAllowedFrontendOrigins();

    if (
      !frontendOrigin ||
      !allowedOrigins.includes(frontendOrigin)
    ) {
      return res.status(403).json({
        message: "Unauthorized frontend origin."
      });
    }

    const oauth2Client = createOAuth2Client();

    // Generate a unique, unpredictable state value.
    const state = crypto.randomBytes(32).toString("hex");

    const stateHash = hashState(state);

    // Remove any previous unfinished authorization attempts.
    await GoogleOAuthState.deleteMany({
      userId: req.user._id
    });

    // Save the temporary authorization state.
    await GoogleOAuthState.create({
      stateHash,
      userId: req.user._id,
      frontendOrigin,
      expiresAt: new Date(
        Date.now() + STATE_EXPIRATION_MINUTES * 60 * 1000
      )
    });

    // Store the original state in an HTTP-only browser cookie.
    res.cookie(
      STATE_COOKIE_NAME,
      state,
      getStateCookieOptions()
    );

    // Generate Google's authorization URL with permissions
    // for spreadsheet access and Google account identification.
    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      scope: [ "openid", "email", GOOGLE_SHEETS_SCOPE],
      include_granted_scopes: true,
      prompt: "consent select_account",
      state
    });

    res.status(200).json({
      authorizationUrl
    });

  } catch (error) {
    console.error(
      "Google authorization initialization failed:",
      error.message
    );

    res.status(500).json({
      message: "Unable to start Google authorization."
    });
  }
};

// --------------------------------------------------
// HANDLE GOOGLE OAUTH CALLBACK
// GET /api/google-sheets/callback
// --------------------------------------------------

const handleGoogleCallback = async (req, res) => {
  let frontendOrigin = null;

  try {
    const state = req.query.state;

    const cookieState = getCookieValue(
      req,
      STATE_COOKIE_NAME
    );

    res.clearCookie(
      STATE_COOKIE_NAME,
      getStateCookieOptions()
    );

    // Verify the state returned by Google.
    if (
      typeof state !== "string" ||
      !cookieState ||
      !safelyCompareState(state, cookieState)
    ) {
      return res.status(400).send(
        "Google authorization state validation failed."
      );
    }

    // Retrieve and consume the one-time state record.
    const stateRecord = await GoogleOAuthState.findOneAndDelete({
      stateHash: hashState(state)
    });

    if (
      !stateRecord ||
      stateRecord.expiresAt.getTime() <= Date.now()
    ) {
      return res.status(400).send(
        "Google authorization session expired. Please try again."
      );
    }

    frontendOrigin = stateRecord.frontendOrigin;

    // Handle authorization cancellation or denial.
    if (req.query.error) {
      return redirectToReports(
        res,
        frontendOrigin,
        "cancelled"
      );
    }

    const code = req.query.code;

    if (typeof code !== "string" || !code) {
      return redirectToReports(
        res,
        frontendOrigin,
        "error"
      );
    }

    // Exchange Google's authorization code for tokens.
    const oauth2Client = createOAuth2Client();

    const { tokens } = await oauth2Client.getToken(code);

    // Verify that Google returned the tokens needed to
    // identify the account and perform spreadsheet exports.
    if (!tokens.id_token || !tokens.access_token) {
      throw new Error(
        "Google did not return the required authorization tokens."
      );
    }
    
    // Verify that spreadsheet access was actually granted.
    const tokenInfo = await oauth2Client.getTokenInfo(
      tokens.access_token
    );

    if (!tokenInfo.scopes.includes(GOOGLE_SHEETS_SCOPE)) {
      throw new Error(
        "Google spreadsheet access was not granted."
      );
    }

    // Verify the Google ID token and confirm that it was
    // issued for Home Gig's OAuth client.
    const ticket = await oauth2Client.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID
    });

    const googleAccount = ticket.getPayload();

    // Require a valid Google account identifier and
    // a verified email address.
    if (
      !googleAccount?.sub ||
      !googleAccount?.email ||
      googleAccount.email_verified !== true
    ) {
      throw new Error(
        "Unable to verify the connected Google account identity."
      );
    }

    // Require a new refresh token to ensure the stored
    // credentials belong to the newly authorized account.
    if (!tokens.refresh_token) {
      throw new Error(
        "Google did not return a refresh token. Please reconnect and grant offline access."
      );
    }

    // Encrypt the refresh token before storing it.
    const encryptedData = encryptToken(
      tokens.refresh_token
    );

    // Prepare the verified account identity and encrypted
    // authorization credentials for database storage.
    const updateData = {
      userId: stateRecord.userId,
      googleAccountId: googleAccount.sub,
      googleAccountEmail: googleAccount.email,
      refreshTokenEncrypted: encryptedData.encrypted,
      refreshTokenIv: encryptedData.iv,
      refreshTokenAuthTag: encryptedData.authTag,
      scope: tokenInfo.scopes.join(" "),
      connectedAt: new Date()
    };

    // Save the verified Google account identity and its
    // corresponding encrypted authorization credentials.
    await GoogleConnection.findOneAndUpdate(
      { userId: stateRecord.userId },
      { $set: updateData },
      {
        upsert: true,
        returnDocument: "after",
        setDefaultsOnInsert: true
      }
    );

    return redirectToReports(
      res,
      frontendOrigin,
      "connected"
    );

  } catch (error) {
    console.error(
      "Google OAuth callback failed:",
      error.message
    );

    if (frontendOrigin) {
      return redirectToReports(
        res,
        frontendOrigin,
        "error"
      );
    }

    res.status(500).send(
      "Unable to complete Google authorization."
    );
  }
};

// --------------------------------------------------
// CHECK GOOGLE CONNECTION STATUS
// GET /api/google-sheets/status
// --------------------------------------------------

const getGoogleConnectionStatus = async (req, res) => {
  try {
    const connection = await GoogleConnection.findOne({
      userId: req.user._id
    }).select("connectedAt scope googleAccountEmail");

    res.status(200).json({
      connected: Boolean(connection),
      connectedAt: connection?.connectedAt || null,
      scope: connection?.scope || null,
      googleAccountEmail: connection?.googleAccountEmail || null
    });

  } catch (error) {
    console.error(
      "Google connection status check failed:",
      error.message
    );

    res.status(500).json({
      message: "Unable to retrieve Google connection status."
    });
  }
};

// --------------------------------------------------
// RETRIEVE GOOGLE SPREADSHEET WORKSHEETS
// POST /api/google-sheets/worksheets
// --------------------------------------------------

const getSpreadsheetWorksheets = async (req, res) => {
  try {
    const {
      spreadsheetUrl,
      worksheetName,
      expectedHeaders
    } = req.body || {};

    // Validate the Google Spreadsheet URL.
    if (typeof spreadsheetUrl !== "string") {
      return res.status(400).json({
        message: "Please provide a Google Spreadsheet URL."
      });
    }

    const spreadsheetId = extractSpreadsheetId(
      spreadsheetUrl.trim()
    );

    if (!spreadsheetId) {
      return res.status(400).json({
        message: "Please provide a valid Google Spreadsheet URL."
      });
    }

    // Authenticate using the owner's connected Google account.
    const sheets = await getAuthenticatedSheetsClient(req.user._id);

    if (!sheets) {
      return res.status(400).json({
        message: "Please connect your Google account."
      });
    }

    // Retrieve spreadsheet information and worksheet properties.
    const spreadsheetResponse = await sheets.spreadsheets.get({
      spreadsheetId,
      fields:
        "spreadsheetId,spreadsheetUrl,properties(title),sheets(properties(sheetId,title,index,sheetType))"
    });

    // Retrieve the worksheet names and IDs in spreadsheet order.
    const worksheets = (spreadsheetResponse.data.sheets || [])
      .map(sheet => ({
        sheetId: sheet.properties.sheetId,
        title: sheet.properties.title,
        index: sheet.properties.index,
        sheetType: sheet.properties.sheetType
      }))
      .sort((first, second) => first.index - second.index);
      // Optionally inspect a particular worksheet's compatibility.
      let destinationCompatibility = {};

      if (
        worksheetName !== undefined ||
        expectedHeaders !== undefined
      ) {
        if (
          !isValidWorksheetName(worksheetName) ||
          !Array.isArray(expectedHeaders) ||
          expectedHeaders.length === 0 ||
          !expectedHeaders.every(
            header => typeof header === "string"
          )
        ) {
          return res.status(400).json({
            message: "Invalid worksheet compatibility request."
          });
        }

        const worksheet = worksheets.find(
          item =>
            item.title === worksheetName.trim() &&
            item.sheetType === "GRID"
        );

        destinationCompatibility = {
          compatible: false,
          emptyWorksheet: false
        };

        if (worksheet) {
          const worksheetResponse =
            await sheets.spreadsheets.values.get({
              spreadsheetId,
              range: quoteWorksheetName(worksheet.title),
              majorDimension: "ROWS",
              valueRenderOption: "FORMULA"
            });

          const compatibility = inspectWorksheetCompatibility(
            worksheetResponse.data.values || [],
            expectedHeaders
          );

          destinationCompatibility = {
            compatible:
              compatibility.compatible ||
              compatibility.canUseWithoutTimestamp,
            emptyWorksheet: !compatibility.hasWorksheetData
          };
        }
      }

    return res.status(200).json({
      spreadsheetId,
      spreadsheetUrl:
        spreadsheetResponse.data.spreadsheetUrl,
      spreadsheetTitle:
        spreadsheetResponse.data.properties.title,
      worksheets, 
      ...destinationCompatibility
    });

  } catch (error) {
    console.error(
      "Failed to retrieve Google Spreadsheet worksheets:",
      error.message
    );

    if (error.response?.data?.error === "invalid_grant") {
      return res.status(409).json({
        message:
          "Your Google authorization has expired or been revoked. Please reconnect your Google account."
      });
    }

    if (error.response?.status === 403) {
      return res.status(403).json({
        message:
          "You do not have permission to access this Google Spreadsheet."
      });
    }

    if (error.response?.status === 404) {
      return res.status(404).json({
        message:
          "The requested Google Spreadsheet could not be found or Home Gig has not been granted access to it. Please verify the spreadsheet URL and connected Google account."
      });
    }

    return res.status(500).json({
      message:
        "Unable to retrieve the Google Spreadsheet worksheets."
    });
  }
};

// Retrieve the factory and custom formats used to recognize report types.
const getKnownReportFormats = async ownerId => {

  const knownFormats = [
    {
      reportType: REPORT_TYPES.QUICK_SALES,
      headers: QUICK_SALE_COLUMNS.map(column => column.label)
    },
    {
      reportType: REPORT_TYPES.ORDERS,
      headers: ORDER_COLUMNS.map(column => column.label)
    },
    {
      reportType: REPORT_TYPES.COMBINED,
      headers: COMBINED_COLUMNS.map(column => column.label)
    }
  ];

  const savedFormats = await SpreadsheetExportFormat.find({
    ownerId
  }).select(
    "reportType quickSaleColumns orderColumns combinedColumns"
  ).lean();

  for (const format of savedFormats) {
    let columns;

    if (format.reportType === REPORT_TYPES.QUICK_SALES) {
      columns = format.quickSaleColumns;
    } else if (format.reportType === REPORT_TYPES.ORDERS) {
      columns = format.orderColumns;
    } else if (format.reportType === REPORT_TYPES.COMBINED) {
      columns = format.combinedColumns;
    }

    const headers = (columns || [])
      .filter(column => column.included)
      .map(column => column.label);

    if (headers.length > 0) {
      knownFormats.push({
        reportType: format.reportType,
        headers
      });
    }
  }

  return knownFormats;
};

// --------------------------------------------------
// CREATE GOOGLE SHEETS SPREADSHEET
// POST /api/google-sheets/export
// --------------------------------------------------

const createGoogleSpreadsheet = async (req, res) => {
  try {
    const {
    reportType,
    startDate,
    endDate,
    formatId,
    destination = "new",
    spreadsheetUrl: existingSpreadsheetUrl,
    sheetName: requestedSheetName,
    allowWorksheetCreation = false,
    timestampMode = "include",
    ignoreReportTypeMismatch = false,
    sortChronologically = false,
    trackMovementHistory = false,
    chronologyReviewId = null,
    duplicateReviewId = null,
    approvedDuplicateIndexes = []
  } = req.body || {};

  // Validate the destination.
  if (!["new", "existing"].includes(destination)) {
    return res.status(400).json({
      message: "Invalid spreadsheet destination."
    });
  }
  
  // Validate explicit approval for chronological worksheet sorting.
  if (
    typeof sortChronologically !== "boolean" ||
    (
      sortChronologically &&
      (
        destination !== "existing" ||
        typeof chronologyReviewId !== "string" ||
        !chronologyReviewId
      )
    )
  ) {
    return res.status(400).json({
      message: "Invalid chronological sorting request."
    });
  }

  // Allow movement tracking only with chronological sorting.
  if (
    typeof trackMovementHistory !== "boolean" ||
    (trackMovementHistory && !sortChronologically)
  ) {
    return res.status(400).json({
      message: "Invalid movement tracking option."
    });
  }

  // Validate the requested timestamp behavior.
  if (
    !["include", "add", "omit"].includes(timestampMode) ||
    (destination === "new" && timestampMode !== "include")
  ) {
    return res.status(400).json({
      message: "Invalid timestamp option."
    });
  }

  // Determine the worksheet name.
  if (
    requestedSheetName != null &&
    typeof requestedSheetName !== "string"
  ) {
    return res.status(400).json({
      message: "Invalid worksheet name."
    });
  }

  const sheetName =
    typeof requestedSheetName === "string" &&
    requestedSheetName.trim()
      ? requestedSheetName.trim()
      : getDefaultWorksheetName(reportType);

  if (!isValidWorksheetName(sheetName)) {
    return res.status(400).json({
      message: "Invalid worksheet name."
    });
  }

  // Identify an existing spreadsheet when requested.
  let existingSpreadsheetId = null;

  if (destination === "existing") {
    if (typeof existingSpreadsheetUrl !== "string") {
      return res.status(400).json({
        message: "Please provide a Google Spreadsheet URL."
      });
    }

    existingSpreadsheetId = extractSpreadsheetId(
      existingSpreadsheetUrl.trim()
    );

    if (!existingSpreadsheetId) {
      return res.status(400).json({
        message: "Please provide a valid Google Spreadsheet URL."
      });
    }
  }
    // Build the selected report using the shared CSV/Google Sheets logic.
    let report;

    try {
      report = await buildReportExport({
        ownerId: req.user._id,
        reportType,
        startDate,
        endDate,
        timeZone: req.user.timeZone
      });
    } catch (error) {
      if (
        error.message === "Invalid report type." ||
        error.message === "Invalid start or end date." ||
        error.message === "Start Date and End Date cannot be in the future." ||
        error.message === "Start date must be on or before end date."
      ) {
        return res.status(400).json({
          message: error.message
        });
      }

      throw error;
    }

    // Retrieve the selected saved format.
    let savedFormat = null;

    if (formatId === "original") {
      // Explicitly use the original Home Gig format.
      savedFormat = null;

    } else if (formatId) {
      // Use the specific saved format selected by the user.
      if (
        typeof formatId !== "string" ||
        !/^[a-f\d]{24}$/i.test(formatId)
      ) {
        return res.status(400).json({
          message: "Invalid export format ID."
        });
      }

      savedFormat = await SpreadsheetExportFormat.findOne({
        _id: formatId,
        ownerId: req.user._id,
        reportType: report.reportType
      }).lean();

      if (!savedFormat) {
        return res.status(404).json({
          message: "The selected export format could not be found."
        });
      }

    } else {
      // Fall back to the owner's default format.
      savedFormat = await SpreadsheetExportFormat.findOne({
        ownerId: req.user._id,
        reportType: report.reportType,
        isDefault: true
      }).lean();
    }

    // Identify the monetary column in the selected spreadsheet format.
    let visibleColumns;
    let monetaryColumnKey;

    if (report.reportType === REPORT_TYPES.QUICK_SALES) {
      visibleColumns = savedFormat
        ? savedFormat.quickSaleColumns.filter(column => column.included)
        : QUICK_SALE_COLUMNS;

      monetaryColumnKey = "moneyReceived";

    } else if (report.reportType === REPORT_TYPES.ORDERS) {
      visibleColumns = savedFormat
        ? savedFormat.orderColumns.filter(column => column.included)
        : ORDER_COLUMNS;

      monetaryColumnKey = "orderTotal";

    } else {
      visibleColumns = savedFormat
        ? savedFormat.combinedColumns.filter(column => column.included)
        : COMBINED_COLUMNS;

      monetaryColumnKey = "total";
    }

    // Identify the purchase date within the selected spreadsheet format.
    const purchaseDateColumnKey =
      report.reportType === REPORT_TYPES.ORDERS
        ? "orderDate"
        : report.reportType === REPORT_TYPES.QUICK_SALES
          ? "datePurchased"
          : "purchaseDate";

    const purchaseDateColumnIndex = visibleColumns.findIndex(
      column => column.key === purchaseDateColumnKey
    );

    const monetaryColumnIndex = visibleColumns.findIndex(
      column => column.key === monetaryColumnKey
    );

    // Create an authenticated Google Sheets API client.
    const sheets = await getAuthenticatedSheetsClient(req.user._id);

    if (!sheets) {
      return res.status(400).json({
        message: "Connect your Google account before exporting."
      });
    }

    // Sort Google Sheets report records from oldest to newest.
    const purchaseDateIndex =
      report.reportType === REPORT_TYPES.ORDERS ? 3 : 0;

    report.dataRows = [...report.dataRows].sort((a, b) => {
      const firstDate = String(a[purchaseDateIndex] ?? "");
      const secondDate = String(b[purchaseDateIndex] ?? "");

      // Place records without purchase dates at the end.
      if (!firstDate && !secondDate) return 0;
      if (!firstDate) return 1;
      if (!secondDate) return -1;

      return firstDate.localeCompare(secondDate);
    });

    // Prepare spreadsheet information.
    const generatedAt = new Date().toISOString();
    // Build the continuous worksheet table with its export timestamp.
    const { headerRow, dataRows } = buildGoogleSheetsTable(
      report,
      visibleColumns,
      generatedAt
    );   

    const spreadsheetTitle = buildSpreadsheetTitle(
      report.reportType,
      startDate,
      endDate
    );
    
    let spreadsheetId;
    let spreadsheetUrl;
    let actualSpreadsheetTitle;
    let worksheetId; 
    let includeHeader = true;
    let timestampHeaderRowIndex = null;
    let timestampBeforeMovementHistory = false;
    let worksheetColumnCount = null;
    let chronologySortContext = null;
    let rowsForExport = dataRows;
    let skippedDuplicateRowCount = 0;   

    // ------------------------------------------
    // CREATE A NEW SPREADSHEET
    // ------------------------------------------

    if (destination === "new") {

      // Create a new Google Sheets spreadsheet.
      const spreadsheetResponse = await sheets.spreadsheets.create({
        requestBody: {
          properties: {
            title: spreadsheetTitle
          },
          sheets: [
            {
              properties: {
                title: sheetName
              }
            }
          ]
        }
      });

      spreadsheetId = spreadsheetResponse.data.spreadsheetId;
      spreadsheetUrl = spreadsheetResponse.data.spreadsheetUrl;
      actualSpreadsheetTitle = spreadsheetTitle;
      worksheetId = spreadsheetResponse.data.sheets?.[0]?.properties?.sheetId;

      if (!spreadsheetId || !spreadsheetUrl) {
        throw new Error(
          "Google did not return a valid spreadsheet ID or URL."
        );
      }    
    }
    else {

      // ------------------------------------------
      // ADD TO AN EXISTING SPREADSHEET
      // ------------------------------------------

      spreadsheetId = existingSpreadsheetId;

      // Verify that the spreadsheet exists and is accessible.
      const spreadsheetResponse = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: "spreadsheetId,spreadsheetUrl,properties(title),sheets(properties(title,sheetId,sheetType,gridProperties(columnCount,rowCount,frozenRowCount)),merges,basicFilter,filterViews,protectedRanges,rowGroups,tables)"
      });

      spreadsheetUrl =
        spreadsheetResponse.data.spreadsheetUrl ||
        `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

      actualSpreadsheetTitle =
        spreadsheetResponse.data.properties?.title ||
        "Existing Google Spreadsheet";

      // Determine whether the requested worksheet already exists.
      const worksheetExists =
        spreadsheetResponse.data.sheets?.find(
          sheet => sheet.properties?.title === sheetName
        );

      worksheetId = worksheetExists?.properties?.sheetId;

      worksheetColumnCount =
        worksheetExists?.properties?.gridProperties?.columnCount ?? null;

      // Create the worksheet if necessary.
      if (!worksheetExists) {  
        // Require explicit user permission before creating a missing worksheet.
        if (allowWorksheetCreation !== true || sortChronologically) {
          return res.status(409).json({
            code: "WORKSHEET_NOT_FOUND",
            message: `The worksheet "${sheetName}" does not exist in the selected Google Spreadsheet.`
          });
        }

        const addSheetResponse = await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: [
              {
                addSheet: {
                  properties: {
                    title: sheetName
                  }
                }
              }
            ]
          }
        });
      worksheetId = addSheetResponse.data.replies?.[0]?.addSheet?.properties?.sheetId;
      } else {
        // Inspect the existing worksheet before adding any records.
        const worksheetResponse =
          await sheets.spreadsheets.values.get({
            spreadsheetId,
            range: quoteWorksheetName(sheetName),
            majorDimension: "ROWS",
            valueRenderOption: "FORMULA"
          });

        const existingRows = worksheetResponse.data.values || [];

        // Check the worksheet report type before checking column compatibility.
        if (
          ignoreReportTypeMismatch !== true &&
          existingRows.length > 0
        ) {
          const knownFormats = await getKnownReportFormats(req.user._id);

          const detectedReportType = detectWorksheetReportType(
            existingRows,
            knownFormats
          );

          if (
            detectedReportType &&
            detectedReportType !== report.reportType
          ) {
            return res.status(409).json({
              code: "WORKSHEET_REPORT_TYPE_MISMATCH",
              message:
                "The selected Report Type does not match the destination worksheet. No data was exported.",
              selectedReportType: report.reportType,
              detectedReportType,
              expectedHeaders: headerRow
            });
          }
        }

        // Determine whether the worksheet is compatible
        // with the selected Home Gig spreadsheet format.
        const compatibility = inspectWorksheetCompatibility(
          existingRows,
          headerRow
        );

        // Allow duplicate review before requesting timestamp approval.
        const timestampChoiceRequired =
          compatibility.canUseWithoutTimestamp &&
          timestampMode === "include";

        // Allow a timestamp-only incompatibility when the user
        // has explicitly approved adding or omitting the timestamp.
        const timestampResolutionApproved =
          compatibility.canUseWithoutTimestamp &&
          ["add", "omit"].includes(timestampMode);

        if (
          timestampResolutionApproved &&
          timestampMode === "add"
        ) {
          timestampHeaderRowIndex = compatibility.headerRowIndex;
          timestampBeforeMovementHistory =
            compatibility.movementColumnIndex !== null;
        }

        // Prevent exports into incompatible worksheets.
        if (!compatibility.compatible && !timestampResolutionApproved && !timestampChoiceRequired) {
          return res.status(409).json({
            code: "WORKSHEET_FORMAT_MISMATCH",
            message:
              "The selected worksheet's columns do not match the selected spreadsheet format. Please select a compatible or empty worksheet.",
            compatibility
          });
        }

        // Compatible populated worksheets already contain headers.
        if (compatibility.hasWorksheetData) {
          includeHeader = false;
        }
        
        // Check for records already present in the worksheet.
        const duplicateResult = findPotentialDuplicateRows(
          existingRows,
          dataRows,
          headerRow.length - 1,
          compatibility.headerRowIndex ?? 0
        );

        if (duplicateResult.matchingRowCount > 0) {

          // Identify the exact report and duplicate selection
          // being presented to the user for review.
          const currentReviewId = crypto
            .createHash("sha256")
            .update(JSON.stringify([
              spreadsheetId,
              worksheetId,
              compatibility.headerRowIndex,
              compatibility.actualHeaders,
              report.reportType,
              startDate,
              endDate,
              visibleColumns.map(column => column.key),
              headerRow,
              dataRows.map(row => row.slice(0, -1)),
              duplicateResult.duplicateRows
            ]))
            .digest("hex");

          // Require confirmation of the current report contents.
          if (duplicateReviewId !== currentReviewId || timestampChoiceRequired) {
            return res.status(409).json({
              code: "POTENTIAL_DUPLICATE_RECORDS",
              message:
                "The selected worksheet already contains potentially duplicate records. No data was exported.",
              ...duplicateResult,
              timestampChoiceRequired,
              duplicateReviewId: currentReviewId,
              headers: headerRow.slice(0, -1),
              columnKeys: visibleColumns.map(column => column.key)
            });
          }

          const duplicateIndexes = new Set(
            duplicateResult.duplicateRows.map(row => row.rowIndex)
          );

          // Validate the user's approved duplicate selections.
          if (
            !Array.isArray(approvedDuplicateIndexes) ||
            !approvedDuplicateIndexes.every(
              index =>
                Number.isInteger(index) &&
                duplicateIndexes.has(index)
            )
          ) {
            return res.status(400).json({
              message: "Invalid duplicate record selection."
            });
          }

          const approvedIndexes = new Set(
            approvedDuplicateIndexes
          );

          // Retain all nonduplicate records and only approved
          // potentially duplicate records.
          rowsForExport = dataRows.filter(
            (_, index) =>
              !duplicateIndexes.has(index) ||
              approvedIndexes.has(index)
          );

          skippedDuplicateRowCount =
            dataRows.length - rowsForExport.length;

        } else if (duplicateReviewId) {

          // Require a fresh export when the reviewed records change.
          return res.status(409).json({
            message:
              "The worksheet or report has changed. Please review your report settings and export again."
          });

        }
        // Request a timestamp selection when no duplicate review is needed.
        if (timestampChoiceRequired) {
          return res.status(409).json({
            code: "WORKSHEET_FORMAT_MISMATCH",
            message:
              "Please select whether to include the Home Gig timestamp column.",
            compatibility
          });
        }
        // Check chronology after duplicate and timestamp resolution.
        const chronologyConflict = inspectChronologicalConflict(
          existingRows,
          rowsForExport,
          compatibility.headerRowIndex ?? 0,
          purchaseDateColumnIndex
        );

        if (chronologyConflict) {
          // Determine whether the existing worksheet can safely be reordered.
          const worksheetRowCount =
            worksheetExists.properties?.gridProperties?.rowCount;

          const frozenRowCount =
            worksheetExists.properties?.gridProperties?.frozenRowCount ?? 0;

          let sortingUnavailableReason = "";

          if (
            worksheetExists.properties?.sheetType !== "GRID" ||
            !Number.isInteger(worksheetRowCount) ||
            worksheetRowCount < existingRows.length
          ) {
            sortingUnavailableReason =
              "The worksheet dimensions could not be safely verified.";
          } else if (
            frozenRowCount > (compatibility.headerRowIndex ?? 0) + 1
          ) {
            sortingUnavailableReason =
              "Some report data rows are frozen.";
          } else if (
            worksheetExists.merges?.length ||
            worksheetExists.basicFilter ||
            worksheetExists.filterViews?.length ||
            worksheetExists.protectedRanges?.length ||
            worksheetExists.rowGroups?.length ||
            worksheetExists.tables?.length
          ) {
            sortingUnavailableReason =
              "The worksheet contains advanced formatting or protected structures. Automatic chronological sorting is unavailable.";
          } else if (
            existingRows
              .slice((compatibility.headerRowIndex ?? 0) + 1)
              .some(row =>
                row.some(value =>
                  typeof value === "string" &&
                  value.startsWith("=")
                )
              )
          ) {
            sortingUnavailableReason =
              "The worksheet contains formulas within its report records. Automatic chronological sorting is unavailable.";
          }

          // Calculate the movements only when the worksheet is safe to sort.
          const chronologicalMovePlan = sortingUnavailableReason
            ? {
                canSort: false,
                reason: sortingUnavailableReason
              }
            : buildChronologicalMovePlan(
                existingRows,
                rowsForExport,
                compatibility.headerRowIndex ?? 0,
                purchaseDateColumnIndex
              );

          // Associate approval with the current worksheet and export records.
          const currentChronologyReviewId = crypto
            .createHash("sha256")
            .update(JSON.stringify([
              spreadsheetId,
              worksheetId,
              report.reportType,
              startDate,
              endDate,
              timestampMode,
              compatibility.headerRowIndex,
              visibleColumns.map(column => column.key),
              headerRow,
              existingRows,
              rowsForExport.map(row => row.slice(0, -1))
            ]))
            .digest("hex");

          // Require approval before appending out-of-order records.
          if (chronologyReviewId !== currentChronologyReviewId) {
            return res.status(409).json({
              code: "CHRONOLOGICAL_CONFLICT",
              message:
                "Appending these records would result in a worksheet that is not in chronological order. No data was exported.",
              worksheetUrl: `${spreadsheetUrl.split("#")[0]}#gid=${worksheetId}`,
              expectedHeaders: headerRow,
              canSortChronologically: chronologicalMovePlan.canSort,
              chronologySortUnavailableReason:
                chronologicalMovePlan.reason || null,
              chronologyReviewId: currentChronologyReviewId,
              ...chronologyConflict
            });
          }
          // Preserve the movement plan only after explicit user approval.
          if (sortChronologically) {

            if (!chronologicalMovePlan.canSort) {
              return res.status(409).json({
                message: chronologicalMovePlan.reason
              });
            }

            chronologySortContext = {
              plan: chronologicalMovePlan,
              existingRows,
              headerRowIndex: compatibility.headerRowIndex,
              appendStartRowIndex: existingRows.length,
              worksheetRowCount
            };
          } 
        }
      }    
    }
    // Require a fresh export if an approved sorting plan no longer applies.
    if (sortChronologically && !chronologySortContext) {
      return res.status(409).json({
        message:
          "The worksheet or report records have changed. Please export again to review chronological ordering."
      });
    }
    // Include report metadata when creating a new spreadsheet.
    const metadataRows = destination === "new"
      ? [
          [`Home Gig ${report.reportType} Export`],
          ["Generated By", "Express"],
          ["Generated At", generatedAt],
          []
        ]
      : [];

    // Preserve the original report rows for duplicate detection
    // and title date-range calculations.
    const uploadHeaderRow =
      timestampMode === "omit"
        ? headerRow.slice(0, -1)
        : headerRow;

    const uploadDataRows =
      timestampMode === "omit"
        ? rowsForExport.map(row => row.slice(0, -1))
        : rowsForExport;

    // Determine whether to initialize the worksheet with headers
    // or append only the new report records.
    const rowsToUpload = includeHeader
      ? [...metadataRows, uploadHeaderRow, ...uploadDataRows]
      : uploadDataRows;

    // Do not append anything when all requested rows were skipped.
    if (
      rowsForExport.length === 0 &&
      skippedDuplicateRowCount > 0
    ) {
      return res.status(400).json({
        message:
          "All requested records were skipped as potential duplicates. No data was added to the worksheet."
      });
    }

    // Avoid reporting a successful append when there are no records.
    if (rowsToUpload.length === 0) {
      return res.status(400).json({
        message: "No report records match the selected date range."
      });
    }

    // Verify that Google returned a valid worksheet ID.
    // A worksheet ID of zero is valid.
    if (worksheetId == null) {
      throw new Error("Google did not return a valid worksheet ID.");
    }

    // Calculate an optional title suggestion for an existing spreadsheet.
    const suggestedSpreadsheetTitle =
      destination === "existing"
        ? getSuggestedSpreadsheetTitle(
            actualSpreadsheetTitle,
            report,
            dataRows,
            rowsForExport
          )
        : null;

    // Convert the report rows into Google Sheets cell data.
    const sheetRows = rowsToUpload.map((row, rowIndex) => ({
      values: row.map((value, columnIndex) => {

        const cell = {
          userEnteredValue:
            typeof value === "number"
              ? { numberValue: value }
              : typeof value === "boolean"
                ? { boolValue: value }
                : { stringValue: String(value ?? "") }
        };

        // Identify the header row when initializing a worksheet.
        const isHeaderRow = includeHeader && rowIndex <= metadataRows.length;

        // Preserve currency formatting for actual monetary values.
        if (
          !isHeaderRow &&
          columnIndex === monetaryColumnIndex &&
          typeof value === "number"
        ) {
          cell.userEnteredFormat = {
            numberFormat: {
              type: "CURRENCY",
              pattern: "$#,##0.00"
            }
          };
        }

        return cell;
      })
    }));

    // Prepare an optional timestamp column update.
    const timestampHeaderRequests = [];

    if (timestampHeaderRowIndex !== null) {

      if (!Number.isInteger(worksheetColumnCount)) {
        throw new Error(
          "Unable to determine the worksheet column capacity."
        );
      }

      // Preserve movement history when inserting a timestamp column.
      if (timestampBeforeMovementHistory) {
        timestampHeaderRequests.push({
          insertDimension: {
            range: {
              sheetId: worksheetId,
              dimension: "COLUMNS",
              startIndex: headerRow.length - 1,
              endIndex: headerRow.length
            },
            inheritFromBefore: true
          }
        });
      }
      else if (worksheetColumnCount < headerRow.length) {
        timestampHeaderRequests.push({
          appendDimension: {
            sheetId: worksheetId,
            dimension: "COLUMNS",
            length: headerRow.length - worksheetColumnCount
          }
        });
      }

      // Add the timestamp heading without modifying historical records.
      timestampHeaderRequests.push({
        updateCells: {
          start: {
            sheetId: worksheetId,
            rowIndex: timestampHeaderRowIndex,
            columnIndex: headerRow.length - 1
          },
          rows: [
            {
              values: [
                {
                  userEnteredValue: {
                    stringValue: headerRow[headerRow.length - 1]
                  }
                }
              ]
            }
          ],
          fields: "userEnteredValue"
        }
      });
    }
    // Prepare the worksheet append and optional chronological movements.
    const appendRequests = [];

    if (chronologySortContext) {

      const {
        plan,
        appendStartRowIndex,
        worksheetRowCount
      } = chronologySortContext;

      const incomingRowCount = sheetRows.length;

      // Create new worksheet rows without overwriting existing cells.
      if (appendStartRowIndex === worksheetRowCount) {

        appendRequests.push({
          appendDimension: {
            sheetId: worksheetId,
            dimension: "ROWS",
            length: incomingRowCount
          }
        });

      } else {

        // Ensure sufficient grid capacity for the insertion range.
        const additionalCapacity = Math.max(
          0,
          appendStartRowIndex +
            incomingRowCount -
            worksheetRowCount
        );

        if (additionalCapacity > 0) {
          appendRequests.push({
            appendDimension: {
              sheetId: worksheetId,
              dimension: "ROWS",
              length: additionalCapacity
            }
          });
        }

        appendRequests.push({
          insertDimension: {
            range: {
              sheetId: worksheetId,
              dimension: "ROWS",
              startIndex: appendStartRowIndex,
              endIndex: appendStartRowIndex + incomingRowCount
            },
            inheritFromBefore: true
          }
        });
      }

      // Write the incoming records at their planned initial positions.
      appendRequests.push({
        updateCells: {
          start: {
            sheetId: worksheetId,
            rowIndex: appendStartRowIndex,
            columnIndex: 0
          },
          rows: sheetRows,
          fields:
            "userEnteredValue,userEnteredFormat.numberFormat"
        }
      });

      // Move complete rows into chronological order.
      for (const move of plan.moves) {
        appendRequests.push({
          moveDimension: {
            source: {
              sheetId: worksheetId,
              dimension: "ROWS",
              startIndex: move.sourceIndex,
              endIndex: move.sourceIndex + 1
            },
            destinationIndex: move.destinationIndex
          }
        });
      }

    } else {

      // Preserve the existing append behavior when sorting is not requested.
      appendRequests.push({
        appendCells: {
          sheetId: worksheetId,
          rows: sheetRows,
          fields:
            "userEnteredValue,userEnteredFormat.numberFormat"
        }
      });
    }

    // Prepare optional Home Gig movement history updates.
    const movementHistoryRequests = [];

    if (
      chronologySortContext &&
      trackMovementHistory &&
      chronologySortContext.plan.movements.some(
        movement =>
          movement.fromRow <= chronologySortContext.existingRows.length
)
    ) {

      const {
        plan,
        existingRows,
        headerRowIndex
      } = chronologySortContext;

      // Locate any existing movement history column.
      const existingHeaders =
        existingRows[headerRowIndex] || [];

      const existingMovementColumnIndex =
        existingHeaders.indexOf(HOME_GIG_MOVED_LABEL);

      // Determine whether the worksheet contains or will receive a timestamp.
      const hasTimestampColumn =
        existingHeaders.includes(HOME_GIG_ADDED_AT_LABEL) ||
        timestampHeaderRowIndex !== null;

      // Keep movement history after the report and timestamp columns.
      const movementColumnIndex =
        visibleColumns.length + (hasTimestampColumn ? 1 : 0);

      // Account for columns added by the timestamp update requests.
      const addedTimestampColumns =
        timestampHeaderRequests.reduce((total, request) => {

          if (request.appendDimension?.dimension === "COLUMNS") {
            return total + request.appendDimension.length;
          }

          if (
            request.insertDimension?.range?.dimension === "COLUMNS"
          ) {
            const range = request.insertDimension.range;

            return total + range.endIndex - range.startIndex;
          }

          return total;
        }, 0);

      const availableColumnCount =
        worksheetColumnCount + addedTimestampColumns;

      // Expand the worksheet when the movement column needs more space.
      if (availableColumnCount <= movementColumnIndex) {
        movementHistoryRequests.push({
          appendDimension: {
            sheetId: worksheetId,
            dimension: "COLUMNS",
            length:
              movementColumnIndex + 1 - availableColumnCount
          }
        });
      }

      // Add the heading only if movement history does not already exist.
      if (existingMovementColumnIndex === -1) {
        movementHistoryRequests.push({
          updateCells: {
            start: {
              sheetId: worksheetId,
              rowIndex: headerRowIndex,
              columnIndex: movementColumnIndex
            },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: {
                      stringValue: HOME_GIG_MOVED_LABEL
                    }
                  }
                ]
              }
            ],
            fields: "userEnteredValue"
          }
        });
      }

      // Record every change in a record's final worksheet row position.
      for (const movement of plan.movements) {
        // Only record movement history for records that existed
        // in the worksheet before the current export.
        if (movement.fromRow > existingRows.length) {
          continue;
        }

        // Retrieve history from the record's original worksheet position.
        const previousHistory =
          existingMovementColumnIndex === -1
            ? ""
            : String(
                existingRows[movement.fromRow - 1]
                  ?.[existingMovementColumnIndex] ?? ""
              );

        const newMovement =
          `From row ${movement.fromRow} to row ${movement.toRow}`;

        // Preserve previous movement entries on separate lines.
        const updatedHistory = previousHistory
          ? `${previousHistory}\n${newMovement}`
          : newMovement;

        // Write history to the record's final worksheet position.
        movementHistoryRequests.push({
          updateCells: {
            start: {
              sheetId: worksheetId,
              rowIndex: movement.toRow - 1,
              columnIndex: movementColumnIndex
            },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: {
                      stringValue: updatedHistory
                    },
                    userEnteredFormat: {
                      wrapStrategy: "WRAP"
                    }
                  }
                ]
              }
            ],
            fields:
              "userEnteredValue,userEnteredFormat.wrapStrategy"
          }
        });
      }
    }

    // Add the records after the worksheet's existing data.
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          ...timestampHeaderRequests,
          ...appendRequests,
          ...movementHistoryRequests
        ]
      }
    });

    // Return the export results to Angular.
    res.status(destination === "new" ? 201 : 200).json({
      message: skippedDuplicateRowCount > 0
        ? `${rowsForExport.length} report row(s) appended successfully. ${skippedDuplicateRowCount} potential duplicate row(s) skipped.`
        : destination === "new"
          ? "Google Sheets spreadsheet created successfully."
          : "Data successfully added to the existing Google Spreadsheet.",
      chronologicalSortPerformed: chronologySortContext !== null,
      movedRowCount:
        chronologySortContext?.plan.movements.length ?? 0,
      movementHistoryRecorded:
        movementHistoryRequests.length > 0,
      appendedRowCount: rowsForExport.length,
      skippedDuplicateRowCount,
      spreadsheetId,
      spreadsheetUrl,
      spreadsheetTitle: actualSpreadsheetTitle,
      suggestedSpreadsheetTitle,
      reportType: report.reportType,
      orderCount: report.orderCount,
      quickSaleCount: report.quickSaleCount,
      quickSaleLineItemCount: report.quickSaleLineItemCount,
      generatedAt,
      formatName: savedFormat?.formatName || "Factory Setting",
      usedCustomFormat: Boolean(savedFormat),
      destination,
      worksheetName: sheetName
    });

  } catch (error) {
    // Return a meaningful warning for invalid export column configurations.
    if (error.code === "INVALID_SPREADSHEET_COLUMNS") {
      return res.status(400).json({
        code: error.code,
        message: error.message
      });
    }
    console.error(
      "Google Sheets export failed:",
      error.message
    );

        console.error(
      "Google API HTTP status:",
      error.response?.status
    );

    console.error(
      "Google API error status:",
      error.response?.data?.error?.status
    );

    console.error(
      "Google API error message:",
      error.response?.data?.error?.message
    );

    // A revoked Google refresh token requires reconnection.
    // Use 409 rather than 401 so the Home Gig authentication
    // interceptor does not mistake this for an expired JWT.
    if (error.response?.data?.error === "invalid_grant") {
      return res.status(409).json({
        message:
          "Your Google authorization has expired or been revoked. Please reconnect your Google account."
      });
    }
    // The user may not have access to the requested spreadsheet.
    if (error.response?.status === 403) {
      return res.status(403).json({
        message:
          "You do not have permission to edit this Google Spreadsheet."
      });
    }

    // The requested spreadsheet could not be found.
    if (error.response?.status === 404) {
      return res.status(404).json({
        message:
          "The requested Google Spreadsheet could not be found or Home Gig has not been granted access to it. Please verify the spreadsheet URL and connected Google account."
      });
    }

    res.status(500).json({
      message: "Failed to export to Google Sheets."
    });
  }
};

// Rename an existing Google Spreadsheet after user approval.
const renameGoogleSpreadsheet = async (req, res) => {
  try {
    const {
      spreadsheetUrl,
      newTitle,
      currentTitle
    } = req.body || {};

    const spreadsheetId =
      typeof spreadsheetUrl === "string"
        ? extractSpreadsheetId(spreadsheetUrl.trim())
        : null;

    if (!spreadsheetId) {
      return res.status(400).json({
        message: "Invalid Google Spreadsheet URL."
      });
    }

    if (
      typeof newTitle !== "string" ||
      !newTitle.trim() ||
      typeof currentTitle !== "string"
    ) {
      return res.status(400).json({
        message: "Please provide a valid spreadsheet title."
      });
    }

    const title = newTitle.trim();

    // Use the business owner's authenticated Google connection.
    const sheets = await getAuthenticatedSheetsClient(req.user._id);

    if (!sheets) {
      return res.status(400).json({
        message: "Please connect your Google account."
      });
    }

    // Check whether the title changed since the export.
    const spreadsheet = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "properties(title)"
    });

    const actualTitle = spreadsheet.data.properties?.title;

    if (actualTitle !== currentTitle) {
      return res.status(409).json({
        message:
          "The spreadsheet title has changed since your export. Please review its current title before continuing.",
        currentTitle: actualTitle
      });
    }

    // Update only the spreadsheet title.
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            updateSpreadsheetProperties: {
              properties: {
                title
              },
              fields: "title"
            }
          }
        ]
      }
    });

    return res.status(200).json({
      message: "Spreadsheet title updated successfully.",
      spreadsheetTitle: title
    });

  } catch (error) {
    console.error(
      "Google Spreadsheet rename failed:",
      error.message
    );

    if (error.response?.data?.error === "invalid_grant") {
      return res.status(409).json({
        message:
          "Your Google authorization has expired. Please reconnect your Google account."
      });
    }

    if (error.response?.status === 403) {
      return res.status(403).json({
        message:
          "You do not have permission to rename this Google Spreadsheet."
      });
    }

    if (error.response?.status === 404) {
      return res.status(404).json({
        message: "The Google Spreadsheet could not be found."
      });
    }

    return res.status(500).json({
      message: "Unable to update the spreadsheet title."
    });
  }
};

module.exports = {
  startGoogleAuthorization,
  handleGoogleCallback,
  getGoogleConnectionStatus,
  getSpreadsheetWorksheets,
  createGoogleSpreadsheet,
  renameGoogleSpreadsheet
};
