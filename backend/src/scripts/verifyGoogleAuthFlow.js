/**
 * End-to-End Verification Suite for SmartCare "Continue with Google" Integration
 * Covers all 10 required security, account rule, 2FA, linking, and regression scenarios
 * against the real Express app, real Mongoose models, real JWT/httpOnly cookies, and real AuditLog.
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

process.env.NODE_ENV = 'test';
process.env.GOOGLE_CLIENT_ID = 'test-smartcare-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-smartcare-secret';
process.env.ALLOW_SUPER_ADMIN_GOOGLE_LOGIN = 'false';
process.env.REQUIRE_2FA_AFTER_GOOGLE_FOR_PROFESSIONALS = 'true';
// Prevent real SMTP/HTTP mail dispatch during automated test runs
delete process.env.SMTP_USER;
delete process.env.SMTP_PASS;
delete process.env.SMTP_HOST;
delete process.env.SMTP_SERVICE;
delete process.env.GMAIL_USER;
delete process.env.GMAIL_PASS;
delete process.env.BREVO_API_KEY;
delete process.env.RESEND_API_KEY;

const mongoose = require('mongoose');
const fs = require('fs');
const axios = require('axios');
const { OAuth2Client } = require('google-auth-library');
const app = require('../app');
const User = require('../models/User');
const OAuthLinkRequest = require('../models/OAuthLinkRequest');
const AuditLog = require('../models/AuditLog');
const OtpToken = require('../models/OtpToken');
const RefreshToken = require('../models/RefreshToken');
const ApprovalRequest = require('../models/ApprovalRequest');
const VerificationDocument = require('../models/VerificationDocument');
const Hospital = require('../models/Hospital');
const { generateAccessToken } = require('../utils/tokenUtils');

// Deterministic token registry for stubbing OAuth2Client.verifyIdToken
const MOCK_TOKENS = new Map();

OAuth2Client.prototype.verifyIdToken = async function ({ idToken, audience }) {
  const entry = MOCK_TOKENS.get(idToken);
  if (!entry) {
    throw new Error('Invalid token signature');
  }
  if (entry.throwNetwork) {
    throw new Error('ECONNREFUSED network error');
  }
  const payload = { ...entry.payload };
  // Enforce library-level audience check simulation just like google-auth-library
  if (payload.aud !== audience) {
    throw new Error(`Wrong recipient, payload audience != requiredAudience`);
  }
  return {
    getPayload: () => payload
  };
};

function registerMockToken(tokenKey, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  MOCK_TOKENS.set(tokenKey, {
    payload: {
      iss: 'https://accounts.google.com',
      aud: process.env.GOOGLE_CLIENT_ID,
      sub: 'google-sub-default',
      email: 'default@example.com',
      email_verified: true,
      name: 'Default Google User',
      picture: 'https://lh3.googleusercontent.com/a/default',
      iat: now,
      exp: now + 3600,
      ...overrides
    }
  });
}

async function runTests() {
  let server;
  let passed = 0;
  let failed = 0;

  function assert(condition, label, extra = '') {
    if (condition) {
      console.log(`  ✅ [PASS] ${label}`);
      passed += 1;
    } else {
      console.error(`  ❌ [FAIL] ${label}${extra ? ` -> ${extra}` : ''}`);
      failed += 1;
    }
  }

  const baseUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/smartcare';
  const testDbUri = baseUri.replace(/\/[^/?]+(\?|$)/, '/smartcare_google_auth_test$1');

  try {
    await mongoose.connect(testDbUri);
    await mongoose.connection.dropDatabase();

    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;
    const api = axios.create({
      baseURL: `http://127.0.0.1:${port}/api`,
      validateStatus: () => true
    });

    console.log('================================================================');
    console.log('🧪 SMARTCARE GOOGLE OAUTH INTEGRATION VERIFICATION SUITE');
    console.log('================================================================\n');

    // ---------------------------------------------------------------
    // TEST 1: New Google patient created -> must complete profile -> ACTIVE
    // ---------------------------------------------------------------
    console.log('1. New Google patient signup & complete-profile enforcement:');
    registerMockToken('tok_new_patient', {
      sub: 'sub-patient-001',
      email: 'new.patient@gmail.com',
      name: 'Aarav Patel',
      picture: 'https://example.com/aarav.jpg'
    });

    const signupRes = await api.post('/auth/google', {
      credential: 'tok_new_patient',
      intent: 'login',
      role: 'patient'
    });

    assert(signupRes.status === 201, 'Returns 201 on new Google patient');
    assert(signupRes.data.action === 'complete_profile', 'Requires profile completion step');
    assert(!signupRes.data.accessToken, 'Does NOT issue active accessToken before profile completion');
    assert(Boolean(signupRes.data.onboardingToken), 'Issues scoped onboardingToken');

    // Attempt to use onboardingToken on protected app route -> MUST be blocked
    const blockedAppRes = await api.get('/profile/me', {
      headers: { Authorization: `Bearer ${signupRes.data.onboardingToken}` }
    });
    assert(blockedAppRes.status === 401 || blockedAppRes.status === 403, 'Cannot access app routes before completing profile');

    // Complete profile with valid fields
    const completeRes = await api.post('/auth/google/complete-profile', {
      onboardingToken: signupRes.data.onboardingToken,
      phone: '+91-9811122233',
      dateOfBirth: '1996-04-12',
      gender: 'male',
      consentTerms: true,
      consentDataProcessing: true
    });

    assert(completeRes.status === 200 && completeRes.data.status === 'active', 'Profile completion activates patient');
    assert(Boolean(completeRes.data.accessToken), 'Issues JWT accessToken after profile completion');
    const setCookieHeader = completeRes.headers['set-cookie'] || [];
    assert(
      setCookieHeader.some((c) => c.includes('refreshToken=') && c.includes('HttpOnly')),
      'Sets httpOnly refreshToken cookie'
    );

    const patientToken = completeRes.data.accessToken;
    const meRes = await api.get('/auth/me', {
      headers: { Authorization: `Bearer ${patientToken}` }
    });
    assert(meRes.status === 200 && meRes.data.user.email === 'new.patient@gmail.com', 'Active Google patient can access /auth/me');

    // ---------------------------------------------------------------
    // TEST 2: email_verified=false or wrong audience rejected
    // ---------------------------------------------------------------
    console.log('\n2. Rejects email_verified=false and wrong audience:');
    registerMockToken('tok_unverified_email', {
      sub: 'sub-unverified-001',
      email: 'unverified@gmail.com',
      email_verified: false
    });
    const unverifiedRes = await api.post('/auth/google', { credential: 'tok_unverified_email' });
    assert(unverifiedRes.status === 403, 'Rejects Google token with email_verified=false');

    registerMockToken('tok_wrong_aud', {
      sub: 'sub-wrong-aud',
      email: 'wrongaud@gmail.com',
      aud: 'evil-other-client.apps.googleusercontent.com'
    });
    const wrongAudRes = await api.post('/auth/google', { credential: 'tok_wrong_aud' });
    assert(wrongAudRes.status === 401, 'Rejects Google token with wrong audience');

    // ---------------------------------------------------------------
    // TEST 3: Existing password account requires proof before linking
    // ---------------------------------------------------------------
    console.log('\n3. Safe account linking (no silent merge / account takeover protection):');
    const existingUser = await User.create({
      name: 'Priya Verma',
      email: 'priya.existing@gmail.com',
      phone: '+91-9800001111',
      password: 'Password123!',
      passwordSet: true,
      role: 'patient',
      status: 'active',
      emailVerifiedAt: new Date(),
      profileCompleted: true
    });

    registerMockToken('tok_priya_google', {
      sub: 'sub-priya-999',
      email: 'priya.existing@gmail.com',
      name: 'Attacker Display Name'
    });

    const linkChallengeRes = await api.post('/auth/google', { credential: 'tok_priya_google' });
    assert(linkChallengeRes.status === 200 && linkChallengeRes.data.action === 'link_required', 'Prompts link confirmation instead of silent merge');
    assert(!linkChallengeRes.data.accessToken, 'No session issued before proving ownership of existing account');

    // Wrong password attempt
    const wrongLinkRes = await api.post('/auth/google/link/confirm', {
      linkRequestId: linkChallengeRes.data.linkRequestId,
      method: 'password',
      password: 'WrongPassword!'
    });
    assert(wrongLinkRes.status === 401, 'Rejects link confirmation with wrong password');

    // Correct password proof
    const goodLinkRes = await api.post('/auth/google/link/confirm', {
      linkRequestId: linkChallengeRes.data.linkRequestId,
      method: 'password',
      password: 'Password123!'
    });
    assert(goodLinkRes.status === 200 && goodLinkRes.data.linked === true && Boolean(goodLinkRes.data.accessToken), 'Links Google sub after valid password proof');

    const priyaUpdated = await User.findById(existingUser._id);
    assert(priyaUpdated.name === 'Priya Verma', 'Does NOT overwrite user-edited name when linking');

    // ---------------------------------------------------------------
    // TEST 4: Linked account logs in directly & matches by sub even if Google email changes
    // ---------------------------------------------------------------
    console.log('\n4. Direct login for linked account & sub matching after email change:');
    await User.findByIdAndUpdate(existingUser._id, { name: 'Priya Custom Edited' });
    registerMockToken('tok_priya_changed_email', {
      sub: 'sub-priya-999',
      email: 'priya.newalias@gmail.com',
      name: 'Google New Name'
    });

    const subLoginRes = await api.post('/auth/google', { credential: 'tok_priya_changed_email' });
    assert(subLoginRes.status === 200 && subLoginRes.data.action === 'logged_in', 'Logs in directly via Google sub');
    assert(subLoginRes.data.user.email === 'priya.existing@gmail.com', 'Does NOT auto-change account email without OTP');
    assert(subLoginRes.data.user.name === 'Priya Custom Edited', 'Does NOT overwrite user-edited name on later login');

    // ---------------------------------------------------------------
    // TEST 5: Never auto-creates or upgrades Doctor, Admin, or Officer
    // ---------------------------------------------------------------
    console.log('\n5. Professional roles never auto-created or upgraded:');
    registerMockToken('tok_unreg_doc', {
      sub: 'sub-doc-unreg',
      email: 'unreg.doc@gmail.com',
      name: 'Dr. Unregistered'
    });
    const noDocRes = await api.post('/auth/google', {
      credential: 'tok_unreg_doc',
      intent: 'login',
      role: 'doctor'
    });
    assert(noDocRes.status === 404 && noDocRes.data.action === 'no_professional_account', 'Blocks unregistered Google doctor login with registration guidance');
    const docCreatedCheck = await User.findOne({ email: 'unreg.doc@gmail.com' });
    assert(!docCreatedCheck, 'Never creates a Doctor user on Google login');

    // Super Admin disabled by default
    await User.create({
      name: 'Platform Super Admin',
      email: 'healthmscare@gmail.com',
      phone: '+91-9214556654',
      password: 'Password123!',
      role: 'super_admin',
      status: 'active',
      emailVerifiedAt: new Date(),
      authProviders: [{ provider: 'google', providerId: 'sub-super-1', email: 'super@smartcare.hospital' }]
    });
    registerMockToken('tok_super_admin', { sub: 'sub-super-1', email: 'super@smartcare.hospital' });
    const superAdminRes = await api.post('/auth/google', { credential: 'tok_super_admin' });
    assert(superAdminRes.status === 403 && superAdminRes.data.code === 'SUPER_ADMIN_GOOGLE_DISABLED', 'Blocks Super Admin Google login by default');

    // ---------------------------------------------------------------
    // TEST 6: Pending, rejected, and suspended accounts blocked with right message
    // ---------------------------------------------------------------
    console.log('\n6. Account status lifecycle blocking on Google login:');
    for (const statusCase of ['pending_approval', 'rejected', 'suspended']) {
      await User.create({
        name: `Doc ${statusCase}`,
        email: `doc.${statusCase}@gmail.com`,
        phone: '+91-9111111111',
        passwordSet: false,
        authProvider: 'google',
        authProviders: [{ provider: 'google', providerId: `sub-${statusCase}`, email: `doc.${statusCase}@gmail.com` }],
        role: 'doctor',
        status: statusCase,
        rejectionReason: statusCase === 'rejected' ? 'Blurry license upload' : ''
      });
      registerMockToken(`tok_${statusCase}`, { sub: `sub-${statusCase}`, email: `doc.${statusCase}@gmail.com` });
      const statusRes = await api.post('/auth/google', { credential: `tok_${statusCase}` });
      assert(statusRes.status === 403 && statusRes.data.status === statusCase, `Blocks ${statusCase} account with 403 and status=${statusCase}`);
    }

    // ---------------------------------------------------------------
    // TEST 7: 2FA applies to professional roles after Google login
    // ---------------------------------------------------------------
    console.log('\n7. 2FA enforcement after Google login for professional roles:');
    const twoFaDoc = await User.create({
      name: 'Dr. TwoFactor',
      email: 'doc.2fa@gmail.com',
      phone: '+91-9222222222',
      passwordSet: false,
      authProvider: 'google',
      authProviders: [{ provider: 'google', providerId: 'sub-doc-2fa', email: 'doc.2fa@gmail.com' }],
      role: 'doctor',
      status: 'active',
      twoFactorEnabled: true,
      emailVerifiedAt: new Date()
    });
    registerMockToken('tok_doc_2fa', { sub: 'sub-doc-2fa', email: 'doc.2fa@gmail.com' });
    const doc2faRes = await api.post('/auth/google', { credential: 'tok_doc_2fa' });
    assert(doc2faRes.status === 200 && doc2faRes.data.requires2FA === true && !doc2faRes.data.accessToken, 'Triggers 2FA OTP challenge for professional user with 2FA enabled');

    const verify2faRes = await api.post('/auth/login/verify-2fa', {
      email: twoFaDoc.email,
      otp: doc2faRes.data.devOtpCode
    });
    assert(verify2faRes.status === 200 && Boolean(verify2faRes.data.accessToken), 'Completes 2FA challenge and issues JWT access token');

    // ---------------------------------------------------------------
    // TEST 8: Unlinking only method blocked; Set a password works after re-auth
    // ---------------------------------------------------------------
    console.log('\n8. Single-method unlink protection & Set a password after Google re-auth:');
    const unlinkBlockedRes = await api.delete('/auth/google/unlink', {
      headers: { Authorization: `Bearer ${patientToken}` }
    });
    assert(unlinkBlockedRes.status === 400 && unlinkBlockedRes.data.onlyLoginMethod === true, 'Blocks unlinking Google when it is the only login method');

    // Stale token (>5 min old iat) rejected for set-password
    const staleNow = Math.floor(Date.now() / 1000) - 600;
    registerMockToken('tok_stale_reauth', {
      sub: 'sub-patient-001',
      email: 'new.patient@gmail.com',
      iat: staleNow
    });
    const staleSetPwdRes = await api.post('/auth/set-password', {
      credential: 'tok_stale_reauth',
      newPassword: 'AaravCare#2026!Secure',
      confirmPassword: 'AaravCare#2026!Secure'
    }, { headers: { Authorization: `Bearer ${patientToken}` } });
    assert(staleSetPwdRes.status === 401 && staleSetPwdRes.data.reauthRequired === true, 'Requires fresh Google re-auth for set-password');

    // Fresh re-auth succeeds
    registerMockToken('tok_fresh_reauth', {
      sub: 'sub-patient-001',
      email: 'new.patient@gmail.com'
    });
    const setPwdRes = await api.post('/auth/set-password', {
      credential: 'tok_fresh_reauth',
      newPassword: 'AaravCare#2026!Secure',
      confirmPassword: 'AaravCare#2026!Secure'
    }, { headers: { Authorization: `Bearer ${patientToken}` } });
    assert(setPwdRes.status === 200 && setPwdRes.data.passwordSet === true, 'Sets password after recent Google re-authentication');

    // Now unlinking Google succeeds
    const unlinkOkRes = await api.delete('/auth/google/unlink', {
      headers: { Authorization: `Bearer ${patientToken}` }
    });
    assert(unlinkOkRes.status === 200, 'Allows unlinking Google once a password is set');

    // Verify user can now log in with email + newly set password
    const pwdLoginAfterUnlink = await api.post('/auth/login', {
      email: 'new.patient@gmail.com',
      password: 'AaravCare#2026!Secure'
    });
    assert(pwdLoginAfterUnlink.status === 200 && Boolean(pwdLoginAfterUnlink.data.accessToken), 'Can log in with email and newly set password');

    // ---------------------------------------------------------------
    // TEST 9: Tampered or expired ID token returns generic error & audit-logged
    // ---------------------------------------------------------------
    console.log('\n9. Tampered & expired ID tokens rejected and audit-logged:');
    const tamperedRes = await api.post('/auth/google', { credential: 'tampered.jwt.signature' });
    assert(tamperedRes.status === 401 && !String(tamperedRes.data.error).includes('signature'), 'Tampered token returns generic 401 error');

    registerMockToken('tok_expired', {
      sub: 'sub-expired',
      email: 'expired@gmail.com',
      exp: Math.floor(Date.now() / 1000) - 120
    });
    const expiredRes = await api.post('/auth/google', { credential: 'tok_expired' });
    assert(expiredRes.status === 401, 'Expired token returns 401 error');

    const failAuditCount = await AuditLog.countDocuments({ action: 'GOOGLE_TOKEN_VERIFY_FAILED' });
    assert(failAuditCount >= 3, `Audit-logged failed verifications (found ${failAuditCount})`);

    // ---------------------------------------------------------------
    // TEST 10: Regression - Existing email/password signup, OTP, login & prefill approval
    // ---------------------------------------------------------------
    console.log('\n10. Regression: Existing email/password + OTP + professional approval flow:');
    const regPatientRes = await api.post('/auth/register/patient', {
      name: 'Classic Patient',
      email: 'classic.patient@example.com',
      phone: '+91-9333333333',
      dateOfBirth: '1992-05-10',
      gender: 'female',
      password: 'ClassicCare#2026!Secure',
      confirmPassword: 'ClassicCare#2026!Secure',
      consent: true
    });
    assert(regPatientRes.status === 201 && Boolean(regPatientRes.data.devOtpCode), 'Classic patient registration dispatches email OTP');

    const verifyOtpRes = await api.post('/auth/verify-email', {
      email: 'classic.patient@example.com',
      otp: regPatientRes.data.devOtpCode
    });
    assert(verifyOtpRes.status === 200 && verifyOtpRes.data.status === 'active' && Boolean(verifyOtpRes.data.accessToken), 'Classic OTP verification activates patient');

    const classicLoginRes = await api.post('/auth/login', {
      email: 'classic.patient@example.com',
      password: 'ClassicCare#2026!Secure'
    });
    assert(classicLoginRes.status === 200 && Boolean(classicLoginRes.data.accessToken), 'Classic email/password login still works');

    // Professional Google prefill check
    registerMockToken('tok_doc_prefill', {
      sub: 'sub-doc-prefill-1',
      email: 'dr.prefill@gmail.com',
      name: 'Dr. Prefill'
    });
    const prefillRes = await api.post('/auth/google', {
      credential: 'tok_doc_prefill',
      intent: 'register_prefill',
      role: 'doctor'
    });
    assert(prefillRes.status === 200 && prefillRes.data.action === 'prefill_ready' && Boolean(prefillRes.data.prefillToken), 'Professional Google prefill returns signed prefillToken without creating user');

    // ---------------------------------------------------------------
    // TEST 11: Affiliated vs Unaffiliated Doctor Registration & Approval Routing
    // ---------------------------------------------------------------
    console.log('\n11. Affiliated vs Unaffiliated Doctor approval isolation:');
    const testHospital = await Hospital.create({
      name: 'Test City Hospital',
      code: 'TCH-01',
      city: 'Delhi',
      phone: '+91-11-22223333',
      emergencyContact: '108',
      approvalStatus: 'approved',
      isVerified: true
    });

    const hospitalAdminUser = await User.create({
      name: 'City Hospital Admin',
      email: 'hosp.admin.test@example.com',
      phone: '+91-9444444444',
      password: 'AdminCare#2026!Secure',
      role: 'hospital_admin',
      hospitalId: testHospital._id,
      status: 'active',
      emailVerifiedAt: new Date()
    });
    const superAdminUser = await User.findOne({ role: 'super_admin' });
    const hospAdminToken = generateAccessToken(hospitalAdminUser._id, 'hospital_admin');
    const superAdminToken = generateAccessToken(superAdminUser._id, 'super_admin');

    const buildDoctorForm = (fields) => {
      const form = new FormData();
      Object.entries(fields).forEach(([k, v]) => form.append(k, v));
      const dummyPdf = new Blob([Buffer.from('%PDF-1.4 test doc')], { type: 'application/pdf' });
      form.append('gov_photo_id', dummyPdf, 'gov_id.pdf');
      form.append('medical_degree', dummyPdf, 'degree.pdf');
      form.append('council_registration_cert', dummyPdf, 'council.pdf');
      return form;
    };

    // 11a. Affiliated Doctor via Google Prefill -> Hospital Admin ONLY
    registerMockToken('tok_aff_doc', {
      sub: 'sub-aff-doc-1',
      email: 'dr.affiliated@gmail.com',
      name: 'Dr. Affiliated'
    });
    const affPrefill = await api.post('/auth/google', {
      credential: 'tok_aff_doc',
      intent: 'register_prefill',
      role: 'doctor'
    });
    const affForm = buildDoctorForm({
      phone: '+91-9555555551',
      medicalCouncilRegNumber: 'MCI-AFF-1001',
      specialization: 'Cardiology',
      isHospitalAffiliated: 'true',
      hospitalId: String(testHospital._id),
      googlePrefillToken: affPrefill.data.prefillToken
    });
    const affRegRes = await api.post('/auth/register/doctor', affForm);
    assert(affRegRes.status === 201 && affRegRes.data.isHospitalAffiliated === true && affRegRes.data.targetReviewerRole === 'hospital_admin', 'Affiliated doctor routed to hospital_admin');

    // 11b. Unaffiliated Doctor via Google Prefill -> Super Admin ONLY
    registerMockToken('tok_indep_doc', {
      sub: 'sub-indep-doc-1',
      email: 'dr.independent@gmail.com',
      name: 'Dr. Independent'
    });
    const indepPrefill = await api.post('/auth/google', {
      credential: 'tok_indep_doc',
      intent: 'register_prefill',
      role: 'doctor'
    });
    const indepForm = buildDoctorForm({
      phone: '+91-9555555552',
      medicalCouncilRegNumber: 'MCI-IND-2002',
      specialization: 'Neurology',
      isHospitalAffiliated: 'false',
      practiceLocation: 'Independent Heart Clinic',
      googlePrefillToken: indepPrefill.data.prefillToken
    });
    const indepRegRes = await api.post('/auth/register/doctor', indepForm);
    assert(indepRegRes.status === 201 && indepRegRes.data.isHospitalAffiliated === false && indepRegRes.data.targetReviewerRole === 'super_admin', 'Unaffiliated doctor routed exclusively to super_admin');

    const affReq = await ApprovalRequest.findOne({ 'professionalDetails.medicalCouncilRegNumber': 'MCI-AFF-1001' });
    const indepReq = await ApprovalRequest.findOne({ 'professionalDetails.medicalCouncilRegNumber': 'MCI-IND-2002' });

    // Check list isolation
    const hospListRes = await api.get('/approvals/pending?status=pending&role=doctor', {
      headers: { Authorization: `Bearer ${hospAdminToken}` }
    });
    const hospReqIds = (hospListRes.data.requests || []).map((r) => String(r._id));
    assert(hospReqIds.includes(String(affReq._id)) && !hospReqIds.includes(String(indepReq._id)), 'Hospital Admin sees affiliated doctor and NOT unaffiliated doctor');

    const superListRes = await api.get('/approvals/pending?status=pending&role=doctor', {
      headers: { Authorization: `Bearer ${superAdminToken}` }
    });
    const superReqIds = (superListRes.data.requests || []).map((r) => String(r._id));
    assert(superReqIds.includes(String(indepReq._id)) && !superReqIds.includes(String(affReq._id)), 'Super Admin sees unaffiliated doctor and NOT affiliated doctor');

    // Cross-approval blocking
    const hospApproveIndepRes = await api.post(`/approvals/${indepReq._id}/approve`, {}, {
      headers: { Authorization: `Bearer ${hospAdminToken}` }
    });
    assert(hospApproveIndepRes.status === 403, 'Hospital Admin is blocked from approving unaffiliated doctor');

    const superApproveAffRes = await api.post(`/approvals/${affReq._id}/approve`, {}, {
      headers: { Authorization: `Bearer ${superAdminToken}` }
    });
    assert(superApproveAffRes.status === 403, 'Super Admin is blocked from approving hospital-affiliated doctor');

    // Authorized approvals succeed
    const hospApproveAffRes = await api.post(`/approvals/${affReq._id}/approve`, {}, {
      headers: { Authorization: `Bearer ${hospAdminToken}` }
    });
    assert(hospApproveAffRes.status === 200, 'Affiliated Hospital Admin approves affiliated doctor');

    const superApproveIndepRes = await api.post(`/approvals/${indepReq._id}/approve`, {}, {
      headers: { Authorization: `Bearer ${superAdminToken}` }
    });
    assert(superApproveIndepRes.status === 200, 'Super Admin approves unaffiliated doctor');

    // Cleanup uploaded test files created during Test 11
    const uploadedDocs = await VerificationDocument.find({});
    for (const d of uploadedDocs) {
      if (d.filePath && fs.existsSync(d.filePath)) {
        fs.unlinkSync(d.filePath);
      }
    }

    console.log('\n================================================================');
    console.log(`Results: ${passed} Passed, ${failed} Failed`);
    console.log('================================================================');

    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

runTests().catch((err) => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
