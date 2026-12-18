const express = require("express");
const {
  startGoogleAuthorization,
  handleGoogleCallback,
  getGoogleConnectionStatus,
  getSpreadsheetWorksheets,
  createGoogleSpreadsheet,
  renameGoogleSpreadsheet
} = require("../controllers/googleSheetsController");
const { protect } = require("../middleware/authMiddleware");
const { getGoogleSheetsConfiguration,
        createSavedDestination,
        updateSavedDestination,
        deleteSavedDestination,
        setDefaultDestination,
        setDefaultSavedDestination } 
        = require("../controllers/googleSheetsConfigurationController");

const router = express.Router();

// Start Google account authorization.
router.post("/connect", protect, startGoogleAuthorization);

// Google redirects the browser here after authorization.
// This route intentionally does not use protect because
// Google's redirect does not contain the Home Gig JWT.
router.get("/callback", handleGoogleCallback);

// Check whether the logged-in user has connected Google.
router.get("/status", protect, getGoogleConnectionStatus);

// Retrieve the owner's saved Google Sheets configuration.
router.get("/configuration", protect, getGoogleSheetsConfiguration);

// Set New or Existing as the default export destination.
router.put("/configuration/default-destination", protect, setDefaultDestination);

// Set the default saved Google Spreadsheet destination.
router.put("/configuration/default-saved-destination", protect, setDefaultSavedDestination);

// Save a new Google Spreadsheet destination.
router.post("/destinations", protect, createSavedDestination);

// Update an existing saved Google Spreadsheet destination.
router.put("/destinations/:destinationId", protect, updateSavedDestination);

// Delete a saved Google Spreadsheet destination.
router.delete("/destinations/:destinationId", protect, deleteSavedDestination);

// Retrieve the worksheets in an existing Google Spreadsheet.
router.post("/worksheets", protect, getSpreadsheetWorksheets);

// Create and populate a Google Sheets spreadsheet.
router.post("/export", protect, createGoogleSpreadsheet);

// Rename an existing Google Spreadsheet.
router.put("/title", protect, renameGoogleSpreadsheet);

module.exports = router;
