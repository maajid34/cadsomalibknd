const mongoose = require('mongoose');

const {
  text,
  mediaRef,
  makeSchema
} = require('./contentSchema');

const TEAM_CATEGORIES = Object.freeze([
  'Board of Directors',
  'Leadership Team',
  'Management Team',
  'Programme & Technical Team'
]);

function isValidLinkedinUrl(value) {
  if (!value) return true;

  try {
    const url = new URL(value);

    const validHost =
      url.hostname === 'linkedin.com' ||
      url.hostname.endsWith('.linkedin.com');

    return (
      url.protocol === 'https:' &&
      validHost &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
}

const schema = makeSchema({

  fullName: text(150, true),

  slug: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true,
    maxlength: 180,
    match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/
  },

  position: text(200, true),

  category: {
    type: String,
    required: true,
    enum: TEAM_CATEGORIES,
    index: true
  },

  profileImage: {
    ...mediaRef
  },

  shortBiography: text(1000),

  biography: text(15000),

  linkedinUrl: {
    type: String,
    trim: true,
    default: '',
    maxlength: 500,
    validate: {
      validator: isValidLinkedinUrl,
      message: 'LinkedIn URL must be a valid HTTPS LinkedIn address'
    }
  },

  displayOrder: {
    type: Number,
    default: 0,
    min: 0,
    max: 9999,
    validate: {
      validator: Number.isInteger,
      message: 'Display order must be an integer'
    }
  }

});

schema.index({
  status: 1,
  category: 1,
  displayOrder: 1,
  fullName: 1
});

schema.statics.TEAM_CATEGORIES = TEAM_CATEGORIES;

module.exports = mongoose.model(
  'TeamMember',
  schema
);
