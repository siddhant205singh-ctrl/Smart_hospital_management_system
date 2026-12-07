const jwt = require('jsonwebtoken');
const User = require('../models/User');

const protect = async (req, res, next) => {
  let token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return res.status(401).json({ error: 'Not authorized to access this route, no token provided' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'smartcare_jwt_super_secret_key_2026_secure');
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return res.status(401).json({ error: 'User no longer exists' });
    }

    if (user.profileCompleted === false || user.status === 'pending_profile_completion') {
      return res.status(403).json({
        error: 'Please complete your profile before accessing SmartCare.',
        status: 'pending_profile_completion',
        profileCompleted: false
      });
    }

    if (user.status && user.status !== 'active') {
      return res.status(403).json({
        error: `Account is currently ${user.status.replace(/_/g, ' ')}. Please complete verification or await admin approval.`,
        status: user.status
      });
    }

    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token expired or invalid', details: err.message });
  }
};

const optionalProtect = async (req, res, next) => {
  let token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'smartcare_jwt_super_secret_key_2026_secure');
    const user = await User.findById(decoded.id).select('-password');
    if (user) {
      req.user = user;
    }
    next();
  } catch (err) {
    next();
  }
};

module.exports = { protect, optionalProtect };
