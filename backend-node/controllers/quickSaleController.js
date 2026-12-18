const mongoose = require("mongoose");

const Order = require("../models/Order");
const Product = require("../models/Product");

const { getNextOrderNumber } = require("../utils/orderNumber");
const { getBusinessDate } = require("../utils/businessDate");

// Determine today's calendar date in the business timezone.
const getTodayInputValue = () => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: process.env.BUSINESS_TIME_ZONE || "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const year = parts.find(part => part.type === "year").value;
  const month = parts.find(part => part.type === "month").value;
  const day = parts.find(part => part.type === "day").value;

  return `${year}-${month}-${day}`;
};

// Validate and convert a date-only value without changing
// the selected calendar date because of timezone differences.
const parsePurchasedDate = (value) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return null;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    return null;
  }

  return date;
};

// --------------------------------------------------
// CREATE OR UPDATE QUICK SALE
// Shared validation and persistence logic
// --------------------------------------------------

const saveQuickSale = async (req, res, quickSaleId = null) => {
  try {
    // Retrieve the existing Quick Sale when updating a transaction.
    let existingQuickSale = null;

    if (quickSaleId !== null) {
      if (!mongoose.Types.ObjectId.isValid(quickSaleId)) {
        return res.status(400).json({
          message: "Please provide a valid Quick Sale ID."
        });
      }

      existingQuickSale = await Order.findOne({
        _id: quickSaleId,
        ownerId: req.user._id,
        orderSource: "Quick Sale"
      });

      if (!existingQuickSale) {
        return res.status(404).json({
          message: "Quick Sale not found."
        });
      }

      // The Quick Sale entry form supports one product per transaction.
      if (existingQuickSale.items.length !== 1) {
        return res.status(400).json({
          message: "This Quick Sale cannot be edited using the single-product form."
        });
      }
    }
    const {
      datePurchased,
      productId,
      quantity,
      unitPrice
    } = req.body;

    // Validate the purchased date.
    const purchasedDate = parsePurchasedDate(datePurchased);

    if (!purchasedDate) {
      return res.status(400).json({
        message: "Please provide a valid date purchased."
      });
    }

    // Prevent Quick Sales from being recorded for future dates.
    const today = getBusinessDate(req.user.timeZone);

    if (datePurchased > today) {
      return res.status(400).json({
        message: "Date Purchased cannot be in the future."
      });
    }

    // Validate the product ID.
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({
        message: "Please select a valid product."
      });
    }

    // Validate the quantity.
    const parsedQuantity = Number(quantity);

    if (
      !Number.isInteger(parsedQuantity) ||
      parsedQuantity < 1
    ) {
      return res.status(400).json({
        message: "Quantity must be a positive whole number."
      });
    }

    // Validate the amount received per item.
    if (
      unitPrice === undefined ||
      unitPrice === null ||
      unitPrice === ""
    ) {
      return res.status(400).json({
        message: "Please enter the amount received per item."
      });
    }

    const parsedUnitPrice = Number(unitPrice);

    if (
      !Number.isFinite(parsedUnitPrice) ||
      parsedUnitPrice < 0
    ) {
      return res.status(400).json({
        message: "Amount received must be zero or greater."
      });
    }

    // Limit monetary calculations to two decimal places.
    const normalizedUnitPrice =
      Math.round((parsedUnitPrice + Number.EPSILON) * 100) / 100;

    const lineTotal =
      Math.round(
        (parsedQuantity * normalizedUnitPrice + Number.EPSILON) * 100
      ) / 100;

    // Preserve historical product information when the product is unchanged.
    const originalItem = existingQuickSale?.items[0];

    const isOriginalProduct =
      originalItem &&
      String(originalItem.productId) === String(productId);

    // Reuse the historical product when unchanged.
    // Otherwise, verify ownership and active product status.
    const product = isOriginalProduct
      ? {
          _id: originalItem.productId,
          name: originalItem.productName
        }
      : await Product.findOne({
      _id: productId,
      ownerId: req.user._id,
      isActive: true
    });

    if (!product) {
      return res.status(404).json({
        message: "Product not found."
      });
    }

    // Update an existing Quick Sale without creating a new order number.
    if (existingQuickSale) {
      const quickSale = await Order.findOneAndUpdate(
        {
          _id: existingQuickSale._id,
          ownerId: req.user._id,
          orderSource: "Quick Sale",
          updatedAt: existingQuickSale.updatedAt
        },
        {
          customerId: null,
          orderDate: purchasedDate,

          items: [
            {
              productId: product._id,
              productName: product.name,
              quantity: parsedQuantity,
              unitPrice: normalizedUnitPrice,
              lineTotal
            }
          ],

          orderTotal: lineTotal,
          paymentStatus: "Paid",
          paymentDate: purchasedDate
        },
        {
          returnDocument: "after",
          runValidators: true
        }
      );

      if (!quickSale) {
        return res.status(409).json({
          message: "This Quick Sale has changed or no longer exists. Please reload it and try again."
        });
      }

      // Inventory remains manually managed.
      return res.status(200).json({
        message: "Quick Sale updated successfully.",
        quickSale
      });
    }

    // Generate the next shared order number.
    const orderNumber = await getNextOrderNumber(req.user._id);

    // Create the Quick Sale as an Order.
    const quickSale = await Order.create({
      ownerId: req.user._id,
      orderNumber,
      customerId: null,
      orderSource: "Quick Sale",
      orderDate: purchasedDate,

      items: [
        {
          productId: product._id,
          productName: product.name,
          quantity: parsedQuantity,
          unitPrice: normalizedUnitPrice,
          lineTotal
        }
      ],

      orderTotal: lineTotal,
      paymentStatus: "Paid",
      paymentDate: purchasedDate
    });

    // Inventory is intentionally NOT adjusted.
    // Automated inventory adjustments remain a stretch requirement.

    res.status(201).json({
      message: "Quick Sale recorded successfully.",
      quickSale
    });

  } catch (error) {
    console.error(
      quickSaleId === null
        ? "Quick Sale creation failed:"
        : "Quick Sale update failed:",
      error.message
    );

    res.status(500).json({
      message: quickSaleId === null
        ? "Failed to record Quick Sale."
        : "Failed to update Quick Sale."
    });
  }
};

