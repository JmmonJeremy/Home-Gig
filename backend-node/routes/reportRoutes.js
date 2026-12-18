const express = require("express");
const { generateOrdersPaymentsCsv, getReportDefaultDates } = require("../controllers/reportController");
const {
  getSpreadsheetExportFormats,
  createSpreadsheetExportFormat,
  updateSpreadsheetExportFormat,
  deleteSpreadsheetExportFormat,
  restoreOriginalSpreadsheetExportFormat
} = require("../controllers/spreadsheetExportFormatController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/default-dates", protect, getReportDefaultDates);
router.get("/orders-payments.csv", protect, generateOrdersPaymentsCsv);
// Retrieve all of the owner's saved spreadsheet formats.
router.get("/formats", protect, getSpreadsheetExportFormats);
// Create a new saved spreadsheet format.
router.post("/formats", protect, createSpreadsheetExportFormat);
// Update an existing saved format using its MongoDB ID.
router.put("/formats/:formatId", protect, updateSpreadsheetExportFormat);
// Delete an individual saved spreadsheet format.
router.delete("/formats/:formatId", protect, deleteSpreadsheetExportFormat);
// Restore Factory Setting as the default without deleting saved custom formats.
router.post("/formats/:reportType/restore-original", protect, restoreOriginalSpreadsheetExportFormat);

module.exports = router;
