const { REPORT_TYPES } = require("./reportExport");

// Available columns for regular Orders & Payments.
const ORDER_COLUMNS = [
  { key: "orderNumber", label: "Order #" },
  { key: "customerName", label: "Customer" },
  { key: "customerEmail", label: "Customer Email" },
  { key: "orderDate", label: "Order Date" },
  { key: "orderSummary", label: "Order Summary" },
  { key: "orderTotal", label: "Total" },
  { key: "paymentStatus", label: "Payment Status" },
  { key: "paymentDate", label: "Payment Date" }
];

// Available columns for Quick Sales.
const QUICK_SALE_COLUMNS = [
  { key: "datePurchased", label: "Date Purchased" },
  { key: "itemSold", label: "Item Sold" },
  { key: "numberSold", label: "Number Sold" },
  { key: "moneyReceived", label: "Money Received" }
];

// Available columns for combined Quick Sales + Orders & Payments.
const COMBINED_COLUMNS = [
  { key: "purchaseDate", label: "Purchase Date" },
  { key: "itemsSold", label: "Item(s) Sold" },
  { key: "numberSold", label: "Number Sold" },
  { key: "total", label: "Total" },
  { key: "salesType", label: "Sales Type" },
  { key: "orderNumber", label: "Order #" },
  { key: "customerName", label: "Customer" },
  { key: "customerEmail", label: "Customer Email" },
  { key: "paymentStatus", label: "Payment Status" },
  { key: "paymentDate", label: "Payment Date" }
];

const getOriginalColumns = (reportType) => {
  if (!Object.values(REPORT_TYPES).includes(reportType)) {
    throw new Error("Invalid report type.");
  }

  return {
    quickSaleColumns:
      reportType === REPORT_TYPES.QUICK_SALES
        ? QUICK_SALE_COLUMNS.map(column => ({
            ...column,
            included: true
          }))
        : [],

    orderColumns:
      reportType === REPORT_TYPES.ORDERS
        ? ORDER_COLUMNS.map(column => ({
            ...column,
            included: true
          }))
        : [],

    combinedColumns:
      reportType === REPORT_TYPES.COMBINED
        ? COMBINED_COLUMNS.map(column => ({
            ...column,
            included: true
          }))
        : []
  };
};

module.exports = {
  QUICK_SALE_COLUMNS,
  ORDER_COLUMNS,
  COMBINED_COLUMNS,
  getOriginalColumns
};