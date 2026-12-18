const mongoose = require("mongoose");
const GoogleSheetsConfiguration = require("../models/GoogleSheetsConfiguration");
const { normalizeSpreadsheetUrl, isValidWorksheetName } = require("../utils/googleSheetsValidation");

// Retrieve or initialize the business owner's Google Sheets configuration.
const getOrCreateConfiguration = async (ownerId) => {
  return GoogleSheetsConfiguration.findOneAndUpdate(
    { ownerId },
    {
      $setOnInsert: {
        ownerId,
        defaultDestination: "new",
        defaultSavedDestinationId: null,
        savedDestinations: []
      }
    },
    {
      upsert: true,
      returnDocument: "after",
      runValidators: true
    }
  );
};

// Return only the configuration information needed by the frontend.
const formatConfigurationResponse = (configuration) => {
  return {
    defaultDestination: configuration.defaultDestination,
    defaultSavedDestinationId:
      configuration.defaultSavedDestinationId,
    savedDestinations: configuration.savedDestinations
  };
};

// Validate and normalize a saved spreadsheet destination.
const validateDestination = (spreadsheetUrl, worksheetName) => {
  const normalizedUrl = normalizeSpreadsheetUrl(spreadsheetUrl);

  if (!normalizedUrl) {
    return {
      error: "Please provide a valid Google Spreadsheet URL."
    };
  }

  if (!isValidWorksheetName(worksheetName)) {
    return {
      error: "Please provide a valid worksheet name."
    };
  }

  return {
    spreadsheetUrl: normalizedUrl,
    worksheetName: worksheetName.trim()
  };
};

// Check whether the spreadsheet URL and worksheet name are already saved.
const hasDuplicateDestination = (
  configuration,
  spreadsheetUrl,
  worksheetName,
  excludedDestinationId = null
) => {
  return configuration.savedDestinations.some(destination =>
    destination._id.toString() !== excludedDestinationId &&
    destination.spreadsheetUrl === spreadsheetUrl &&
    destination.worksheetName === worksheetName
  );
};

// --------------------------------------------------
// GET GOOGLE SHEETS CONFIGURATION
// GET /api/google-sheets/configuration
// --------------------------------------------------

const getGoogleSheetsConfiguration = async (req, res) => {
  try {
    const configuration = await getOrCreateConfiguration(
      req.user._id
    );

    res.status(200).json(
      formatConfigurationResponse(configuration)
    );

  } catch (error) {
    console.error(
      "Failed to retrieve Google Sheets configuration:",
      error.message
    );

    res.status(500).json({
      message: "Unable to retrieve Google Sheets configuration."
    });
  }
};

// --------------------------------------------------
// CREATE SAVED GOOGLE SHEETS DESTINATION
// POST /api/google-sheets/destinations
// --------------------------------------------------

const createSavedDestination = async (req, res) => {
  try {
    const { spreadsheetUrl, worksheetName } = req.body || {};

    const validatedDestination = validateDestination(
      spreadsheetUrl,
      worksheetName
    );

    if (validatedDestination.error) {
      return res.status(400).json({
        message: validatedDestination.error
      });
    }

    const configuration = await getOrCreateConfiguration(
      req.user._id
    );

    if (hasDuplicateDestination(
      configuration,
      validatedDestination.spreadsheetUrl,
      validatedDestination.worksheetName
    )) {
      return res.status(409).json({
        message: "This spreadsheet destination is already saved."
      });
    }

    // Add the new destination.
    configuration.savedDestinations.push({
      spreadsheetUrl: validatedDestination.spreadsheetUrl,
      worksheetName: validatedDestination.worksheetName
    });

    const savedDestination =
      configuration.savedDestinations[
        configuration.savedDestinations.length - 1
      ];

    // Automatically use the first saved destination as the
    // default saved spreadsheet.
    if (!configuration.defaultSavedDestinationId) {
      configuration.defaultSavedDestinationId =
        savedDestination._id;
    }

    await configuration.save();

    res.status(201).json({
      message: "Google Spreadsheet destination saved successfully.",
      savedDestination,
      ...formatConfigurationResponse(configuration)
    });

  } catch (error) {
    console.error(
      "Failed to create Google Sheets destination:",
      error.message
    );

    res.status(500).json({
      message: "Unable to save Google Spreadsheet destination."
    });
  }
};

// --------------------------------------------------
// UPDATE SAVED GOOGLE SHEETS DESTINATION
// PUT /api/google-sheets/destinations/:destinationId
// --------------------------------------------------

const updateSavedDestination = async (req, res) => {
  try {
    const { destinationId } = req.params;
    const { spreadsheetUrl, worksheetName } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(destinationId)) {
      return res.status(400).json({
        message: "Invalid spreadsheet destination ID."
      });
    }

    const validatedDestination = validateDestination(
      spreadsheetUrl,
      worksheetName
    );

    if (validatedDestination.error) {
      return res.status(400).json({
        message: validatedDestination.error
      });
    }

    const configuration = await getOrCreateConfiguration(
      req.user._id
    );

    const savedDestination =
      configuration.savedDestinations.id(destinationId);

    if (!savedDestination) {
      return res.status(404).json({
        message: "The saved spreadsheet destination was not found."
      });
    }

    if (hasDuplicateDestination(
      configuration,
      validatedDestination.spreadsheetUrl,
      validatedDestination.worksheetName,
      destinationId
    )) {
      return res.status(409).json({
        message: "This spreadsheet destination is already saved."
      });
    }

    // Update the existing destination without changing its ID.
    savedDestination.spreadsheetUrl =
      validatedDestination.spreadsheetUrl;

    savedDestination.worksheetName =
      validatedDestination.worksheetName;

    await configuration.save();

    res.status(200).json({
      message: "Google Spreadsheet destination updated successfully.",
      savedDestination,
      ...formatConfigurationResponse(configuration)
    });

  } catch (error) {
    console.error(
      "Failed to update Google Sheets destination:",
      error.message
    );

    res.status(500).json({
      message: "Unable to update Google Spreadsheet destination."
    });
  }
};

