const mongoose = require('mongoose');

const oauthLinkRequestSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  provider: {
    type: String,
    enum: ['google'],
    default: 'google',
    required: true
  },
  providerId: {
    type: String,
    required: true,
    index: true
  },
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true
  },
  name: {
    type: String,
    default: ''
  },
  picture: {
    type: String,
    default: ''
  },
  nonceHash: {
    type: String
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: 0 }
  },
  verifiedAt: {
    type: Date
  },
  consumedAt: {
    type: Date
  },
  ipAddress: {
    type: String
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('OAuthLinkRequest', oauthLinkRequestSchema);
