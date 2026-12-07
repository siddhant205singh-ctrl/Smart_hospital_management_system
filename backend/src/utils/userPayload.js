const Donor = require('../models/Donor');

/**
 * Build sanitized user payload returned to authenticated clients.
 */
const buildUserPayload = async (user) => {
  const donorProfile = await Donor.findOne({ userId: user._id });
  const googleProvider = Array.isArray(user.authProviders)
    ? user.authProviders.find((p) => p.provider === 'google')
    : null;

  return {
    id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: user.role,
    status: user.status,
    profileCompleted: user.profileCompleted !== false,
    passwordSet: user.passwordSet !== false,
    authProvider: user.authProvider || 'local',
    hasGoogleLinked: Boolean(googleProvider),
    googleEmail: googleProvider?.email || null,
    hospitalId: user.hospitalId,
    avatar: user.avatar,
    preferredLanguage: user.preferredLanguage,
    accessibility: user.accessibility,
    familyMembers: user.familyMembers,
    twoFactorEnabled: user.twoFactorEnabled,
    donorProfile: donorProfile ? {
      id: donorProfile._id,
      bloodGroup: donorProfile.bloodGroup,
      totalDonations: donorProfile.totalDonations,
      status: donorProfile.status,
      nextEligibleDate: donorProfile.nextEligibleDate
    } : null
  };
};

module.exports = { buildUserPayload };
