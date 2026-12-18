const express = require("express");
const { createQuickSale, getQuickSaleById, updateQuickSale, deleteQuickSale, getQuickSaleHistory, getQuickSaleYearlyTotals } = require("../controllers/quickSaleController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/", protect, createQuickSale);
router.get("/history", protect, getQuickSaleHistory);
router.get("/yearly-totals", protect, getQuickSaleYearlyTotals);
router.get("/:id", protect, getQuickSaleById);
router.put("/:id", protect, updateQuickSale);
router.delete("/:id", protect, deleteQuickSale);

module.exports = router;
