const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Hospital = require('../models/Hospital');
const Donor = require('../models/Donor');
const ApprovalRequest = require('../models/ApprovalRequest');
const VerificationDocument = require('../models/VerificationDocument');
const OtpToken = require('../models/OtpToken');
const { 
  generateAccessToken, 
  createAndStoreRefreshToken, 
  rotateRefreshToken, 
  revokeRefreshToken, 
  revokeAllUserSessions,
  setRefreshTokenCookie,
  clearRefreshTokenCookie
} = require('../utils/tokenUtils');
const { generateAndDispatchOtp, verifyOtpCode } = require('../utils/otpUtils');
const { validatePasswordPolicy } = require('../utils/passwordPolicy');
const { recordFailedLogin, clearFailedLogin: resetFailedLogins } = require('../middleware/lockoutMiddleware');
const { logAudit } = require('../middleware/auditMiddleware');
const { sendWelcomeEmail, sendApplicationSubmittedEmail } = require('../services/emailService');
const { verifyGooglePrefillToken } = require('../services/googleAuthService');
const { buildUserPayload } = require('../utils/userPayload');

// Free/public email domain list for organization check
const FREE_EMAIL_DOMAINS = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com', 'mail.com'];

/**
 * Helper to validate optional Google prefill token for professional registration.
 */
const resolveGooglePrefill = (googlePrefillToken, expectedRole) => {
  if (!googlePrefillToken) return null;
  const decoded = verifyGooglePrefillToken(googlePrefillToken);
  if (decoded.role !== expectedRole) {
    const err = new Error('Google verification token role mismatch. Please verify with Google again.');
    err.statusCode = 400;
    throw err;
  }
  return decoded;
};

const upsertProfessionalApplicant = async ({
  googlePrefill,
  name,
  email,
  phone,
  password,
  role,
  hospitalId
}) => {
  const effectiveName = (googlePrefill ? googlePrefill.name : name).trim();
  const normalizedEmail = (googlePrefill ? googlePrefill.email : email).toLowerCase().trim();
  const hasPassword = Boolean(password);

  if (googlePrefill) {
    const subOwner = await User.findOne({
      'authProviders.provider': 'google',
      'authProviders.providerId': googlePrefill.sub
    });
    if (subOwner) {
      const err = new Error('An account linked to this Google profile already exists. Please sign in instead.');
      err.statusCode = 409;
      throw err;
    }
  }

  let user = await User.findOne({ email: normalizedEmail });
  if (user && ['active', 'pending_approval', 'suspended'].includes(user.status)) {
    const err = new Error(
      user.status === 'pending_approval'
        ? 'An application with this email address is already under administrative review.'
        : 'An account with this email address already exists.'
    );
    err.statusCode = 400;
    throw err;
  }

  const initialStatus = googlePrefill ? 'pending_approval' : 'pending_email_verification';
  const authProviders = googlePrefill
    ? [{
        provider: 'google',
        providerId: googlePrefill.sub,
        email: normalizedEmail,
        picture: googlePrefill.picture || '',
        linkedAt: new Date()
      }]
    : [];

  if (user && user.status === 'pending_email_verification') {
    user.name = effectiveName;
    user.phone = phone.trim();
    if (hasPassword) {
      user.password = password;
      user.passwordSet = true;
    } else if (googlePrefill) {
      user.password = undefined;
      user.passwordSet = false;
    }
    user.role = role;
    user.status = initialStatus;
    user.hospitalId = hospitalId;
    if (googlePrefill) {
      user.authProvider = 'google';
      user.authProviders = authProviders;
      user.emailVerifiedAt = new Date();
      user.emailVerificationSource = 'google';
      if (!user.avatar && googlePrefill.picture) user.avatar = googlePrefill.picture;
    }
    await user.save();
  } else {
    user = await User.create({
      name: effectiveName,
      email: normalizedEmail,
      phone: phone.trim(),
      ...(hasPassword ? { password, passwordSet: true } : { passwordSet: false }),
      role,
      status: initialStatus,
      hospitalId,
      ...(googlePrefill ? {
        authProvider: 'google',
        authProviders,
        emailVerifiedAt: new Date(),
        emailVerificationSource: 'google',
        avatar: googlePrefill.picture || ''
      } : {})
    });
  }

  return { user, normalizedEmail, effectiveName };
};

