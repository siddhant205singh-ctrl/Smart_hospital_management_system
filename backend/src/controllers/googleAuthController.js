const User = require('../models/User');
const OAuthLinkRequest = require('../models/OAuthLinkRequest');
const LoginAttempt = require('../models/LoginAttempt');
const {
  verifyGoogleIdToken,
  exchangeAuthorizationCode,
  generateNonce,
  signOAuthState,
  verifyOAuthState,
  signGooglePrefillToken,
  signOnboardingToken,
  verifyOnboardingToken
} = require('../services/googleAuthService');
const {
  generateAccessToken,
  createAndStoreRefreshToken,
  setRefreshTokenCookie,
  getUserActiveSessions,
  revokeUserSessionById
} = require('../utils/tokenUtils');
const { generateAndDispatchOtp, verifyOtpCode } = require('../utils/otpUtils');
const { validatePasswordPolicy } = require('../utils/passwordPolicy');
const { recordFailedLogin, clearFailedLogin } = require('../middleware/lockoutMiddleware');
const { logAudit } = require('../middleware/auditMiddleware');
const { sendWelcomeEmail } = require('../services/emailService');
const { buildUserPayload } = require('../utils/userPayload');

const PROFESSIONAL_ROLES = new Set(['doctor', 'hospital_admin', 'blood_bank_officer', 'admin', 'hospital', 'receptionist']);

function normalizeRoleParam(role) {
  if (!role) return 'patient';
  const map = {
    'hospital-admin': 'hospital_admin',
    'blood-bank-officer': 'blood_bank_officer'
  };
  return map[role] || role;
}

function getRegistrationPathForRole(role) {
  switch (role) {
    case 'doctor':
      return '/register/doctor';
    case 'hospital_admin':
    case 'admin':
    case 'hospital':
      return '/register/hospital-admin';
    case 'blood_bank_officer':
      return '/register/blood-bank-officer';
    default:
      return '/register/patient';
  }
}

function checkAccountStatusResponse(user, res) {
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

  return null;
}

async function issueSessionAndRespond({ user, req, res, extra = {} }) {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const accessToken = generateAccessToken(user._id, user.role);
  const refreshToken = await createAndStoreRefreshToken({
    userId: user._id,
    deviceInfo: req.headers['user-agent'] || 'Web Browser',
    ipAddress
  });

  setRefreshTokenCookie(res, refreshToken);
  const userPayload = await buildUserPayload(user);

  return res.json({
    success: true,
    user: userPayload,
    accessToken,
    refreshToken,
    ...extra
  });
}

/**
 * @route   GET /api/auth/google/state
 * @desc    Issue CSRF-protected state & nonce for Google OAuth popup/redirect flows
 */
exports.getGoogleAuthState = async (req, res) => {
  const intent = req.query.intent || 'login';
  const role = normalizeRoleParam(req.query.role || 'patient');
  const nonce = generateNonce();
  const state = signOAuthState({ nonce, intent, role });
  res.json({ success: true, nonce, state });
};

/**
 * @route   POST /api/auth/google
 * @desc    Verify Google ID token (or redirect code), look up by sub, enforce role & status rules
 */
