const { OAuth2Client } = require('google-auth-library');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

let cachedClient = null;
let cachedClientId = null;

function getGoogleClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    const err = new Error('Google sign-in is currently unavailable.');
    err.statusCode = 503;
    err.code = 'GOOGLE_UNAVAILABLE';
    throw err;
  }

  if (!cachedClient || cachedClientId !== clientId) {
    cachedClient = new OAuth2Client(
      clientId,
      process.env.GOOGLE_CLIENT_SECRET || undefined
    );
    cachedClientId = clientId;
  }

  return { client: cachedClient, clientId };
}

function getStateSecret() {
  return process.env.GOOGLE_STATE_SECRET || process.env.JWT_SECRET || 'smartcare_jwt_super_secret_key_2026_secure';
}

/**
 * Verify a Google ID token server-side using google-auth-library.
 * Checks signature, audience, issuer, expiry, and email_verified === true.
 */
async function verifyGoogleIdToken(idToken, { expectedNonce = null, maxAgeSeconds = null } = {}) {
  if (!idToken || typeof idToken !== 'string') {
    const err = new Error('Google authentication failed.');
    err.statusCode = 401;
    err.code = 'GOOGLE_TOKEN_MISSING';
    throw err;
  }

  const { client, clientId } = getGoogleClient();

  let ticket;
  try {
    ticket = await client.verifyIdToken({
      idToken,
      audience: clientId
    });
  } catch (verifyErr) {
    const isNetwork = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network|fetch/i.test(verifyErr.message || '');
    const err = new Error(
      isNetwork
        ? 'Google authentication service is temporarily unavailable. Please try again.'
        : 'Google verification failed. Please sign in again.'
    );
    err.statusCode = isNetwork ? 503 : 401;
    err.code = isNetwork ? 'GOOGLE_UNAVAILABLE' : 'GOOGLE_TOKEN_INVALID';
    err.internalReason = verifyErr.message;
    throw err;
  }

  const payload = ticket.getPayload();
  if (!payload) {
    const err = new Error('Google verification failed. Please sign in again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_EMPTY_PAYLOAD';
    throw err;
  }

  // Strictly validate audience, issuer, expiry, email_verified, and sub
  if (payload.aud !== clientId) {
    const err = new Error('Google verification failed. Please sign in again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_AUDIENCE_MISMATCH';
    throw err;
  }

  if (!GOOGLE_ISSUERS.has(payload.iss)) {
    const err = new Error('Google verification failed. Please sign in again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_ISSUER_INVALID';
    throw err;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!payload.exp || Number(payload.exp) <= nowSeconds) {
    const err = new Error('Google sign-in session expired. Please try again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_TOKEN_EXPIRED';
    throw err;
  }

  if (payload.email_verified !== true) {
    const err = new Error('Your Google email address must be verified before continuing.');
    err.statusCode = 403;
    err.code = 'GOOGLE_EMAIL_UNVERIFIED';
    throw err;
  }

  if (!payload.sub || !payload.email) {
    const err = new Error('Google verification failed. Please sign in again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_MISSING_CLAIMS';
    throw err;
  }

  if (expectedNonce && payload.nonce !== expectedNonce) {
    const err = new Error('Security check failed (nonce mismatch). Please try again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_NONCE_MISMATCH';
    throw err;
  }

  if (maxAgeSeconds) {
    const authTimestamp = Number(payload.auth_time || payload.iat || 0);
    if (!authTimestamp || nowSeconds - authTimestamp > maxAgeSeconds) {
      const err = new Error('Please re-authenticate with Google to confirm this sensitive action.');
      err.statusCode = 401;
      err.code = 'GOOGLE_REAUTH_REQUIRED';
      throw err;
    }
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).toLowerCase().trim(),
    name: String(payload.name || payload.email.split('@')[0] || 'SmartCare User').trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : '',
    emailVerified: true,
    iat: payload.iat
  };
}

/**
 * Exchange authorization code from redirect fallback flow for an ID token,
 * verify it, and immediately discard any Google access/refresh tokens.
 */
async function exchangeAuthorizationCode({ code, redirectUri, expectedNonce = null }) {
  if (!code || typeof code !== 'string') {
    const err = new Error('Authorization code is missing.');
    err.statusCode = 400;
    err.code = 'GOOGLE_CODE_MISSING';
    throw err;
  }

  const { client, clientId } = getGoogleClient();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientSecret) {
    const err = new Error('Google redirect sign-in is not configured on the server.');
    err.statusCode = 503;
    err.code = 'GOOGLE_REDIRECT_NOT_CONFIGURED';
    throw err;
  }

  const allowedRedirect = process.env.GOOGLE_REDIRECT_URI || `${process.env.CLIENT_URL || 'http://localhost:5173'}/auth/google/callback`;
  const effectiveRedirectUri = redirectUri || allowedRedirect;

  if (effectiveRedirectUri !== allowedRedirect && !effectiveRedirectUri.endsWith('/auth/google/callback')) {
    const err = new Error('Invalid OAuth redirect URI.');
    err.statusCode = 400;
    err.code = 'GOOGLE_REDIRECT_INVALID';
    throw err;
  }

  const exchangeClient = new OAuth2Client(clientId, clientSecret, effectiveRedirectUri);

  let tokens;
  try {
    const response = await exchangeClient.getToken(code);
    tokens = response.tokens;
  } catch (exchangeErr) {
    const err = new Error('Google verification failed. Please sign in again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_CODE_EXCHANGE_FAILED';
    err.internalReason = exchangeErr.message;
    throw err;
  }

  if (!tokens || !tokens.id_token) {
    const err = new Error('Google verification failed. Please sign in again.');
    err.statusCode = 401;
    err.code = 'GOOGLE_NO_ID_TOKEN';
    throw err;
  }

  // Only pass id_token forward; never persist tokens.access_token or tokens.refresh_token
  return verifyGoogleIdToken(tokens.id_token, { expectedNonce });
}

function generateNonce() {
  return crypto.randomBytes(16).toString('hex');
}

function signOAuthState({ nonce, intent = 'login', role = 'patient', redirectTo = '' }) {
  return jwt.sign(
    { type: 'google_oauth_state', nonce, intent, role, redirectTo },
    getStateSecret(),
    { expiresIn: '10m' }
  );
}

function verifyOAuthState(stateToken) {
  const decoded = jwt.verify(stateToken, getStateSecret());
  if (!decoded || decoded.type !== 'google_oauth_state') {
    throw new Error('Invalid OAuth state');
  }
  return decoded;
}

function signGooglePrefillToken({ sub, email, name, picture, role }) {
  return jwt.sign(
    { type: 'google_prefill', sub, email, name, picture, role },
    getStateSecret(),
    { expiresIn: '30m' }
  );
}

function verifyGooglePrefillToken(token) {
  const decoded = jwt.verify(token, getStateSecret());
  if (!decoded || decoded.type !== 'google_prefill' || !decoded.sub || !decoded.email) {
    throw new Error('Invalid or expired Google verification token. Please verify with Google again.');
  }
  return decoded;
}

function signOnboardingToken({ userId, sub }) {
  return jwt.sign(
    { type: 'google_onboarding', id: String(userId), sub },
    getStateSecret(),
    { expiresIn: '30m' }
  );
}

function verifyOnboardingToken(token) {
  const decoded = jwt.verify(token, getStateSecret());
  if (!decoded || decoded.type !== 'google_onboarding' || !decoded.id || !decoded.sub) {
    throw new Error('Invalid or expired profile completion session. Please sign in with Google again.');
  }
  return decoded;
}

module.exports = {
  verifyGoogleIdToken,
  exchangeAuthorizationCode,
  generateNonce,
  signOAuthState,
  verifyOAuthState,
  signGooglePrefillToken,
  verifyGooglePrefillToken,
  signOnboardingToken,
  verifyOnboardingToken
};