const finalizeProfessionalRegistration = async ({ user, role, req, extraResponse = {} }) => {
  if (user.emailVerificationSource === 'google') {
    try {
      await sendApplicationSubmittedEmail({
        to: user.email,
        name: user.name,
        role: user.role,
        isHospitalAffiliated: Boolean(user.hospitalId)
      });
    } catch (mailErr) {
      console.warn('[AuthController] Application submitted email warning:', mailErr.message);
    }

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GOOGLE_PROFESSIONAL_SIGNUP_PENDING_APPROVAL',
      resourceType: 'User',
      resourceId: user._id,
      details: { email: user.email, role: user.role },
      ipAddress: req.ip
    });

    return {
      success: true,
      status: 'pending_approval',
      googleVerified: true,
      message: `${role === 'hospital_admin' ? 'Hospital Admin' : role === 'blood_bank_officer' ? 'Blood Bank Officer' : 'Doctor'} application submitted via Google! Your credentials are now queued for administrative approval.`,
      email: user.email,
      role: user.role,
      ...extraResponse
    };
  }

  const otpResult = await generateAndDispatchOtp({
    email: user.email,
    userId: user._id,
    purpose: 'verify_email',
    name: user.name,
    ipAddress: req.ip
  });

  return {
    success: true,
    status: 'pending_email_verification',
    message: `${role === 'hospital_admin' ? 'Hospital Admin' : role === 'blood_bank_officer' ? 'Blood Bank Officer' : 'Doctor'} application registered. A verification code has been dispatched to your email.`,
    email: user.email,
    role: user.role,
    devOtpCode: otpResult.devOtpCode,
    ...extraResponse
  };
};

// ==========================================
// 1. REGISTRATION CONTROLLERS
// ==========================================

/**
 * @route   POST /api/auth/register/patient
 * @desc    Patient self-registration -> PENDING_EMAIL_VERIFICATION -> Dispatches OTP
 */
