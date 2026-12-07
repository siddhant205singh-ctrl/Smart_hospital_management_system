const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, minlength: 6 },
  phone: { type: String, trim: true },
  role: { 
    type: String, 
    enum: ['patient', 'doctor', 'hospital_admin', 'admin', 'receptionist', 'blood_bank_officer', 'hospital', 'super_admin'],
    default: 'patient' 
  },
  status: {
    type: String,
    enum: ['pending_email_verification', 'pending_profile_completion', 'pending_approval', 'active', 'rejected', 'suspended'],
    default: 'pending_email_verification',
    index: true
  },
  authProvider: { type: String, enum: ['local', 'google'], default: 'local' },
  authProviders: [{
    provider: { type: String, enum: ['google'], required: true },
    providerId: { type: String, required: true },
    email: { type: String, lowercase: true, trim: true },
    picture: { type: String, default: '' },
    linkedAt: { type: Date, default: Date.now }
  }],
  passwordSet: { type: Boolean, default: true },
  emailVerifiedAt: { type: Date },
  emailVerificationSource: { type: String, enum: ['email_otp', 'google'], default: 'email_otp' },
  profileCompleted: { type: Boolean, default: true },
  lastGoogleLoginAt: { type: Date },
  consentAcceptedAt: { type: Date },
  twoFactorEnabled: { type: Boolean, default: false },
  lastLoginAt: { type: Date },
  lastLoginIp: { type: String },
  failedLoginAttempts: { type: Number, default: 0 },
  lockoutUntil: { type: Date },
  currentApprovalRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'ApprovalRequest' },
  rejectionReason: { type: String, default: '' },
  hospitalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital' },
  avatar: { type: String, default: '' },
  familyMembers: [{
    name: { type: String, required: true },
    relation: { type: String, enum: ['spouse', 'child', 'parent', 'sibling', 'other'], required: true },
    age: { type: Number },
    gender: { type: String, enum: ['male', 'female', 'other'] },
    bloodGroup: { type: String, enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
    allergies: [String]
  }],
  address: {
    street: String,
    city: String,
    state: String,
    zip: String,
    lat: Number,
    lng: Number
  },
  preferredLanguage: { type: String, enum: ['en', 'hi', 'bn'], default: 'en' },
  accessibility: {
    largeFont: { type: Boolean, default: false },
    highContrast: { type: Boolean, default: false }
  },
  donorProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'Donor' },
  gender: { type: String, enum: ['male', 'female', 'other'] },
  dateOfBirth: { type: Date },
  cityArea: { type: String, default: '' },
  locationCoordinates: { lat: Number, lng: Number },
  emergencyContact: {
    name: String,
    relationship: String,
    phone: String
  },
  notificationPreferences: {
    channels: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      sms: { type: Boolean, default: true }
    },
    types: {
      appointments: { type: Boolean, default: true },
      queue: { type: Boolean, default: true },
      reminders: { type: Boolean, default: true },
      bloodAlerts: { type: Boolean, default: true },
      emergency: { type: Boolean, default: true }
    }
  },
  privacySettings: {
    shareWithConsultingDoctors: { type: Boolean, default: true },
    showInDonorDirectory: { type: Boolean, default: true },
    allowEmergencyBreakGlass: { type: Boolean, default: true },
    useHealthDataInAssistant: { type: Boolean, default: true },
    assistantConsentNoticeDismissed: { type: Boolean, default: false }
  },
  patientHealth: {
    bloodGroup: { type: String, enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
    bloodGroupSource: { type: String, enum: ['self_declared', 'verified'], default: 'self_declared' },
    heightCm: Number,
    weightKg: Number,
    allergies: [{ type: String }],
    existingConditions: [{ type: String }],
    currentMedicines: [{ name: String, dosage: String, frequency: String }],
    pastSurgeries: [{ surgery: String, year: Number }]
  },
  donorSettings: {
    willingToDonate: { type: Boolean, default: false },
    lastDonationDate: Date
  },
  profileCompletenessScore: { type: Number, default: 35 },
  refreshToken: { type: String }
}, {
  timestamps: true
});

userSchema.index(
  { 'authProviders.provider': 1, 'authProviders.providerId': 1 },
  { unique: true, partialFilterExpression: { 'authProviders.providerId': { $exists: true, $type: 'string' } } }
);

userSchema.pre('save', async function (next) {
  if (!this.password || !this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.password || !candidatePassword) return false;
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