exports.googleAuth = async (req, res, next) => {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || '';

  try {
    const {
      credential,
      code,
      redirectUri,
      state,
      nonce,
      intent: rawIntent = 'login',
      role: rawRole = 'patient'
    } = req.body || {};

    // Check IP-level lockout for repeated Google auth failures
    const ipLockKey = `google:${ipAddress}`;
    const existingLock = await LoginAttempt.findOne({ email: ipLockKey, ipAddress });
    if (existingLock && existingLock.lockoutUntil && new Date() < new Date(existingLock.lockoutUntil)) {
      const remainingMinutes = Math.ceil((new Date(existingLock.lockoutUntil).getTime() - Date.now()) / 60000);
      return res.status(429).json({
        error: `Too many failed sign-in attempts. Please try again in ${remainingMinutes} minute(s).`,
        locked: true,
        remainingMinutes
      });
    }

    let intent = rawIntent;
    let requestedRole = normalizeRoleParam(rawRole);
    let expectedNonce = nonce || null;

    if (state) {
      try {
        const decodedState = verifyOAuthState(state);
        expectedNonce = decodedState.nonce || expectedNonce;
        if (decodedState.intent) intent = decodedState.intent;
        if (decodedState.role) requestedRole = normalizeRoleParam(decodedState.role);
      } catch (stateErr) {
        await recordFailedLogin(ipLockKey, ipAddress);
        await logAudit({
          action: 'GOOGLE_TOKEN_VERIFY_FAILED',
          resourceType: 'Auth',
          details: { reason: 'invalid_oauth_state' },
          ipAddress,
          userAgent
        });
        return res.status(401).json({ error: 'Security check failed. Please try signing in again.' });
      }
    }

    let googleProfile;
    try {
      if (credential) {
        googleProfile = await verifyGoogleIdToken(credential, { expectedNonce });
      } else if (code) {
        googleProfile = await exchangeAuthorizationCode({ code, redirectUri, expectedNonce });
      } else {
        return res.status(400).json({ error: 'Google sign-in credential is required.' });
      }
    } catch (verifyErr) {
      await recordFailedLogin(ipLockKey, ipAddress);
      await logAudit({
        action: 'GOOGLE_TOKEN_VERIFY_FAILED',
        resourceType: 'Auth',
        details: { code: verifyErr.code || 'VERIFY_FAILED' },
        ipAddress,
        userAgent
      });
      return res.status(verifyErr.statusCode || 401).json({
        error: verifyErr.message || 'Google verification failed. Please sign in again.',
        code: verifyErr.code || 'GOOGLE_VERIFY_FAILED'
      });
    }

    await clearFailedLogin(ipLockKey, ipAddress);

    const { sub, email, name, picture } = googleProfile;

    // Always look up existing Google-linked account by Google "sub" first
    let user = await User.findOne({
      'authProviders.provider': 'google',
      'authProviders.providerId': sub
    }).populate('hospitalId');

    // Professional registration prefill flow
    if (intent === 'register_prefill') {
      if (!['doctor', 'hospital_admin', 'blood_bank_officer'].includes(requestedRole)) {
        return res.status(400).json({ error: 'Invalid professional role for prefill.' });
      }

      if (user) {
        await logAudit({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'GOOGLE_PREFILL_EXISTING_ACCOUNT',
          resourceType: 'User',
          resourceId: user._id,
          details: { status: user.status, requestedRole },
          ipAddress,
          userAgent
        });
        return res.status(409).json({
          error: 'An account linked to this Google profile already exists. Please sign in instead.',
          status: user.status,
          email: user.email,
          role: user.role,
          existingAccount: true
        });
      }

      const emailMatch = await User.findOne({ email });
      if (emailMatch && emailMatch.status !== 'pending_email_verification') {
        return res.status(409).json({
          error: 'An account with this email address already exists. Please sign in and link your Google account in settings.',
          email: emailMatch.email,
          existingAccount: true
        });
      }

      const prefillToken = signGooglePrefillToken({
        sub,
        email,
        name,
        picture,
        role: requestedRole
      });

      await logAudit({
        action: 'GOOGLE_REGISTRATION_PREFILL_ISSUED',
        resourceType: 'Auth',
        details: { role: requestedRole, email },
        ipAddress,
        userAgent
      });

      return res.json({
        success: true,
        action: 'prefill_ready',
        prefillToken,
        profile: { email, name, picture, role: requestedRole }
      });
    }

    // 1. Existing user matched by Google sub
    if (user) {
      // Super Admin rule: disabled by default
      if (user.role === 'super_admin' && process.env.ALLOW_SUPER_ADMIN_GOOGLE_LOGIN !== 'true') {
        await logAudit({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'GOOGLE_LOGIN_BLOCKED',
          resourceType: 'User',
          resourceId: user._id,
          details: { reason: 'super_admin_google_disabled' },
          ipAddress,
          userAgent
        });
        return res.status(403).json({
          error: 'Google sign-in is disabled for Super Admin accounts.',
          code: 'SUPER_ADMIN_GOOGLE_DISABLED'
        });
      }

      // If patient hasn't completed required profile step yet, issue onboarding token only
      if (user.profileCompleted === false || user.status === 'pending_profile_completion') {
        const onboardingToken = signOnboardingToken({ userId: user._id, sub });
        return res.json({
          success: true,
          action: 'complete_profile',
          requiresProfileCompletion: true,
          onboardingToken,
          user: {
            id: user._id,
            name: user.name,
            email: user.email,
            avatar: user.avatar || picture,
            role: user.role,
            status: user.status
          }
        });
      }

      // Check status lifecycle (pending_approval, rejected, suspended, etc.)
      const blocked = checkAccountStatusResponse(user, res);
      if (blocked) {
        await logAudit({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'GOOGLE_LOGIN_BLOCKED',
          resourceType: 'User',
          resourceId: user._id,
          details: { reason: user.status },
          ipAddress,
          userAgent
        });
        return blocked;
      }

      // Enforce 2FA when enabled (including configurable check for professional roles)
      const isProfessional = PROFESSIONAL_ROLES.has(user.role);
      const enforce2FA = user.twoFactorEnabled && (
        !isProfessional || process.env.REQUIRE_2FA_AFTER_GOOGLE_FOR_PROFESSIONALS !== 'false'
      );

      if (enforce2FA) {
        const otpResult = await generateAndDispatchOtp({
          email: user.email,
          userId: user._id,
          purpose: 'login_2fa',
          name: user.name,
          ipAddress
        });

        await logAudit({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'GOOGLE_LOGIN_2FA_CHALLENGE',
          resourceType: 'User',
          resourceId: user._id,
          ipAddress,
          userAgent
        });

        return res.json({
          success: true,
          action: 'requires_2fa',
          requires2FA: true,
          email: user.email,
          message: 'Two-Factor Authentication is enabled. A 6-digit code has been dispatched to your email.',
          devOtpCode: otpResult.devOtpCode
        });
      }

      // Keep matching by sub even if Google email changed; never overwrite user-edited name/avatar/email
      const providerEntry = user.authProviders.find((p) => p.provider === 'google' && p.providerId === sub);
      if (providerEntry) {
        providerEntry.email = email;
        providerEntry.picture = picture || providerEntry.picture;
      }
      user.lastGoogleLoginAt = new Date();
      user.lastLoginAt = new Date();
      user.lastLoginIp = ipAddress;
      await user.save();

      await logAudit({
        userId: user._id,
        userName: user.name,
        userRole: user.role,
        action: 'GOOGLE_LOGIN_SUCCESS',
        resourceType: 'User',
        resourceId: user._id,
        ipAddress,
        userAgent
      });

      return issueSessionAndRespond({
        user,
        req,
        res,
        extra: { action: 'logged_in' }
      });
    }

    // 2. Not matched by sub -> check if email already exists (NEVER silently merge)
    const existingByEmail = await User.findOne({ email });
    if (existingByEmail) {
      if (existingByEmail.role === 'super_admin' && process.env.ALLOW_SUPER_ADMIN_GOOGLE_LOGIN !== 'true') {
        await logAudit({
          userId: existingByEmail._id,
          userName: existingByEmail.name,
          userRole: existingByEmail.role,
          action: 'GOOGLE_LOGIN_BLOCKED',
          resourceType: 'User',
          resourceId: existingByEmail._id,
          details: { reason: 'super_admin_google_disabled_link' },
          ipAddress,
          userAgent
        });
        return res.status(403).json({
          error: 'Google sign-in is disabled for Super Admin accounts.',
          code: 'SUPER_ADMIN_GOOGLE_DISABLED'
        });
      }

      // Create pending OAuthLinkRequest requiring proof of existing account
      const linkReq = await OAuthLinkRequest.create({
        userId: existingByEmail._id,
        provider: 'google',
        providerId: sub,
        email,
        name,
        picture,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        ipAddress
      });

      await logAudit({
        userId: existingByEmail._id,
        userName: existingByEmail.name,
        userRole: existingByEmail.role,
        action: 'GOOGLE_LINK_CHALLENGE_CREATED',
        resourceType: 'OAuthLinkRequest',
        resourceId: linkReq._id,
        details: { email },
        ipAddress,
        userAgent
      });

      return res.json({
        success: true,
        action: 'link_required',
        linkRequestId: linkReq._id,
        email: existingByEmail.email,
        hasPassword: Boolean(existingByEmail.passwordSet && existingByEmail.password),
        message: 'An account with this email already exists. Confirm to link Google sign-in.'
      });
    }

    // 3. Brand new Google user -> Never auto-create professional or super_admin accounts
    if (requestedRole === 'super_admin' || PROFESSIONAL_ROLES.has(requestedRole)) {
      await logAudit({
        action: 'GOOGLE_LOGIN_BLOCKED',
        resourceType: 'Auth',
        details: { reason: 'no_professional_account', requestedRole, email },
        ipAddress,
        userAgent
      });

      return res.status(404).json({
        error: `No ${requestedRole.replace(/_/g, ' ')} account exists for this Google profile. Please register and submit your credentials for approval first.`,
        action: 'no_professional_account',
        role: requestedRole,
        registerPath: getRegistrationPathForRole(requestedRole)
      });
    }

    // 4. Create new Patient account requiring Complete Profile before becoming ACTIVE
    const newPatient = await User.create({
      name,
      email,
      role: 'patient',
      status: 'pending_profile_completion',
      authProvider: 'google',
      authProviders: [{
        provider: 'google',
        providerId: sub,
        email,
        picture,
        linkedAt: new Date()
      }],
      passwordSet: false,
      emailVerifiedAt: new Date(),
      emailVerificationSource: 'google',
      profileCompleted: false,
      avatar: picture || '',
      lastGoogleLoginAt: new Date()
    });

    const onboardingToken = signOnboardingToken({ userId: newPatient._id, sub });

    await logAudit({
      userId: newPatient._id,
      userName: newPatient.name,
      userRole: 'patient',
      action: 'GOOGLE_PATIENT_SIGNUP_INITIATED',
      resourceType: 'User',
      resourceId: newPatient._id,
      details: { email },
      ipAddress,
      userAgent
    });

    return res.status(201).json({
      success: true,
      action: 'complete_profile',
      requiresProfileCompletion: true,
      onboardingToken,
      user: {
        id: newPatient._id,
        name: newPatient.name,
        email: newPatient.email,
        avatar: newPatient.avatar,
        role: newPatient.role,
        status: newPatient.status
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/google/complete-profile
 * @desc    Complete mandatory profile & consent for new Google patients before activation
 */
exports.completeGoogleProfile = async (req, res, next) => {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || '';

  try {
    let token = req.body?.onboardingToken;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({ error: 'Profile completion session is missing. Please sign in with Google again.' });
    }

    let decoded;
    try {
      decoded = verifyOnboardingToken(token);
    } catch (err) {
      return res.status(401).json({ error: err.message });
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    const linkedGoogle = user.authProviders?.find((p) => p.provider === 'google' && p.providerId === decoded.sub);
    if (!linkedGoogle) {
      return res.status(401).json({ error: 'Invalid onboarding session.' });
    }

    if (user.profileCompleted && user.status === 'active') {
      return issueSessionAndRespond({ user, req, res, extra: { status: 'active' } });
    }

    const { phone, dateOfBirth, gender, consentTerms, consentDataProcessing, consent } = req.body || {};

    const cleanPhone = (phone || '').toString().trim();
    if (!cleanPhone || cleanPhone.length < 7) {
      return res.status(400).json({ error: 'Please provide a valid mobile phone number.' });
    }

    if (!dateOfBirth) {
      return res.status(400).json({ error: 'Please provide your date of birth.' });
    }
    const dob = new Date(dateOfBirth);
    if (Number.isNaN(dob.getTime()) || dob > new Date()) {
      return res.status(400).json({ error: 'Please provide a valid date of birth in the past.' });
    }

    if (!['male', 'female', 'other'].includes(gender)) {
      return res.status(400).json({ error: 'Please select a valid gender.' });
    }

    const hasConsent = Boolean(consent || (consentTerms && consentDataProcessing));
    if (!hasConsent) {
      return res.status(400).json({
        error: 'You must accept the Terms of Service, Privacy Policy, and health-data processing consent to activate your account.'
      });
    }

    user.phone = cleanPhone;
    user.dateOfBirth = dob;
    user.gender = gender;
    user.consentAcceptedAt = new Date();
    user.profileCompleted = true;
    user.status = 'active';
    user.lastLoginAt = new Date();
    user.lastGoogleLoginAt = new Date();
    user.lastLoginIp = ipAddress;
    await user.save();

    try {
      await sendWelcomeEmail({
        to: user.email,
        name: user.name,
        loginUrl: `${process.env.CLIENT_URL || 'http://localhost:5173'}/login`
      });
    } catch (mailErr) {
      console.warn('[GoogleAuth] Welcome email warning:', mailErr.message);
    }

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GOOGLE_PATIENT_PROFILE_COMPLETED',
      resourceType: 'User',
      resourceId: user._id,
      ipAddress,
      userAgent
    });

    return issueSessionAndRespond({
      user,
      req,
      res,
      extra: {
        status: 'active',
        message: 'Profile completed! Your SmartCare account is now active.'
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/google/link/start
 * @desc    Start Google account linking (send OTP for existing linkRequestId, or initiate from Settings)
 */
exports.startGoogleLink = async (req, res, next) => {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';

  try {
    const { linkRequestId, credential } = req.body || {};

    // Case A: Authenticated user in Settings > Security clicking "Link Google"
    if (req.user && credential && !linkRequestId) {
      let googleProfile;
      try {
        googleProfile = await verifyGoogleIdToken(credential);
      } catch (err) {
        return res.status(err.statusCode || 401).json({ error: err.message });
      }

      const existingOwner = await User.findOne({
        'authProviders.provider': 'google',
        'authProviders.providerId': googleProfile.sub
      });

      if (existingOwner && String(existingOwner._id) !== String(req.user._id)) {
        return res.status(409).json({
          error: 'This Google account is already linked to another SmartCare account.'
        });
      }

      const user = await User.findById(req.user._id);
      if (!user) return res.status(404).json({ error: 'User not found.' });

      if (user.role === 'super_admin' && process.env.ALLOW_SUPER_ADMIN_GOOGLE_LOGIN !== 'true') {
        return res.status(403).json({ error: 'Google linking is disabled for Super Admin accounts.' });
      }

      const alreadyLinked = user.authProviders?.some(
        (p) => p.provider === 'google' && p.providerId === googleProfile.sub
      );
      if (alreadyLinked) {
        return res.json({ success: true, alreadyLinked: true, message: 'Google account is already linked.' });
      }

      const linkReq = await OAuthLinkRequest.create({
        userId: user._id,
        provider: 'google',
        providerId: googleProfile.sub,
        email: googleProfile.email,
        name: googleProfile.name,
        picture: googleProfile.picture,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        ipAddress
      });

      return res.json({
        success: true,
        linkRequestId: linkReq._id,
        email: user.email,
        googleEmail: googleProfile.email,
        hasPassword: Boolean(user.passwordSet && user.password)
      });
    }

    // Case B: Dispatch OTP to prove ownership for an existing OAuthLinkRequest
    if (!linkRequestId) {
      return res.status(400).json({ error: 'linkRequestId or Google credential is required.' });
    }

    const linkReq = await OAuthLinkRequest.findById(linkRequestId);
    if (!linkReq || linkReq.consumedAt || new Date() > new Date(linkReq.expiresAt)) {
      return res.status(400).json({ error: 'Link request has expired or is invalid. Please sign in with Google again.' });
    }

    const user = await User.findById(linkReq.userId);
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    const otpResult = await generateAndDispatchOtp({
      email: user.email,
      userId: user._id,
      purpose: 'link_google',
      name: user.name,
      ipAddress
    });

    if (!otpResult.success && otpResult.cooldown) {
      return res.status(429).json({ error: otpResult.error, waitSeconds: otpResult.waitSeconds });
    }

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GOOGLE_LINK_OTP_SENT',
      resourceType: 'OAuthLinkRequest',
      resourceId: linkReq._id,
      ipAddress
    });

    return res.json({
      success: true,
      message: 'A 6-digit confirmation code has been sent to your registered email address.',
      devOtpCode: otpResult.devOtpCode
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/google/link/confirm
 * @desc    Confirm Google linking only after verifying password OR email OTP ownership proof
 */
exports.confirmGoogleLink = async (req, res, next) => {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || '';

  try {
    const { linkRequestId, method = 'password', password, otp } = req.body || {};

    if (!linkRequestId) {
      return res.status(400).json({ error: 'linkRequestId is required.' });
    }

    const linkReq = await OAuthLinkRequest.findById(linkRequestId);
    if (!linkReq || linkReq.consumedAt || new Date() > new Date(linkReq.expiresAt)) {
      return res.status(400).json({ error: 'Link request expired or invalid. Please restart Google sign-in.' });
    }

    const user = await User.findById(linkReq.userId).populate('hospitalId');
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    if (req.user && String(req.user._id) !== String(user._id)) {
      return res.status(403).json({ error: 'Not authorized to confirm this link request.' });
    }

    // Check lockout before verifying proof
    const lockAttempt = await LoginAttempt.findOne({ email: user.email, ipAddress });
    if (lockAttempt && lockAttempt.lockoutUntil && new Date() < new Date(lockAttempt.lockoutUntil)) {
      const remainingMinutes = Math.ceil((new Date(lockAttempt.lockoutUntil).getTime() - Date.now()) / 60000);
      return res.status(429).json({
        error: `Account temporarily locked due to failed attempts. Try again in ${remainingMinutes} minute(s).`,
        locked: true,
        remainingMinutes
      });
    }

    // Verify ownership proof (password OR email OTP)
    if (method === 'password') {
      if (!user.passwordSet || !user.password) {
        return res.status(400).json({ error: 'This account does not have a password set. Please verify using email OTP.' });
      }
      if (!password) {
        return res.status(400).json({ error: 'Please enter your account password to confirm linking.' });
      }
      const isMatch = await user.comparePassword(password);
      if (!isMatch) {
        const lockoutStatus = await recordFailedLogin(user.email, ipAddress);
        await logAudit({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'GOOGLE_LINK_FAILED',
          resourceType: 'OAuthLinkRequest',
          resourceId: linkReq._id,
          details: { method: 'password' },
          ipAddress,
          userAgent
        });
        return res.status(401).json({
          error: 'Incorrect password. Account linking was not authorized.',
          attemptsRemaining: lockoutStatus.attemptsRemaining
        });
      }
      await clearFailedLogin(user.email, ipAddress);
    } else if (method === 'otp') {
      if (!otp) {
        return res.status(400).json({ error: 'Please enter the 6-digit verification code sent to your email.' });
      }
      const verification = await verifyOtpCode({
        email: user.email,
        otp,
        purpose: 'link_google'
      });
      if (!verification.success) {
        await logAudit({
          userId: user._id,
          userName: user.name,
          userRole: user.role,
          action: 'GOOGLE_LINK_FAILED',
          resourceType: 'OAuthLinkRequest',
          resourceId: linkReq._id,
          details: { method: 'otp' },
          ipAddress,
          userAgent
        });
        return res.status(400).json({
          error: verification.error,
          attemptsRemaining: verification.attemptsRemaining
        });
      }
    } else {
      return res.status(400).json({ error: 'Invalid verification method. Use password or otp.' });
    }

    // Ensure Google sub isn't linked elsewhere
    const conflict = await User.findOne({
      _id: { $ne: user._id },
      'authProviders.provider': 'google',
      'authProviders.providerId': linkReq.providerId
    });
    if (conflict) {
      return res.status(409).json({ error: 'This Google account is already linked to a different user.' });
    }

    // Attach Google sub safely
    if (!Array.isArray(user.authProviders)) {
      user.authProviders = [];
    }
    const existingEntry = user.authProviders.find((p) => p.provider === 'google');
    if (existingEntry) {
      existingEntry.providerId = linkReq.providerId;
      existingEntry.email = linkReq.email;
      existingEntry.picture = linkReq.picture || existingEntry.picture;
      existingEntry.linkedAt = new Date();
    } else {
      user.authProviders.push({
        provider: 'google',
        providerId: linkReq.providerId,
        email: linkReq.email,
        picture: linkReq.picture,
        linkedAt: new Date()
      });
    }

    if (!user.emailVerifiedAt) {
      user.emailVerifiedAt = new Date();
    }
    if (!user.avatar && linkReq.picture) {
      user.avatar = linkReq.picture;
    }

    linkReq.verifiedAt = new Date();
    linkReq.consumedAt = new Date();
    await Promise.all([user.save(), linkReq.save()]);

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GOOGLE_ACCOUNT_LINKED',
      resourceType: 'User',
      resourceId: user._id,
      details: { method, googleEmail: linkReq.email },
      ipAddress,
      userAgent
    });

    // If user initiated from Settings while logged in, just confirm link
    if (req.user) {
      const userPayload = await buildUserPayload(user);
      return res.json({
        success: true,
        linked: true,
        message: 'Google account linked successfully.',
        user: userPayload
      });
    }

    // Otherwise check status lifecycle & 2FA before issuing login session
    const blocked = checkAccountStatusResponse(user, res);
    if (blocked) {
      return blocked;
    }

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
        linked: true,
        requires2FA: true,
        email: user.email,
        message: 'Google account linked! Please enter your 2FA code to complete login.',
        devOtpCode: otpResult.devOtpCode
      });
    }

    user.lastGoogleLoginAt = new Date();
    user.lastLoginAt = new Date();
    user.lastLoginIp = ipAddress;
    await user.save();

    return issueSessionAndRespond({
      user,
      req,
      res,
      extra: {
        linked: true,
        message: 'Google account linked and signed in successfully.'
      }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/auth/google/unlink
 * @desc    Unlink Google login method (blocked if it is the user's only login method)
 */
exports.unlinkGoogle = async (req, res, next) => {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || '';

  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const hasGoogle = user.authProviders?.some((p) => p.provider === 'google');
    if (!hasGoogle) {
      return res.status(400).json({ error: 'Google account is not currently linked.' });
    }

    if (!user.passwordSet || !user.password) {
      return res.status(400).json({
        error: 'Cannot unlink Google because it is your only sign-in method. Please set a password first.',
        onlyLoginMethod: true
      });
    }

    user.authProviders = user.authProviders.filter((p) => p.provider !== 'google');
    user.authProvider = 'local';
    await user.save();

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'GOOGLE_ACCOUNT_UNLINKED',
      resourceType: 'User',
      resourceId: user._id,
      ipAddress,
      userAgent
    });

    const userPayload = await buildUserPayload(user);
    return res.json({
      success: true,
      message: 'Google sign-in has been unlinked from your account.',
      user: userPayload
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/auth/set-password
 * @desc    Allow Google-only users to set a password after recent Google re-authentication
 */
exports.setPassword = async (req, res, next) => {
  const ipAddress = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers['user-agent'] || '';

  try {
    const { credential, newPassword, confirmPassword } = req.body || {};

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    if (user.passwordSet && user.password) {
      return res.status(400).json({
        error: 'Your account already has a password. Use Change Password instead.'
      });
    }

    if (!credential) {
      return res.status(401).json({
        error: 'Please re-authenticate with Google before setting a password.',
        reauthRequired: true
      });
    }

    let googleProfile;
    try {
      googleProfile = await verifyGoogleIdToken(credential, { maxAgeSeconds: 300 });
    } catch (verifyErr) {
      return res.status(verifyErr.statusCode || 401).json({
        error: verifyErr.message,
        reauthRequired: true
      });
    }

    const linkedGoogle = user.authProviders?.find(
      (p) => p.provider === 'google' && p.providerId === googleProfile.sub
    );
    if (!linkedGoogle) {
      return res.status(403).json({
        error: 'Google account mismatch. Please re-authenticate with the Google account linked to this profile.'
      });
    }

    if (!newPassword || newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const policyCheck = validatePasswordPolicy(newPassword);
    if (!policyCheck.valid) {
      return res.status(400).json({ error: policyCheck.errors[0], allErrors: policyCheck.errors });
    }

    user.password = newPassword;
    user.passwordSet = true;
    await user.save();

    await logAudit({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'PASSWORD_SET_AFTER_GOOGLE_REAUTH',
      resourceType: 'User',
      resourceId: user._id,
      ipAddress,
      userAgent
    });

    const userPayload = await buildUserPayload(user);
    return res.json({
      success: true,
      passwordSet: true,
      message: 'Password set successfully! You can now sign in with email & password or Google.',
      user: userPayload
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/auth/methods
 * @desc    List login methods (password, linked providers, 2FA) and active sessions
 */
exports.getAuthMethods = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const currentRefreshToken = req.cookies?.refreshToken || null;
    const activeSessions = await getUserActiveSessions(user._id, currentRefreshToken);

    const linkedProviders = (user.authProviders || []).map((p) => ({
      provider: p.provider,
      email: p.email,
      linkedAt: p.linkedAt,
      lastUsedAt: p.provider === 'google' ? user.lastGoogleLoginAt : null
    }));

    return res.json({
      success: true,
      passwordSet: Boolean(user.passwordSet && user.password),
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
      linkedProviders,
      activeSessions
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/auth/sessions/:sessionId
 * @desc    Revoke a specific active session
 */
exports.revokeSession = async (req, res, next) => {
  try {
    const revoked = await revokeUserSessionById(req.user._id, req.params.sessionId);
    if (!revoked) {
      return res.status(404).json({ error: 'Session not found or already revoked.' });
    }
    res.json({ success: true, message: 'Session revoked successfully.' });
  } catch (error) {
    next(error);
  }
};