// Create a new Quick Sale using the shared save functionality.
const createQuickSale = (req, res) => {
  return saveQuickSale(req, res);
};

// Update an existing Quick Sale using the shared save functionality.
const updateQuickSale = (req, res) => {
  return saveQuickSale(req, res, req.params.id);
};

// Retrieve an individual Quick Sale for editing.
const getQuickSaleById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        message: "Please provide a valid Quick Sale ID."
      });
    }

    const quickSale = await Order.findOne({
      _id: req.params.id,
      ownerId: req.user._id,
      orderSource: "Quick Sale"
    });

    if (!quickSale) {
      return res.status(404).json({
        message: "Quick Sale not found."
      });
    }

    res.json({ quickSale });

  } catch (error) {
    console.error(
      "Failed to retrieve Quick Sale:",
      error.message
    );

    res.status(500).json({
      message: "Failed to retrieve Quick Sale."
    });
  }
};

// Delete an individual Quick Sale belonging to the authenticated owner.
const deleteQuickSale = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        message: "Please provide a valid Quick Sale ID."
      });
    }

    const quickSale = await Order.findOneAndDelete({
      _id: req.params.id,
      ownerId: req.user._id,
      orderSource: "Quick Sale"
    });

    if (!quickSale) {
      return res.status(404).json({
        message: "Quick Sale not found."
      });
    }

    // Inventory remains manually managed.
    res.json({
      message: "Quick Sale deleted successfully."
    });

  } catch (error) {
    console.error(
      "Failed to delete Quick Sale:",
      error.message
    );

    res.status(500).json({
      message: "Failed to delete Quick Sale."
    });
  }
};

