const express = require('express');
const router = express.Router();
const {
  registerDonor,
  submitVoluntaryDonationOffer,
  getMyDonorProfile,
  getDonorCertificate,
  recordVerifiedDonation,
  getPublicBloodAvailability,
  getHospitalInventory,
  adjustBloodStock,
  createBloodRequest,
  getBloodRequests,
  allocateBloodUnits,
  issueBloodRequest,
  linkFamilyMember,
  verifyFamilyLink,
  getFastTrackSettings,
  updateFastTrackSettings,
  getFastTrackAuditLogs
} = require('../controllers/lifeShareController');
const { protect } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/roleMiddleware');

// Donors Registry & Certificate
router.post('/donors/register', protect, registerDonor);
router.post('/donors/voluntary-offer', protect, submitVoluntaryDonationOffer);
router.get('/donors/me', protect, getMyDonorProfile);
router.get('/donors/certificate', protect, getDonorCertificate);

// Verified Donations (Blood Bank Officer & Admin)
router.post('/donations', protect, authorize('blood_bank_officer', 'admin', 'hospital_admin'), recordVerifiedDonation);

// Inventory & Stock Management
router.get('/blood-inventory/public', getPublicBloodAvailability);
router.get('/blood-inventory/hospital/:hospitalId', protect, authorize('blood_bank_officer', 'admin', 'hospital_admin', 'doctor', 'hospital'), getHospitalInventory);
router.post('/blood-inventory/adjust', protect, authorize('blood_bank_officer', 'admin', 'hospital', 'hospital_admin'), adjustBloodStock);

// Blood Requests & Allocation (Clinical Urgency Governed)
router.post('/blood-requests', protect, authorize('doctor', 'blood_bank_officer', 'admin', 'hospital_admin', 'hospital'), createBloodRequest);
router.get('/blood-requests', protect, authorize('doctor', 'blood_bank_officer', 'admin', 'hospital_admin', 'hospital'), getBloodRequests);
router.post('/blood-requests/:id/allocate', protect, authorize('blood_bank_officer', 'admin', 'hospital_admin', 'hospital'), allocateBloodUnits);
router.put('/blood-requests/:id/issue', protect, authorize('blood_bank_officer', 'admin', 'hospital_admin', 'hospital'), issueBloodRequest);

// Family Links
router.post('/family-links', protect, linkFamilyMember);
router.put('/family-links/:id/verify', protect, authorize('blood_bank_officer', 'admin', 'hospital'), verifyFamilyLink);

// Donor Family Fast-Track Settings & Governance
router.get('/fast-track/settings', protect, getFastTrackSettings);
router.put('/fast-track/settings', protect, authorize('admin', 'hospital'), updateFastTrackSettings);
router.get('/fast-track/audit-logs', protect, authorize('admin'), getFastTrackAuditLogs);

module.exports = router;
