const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true
    },
    passwordHash: {
      type: String,
      required: true
    },
    firstName: {
      type: String,
      trim: true
    },
    lastName: {
      type: String,
      trim: true
    },
    businessName: {
      type: String,
      trim: true
    },
    timeZone: {
    type: String,
    trim: true,
    default: "America/Los_Angeles",
    required: true,
    validate: {
      validator: function (value) {
        try {
          new Intl.DateTimeFormat("en-US", {
            timeZone: value
          });

          return true;
        } catch {
          return false;
        }
      },
      message: "Invalid business time zone."
    }
  },
    role: {
      type: String,
      enum: ["owner"],
      default: "owner"
    },
    isActive: {
      type: Boolean,
      default: true
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);