// --------------------------------------------------
// DELETE SAVED GOOGLE SHEETS DESTINATION
// DELETE /api/google-sheets/destinations/:destinationId
// --------------------------------------------------

const deleteSavedDestination = async (req, res) => {
  try {
    const { destinationId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(destinationId)) {
      return res.status(400).json({
        message: "Invalid spreadsheet destination ID."
      });
    }

    const configuration = await getOrCreateConfiguration(
      req.user._id
    );

    const savedDestination =
      configuration.savedDestinations.id(destinationId);

    if (!savedDestination) {
      return res.status(404).json({
        message: "The saved spreadsheet destination was not found."
      });
    }

    const wasDefault =
      configuration.defaultSavedDestinationId?.toString() ===
      savedDestination._id.toString();

    // Remove the saved destination from Home Gig.
    savedDestination.deleteOne();

    if (configuration.savedDestinations.length === 0) {

      // No existing spreadsheet destinations remain.
      configuration.defaultSavedDestinationId = null;
      configuration.defaultDestination = "new";

    } else if (wasDefault) {

      // Use the first remaining destination as the default.
      configuration.defaultSavedDestinationId =
        configuration.savedDestinations[0]._id;
    }

    await configuration.save();

    res.status(200).json({
      message: "Saved Google Spreadsheet destination deleted successfully.",
      ...formatConfigurationResponse(configuration)
    });

  } catch (error) {
    console.error(
      "Failed to delete Google Sheets destination:",
      error.message
    );

    res.status(500).json({
      message: "Unable to delete saved Google Spreadsheet destination."
    });
  }
};

// --------------------------------------------------
// SET DEFAULT GOOGLE SHEETS EXPORT DESTINATION
// PUT /api/google-sheets/configuration/default-destination
// --------------------------------------------------

const setDefaultDestination = async (req, res) => {
  try {
    const { destination } = req.body || {};

    if (!["new", "existing"].includes(destination)) {
      return res.status(400).json({
        message: "Invalid Google Sheets destination."
      });
    }

    const configuration = await getOrCreateConfiguration(
      req.user._id
    );

    // Existing cannot be the default unless a saved
    // spreadsheet destination is available.
    if (destination === "existing") {
      if (configuration.savedDestinations.length === 0) {
        return res.status(400).json({
          message:
            "Save a Google Spreadsheet destination before setting Existing as the default."
        });
      }

      // Ensure that the default saved destination is valid.
      if (
        !configuration.defaultSavedDestinationId ||
        !configuration.savedDestinations.id(
          configuration.defaultSavedDestinationId
        )
      ) {
        configuration.defaultSavedDestinationId =
          configuration.savedDestinations[0]._id;
      }
    }

    configuration.defaultDestination = destination;

    await configuration.save();

    res.status(200).json({
      message: "Default Google Sheets destination updated successfully.",
      ...formatConfigurationResponse(configuration)
    });

  } catch (error) {
    console.error(
      "Failed to update default Google Sheets destination:",
      error.message
    );

    res.status(500).json({
      message: "Unable to update the default Google Sheets destination."
    });
  }
};

// --------------------------------------------------
// SET DEFAULT SAVED GOOGLE SHEETS DESTINATION
// PUT /api/google-sheets/configuration/default-saved-destination
// --------------------------------------------------

const setDefaultSavedDestination = async (req, res) => {
  try {
    const { destinationId } = req.body || {};

    if (
      typeof destinationId !== "string" ||
      !/^[a-f\d]{24}$/i.test(destinationId)
    ) {
      return res.status(400).json({
        message: "Invalid spreadsheet destination ID."
      });
    }

    const configuration = await getOrCreateConfiguration(
      req.user._id
    );

    const savedDestination =
      configuration.savedDestinations.id(destinationId);

    if (!savedDestination) {
      return res.status(404).json({
        message: "The saved spreadsheet destination was not found."
      });
    }

    // Make the selected saved spreadsheet the default.
    configuration.defaultSavedDestinationId =
      savedDestination._id;

    await configuration.save();

    res.status(200).json({
      message: "Default saved Google Spreadsheet updated successfully.",
      ...formatConfigurationResponse(configuration)
    });

  } catch (error) {
    console.error(
      "Failed to update default saved Google Spreadsheet:",
      error.message
    );

    res.status(500).json({
      message: "Unable to update the default saved Google Spreadsheet."
    });
  }
};

module.exports = {
  getGoogleSheetsConfiguration,
  createSavedDestination,
  updateSavedDestination,
  deleteSavedDestination,
  setDefaultDestination,
  setDefaultSavedDestination
};