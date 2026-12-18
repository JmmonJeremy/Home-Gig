const { google } = require("googleapis");

// Allow Home Gig to access both application-created
// and manually created Google spreadsheets.
const GOOGLE_SHEETS_SCOPE =
  "https://www.googleapis.com/auth/spreadsheets";

const createOAuth2Client = () => {
  const requiredVariables = [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REDIRECT_URI"
  ];

  const missingVariables = requiredVariables.filter(
    (variable) => !process.env[variable]
  );

  if (missingVariables.length > 0) {
    throw new Error(
      `Missing Google OAuth environment variables: ${missingVariables.join(", ")}`
    );
  }

  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
};

module.exports = {
  createOAuth2Client,
  GOOGLE_SHEETS_SCOPE
};