const getQuickSaleHistory = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    const start = parsePurchasedDate(startDate);
    const end = parsePurchasedDate(endDate);

    if (!start || !end || start > end) {
      return res.status(400).json({
        message: "Please provide a valid start and end date."
      });
    }

    // Prevent history requests from including future dates.
    const today = getBusinessDate(req.user.timeZone);

    if (startDate > today || endDate > today) {
      return res.status(400).json({
        message: "Start Date and End Date cannot be in the future."
      });
    }

    // Include the entire end date.
    const endExclusive = new Date(
      end.getTime() + 24 * 60 * 60 * 1000
    );

    const sales = await Order.aggregate([
      {
        $match: {
          ownerId: req.user._id,
          orderSource: "Quick Sale",
          orderDate: {
            $gte: start,
            $lt: endExclusive
          }
        }
      },
      { $unwind: "$items" },
      {
        $group: {
          _id: {
            date: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$orderDate",
                timezone: "UTC"
              }
            },
            productId: "$items.productId"
          },
          productName: { $first: "$items.productName" },
          quantitySold: { $sum: "$items.quantity" },
          moneyReceived: { $sum: "$items.lineTotal" },
          transactionCount: { $sum: 1 },
          transactions: {
            $push: {
              _id: "$_id",
              orderNumber: "$orderNumber",
              quantity: "$items.quantity",
              unitPrice: "$items.unitPrice",
              lineTotal: "$items.lineTotal"
            }
          }
        }
      },
      {
        $project: {
          _id: 0,
          date: "$_id.date",
          productId: "$_id.productId",
          productName: 1,
          quantitySold: 1,
          moneyReceived: { $round: ["$moneyReceived", 2] },
          transactionCount: 1,
          transactions: 1
        }
      },
      {
        $sort: {
          date: -1,
          productName: 1
        }
      }
    ]);

    const totalReceived = Math.round(
      sales.reduce(
        (total, sale) => total + sale.moneyReceived,
        0
      ) * 100
    ) / 100;

    const totalQuantitySold = sales.reduce(
      (total, sale) => total + sale.quantitySold,
      0
    );

    res.json({
      startDate,
      endDate,
      sales,
      totalReceived,
      totalQuantitySold
    });

  } catch (error) {
    console.error(
      "Failed to retrieve Quick Sale history:",
      error.message
    );

    res.status(500).json({
      message: "Failed to retrieve Quick Sale history."
    });
  }
};


const getQuickSaleYearlyTotals = async (req, res) => {
  try {
    const yearlyTotals = await Order.aggregate([
      {
        $match: {
          ownerId: req.user._id,
          orderSource: "Quick Sale"
        }
      },
      {
        $group: {
          _id: {
            $year: {
              date: "$orderDate",
              timezone: "UTC"
            }
          },
          totalReceived: { $sum: "$orderTotal" },
          transactionCount: { $sum: 1 }
        }
      },
      {
        $project: {
          _id: 0,
          year: "$_id",
          totalReceived: { $round: ["$totalReceived", 2] },
          transactionCount: 1
        }
      },
      {
        $sort: { year: -1 }
      }
    ]);

    res.json({
      yearlyTotals,
      latestYear: yearlyTotals.length > 0
        ? yearlyTotals[0].year
        : null
    });

  } catch (error) {
    console.error(
      "Failed to retrieve Quick Sale yearly totals:",
      error.message
    );

    res.status(500).json({
      message: "Failed to retrieve Quick Sale yearly totals."
    });
  }
};


module.exports = {
  createQuickSale,
  getQuickSaleById,
  updateQuickSale,
  deleteQuickSale,
  getQuickSaleHistory,
  getQuickSaleYearlyTotals
};