exports.registerPatient = async (req, res, next) => {
  try {
    const { name, email, phone, dateOfBirth, gender, password, confirmPassword, consent } = req.body;

    if (!name || !email || !phone || !password) {
      return res.status(400).json({ error: 'Please provide full name, email, phone, and password.' });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const policyCheck = validatePasswordPolicy(password);
    if (!policyCheck.valid) {
      return res.status(400).json({ error: policyCheck.errors[0], allErrors: policyCheck.errors });
    }

    const normalizedEmail = email.toLowerCase().trim();
    let existingUser = await User.findOne({ email: normalizedEmail });

    if (existingUser) {
      if (existingUser.status === 'active') {
        return res.status(400).json({
          error: 'An account with this email address already exists and is active. Please sign in directly or reset your password.',
          alreadyActive: true
        });
      }

      if (existingUser.status === 'pending_approval') {
        return res.status(400).json({
          error: 'An application with this email address has already been submitted and is currently under administrative review.',
          alreadyPending: true
        });
      }

      // If pending email verification, update details and re-dispatch OTP
      existingUser.name = name.trim();
      existingUser.phone = phone.trim();
      existingUser.password = password; // Hashed by pre-save
      if (gender) existingUser.gender = gender;
      if (dateOfBirth) existingUser.dateOfBirth = new Date(dateOfBirth);
      await existingUser.save();
    } else {
      existingUser = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        phone: phone.trim(),
        password,
        role: 'patient',
        status: 'pending_email_verification',
        gender: gender || undefined,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined
      });
    }

    // Dispatch OTP
    const otpResult = await generateAndDispatchOtp({
      email: normalizedEmail,
      userId: existingUser._id,
      purpose: 'verify_email',
      name: existingUser.name,
      ipAddress: req.ip
    });

    if (!otpResult.success && otpResult.cooldown) {
      return res.status(429).json({ error: otpResult.error, waitSeconds: otpResult.waitSeconds });
    }

    await logAudit({
      userId: existingUser._id,
      userName: existingUser.name,
      userRole: 'patient',
      action: 'PATIENT_SIGNUP_INITIATED',
      resourceType: 'User',
      resourceId: existingUser._id,
      details: { email: normalizedEmail }
    });

    res.status(201).json({
      success: true,
      message: 'Registration initiated. A 6-digit verification code has been dispatched to your email.',
      email: normalizedEmail,
      role: 'patient',
      devOtpCode: otpResult.devOtpCode // assist local testing
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/register/doctor
 * @desc    Doctor registration with credential documents -> PENDING_EMAIL_VERIFICATION
 */
exports.registerDoctor = async (req, res, next) => {
  try {
    const {
      name,
      email,
      phone,
      medicalCouncilRegNumber,
      councilState,
      qualifications,
      specialization,
      experienceYears,
      isHospitalAffiliated,
      hospitalId,
      practiceLocation,
      password,
      confirmPassword,
      googlePrefillToken
    } = req.body;

    let googlePrefill = null;
    try {
      googlePrefill = resolveGooglePrefill(googlePrefillToken, 'doctor');
    } catch (prefillErr) {
      return res.status(prefillErr.statusCode || 400).json({ error: prefillErr.message });
    }

    const effectiveName = googlePrefill ? googlePrefill.name : name;
    const effectiveEmail = googlePrefill ? googlePrefill.email : email;
    const isAffiliated = !(isHospitalAffiliated === false || isHospitalAffiliated === 'false');
    const resolvedHospitalId = isAffiliated ? hospitalId : undefined;

    if (!effectiveName || !effectiveEmail || !phone || !medicalCouncilRegNumber || !specialization) {
      return res.status(400).json({
        error: 'Please provide all required fields: name, email, phone, medical council registration number, and specialization.'
      });
    }

    if (isAffiliated && !resolvedHospitalId) {
      return res.status(400).json({
        error: 'Please select your affiliated hospital, or choose "Not affiliated with a hospital".'
      });
    }

    if (isAffiliated) {
      const hospitalExists = await Hospital.findById(resolvedHospitalId);
      if (!hospitalExists) {
        return res.status(400).json({ error: 'Selected affiliated hospital was not found.' });
      }
    }

    if (!googlePrefill && !password) {
      return res.status(400).json({ error: 'Password is required unless registering with Google.' });
    }

    if (password) {
      if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Passwords do not match.' });
      }
      const policyCheck = validatePasswordPolicy(password);
      if (!policyCheck.valid) {
        return res.status(400).json({ error: policyCheck.errors[0], allErrors: policyCheck.errors });
      }
    }

    // Verify uniqueness of medical council registration
    const existingDoctorReg = await Doctor.findOne({ 
      medicalCouncilRegNumber: medicalCouncilRegNumber.trim(),
      approvalStatus: { $in: ['pending', 'approved'] }
    });
    if (existingDoctorReg) {
      return res.status(400).json({
        error: 'A doctor account with this Medical Council Registration Number already exists or is under verification.'
      });
    }

    const files = req.files || {};
    if (!files.gov_photo_id || !files.medical_degree || !files.council_registration_cert) {
      return res.status(400).json({
        error: 'Please upload all 3 required documents: Government Photo ID, Medical Degree Certificate, and Council Registration Certificate.'
      });
    }

    let user;
    try {
      ({ user } = await upsertProfessionalApplicant({
        googlePrefill,
        name: effectiveName,
        email: effectiveEmail,
        phone,
        password,
        role: 'doctor',
        hospitalId: resolvedHospitalId
      }));
    } catch (userErr) {
      return res.status(userErr.statusCode || 400).json({ error: userErr.message });
    }

    // Create VerificationDocument entries
    const docKeys = ['gov_photo_id', 'medical_degree', 'council_registration_cert'];
    const documentIds = [];

    for (const key of docKeys) {
      const file = files[key][0];
      const doc = await VerificationDocument.create({
        userId: user._id,
        role: 'doctor',
        documentType: key,
        fileName: file.originalname,
        filePath: file.path,
        fileMimeType: file.mimetype,
        fileSizeBytes: file.size,
        status: 'pending'
      });
      documentIds.push(doc._id);
    }

    // Parse qualifications if provided as JSON string or text
    let parsedQuals = [];
    if (typeof qualifications === 'string') {
      try {
        parsedQuals = JSON.parse(qualifications);
      } catch (e) {
        parsedQuals = [{ degree: qualifications, institution: 'Medical University', year: new Date().getFullYear() }];
      }
    } else if (Array.isArray(qualifications)) {
      parsedQuals = qualifications;
    }

    // Create ApprovalRequest
    const approvalRequest = await ApprovalRequest.create({
      applicantId: user._id,
      applicantRole: 'doctor',
      isHospitalAffiliated: isAffiliated,
      targetReviewerRole: isAffiliated ? 'hospital_admin' : 'super_admin',
      ...(resolvedHospitalId ? { hospitalId: resolvedHospitalId } : {}),
      professionalDetails: {
        medicalCouncilRegNumber: medicalCouncilRegNumber.trim(),
        councilState: councilState || 'National',
        specialization: specialization.trim(),
        experienceYears: Number(experienceYears) || 1,
        qualifications: parsedQuals,
        ...(practiceLocation ? { practiceLocation: practiceLocation.trim() } : {})
      },
      documentIds,
      status: 'pending'
    });

    user.currentApprovalRequestId = approvalRequest._id;
    await user.save();

    // Create or update doctor record
    await Doctor.findOneAndUpdate(
      { userId: user._id },
      {
        $set: {
          userId: user._id,
          name: user.name,
          isHospitalAffiliated: isAffiliated,
          specialty: specialization.trim(),
          specialization: specialization.trim(),
          experienceYears: Number(experienceYears) || 1,
          medicalCouncilRegNumber: medicalCouncilRegNumber.trim(),
          councilState: councilState || 'National',
          practiceLocation: practiceLocation ? practiceLocation.trim() : '',
          approvalStatus: 'pending',
          isVerified: false,
          verificationDocuments: documentIds,
          ...(resolvedHospitalId ? { hospitalId: resolvedHospitalId } : {})
        },
        ...(!resolvedHospitalId ? { $unset: { hospitalId: '' } } : {})
      },
      { upsert: true, new: true }
    );

    const payload = await finalizeProfessionalRegistration({
      user,
      role: 'doctor',
      req,
      extraResponse: {
        isHospitalAffiliated: isAffiliated,
        targetReviewerRole: isAffiliated ? 'hospital_admin' : 'super_admin'
      }
    });
    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/register/hospital-admin
 * @desc    Hospital Admin registration -> Super Admin verification
 */
exports.registerHospitalAdmin = async (req, res, next) => {
  try {
    const {
      name,
      email,
      phone,
      designation,
      hospitalName,
      street,
      city,
      state,
      zip,
      licenseNumber,
      bedsCount,
      hasEmergencyDept,
      password,
      confirmPassword,
      googlePrefillToken
    } = req.body;

    let googlePrefill = null;
    try {
      googlePrefill = resolveGooglePrefill(googlePrefillToken, 'hospital_admin');
    } catch (prefillErr) {
      return res.status(prefillErr.statusCode || 400).json({ error: prefillErr.message });
    }

    const effectiveName = googlePrefill ? googlePrefill.name : name;
    const effectiveEmail = googlePrefill ? googlePrefill.email : email;

    if (!effectiveName || !effectiveEmail || !phone || !hospitalName || !licenseNumber) {
      return res.status(400).json({
        error: 'Please provide all required fields: name, official email, phone, hospital name, and license number.'
      });
    }

    if (!googlePrefill && !password) {
      return res.status(400).json({ error: 'Password is required unless registering with Google.' });
    }

    if (password) {
      if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Passwords do not match.' });
      }
      const policyCheck = validatePasswordPolicy(password);
      if (!policyCheck.valid) {
        return res.status(400).json({ error: policyCheck.errors[0], allErrors: policyCheck.errors });
      }
    }

    const normalizedEmail = effectiveEmail.toLowerCase().trim();
    const domain = normalizedEmail.split('@')[1];
    const isFreeProvider = FREE_EMAIL_DOMAINS.includes(domain);

    const files = req.files || {};
    if (!files.hospital_license || !files.authorization_letter) {
      return res.status(400).json({
        error: 'Please upload both required documents: Hospital Registration/License Document and Authorization Letter.'
      });
    }

    const existingUserCheck = await User.findOne({ email: normalizedEmail });
    if (existingUserCheck && ['active', 'pending_approval', 'suspended'].includes(existingUserCheck.status)) {
      return res.status(400).json({
        error: existingUserCheck.status === 'pending_approval'
          ? 'An application with this email address is already under administrative review.'
          : 'An account with this email address already exists.'
      });
    }

    // Create pending Hospital record
    const hospital = await Hospital.create({
      name: hospitalName.trim(),
      city: city || 'New Delhi',
      phone: phone.trim(),
      emergencyContact: '108',
      address: {
        street: street || 'Main Road',
        city: city || 'New Delhi',
        state: state || 'Delhi',
        zip: zip || '110001'
      },
      licenseNumber: licenseNumber.trim(),
      bedsCount: Number(bedsCount) || 50,
      emergencyAvailable: String(hasEmergencyDept) === 'true',
      approvalStatus: 'pending',
      isVerified: false
    });

    let user;
    try {
      ({ user } = await upsertProfessionalApplicant({
        googlePrefill,
        name: effectiveName,
        email: normalizedEmail,
        phone,
        password,
        role: 'hospital_admin',
        hospitalId: hospital._id
      }));
    } catch (userErr) {
      await Hospital.findByIdAndDelete(hospital._id);
      return res.status(userErr.statusCode || 400).json({ error: userErr.message });
    }

    hospital.adminUserIds = [user._id];
    await hospital.save();

    // Create VerificationDocuments
    const docKeys = ['hospital_license', 'authorization_letter'];
    const documentIds = [];
    for (const key of docKeys) {
      const file = files[key][0];
      const doc = await VerificationDocument.create({
        userId: user._id,
        role: 'hospital_admin',
        documentType: key,
        fileName: file.originalname,
        filePath: file.path,
        fileMimeType: file.mimetype,
        fileSizeBytes: file.size,
        status: 'pending'
      });
      documentIds.push(doc._id);
    }

    // Create ApprovalRequest for Super Admin
    const approvalRequest = await ApprovalRequest.create({
      applicantId: user._id,
      applicantRole: 'hospital_admin',
      hospitalId: hospital._id,
      hospitalDetails: {
        name: hospitalName.trim(),
        city: city || '',
        state: state || '',
        street: street || '',
        zip: zip || '',
        licenseNumber: licenseNumber.trim(),
        bedsCount: Number(bedsCount) || 50,
        hasEmergencyDept: String(hasEmergencyDept) === 'true'
      },
      documentIds,
      status: 'pending'
    });

    user.currentApprovalRequestId = approvalRequest._id;
    await user.save();

    const payload = await finalizeProfessionalRegistration({
      user,
      role: 'hospital_admin',
      req,
      extraResponse: {
        isFreeProviderWarning: isFreeProvider ? 'Notice: You used a public email domain. Official hospital institutional emails are preferred for faster verification.' : null
      }
    });

    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/register/blood-bank-officer
 * @desc    Blood Bank Officer registration -> Super Admin verification
 */
exports.registerBloodBankOfficer = async (req, res, next) => {
  try {
    const {
      name,
      email,
      phone,
      bloodBankLicenseNumber,
      designation,
      hospitalId,
      qualification,
      password,
      confirmPassword,
      googlePrefillToken
    } = req.body;

    let googlePrefill = null;
    try {
      googlePrefill = resolveGooglePrefill(googlePrefillToken, 'blood_bank_officer');
    } catch (prefillErr) {
      return res.status(prefillErr.statusCode || 400).json({ error: prefillErr.message });
    }

    const effectiveName = googlePrefill ? googlePrefill.name : name;
    const effectiveEmail = googlePrefill ? googlePrefill.email : email;

    if (!effectiveName || !effectiveEmail || !phone || !bloodBankLicenseNumber || !hospitalId) {
      return res.status(400).json({
        error: 'Please provide all required fields: name, email, phone, blood bank license number, and hospital affiliation.'
      });
    }

    if (!googlePrefill && !password) {
      return res.status(400).json({ error: 'Password is required unless registering with Google.' });
    }

    if (password) {
      if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Passwords do not match.' });
      }
      const policyCheck = validatePasswordPolicy(password);
      if (!policyCheck.valid) {
        return res.status(400).json({ error: policyCheck.errors[0], allErrors: policyCheck.errors });
      }
    }

    const files = req.files || {};
    if (!files.gov_photo_id || !files.authorization_letter) {
      return res.status(400).json({
        error: 'Please upload Government Photo ID and Appointment/Authorization Letter.'
      });
    }

    let user;
    try {
      ({ user } = await upsertProfessionalApplicant({
        googlePrefill,
        name: effectiveName,
        email: effectiveEmail,
        phone,
        password,
        role: 'blood_bank_officer',
        hospitalId
      }));
    } catch (userErr) {
      return res.status(userErr.statusCode || 400).json({ error: userErr.message });
    }

    // Save documents
    const docKeys = ['gov_photo_id', 'authorization_letter', 'qualification_proof'];
    const documentIds = [];
    for (const key of docKeys) {
      if (files[key] && files[key][0]) {
        const file = files[key][0];
        const doc = await VerificationDocument.create({
          userId: user._id,
          role: 'blood_bank_officer',
          documentType: key,
          fileName: file.originalname,
          filePath: file.path,
          fileMimeType: file.mimetype,
          fileSizeBytes: file.size,
          status: 'pending'
        });
        documentIds.push(doc._id);
      }
    }

    // Create ApprovalRequest (reviewed by Super Admin)
    const approvalRequest = await ApprovalRequest.create({
      applicantId: user._id,
      applicantRole: 'blood_bank_officer',
      targetReviewerRole: 'super_admin',
      hospitalId,
      professionalDetails: {
        bloodBankLicenseNumber: bloodBankLicenseNumber.trim(),
        designation: designation || 'Blood Bank Officer',
        qualifications: [{ degree: qualification || 'Medical Lab Technology', institution: 'Council', year: new Date().getFullYear() }]
      },
      documentIds,
      status: 'pending'
    });

    user.currentApprovalRequestId = approvalRequest._id;
    await user.save();

    const payload = await finalizeProfessionalRegistration({
      user,
      role: 'blood_bank_officer',
      req,
      extraResponse: { targetReviewerRole: 'super_admin' }
    });
    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

/**
 * Legacy @route POST /api/auth/register (backward compatibility for patient registration)
 */
exports.register = async (req, res, next) => {
  return exports.registerPatient(req, res, next);
};

// ==========================================
// 2. EMAIL OTP VERIFICATION & RESEND
// ==========================================

/**
 * @route   POST /api/auth/verify-email
 * @desc    Verify 6-digit email OTP. If Patient -> ACTIVE. If Professional -> PENDING_APPROVAL.
 */
exports.verifyEmail = async (req, res, next) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({ error: 'Please provide your email address and 6-digit verification code.' });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // 1. If user is already verified and active, log them in or report status directly
    const user = await User.findOne({ email: normalizedEmail }).populate('hospitalId');
    if (!user) {
      return res.status(404).json({ error: 'User account not found' });
    }

    if (user.emailVerifiedAt) {
      if (user.role === 'patient') {
        const accessToken = generateAccessToken(user._id, user.role);
        const refreshToken = await createAndStoreRefreshToken({
          userId: user._id,
          deviceInfo: req.headers['user-agent'] || 'Web Browser',
          ipAddress: req.ip
        });
        setRefreshTokenCookie(res, refreshToken);
        const userPayload = await buildUserPayload(user);
        return res.json({
          success: true,
          status: 'active',
          message: 'Email is already verified! Welcome to HealthMS.',
          user: userPayload,
          accessToken,
          refreshToken
        });
      } else {
        return res.json({
          success: true,
          status: user.status || 'pending_approval',
          message: 'Email is already verified! Your credential application is currently under administrative verification.',
          user: {
            id: user._id,
            email: user.email,
            name: user.name,
            role: user.role,
            status: user.status || 'pending_approval'
          }
        });
      }
    }

    // 2. Verify OTP
    const verification = await verifyOtpCode({
      email: normalizedEmail,
      otp,
      purpose: 'verify_email'
    });

    if (!verification.success) {
      return res.status(400).json({
        error: verification.error,
        attemptsRemaining: verification.attemptsRemaining,
        expired: verification.expired,
        locked: verification.locked
      });
    }

    user.emailVerifiedAt = new Date();

    // Patient: Immediate activation
    if (user.role === 'patient') {
      user.status = 'active';
      await user.save();

      // Issue access and rotating refresh token
      const accessToken = generateAccessToken(user._id, user.role);
      const refreshToken = await createAndStoreRefreshToken({
        userId: user._id,
        deviceInfo: req.headers['user-agent'] || 'Web Browser',
        ipAddress: req.ip
      });
      setRefreshTokenCookie(res, refreshToken);

      // Send Welcome Email (safely guarded)
      try {
        await sendWelcomeEmail({
          to: user.email,
          name: user.name,
          loginUrl: `${process.env.CLIENT_URL || 'http://localhost:5173'}/login`
        });
      } catch (mailErr) {
        console.warn('[AuthController] Welcome email warning:', mailErr.message);
      }

      await logAudit({
        userId: user._id,
        userName: user.name,
        userRole: user.role,
        action: 'EMAIL_VERIFIED_PATIENT_ACTIVATED',
        resourceType: 'User',
        resourceId: user._id
      });

      const userPayload = await buildUserPayload(user);

      return res.json({
        success: true,
        status: 'active',
        message: 'Email verified successfully! Welcome to HealthMS.',
        user: userPayload,
        accessToken,
        refreshToken
      });
    }

    // Professional roles (doctor, hospital_admin, blood_bank_officer) -> Transition to PENDING_APPROVAL
    user.status = 'pending_approval';
    await user.save();

    try {
      await sendApplicationSubmittedEmail({
        to: user.email,
        name: user.name,
        role: user.role,
        isHospitalAffiliated: Boolean(user.hospitalId)
      });
    } catch (mailErr) {
      console.warn('[AuthController] Application submitted email warning:', mailErr.message);
    }

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'EMAIL_VERIFIED_PENDING_APPROVAL',
      resourceType: 'User',
      resourceId: user._id
    });

    res.json({
      success: true,
      status: 'pending_approval',
      message: 'Email verified! Your credential application has been submitted for administrative verification.',
      user: {
        id: user._id,
        email: user.email,
        name: user.name,
        role: user.role,
        status: 'pending_approval'
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/resend-otp
 * @desc    Resend OTP with 60-second cooldown & generic response
 */
exports.resendOtp = async (req, res, next) => {
  try {
    const { email, purpose = 'verify_email' } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });

    // Always send generic message to avoid email enumeration
    if (!user) {
      return res.json({
        success: true,
        message: 'If an account exists for this email, a new verification code has been dispatched.'
      });
    }

    if (purpose === 'verify_email' && user.status === 'active') {
      return res.status(400).json({
        error: 'Your email address is already verified and active! You can log in directly.',
        alreadyActive: true
      });
    }

    const otpResult = await generateAndDispatchOtp({
      email: normalizedEmail,
      userId: user._id,
      purpose,
      name: user.name,
      ipAddress: req.ip
    });

    if (!otpResult.success && otpResult.cooldown) {
      return res.status(429).json({
        error: otpResult.error,
        cooldown: true,
        waitSeconds: otpResult.waitSeconds
      });
    }

    res.json({
      success: true,
      message: 'If an account exists for this email, a new verification code has been dispatched.',
      cooldownSeconds: 60,
      devOtpCode: otpResult.devOtpCode
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/auth/latest-otp
 * @desc    Fetch active OTP for development testing and on-screen verification assistant
 */
exports.getLatestOtp = async (req, res, next) => {
  try {
    const email = (req.query.email || '').toLowerCase().trim();
    const purpose = req.query.purpose || 'verify_email';

    if (!email) {
      return res.status(400).json({ error: 'Email parameter is required.' });
    }

    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'Dev assistant endpoint is disabled in production.' });
    }

    const tokenDoc = await OtpToken.findOne({
      email,
      purpose,
      isUsed: false,
      expiresAt: { $gt: new Date() }
    }).sort({ createdAt: -1 });

    if (!tokenDoc || !tokenDoc.devPlainOtp) {
      return res.json({ success: false, message: 'No active verification code found for this email.' });
    }

    res.json({
      success: true,
      otp: tokenDoc.devPlainOtp,
      expiresAt: tokenDoc.expiresAt
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 3. LOGIN & 2FA CONTROLLERS
// ==========================================

/**
 * @route   POST /api/auth/login
 * @desc    Authenticates credentials, checks account status lifecycle, enforces 2FA if enabled
 */
exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';

    if (!email || !password) {
      return res.status(400).json({ error: 'Please provide email and password' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).populate('hospitalId');

    if (!user) {
      const lockoutStatus = await recordFailedLogin(normalizedEmail, ipAddress);
      return res.status(401).json({
        error: 'Invalid email or password.',
        attemptsRemaining: lockoutStatus.attemptsRemaining
      });
    }

    if (user.passwordSet === false || !user.password) {
      return res.status(400).json({
        error: 'This account uses Google Sign-In and does not have a password set yet. Please click "Continue with Google" or use "Forgot Password" to set one.',
        googleOnly: true
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      const lockoutStatus = await recordFailedLogin(normalizedEmail, ipAddress);
      return res.status(401).json({
        error: 'Invalid email or password.',
        attemptsRemaining: lockoutStatus.attemptsRemaining
      });
    }

    // Credentials match -> Reset failed attempts
    await resetFailedLogins(normalizedEmail, ipAddress);

    // ==========================================
    // Check Account Status Lifecycle
    // ==========================================
    if (user.status === 'pending_email_verification') {
      return res.status(403).json({
        error: 'Please verify your email address to log in. A 6-digit verification code has been sent to your email.',
        status: 'pending_email_verification',
        email: user.email,
        role: user.role
      });
    }

    if (user.status === 'pending_approval') {
      return res.status(403).json({
        error: 'Your application is currently under administrative credential review. You will receive an email once approved.',
        status: 'pending_approval',
        email: user.email,
        role: user.role
      });
    }

    if (user.status === 'rejected') {
      return res.status(403).json({
        error: 'Your credential application was not approved.',
        status: 'rejected',
        email: user.email,
        role: user.role,
        rejectionReason: user.rejectionReason || 'Document verification could not be completed.',
        canResubmit: true
      });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({
        error: 'This account has been suspended by system administration. Please contact support.',
        status: 'suspended',
        email: user.email
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        error: `Account is not active (Status: ${user.status}).`,
        status: user.status
      });
    }

    // ==========================================
    // Check Two-Factor Authentication (2FA)
    // ==========================================
    if (user.twoFactorEnabled) {
      const otpResult = await generateAndDispatchOtp({
        email: user.email,
        userId: user._id,
        purpose: 'login_2fa',
        name: user.name,
        ipAddress
      });

      return res.json({
        success: true,
        requires2FA: true,
        email: user.email,
        message: 'Two-Factor Authentication is enabled. A 6-digit code has been dispatched to your email.',
        devOtpCode: otpResult.devOtpCode
      });
    }

    // Standard Login: Issue tokens
    user.lastLoginAt = new Date();
    user.lastLoginIp = ipAddress;
    await user.save();

    const accessToken = generateAccessToken(user._id, user.role);
    const refreshToken = await createAndStoreRefreshToken({
      userId: user._id,
      deviceInfo: req.headers['user-agent'] || 'Web Browser',
      ipAddress
    });
    setRefreshTokenCookie(res, refreshToken);

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'USER_LOGIN_SUCCESS',
      resourceType: 'User',
      resourceId: user._id
    });

    const userPayload = await buildUserPayload(user);

    res.json({
      success: true,
      user: userPayload,
      accessToken,
      refreshToken
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/login/verify-2fa
 * @desc    Verify 2FA OTP and complete login
 */
exports.verify2faLogin = async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';

    if (!email || !otp) {
      return res.status(400).json({ error: 'Please provide email and 2FA verification code' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const verification = await verifyOtpCode({
      email: normalizedEmail,
      otp,
      purpose: 'login_2fa'
    });

    if (!verification.success) {
      return res.status(400).json({
        error: verification.error,
        attemptsRemaining: verification.attemptsRemaining
      });
    }

    const user = await User.findOne({ email: normalizedEmail }).populate('hospitalId');
    if (!user || user.status !== 'active') {
      return res.status(403).json({ error: 'Account is not active' });
    }

    user.lastLoginAt = new Date();
    user.lastLoginIp = ipAddress;
    await user.save();

    const accessToken = generateAccessToken(user._id, user.role);
    const refreshToken = await createAndStoreRefreshToken({
      userId: user._id,
      deviceInfo: req.headers['user-agent'] || 'Web Browser',
      ipAddress
    });
    setRefreshTokenCookie(res, refreshToken);

    const userPayload = await buildUserPayload(user);

    res.json({
      success: true,
      user: userPayload,
      accessToken,
      refreshToken
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/refresh
 * @desc    Rotate Refresh Token & issue fresh Access Token
 */
exports.refreshToken = async (req, res, next) => {
  try {
    let token = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!token && req.headers.cookie) {
      const match = req.headers.cookie.match(/refreshToken=([^;]+)/);
      if (match) token = decodeURIComponent(match[1]);
    }

    if (!token) {
      return res.status(401).json({ error: 'Refresh token is missing' });
    }

    const result = await rotateRefreshToken({
      oldPlainToken: token,
      deviceInfo: req.headers['user-agent'] || 'Web Browser',
      ipAddress: req.ip
    });

    setRefreshTokenCookie(res, result.refreshToken);
    const userPayload = await buildUserPayload(result.user);

    res.json({
      success: true,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      user: userPayload
    });
  } catch (error) {
    clearRefreshTokenCookie(res);
    return res.status(401).json({ error: error.message || 'Token refresh failed' });
  }
};

/**
 * @route   POST /api/auth/logout
 * @desc    Revoke current refresh token session
 */
exports.logout = async (req, res, next) => {
  try {
    let token = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!token && req.headers.cookie) {
      const match = req.headers.cookie.match(/refreshToken=([^;]+)/);
      if (match) token = decodeURIComponent(match[1]);
    }

    if (token) {
      await revokeRefreshToken(token);
    }

    clearRefreshTokenCookie(res);

    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/revoke-all-sessions
 * @desc    Revoke all active sessions for currently logged in user
 */
exports.revokeAllSessions = async (req, res, next) => {
  try {
    await revokeAllUserSessions(req.user._id);
    res.json({
      success: true,
      message: 'All active sessions have been revoked. Please log in again.'
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 4. FORGOT & RESET PASSWORD
// ==========================================

/**
 * @route   POST /api/auth/forgot-password
 * @desc    Dispatches password reset OTP (HMAC-SHA256, 10 min TTL)
 */
exports.forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Email address is required' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });

    // Prevent user enumeration
    if (!user) {
      return res.json({
        success: true,
        message: 'If an account exists with this email, a 6-digit password reset code has been dispatched.'
      });
    }

    const otpResult = await generateAndDispatchOtp({
      email: normalizedEmail,
      userId: user._id,
      purpose: 'forgot_password',
      name: user.name,
      ipAddress: req.ip,
      isGoogleOnly: Boolean(user.passwordSet === false || !user.password)
    });

    if (!otpResult.success && otpResult.cooldown) {
      return res.status(429).json({ error: otpResult.error, waitSeconds: otpResult.waitSeconds });
    }

    res.json({
      success: true,
      message: 'If an account exists with this email, a 6-digit password reset code has been dispatched.',
      cooldownSeconds: 60,
      devOtpCode: otpResult.devOtpCode
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/reset-password
 * @desc    Reset password via verified OTP
 */
exports.resetPassword = async (req, res, next) => {
  try {
    const { email, otp, newPassword, confirmPassword } = req.body;

    if (!email || !otp || !newPassword) {
      return res.status(400).json({ error: 'Email, verification code, and new password are required.' });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const policyCheck = validatePasswordPolicy(newPassword);
    if (!policyCheck.valid) {
      return res.status(400).json({ error: policyCheck.errors[0], allErrors: policyCheck.errors });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const verification = await verifyOtpCode({
      email: normalizedEmail,
      otp,
      purpose: 'forgot_password'
    });

    if (!verification.success) {
      return res.status(400).json({
        error: verification.error,
        attemptsRemaining: verification.attemptsRemaining
      });
    }

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({ error: 'User account not found' });
    }

    user.password = newPassword; // Hashed by pre-save
    user.passwordSet = true;
    await user.save();

    // Revoke all existing sessions for security
    await revokeAllUserSessions(user._id);

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'PASSWORD_RESET_SUCCESS',
      resourceType: 'User',
      resourceId: user._id
    });

    res.json({
      success: true,
      message: 'Password reset successful! All active sessions revoked. Please log in with your new password.'
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 5. ACCOUNT STATUS & PROFILE
// ==========================================

/**
 * @route   GET /api/auth/account-status
 * @desc    Allows applicant or user to check account approval status and reviewer feedback
 */
exports.getAccountStatus = async (req, res, next) => {
  try {
    const email = (req.query.email || req.user?.email || '').toLowerCase().trim();

    if (!email) {
      return res.status(400).json({ error: 'Email is required to inspect account status.' });
    }

    const user = await User.findOne({ email }).populate('hospitalId', 'name city state');
    if (!user) {
      return res.status(404).json({ error: 'No account found for this email address.' });
    }

    const approvalRequest = await ApprovalRequest.findOne({ applicantId: user._id })
      .populate('documentIds')
      .populate('hospitalId', 'name city state')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status,
      hospital: user.hospitalId,
      rejectionReason: user.rejectionReason,
      approvalRequest: approvalRequest ? {
        id: approvalRequest._id,
        status: approvalRequest.status,
        isHospitalAffiliated: approvalRequest.isHospitalAffiliated,
        targetReviewerRole: approvalRequest.targetReviewerRole,
        rejectionReason: approvalRequest.rejectionReason,
        requestedInfoComments: approvalRequest.requestedInfoComments,
        resubmissionCount: approvalRequest.resubmissionCount,
        maxResubmissions: approvalRequest.maxResubmissions,
        createdAt: approvalRequest.createdAt,
        reviewedAt: approvalRequest.reviewedAt,
        documents: approvalRequest.documentIds
      } : null
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/toggle-2fa
 * @desc    Toggle 2FA for logged in user
 */
exports.toggle2FA = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.twoFactorEnabled = !user.twoFactorEnabled;
    await user.save();

    res.json({
      success: true,
      twoFactorEnabled: user.twoFactorEnabled,
      message: `Two-Factor Authentication has been ${user.twoFactorEnabled ? 'enabled' : 'disabled'}.`
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/auth/me
 * @desc    Get currently logged in user
 */
exports.getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).populate('hospitalId');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    const userPayload = await buildUserPayload(user);
    res.json({
      success: true,
      user: userPayload
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PUT /api/auth/profile
 * @desc    Update user profile
 */
exports.updateProfile = async (req, res, next) => {
  try {
    const { name, phone, preferredLanguage, accessibility, familyMembers, address } = req.body;

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (name) user.name = name.trim();
    if (phone) user.phone = phone.trim();
    if (preferredLanguage) user.preferredLanguage = preferredLanguage;
    if (accessibility) user.accessibility = { ...user.accessibility, ...accessibility };
    if (familyMembers) user.familyMembers = familyMembers;
    if (address) user.address = { ...user.address, ...address };

    await user.save();
    const userPayload = await buildUserPayload(user);

    res.json({
      success: true,
      user: userPayload
    });
  } catch (error) {
    next(error);
  }
};
