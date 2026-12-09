const Donor = require('../models/Donor');
const Donation = require('../models/Donation');
const BloodUnit = require('../models/BloodUnit');
const BloodRequest = require('../models/BloodRequest');
const FamilyLink = require('../models/FamilyLink');
const HealthRecord = require('../models/HealthRecord');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const BloodAlert = require('../models/BloodAlert');
const BloodAlertResponse = require('../models/BloodAlertResponse');
const Notification = require('../models/Notification');
const Hospital = require('../models/Hospital');

const DONOR_TO_RECIPIENT_COMPATIBILITY = {
  'O-': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
  'O+': ['O+', 'A+', 'B+', 'AB+'],
  'A-': ['A-', 'A+', 'AB-', 'AB+'],
  'A+': ['A+', 'AB+'],
  'B-': ['B-', 'B+', 'AB-', 'AB+'],
  'B+': ['B+', 'AB+'],
  'AB-': ['AB-', 'AB+'],
  'AB+': ['AB+']
};

async function findMatchingEmergencyAlert(bloodGroup) {
  if (!bloodGroup) return null;
  const compatibleRecipientGroups = DONOR_TO_RECIPIENT_COMPATIBILITY[bloodGroup] || [bloodGroup];
  const now = new Date();

  const activeAlerts = await BloodAlert.find({
    status: 'active',
    expiresAt: { $gt: now },
    bloodGroup: { $in: compatibleRecipientGroups }
  })
    .populate('hospitalId', 'name city address emergencyContact phone')
    .sort({ createdAt: -1 });

  if (!activeAlerts || activeAlerts.length === 0) return null;

  const urgencyRank = { Critical: 3, High: 2, Normal: 1 };
  activeAlerts.sort((a, b) => {
    const exactA = a.bloodGroup === bloodGroup ? 1 : 0;
    const exactB = b.bloodGroup === bloodGroup ? 1 : 0;
    const rankDiff = (urgencyRank[b.urgency] || 0) - (urgencyRank[a.urgency] || 0);
    if (rankDiff !== 0) return rankDiff;
    return exactB - exactA;
  });

  return activeAlerts[0];
}

async function notifyBloodBankAndHospital(req, { title, message, type = 'voluntary_donation_offer', meta = {}, hospitalId = null, extraUserIds = [] }) {
  const officerQuery = {
    role: { $in: ['blood_bank_officer', 'admin', 'hospital_admin'] },
    status: 'active'
  };
  const officers = await User.find(officerQuery).select('_id role hospitalId');

  let targetIds = officers
    .filter((u) => {
      if (u.role === 'blood_bank_officer') {
        return !hospitalId || !u.hospitalId || String(u.hospitalId) === String(hospitalId);
      }
      if (hospitalId && (u.role === 'hospital_admin' || u.role === 'admin')) {
        return !u.hospitalId || String(u.hospitalId) === String(hospitalId);
      }
      return false;
    })
    .map((u) => String(u._id));

  if (targetIds.length === 0) {
    targetIds = officers.filter((u) => u.role === 'blood_bank_officer').map((u) => String(u._id));
  }

  for (const uid of extraUserIds) {
    if (uid && !targetIds.includes(String(uid))) targetIds.push(String(uid));
  }

  const created = await Promise.allSettled(
    targetIds.map((userId) =>
      Notification.create({
        userId,
        type,
        title,
        message,
        channel: 'in_app',
        meta
      })
    )
  );

  const io = req.app.get('io');
  if (io) {
    io.emit('blood_bank:voluntary_donor_offer', {
      type,
      title,
      message,
      meta,
      createdAt: new Date()
    });
  }

  return created.filter((r) => r.status === 'fulfilled').length;
}
const { logAudit } = require('../middleware/auditMiddleware');

const DEFAULT_LOW_STOCK_THRESHOLD = 3;

function getComponentShelfLifeDays(component) {
  if (component === 'Platelets') return 5;
  if (component === 'Fresh Frozen Plasma (FFP)' || component === 'Cryoprecipitate') return 365;
  if (component === 'Whole Blood') return 35;
  return 42;
}

async function resolveTargetHospital(req, providedHospitalId) {
  let targetHospitalId = providedHospitalId || req.user?.hospitalId;
  if (!targetHospitalId) {
    const defaultHosp = await Hospital.findOne();
    targetHospitalId = defaultHosp?._id;
  }
  const hospitalDoc = targetHospitalId ? await Hospital.findById(targetHospitalId) : null;
  return {
    hospitalId: hospitalDoc?._id || targetHospitalId,
    hospitalDoc
  };
}

function emitInventoryUpdated(req, payload) {
  const io = req.app?.get('io');
  if (io) {
    io.emit('blood:inventory_updated', {
      ...payload,
      updatedAt: new Date()
    });
  }
}

async function triggerAutoShortageAlert({
  req,
  hospitalDoc,
  hospitalId,
  bloodGroup,
  component = 'Packed Red Blood Cells (PRBC)',
  availableUnits = 0,
  deficitUnits = 0,
  minThreshold = DEFAULT_LOW_STOCK_THRESHOLD,
  urgency = 'High',
  includeCompatible = false,
  reason = ''
}) {
  const threshold = Math.max(1, Number(minThreshold) || DEFAULT_LOW_STOCK_THRESHOLD);
  const replenishGap = Math.max(threshold - availableUnits, 1);
  const unitsNeeded = Math.max(Number(deficitUnits) || 0, replenishGap, 1);

  const targetGroups = (includeCompatible || urgency === 'Critical')
    ? (COMPATIBLE_DONORS_MAP[bloodGroup] || [bloodGroup])
    : [bloodGroup];

  const matchedUsers = await User.find({
    'patientHealth.bloodGroup': { $in: targetGroups },
    'donorSettings.willingToDonate': { $ne: false },
    'notificationPreferences.types.bloodAlerts': { $ne: false }
  }).select('_id name preferredLanguage');

  const matchedDonorsCount = matchedUsers.length;
  const hospitalName = hospitalDoc?.name || 'HealthMS Hospital';

  let alert = await BloodAlert.findOne({
    hospitalId,
    bloodGroup,
    component,
    status: 'active',
    expiresAt: { $gt: new Date() }
  }).sort({ createdAt: -1 });

  let created = false;
  if (alert) {
    if (alert.unitsNeeded < unitsNeeded) {
      alert.unitsNeeded = unitsNeeded;
      await alert.save();
    }
    return { alert, created, matchedDonorsCount };
  }

  alert = await BloodAlert.create({
    hospitalId,
    raisedBy: req.user._id,
    bloodGroup,
    component,
    unitsNeeded,
    urgency,
    matchingMode: (includeCompatible || urgency === 'Critical') ? 'include_compatible' : 'exact_match',
    contactDesk: `${hospitalName} Blood Bank Emergency Desk`,
    contactPhone: hospitalDoc?.emergencyPhone || hospitalDoc?.phone || req.user?.phone || '+91-11-26925858',
    radiusKm: 25,
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    status: 'active',
    matchedUsersCount: matchedDonorsCount,
    autoTriggerSuggested: true
  });
  created = true;

  await Promise.allSettled(
    matchedUsers.map((u) => {
      const isHi = u.preferredLanguage === 'hi';
      const notifTitle = isHi
        ? `🚨 तत्काल रक्तदान की आवश्यकता: ${bloodGroup}`
        : `🚨 URGENT Voluntary Blood Needed: ${bloodGroup} (${unitsNeeded} units)`;
      const notifMsg = isHi
        ? `${hospitalName} में ${bloodGroup} रक्त की कमी है (${availableUnits} यूनिट उपलब्ध)। कृपया स्वेच्छा से रक्तदान करें।`
        : `${hospitalName} is running low on ${bloodGroup} ${component} (${availableUnits} units remaining). ${reason || 'Please step forward for voluntary unpaid blood donation!'}`;

      return Notification.create({
        userId: u._id,
        type: 'blood_shortage_alert',
        title: notifTitle,
        message: notifMsg,
        channel: 'in_app',
        meta: {
          alertId: alert._id,
          bloodGroup,
          component,
          unitsNeeded,
          hospitalName
        }
      });
    })
  );

  await notifyBloodBankAndHospital(req, {
    type: 'blood_urgent_need',
    hospitalId,
    title: `⚠️ Auto Shortage Request: ${bloodGroup} ${component} (${availableUnits} units left)`,
    message: `${hospitalName} stock for ${bloodGroup} ${component} fell to ${availableUnits} units (threshold ${threshold}). Shortage request for ${unitsNeeded} units raised automatically.`,
    meta: {
      alertId: alert._id,
      hospitalId,
      hospitalName,
      bloodGroup,
      component,
      availableUnits,
      unitsNeeded
    }
  });

  const io = req.app?.get('io');
  if (io) {
    io.emit('blood:shortage_voluntary_alert', {
      alertId: alert._id,
      hospitalName,
      bloodGroup,
      component,
      unitsNeeded,
      urgency: alert.urgency,
      availableUnits
    });
    io.emit('blood_alert:broadcast', {
      alertId: alert._id,
      bloodGroup,
      component,
      urgency: alert.urgency,
      unitsNeeded,
      targetBloodGroups: targetGroups,
      hospitalName,
      expiresAt: alert.expiresAt
    });
    io.emit('blood_alert:new', alert);
  }

  return { alert, created, matchedDonorsCount };
}

// Configurable Fast-Track Settings (In-Memory with Admin Override)
let fastTrackSettings = {
  minDonationsForFastTrack: 1,
  activeDonationMaxMonths: 12,
  waiveProcessingFee: true,
  waiveReplacementDonor: true,
  preVerifyPaperwork: true,
  annualCapPerFamily: 4
};

// Recognition Badge Milestones (Non-Monetary)
const BADGE_DEFINITIONS = [
  { minDonations: 1, name: 'First Blood Gift', icon: 'Award', description: 'Awarded for your 1st verified voluntary blood donation.' },
  { minDonations: 3, name: 'Dedicated Life Saver', icon: 'Heart', description: 'Awarded for 3 verified voluntary donations saving up to 9 lives.' },
  { minDonations: 5, name: 'Bronze Shield Donor', icon: 'Shield', description: 'Awarded for 5 verified donations.' },
  { minDonations: 7, name: 'Silver Pillar Donor', icon: 'Medal', description: 'Awarded for 7 verified donations.' },
  { minDonations: 10, name: 'Gold Star Donor', icon: 'Star', description: 'Awarded for 10 verified donations.' },
  { minDonations: 15, name: 'Champion of Humanity', icon: 'Crown', description: 'Awarded for 15+ verified donations.' }
];

// Helper to award milestone badges to donor
function evaluateBadges(donor) {
  const existingNames = new Set(donor.badges.map(b => b.name));
  let awardedNew = false;

  BADGE_DEFINITIONS.forEach(def => {
    if (donor.totalDonations >= def.minDonations && !existingNames.has(def.name)) {
      donor.badges.push({
        name: def.name,
        icon: def.icon,
        description: def.description,
        awardedAt: new Date()
      });
      awardedNew = true;
    }
  });

  return awardedNew;
}

// ==========================================
// 1. DONOR REGISTRY & ELIGIBILITY
// ==========================================

// @route   POST /api/donors/register
exports.registerDonor = async (req, res, next) => {
  try {
    const {
      bloodGroup,
      gender,
      dateOfBirth,
      weightKg,
      preferredCity,
      optInUrgentAlerts,
      voluntaryDeclarationAccepted
    } = req.body;

    if (!voluntaryDeclarationAccepted) {
      return res.status(400).json({ error: 'You must affirm that your blood donation is 100% voluntary and unpaid under NBTC guidelines.' });
    }

    const existingDonor = await Donor.findOne({ userId: req.user._id });
    if (existingDonor) {
      return res.status(400).json({ error: 'Donor profile already exists for this account.' });
    }

    const nextEligibleDate = new Date();

    const donor = await Donor.create({
      userId: req.user._id,
      bloodGroup,
      gender,
      dateOfBirth: new Date(dateOfBirth),
      weightKg: Number(weightKg),
      preferredCity: preferredCity || 'New Delhi',
      optInUrgentAlerts: optInUrgentAlerts !== false,
      voluntaryDeclarationAccepted: true,
      nextEligibleDate,
      badges: []
    });

    req.user.donorProfileId = donor._id;
    if (req.user.patientHealth) {
      req.user.patientHealth.bloodGroup = bloodGroup;
      req.user.patientHealth.bloodGroupSource = 'verified';
    }
    if (req.user.donorSettings) {
      req.user.donorSettings.willingToDonate = true;
    }
    await req.user.save();

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'REGISTER_BLOOD_DONOR',
      resourceType: 'Donor',
      resourceId: donor._id,
      details: { bloodGroup, voluntaryDeclaration: true }
    });

    const matchingEmergencyAlert = await findMatchingEmergencyAlert(bloodGroup);

    const notifiedBloodBankCount = await notifyBloodBankAndHospital(req, {
      type: 'voluntary_donation_offer',
      title: `New Voluntary Blood Donor Registered (${bloodGroup})`,
      message: `${req.user.name} (${bloodGroup}) volunteered to donate blood from ${donor.preferredCity}. Phone: ${req.user.phone || 'On profile'}.`,
      hospitalId: matchingEmergencyAlert?.hospitalId?._id || null,
      meta: {
        donorId: donor._id,
        donorUserId: req.user._id,
        donorName: req.user.name,
        donorPhone: req.user.phone || '',
        bloodGroup,
        preferredCity: donor.preferredCity,
        redirectedHospitalId: matchingEmergencyAlert?.hospitalId?._id || null,
        redirectedHospitalName: matchingEmergencyAlert?.hospitalId?.name || null
      }
    });

    res.status(201).json({
      success: true,
      donor,
      notifiedBloodBankCount,
      matchingEmergencyAlert: matchingEmergencyAlert
        ? {
            alertId: matchingEmergencyAlert._id,
            bloodGroup: matchingEmergencyAlert.bloodGroup,
            component: matchingEmergencyAlert.component,
            urgency: matchingEmergencyAlert.urgency,
            unitsNeeded: matchingEmergencyAlert.unitsNeeded,
            hospitalId: matchingEmergencyAlert.hospitalId?._id,
            hospitalName: matchingEmergencyAlert.hospitalId?.name,
            address: matchingEmergencyAlert.hospitalId?.address,
            city: matchingEmergencyAlert.hospitalId?.city,
            contactDesk: matchingEmergencyAlert.contactDesk,
            contactPhone: matchingEmergencyAlert.contactPhone || matchingEmergencyAlert.hospitalId?.emergencyContact
          }
        : null
    });
  } catch (error) {
    next(error);
  }
};

// @route   POST /api/donors/voluntary-offer
// Patient offers to voluntarily donate blood right now; notifies Blood Bank or redirects to emergency hospital
exports.submitVoluntaryDonationOffer = async (req, res, next) => {
  try {
    const donor = await Donor.findOne({ userId: req.user._id });
    const bloodGroup = req.body.bloodGroup || donor?.bloodGroup || req.user.patientHealth?.bloodGroup;
    const preferredCity = req.body.preferredCity || donor?.preferredCity || req.user.cityArea || 'New Delhi';
    const preferredDate = req.body.preferredDate || new Date().toISOString().split('T')[0];
    const notes = req.body.notes || '';

    if (!bloodGroup) {
      return res.status(400).json({ error: 'Please select your blood group before submitting a voluntary donation offer.' });
    }

    const matchingAlert = await findMatchingEmergencyAlert(bloodGroup);

    if (matchingAlert && matchingAlert.hospitalId) {
      await BloodAlertResponse.findOneAndUpdate(
        { alertId: matchingAlert._id, donorId: req.user._id },
        {
          status: 'can_donate',
          suggestedTimeSlot: 'Immediate Emergency Redirect',
          directionsSent: true,
          respondedAt: new Date()
        },
        { upsert: true, new: true }
      );

      const canDonateCount = await BloodAlertResponse.countDocuments({
        alertId: matchingAlert._id,
        status: 'can_donate'
      });
      matchingAlert.responseStats = {
        ...(matchingAlert.responseStats || {}),
        canDonateCount
      };
      await matchingAlert.save();

      const hospital = matchingAlert.hospitalId;
      await notifyBloodBankAndHospital(req, {
        type: 'blood_alert_response',
        hospitalId: hospital._id,
        extraUserIds: [matchingAlert.raisedBy],
        title: `🚨 Emergency Donor Redirected (${bloodGroup})`,
        message: `${req.user.name} (${bloodGroup}, Phone: ${req.user.phone || 'N/A'}) is coming directly to ${hospital.name} for active ${matchingAlert.urgency} emergency (${matchingAlert.bloodGroup} needed).`,
        meta: {
          alertId: matchingAlert._id,
          donorUserId: req.user._id,
          donorName: req.user.name,
          donorPhone: req.user.phone || '',
          bloodGroup,
          hospitalId: hospital._id,
          hospitalName: hospital.name,
          redirectedDirectly: true
        }
      });

      const io = req.app.get('io');
      if (io) {
        io.emit('blood_alert:response_update', {
          alertId: matchingAlert._id,
          canDonateCount
        });
      }

      return res.json({
        success: true,
        redirectedToEmergencyHospital: true,
        message: `Active emergency at ${hospital.name}! Please proceed directly to ${hospital.name} to donate blood.`,
        emergencyAlert: matchingAlert,
        directions: {
          alertId: matchingAlert._id,
          hospitalId: hospital._id,
          hospitalName: hospital.name,
          address: hospital.address || hospital.city,
          city: hospital.city,
          desk: matchingAlert.contactDesk,
          phone: matchingAlert.contactPhone || hospital.emergencyContact,
          urgency: matchingAlert.urgency,
          bloodGroupNeeded: matchingAlert.bloodGroup,
          component: matchingAlert.component
        }
      });
    }

    const notifiedOfficersCount = await notifyBloodBankAndHospital(req, {
      type: 'voluntary_donation_offer',
      title: `Voluntary Blood Donation Offer (${bloodGroup})`,
      message: `${req.user.name} (${bloodGroup}) wants to voluntarily donate blood on ${preferredDate} in ${preferredCity}. Phone: ${req.user.phone || 'See profile'}.${notes ? ` Note: ${notes}` : ''}`,
      meta: {
        donorUserId: req.user._id,
        donorName: req.user.name,
        donorPhone: req.user.phone || '',
        bloodGroup,
        preferredCity,
        preferredDate,
        notes
      }
    });

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VOLUNTARY_BLOOD_OFFER',
      resourceType: 'Donor',
      resourceId: donor?._id || req.user._id,
      details: { bloodGroup, preferredCity, preferredDate, notifiedOfficersCount }
    });

    return res.json({
      success: true,
      redirectedToEmergencyHospital: false,
      notifiedOfficersCount,
      message: 'The Blood Bank has been notified of your voluntary donation offer! They will confirm your donation slot shortly.'
    });
  } catch (error) {
    next(error);
  }
};

// @route   GET /api/donors/me
exports.getMyDonorProfile = async (req, res, next) => {
  try {
    const donor = await Donor.findOne({ userId: req.user._id }).populate('userId', 'name email phone avatar');
    if (!donor) return res.status(404).json({ error: 'No donor profile found. Register as a LifeShare donor!' });

    const familyLinks = await FamilyLink.find({ donorId: donor._id });

    // Calculate days remaining until next eligible donation
    const now = new Date();
    const nextDate = new Date(donor.nextEligibleDate);
    const msRemaining = nextDate - now;
    const daysUntilEligible = Math.max(0, Math.ceil(msRemaining / (1000 * 60 * 60 * 24)));

    // Fast-Track status check
    const isWithinActiveWindow = donor.lastDonationDate
      ? (now - new Date(donor.lastDonationDate)) <= fastTrackSettings.activeDonationMaxMonths * 30.5 * 24 * 60 * 60 * 1000
      : false;

    const qualifiesForFastTrack = donor.totalDonations >= fastTrackSettings.minDonationsForFastTrack && isWithinActiveWindow;

    res.json({
      success: true,
      donor,
      daysUntilEligible,
      isCurrentlyEligible: daysUntilEligible === 0,
      familyLinks,
      fastTrackStatus: {
        qualified: qualifiesForFastTrack,
        minDonationsRequired: fastTrackSettings.minDonationsForFastTrack,
        activeWindowMonths: fastTrackSettings.activeDonationMaxMonths,
        totalVerifiedDonations: donor.totalDonations,
        benefits: [
          'Blood Bank Processing Fee Waived (₹0)',
          'No Replacement Donor Mandated',
          'Pre-Verified Paperwork Status',
          'Officer Real-Time Fast-Track Alert'
        ]
      }
    });
  } catch (error) {
    next(error);
  }
};

// @route   GET /api/donors/certificate
// @desc    Downloadable official recognition certificate payload
exports.getDonorCertificate = async (req, res, next) => {
  try {
    const donor = await Donor.findOne({ userId: req.user._id }).populate('userId', 'name email phone');
    if (!donor) return res.status(404).json({ error: 'No donor record found.' });

    const certificate = {
      certificateNumber: `SC-CERT-${donor._id.toString().slice(-6).toUpperCase()}`,
      donorName: donor.userId?.name,
      bloodGroup: donor.bloodGroup,
      totalDonations: donor.totalDonations,
      livesImpacted: donor.livesImpacted,
      issuedDate: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }),
      accreditationBody: 'HealthMS National Voluntary Blood Donation Network',
      complianceNotice: 'Issued in recognition of voluntary, unpaid blood donations under the National Blood Transfusion Council (NBTC) charter. Non-monetary commendation.'
    };

    res.json({ success: true, certificate });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 2. VERIFIED DONATIONS TRACKING (OFFICER)
// ==========================================

// @route   POST /api/donations
exports.recordVerifiedDonation = async (req, res, next) => {
  try {
    const {
      donorId,
      component = 'Packed Red Blood Cells (PRBC)',
      volumeMl = 450,
      hemoglobinGdl = 13.5,
      bloodPressure = '120/80',
      temperatureC = 36.8,
      pulseBpm = 72,
      screeningStatus = 'passed',
      testingLabNotes = '',
      hospitalId
    } = req.body;

    const donor = await Donor.findById(donorId).populate('userId');
    if (!donor) return res.status(404).json({ error: 'Donor not found' });

    // 1. Generate unique Donation and Unit Numbers
    const count = await Donation.countDocuments();
    const donationId = `DON-${(count + 1).toString().padStart(6, '0')}`;
    const unitNumber = `UNT-${donor.bloodGroup.replace('+', 'POS').replace('-', 'NEG')}-${Date.now().toString().slice(-5)}`;

    // Shelf life: PRBC = 42 days, Platelets = 5 days, FFP = 365 days
    let shelfLifeDays = 42;
    if (component === 'Platelets') shelfLifeDays = 5;
    if (component === 'Fresh Frozen Plasma (FFP)') shelfLifeDays = 365;

    const collectionDate = new Date();
    const expiryDate = new Date(Date.now() + shelfLifeDays * 24 * 60 * 60 * 1000);

    // 2. Create Donation Record
    const donation = await Donation.create({
      donationId,
      donorId: donor._id,
      hospitalId: hospitalId || req.user.hospitalId,
      officerId: req.user._id,
      bloodGroup: donor.bloodGroup,
      component,
      volumeMl,
      hemoglobinGdl,
      bloodPressure,
      temperatureC,
      pulseBpm,
      screeningStatus,
      testingLabNotes,
      unitNumber,
      collectionDate,
      expiryDate,
      voluntaryDeclarationAffirmed: true
    });

    // 3. Create Blood Unit into Active Inventory (respect screening status)
    const unitStatus = screeningStatus === 'reactive_rejected' ? 'quarantine' : 'available';
    await BloodUnit.create({
      unitNumber,
      donationId: donation._id,
      hospitalId: hospitalId || req.user.hospitalId,
      bloodGroup: donor.bloodGroup,
      component,
      volumeMl,
      collectionDate,
      expiryDate,
      status: unitStatus,
      locationFridge: 'Main Blood Bank Fridge-A'
    });

    emitInventoryUpdated(req, {
      reason: 'donation_recorded',
      hospitalId: hospitalId || req.user.hospitalId,
      bloodGroup: donor.bloodGroup,
      component
    });

    // 4. Update Donor stats & award non-monetary badges
    donor.totalDonations += 1;
    donor.livesImpacted = donor.totalDonations * 3;
    donor.lastDonationDate = collectionDate;
    donor.nextEligibleDate = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000); // 90 days gap
    evaluateBadges(donor);
    await donor.save();

    // 5. Sync to Continuous Health Timeline
    const timelineRecord = await HealthRecord.create({
      patientId: donor.userId._id,
      hospitalId: hospitalId || req.user.hospitalId,
      type: 'blood_donation',
      title: `Voluntary Blood Donation (${donation.component})`,
      date: new Date(),
      aiSummary: `Verified voluntary blood donation of ${donation.volumeMl}ml ${donation.component} at HealthMS Blood Bank. Unit #${unitNumber}. Up to 3 lives saved!`,
      metadata: {
        bloodDonation: {
          donationId,
          unitNumber,
          component: donation.component,
          volumeMl: donation.volumeMl,
          screeningStatus: donation.screeningStatus
        }
      }
    });

    donation.healthRecordId = timelineRecord._id;
    await donation.save();

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'RECORD_VERIFIED_DONATION',
      resourceType: 'Donation',
      resourceId: donation._id,
      patientId: donor.userId._id,
      details: {
        unitNumber,
        bloodGroup: donor.bloodGroup,
        totalDonations: donor.totalDonations,
        livesImpacted: donor.livesImpacted
      }
    });

    res.status(201).json({
      success: true,
      message: 'Verified voluntary donation recorded. Donor badges & health timeline updated.',
      donation,
      donor: {
        totalDonations: donor.totalDonations,
        livesImpacted: donor.livesImpacted,
        badges: donor.badges
      }
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 3. PUBLIC & HOSPITAL INVENTORY
// ==========================================

// @route   GET /api/blood-inventory/public
exports.getPublicBloodAvailability = async (req, res, next) => {
  try {
    const filter = { status: 'available' };
    if (req.query.hospitalId) {
      filter.hospitalId = req.query.hospitalId;
    }

    const units = await BloodUnit.find(filter)
      .populate('hospitalId', 'name city phone address');

    const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
    const standardComponents = [
      'Packed Red Blood Cells (PRBC)',
      'Fresh Frozen Plasma (FFP)',
      'Platelets',
      'Whole Blood'
    ];

    const summary = {};
    bloodGroups.forEach(bg => {
      summary[bg] = {
        totalUnits: 0,
        components: {
          'Whole Blood': 0,
          'Packed Red Blood Cells (PRBC)': 0,
          'Platelets': 0,
          'Fresh Frozen Plasma (FFP)': 0
        }
      };
    });

    const inventoryMap = {};
    bloodGroups.forEach(bg => {
      standardComponents.forEach(comp => {
        inventoryMap[`${bg}__${comp}`] = {
          bloodGroup: bg,
          component: comp,
          unitsAvailable: 0,
          hospitals: []
        };
      });
    });

    units.forEach(u => {
      if (summary[u.bloodGroup]) {
        summary[u.bloodGroup].totalUnits += 1;
        if (summary[u.bloodGroup].components[u.component] !== undefined) {
          summary[u.bloodGroup].components[u.component] += 1;
        }
      }

      const key = `${u.bloodGroup}__${u.component}`;
      if (!inventoryMap[key]) {
        inventoryMap[key] = {
          bloodGroup: u.bloodGroup,
          component: u.component,
          unitsAvailable: 0,
          hospitals: []
        };
      }
      inventoryMap[key].unitsAvailable += 1;

      if (u.hospitalId) {
        const hospId = u.hospitalId._id?.toString() || '';
        const hospName = u.hospitalId.name || 'Network Hospital';
        const existing = inventoryMap[key].hospitals.find(h => h.hospitalId === hospId);
        if (existing) {
          existing.units += 1;
        } else {
          inventoryMap[key].hospitals.push({
            hospitalId: hospId,
            name: hospName,
            city: u.hospitalId.city || '',
            phone: u.hospitalId.phone || '',
            units: 1
          });
        }
      }
    });

    const inventory = Object.values(inventoryMap);

    res.json({
      success: true,
      totalAvailableUnits: units.length,
      inventory,
      bloodGroups: summary
    });
  } catch (error) {
    next(error);
  }
};

// @route   GET /api/blood-inventory/hospital/:hospitalId
exports.getHospitalInventory = async (req, res, next) => {
  try {
    const { hospitalId } = req.params;
    const units = await BloodUnit.find({ hospitalId }).sort({ expiryDate: 1 });

    const expiringSoon = units.filter(u => {
      const daysLeft = (new Date(u.expiryDate) - new Date()) / (1000 * 60 * 60 * 24);
      return daysLeft <= 3 && u.status === 'available';
    });

    res.json({
      success: true,
      totalUnits: units.length,
      expiringSoonCount: expiringSoon.length,
      units
    });
  } catch (error) {
    next(error);
  }
};

// Transfusion Red Blood Cell Compatibility mapping for emergency donor mobilization
const COMPATIBLE_DONORS_MAP = {
  'A+': ['A+', 'A-', 'O+', 'O-'],
  'A-': ['A-', 'O-'],
  'B+': ['B+', 'B-', 'O+', 'O-'],
  'B-': ['B-', 'O-'],
  'AB+': ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
  'AB-': ['A-', 'B-', 'AB-', 'O-'],
  'O+': ['O+', 'O-'],
  'O-': ['O-']
};

// ==========================================
// 4. BLOOD REQUESTS & DONOR FAMILY FAST-TRACK
// ==========================================

// @route   POST /api/blood-requests
// Raised by: Blood Bank Officer, Hospital Admin / Operations, or Doctor
// Requirement: If stock is less than requested, automatically starts voluntary donation drive
exports.createBloodRequest = async (req, res, next) => {
  try {
    const {
      patientId,
      patientName,
      hospitalId,
      bloodGroup,
      component,
      unitsRequested,
      clinicalUrgency,
      clinicalDiagnosis
    } = req.body;

    if (!bloodGroup) {
      return res.status(400).json({ error: 'Blood group is required' });
    }

    const requestCount = await BloodRequest.countDocuments();
    const requestId = `REQ-BLD-${(requestCount + 1).toString().padStart(4, '0')}`;
    const unitsNum = Number(unitsRequested) || 1;
    const targetComponent = component || 'Packed Red Blood Cells (PRBC)';

    // Determine target hospital
    const { hospitalId: targetHospitalId, hospitalDoc } = await resolveTargetHospital(req, hospitalId);

    // 1. INVENTORY CHECK & AUTO-RESERVATION: Reserve up to unitsNum available units (FEFO)
    const candidateUnits = await BloodUnit.find({
      hospitalId: targetHospitalId,
      bloodGroup,
      component: targetComponent,
      status: 'available'
    }).sort({ expiryDate: 1 });

    const availableUnits = candidateUnits.length;
    const preReservedUnits = [];
    for (const candidate of candidateUnits) {
      if (preReservedUnits.length >= unitsNum) break;
      const locked = await BloodUnit.findOneAndUpdate(
        { _id: candidate._id, status: 'available' },
        { $set: { status: 'reserved' } },
        { new: true }
      );
      if (locked) preReservedUnits.push(locked);
    }

    const reservedCount = preReservedUnits.length;
    const remainingAvailable = Math.max(0, availableUnits - reservedCount);
    const isStockInsufficient = reservedCount < unitsNum;
    const deficit = isStockInsufficient ? (unitsNum - reservedCount) : 0;
    const isRemainingLow = remainingAvailable < DEFAULT_LOW_STOCK_THRESHOLD;

    // 2. Auto-check donor registry for Donor Family Fast-Track eligibility (if patientId provided):
    let isFastTrack = false;
    let fastTrackDetails = null;

    const activeThresholdMs = fastTrackSettings.activeDonationMaxMonths * 30.5 * 24 * 60 * 60 * 1000;
    const now = new Date();

    if (patientId) {
      // Direct Donor Check
      const directDonor = await Donor.findOne({
        userId: patientId,
        totalDonations: { $gte: fastTrackSettings.minDonationsForFastTrack }
      }).populate('userId', 'name');

      if (directDonor && directDonor.lastDonationDate && (now - new Date(directDonor.lastDonationDate)) <= activeThresholdMs) {
        isFastTrack = true;
        fastTrackDetails = {
          donorId: directDonor._id,
          donorName: directDonor.userId?.name || 'Self Donor',
          totalDonations: directDonor.totalDonations,
          lastDonationDate: directDonor.lastDonationDate,
          relationship: 'self'
        };
      } else {
        // Pre-Verified Family Link Check
        const patientUser = await User.findById(patientId);
        const verifiedLink = await FamilyLink.findOne({
          familyMemberName: new RegExp(patientUser?.name || '', 'i'),
          verificationStatus: 'verified'
        }).populate({
          path: 'donorId',
          populate: { path: 'userId', select: 'name' }
        });

        if (
          verifiedLink &&
          verifiedLink.donorId &&
          verifiedLink.donorId.totalDonations >= fastTrackSettings.minDonationsForFastTrack &&
          verifiedLink.donorId.lastDonationDate &&
          (now - new Date(verifiedLink.donorId.lastDonationDate)) <= activeThresholdMs
        ) {
          isFastTrack = true;
          fastTrackDetails = {
            donorId: verifiedLink.donorId._id,
            donorName: verifiedLink.donorId.userId?.name || 'Family Donor',
            totalDonations: verifiedLink.donorId.totalDonations,
            lastDonationDate: verifiedLink.donorId.lastDonationDate,
            relationship: verifiedLink.relationship,
            familyLinkId: verifiedLink._id
          };
        }
      }
    }

    const standardFeePerUnit = 1200;
    const originalFee = standardFeePerUnit * unitsNum;
    const feeWaived = isFastTrack && fastTrackSettings.waiveProcessingFee;
    const finalFee = feeWaived ? 0 : originalFee;

    // 3. START VOLUNTARY DONATION / AUTO SHORTAGE ALERT IF STOCK IS LESS:
    let voluntaryAlert = null;
    let matchedDonorsCount = 0;

    if (isStockInsufficient || isRemainingLow) {
      const alertResult = await triggerAutoShortageAlert({
        req,
        hospitalDoc,
        hospitalId: targetHospitalId,
        bloodGroup,
        component: targetComponent,
        availableUnits: remainingAvailable,
        deficitUnits: deficit > 0 ? deficit : (DEFAULT_LOW_STOCK_THRESHOLD - remainingAvailable),
        urgency: clinicalUrgency === 'critical_emergency' ? 'Critical' : 'High',
        includeCompatible: clinicalUrgency === 'critical_emergency',
        reason: isStockInsufficient
          ? `Hospital blood request needed ${unitsNum} units (${reservedCount} reserved from bank, deficit ${deficit}).`
          : `Remaining stock dropped to ${remainingAvailable} units after fulfilling hospital blood request.`
      });
      voluntaryAlert = alertResult.alert;
      matchedDonorsCount = alertResult.matchedDonorsCount;
    }

    // 4. Create the BloodRequest record with auto-reserved units reflected
    const reservedUnitIds = preReservedUnits.map((u) => u._id);
    const bloodRequest = await BloodRequest.create({
      requestId,
      hospitalId: targetHospitalId,
      patientId: patientId || undefined,
      patientName: patientName || (req.user.name ? `Case under ${req.user.name}` : 'Emergency Patient / Trauma Center'),
      requestedBy: req.user._id,
      requestedByRole: req.user.role || 'blood_bank_officer',
      requestingDoctorId: req.user.role === 'doctor' ? req.user._id : undefined,
      bloodGroup,
      component: targetComponent,
      unitsRequested: unitsNum,
      unitsAllocated: reservedCount,
      allocatedUnitIds: reservedUnitIds,
      clinicalUrgency: clinicalUrgency || 'urgent_surgery',
      clinicalDiagnosis: clinicalDiagnosis || 'Urgent transfusion requirement',
      fastTrackApplied: isFastTrack,
      fastTrackDetails: isFastTrack ? fastTrackDetails : undefined,
      fastTrackBenefits: isFastTrack ? {
        feeWaived,
        originalProcessingFeeRupees: originalFee,
        finalProcessingFeeRupees: finalFee,
        replacementDonorWaived: fastTrackSettings.waiveReplacementDonor,
        paperworkPreVerified: fastTrackSettings.preVerifyPaperwork
      } : undefined,
      processingFeeWaived: feeWaived,
      processingFeeAmount: finalFee,
      replacementDonorDemanded: false,
      status: reservedCount >= unitsNum ? 'cross_matching' : 'pending',
      voluntaryDonationStarted: Boolean(voluntaryAlert),
      bloodAlertId: voluntaryAlert ? voluntaryAlert._id : undefined,
      inventoryAtRequest: availableUnits,
      deficitUnits: deficit,
      voluntaryDonationNotes: isStockInsufficient
        ? `Reserved ${reservedCount}/${unitsNum} available units from stock. Deficit ${deficit} units triggered automatic shortage alert (${matchedDonorsCount} donors notified).`
        : isRemainingLow
        ? `Reserved all ${reservedCount} requested units from stock. Remaining stock (${remainingAvailable} units) is below threshold; automatic shortage alert active.`
        : `Reserved ${reservedCount} unit(s) immediately from stock. ${remainingAvailable} unit(s) remain available.`
    });

    if (reservedUnitIds.length > 0) {
      await BloodUnit.updateMany(
        { _id: { $in: reservedUnitIds } },
        { $set: { reservedForRequestId: bloodRequest._id } }
      );
    }

    emitInventoryUpdated(req, {
      reason: 'hospital_blood_request',
      hospitalId: targetHospitalId,
      bloodGroup,
      component: targetComponent,
      reservedCount,
      remainingAvailable
    });

    if (isFastTrack) {
      await logAudit({
        userId: req.user._id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'APPLY_DONOR_FAST_TRACK',
        resourceType: 'BloodRequest',
        resourceId: bloodRequest._id,
        patientId,
        details: {
          requestId,
          fastTrackDetails,
          originalFee,
          finalFee
        }
      });

      const io = req.app.get('io');
      if (io) {
        io.emit('blood:fast_track_request', {
          requestId: bloodRequest.requestId,
          patientName: bloodRequest.patientName,
          donorName: fastTrackDetails.donorName,
          bloodGroup: bloodRequest.bloodGroup,
          unitsRequested: bloodRequest.unitsRequested,
          clinicalUrgency: bloodRequest.clinicalUrgency
        });
      }
    }

    res.status(201).json({
      success: true,
      bloodRequest,
      inventoryCheck: {
        availableUnits,
        reservedUnitsCount: reservedCount,
        remainingAvailable,
        requestedUnits: unitsNum,
        deficit,
        isStockInsufficient,
        lowStockAlertTriggered: Boolean(voluntaryAlert)
      },
      voluntaryDonationStarted: Boolean(voluntaryAlert),
      bloodAlert: voluntaryAlert,
      matchedDonorsCount,
      message: isStockInsufficient
        ? `Reserved ${reservedCount}/${unitsNum} available units (${remainingAvailable} left). Shortage request automatically broadcast to ${matchedDonorsCount} donors!`
        : isRemainingLow
        ? `Reserved ${reservedCount} unit(s) for request (${remainingAvailable} left in stock). Low-stock shortage alert automatically raised!`
        : `Reserved ${reservedCount} unit(s) from hospital blood bank stock (${remainingAvailable} remaining).`
    });
  } catch (error) {
    next(error);
  }
};

// @route   GET /api/blood-requests
exports.getBloodRequests = async (req, res, next) => {
  try {
    // Allocation Order Rule:
    // 1st: Clinical Urgency ('critical_emergency' > 'urgent_surgery' > 'routine_opd')
    // 2nd: FIFO timestamp (createdAt: 1)
    // Fast-Track status is shown as a badge but DOES NOT bypass more urgent clinical cases
    const requests = await BloodRequest.find()
      .populate('patientId', 'name phone email avatar')
      .populate('hospitalId', 'name city')
      .populate('requestedBy', 'name email role')
      .populate('bloodAlertId', 'status unitsNeeded unitsFulfilled urgency')
      .sort({
        clinicalUrgency: 1,
        createdAt: 1
      });

    res.json({ success: true, count: requests.length, requests });
  } catch (error) {
    next(error);
  }
};

// @route   POST /api/blood-requests/:id/allocate
// @desc    Strict clinical urgency allocation rule: urgency first, stock shelf-life next
exports.allocateBloodUnits = async (req, res, next) => {
  try {
    const { unitNumbers = [], autoPick = false } = req.body || {};
    const request = await BloodRequest.findById(req.params.id).populate('hospitalId');
    if (!request) return res.status(404).json({ error: 'Blood request not found' });

    const remainingNeeded = Math.max(1, request.unitsRequested - (request.unitsAllocated || 0));
    let candidateUnits = [];

    if (Array.isArray(unitNumbers) && unitNumbers.length > 0 && !autoPick) {
      candidateUnits = await BloodUnit.find({
        unitNumber: { $in: unitNumbers },
        status: 'available'
      }).sort({ expiryDate: 1 });
    } else {
      candidateUnits = await BloodUnit.find({
        hospitalId: request.hospitalId?._id || request.hospitalId,
        bloodGroup: request.bloodGroup,
        component: request.component,
        status: 'available'
      })
        .sort({ expiryDate: 1 })
        .limit(remainingNeeded);

      // Fallback to network-wide matching units if current hospital is out
      if (candidateUnits.length === 0) {
        candidateUnits = await BloodUnit.find({
          bloodGroup: request.bloodGroup,
          component: request.component,
          status: 'available'
        })
          .sort({ expiryDate: 1 })
          .limit(remainingNeeded);
      }
    }

    const allocatedUnits = [];
    for (const candidate of candidateUnits) {
      const updated = await BloodUnit.findOneAndUpdate(
        { _id: candidate._id, status: 'available' },
        { $set: { status: 'reserved', reservedForRequestId: request._id } },
        { new: true }
      );
      if (updated) allocatedUnits.push(updated);
    }

    if (allocatedUnits.length === 0) {
      const alertResult = await triggerAutoShortageAlert({
        req,
        hospitalDoc: request.hospitalId,
        hospitalId: request.hospitalId?._id || request.hospitalId,
        bloodGroup: request.bloodGroup,
        component: request.component,
        availableUnits: 0,
        deficitUnits: remainingNeeded,
        urgency: request.clinicalUrgency === 'critical_emergency' ? 'Critical' : 'High',
        includeCompatible: request.clinicalUrgency === 'critical_emergency',
        reason: `No available ${request.bloodGroup} ${request.component} units for request ${request.requestId}.`
      });
      return res.status(400).json({
        error: 'No matching blood units currently available in inventory. Automatic shortage alert has been triggered.',
        shortageAlert: alertResult.alert
      });
    }

    const existingIds = (request.allocatedUnitIds || []).map((id) => id.toString());
    for (const u of allocatedUnits) {
      if (!existingIds.includes(u._id.toString())) {
        existingIds.push(u._id.toString());
      }
    }

    request.allocatedUnitIds = existingIds;
    request.unitsAllocated = existingIds.length;
    request.status = request.unitsAllocated >= request.unitsRequested ? 'cross_matching' : 'pending';
    request.deficitUnits = Math.max(0, request.unitsRequested - request.unitsAllocated);
    await request.save();

    const targetHospitalId = request.hospitalId?._id || request.hospitalId;
    const remainingAvailable = await BloodUnit.countDocuments({
      hospitalId: targetHospitalId,
      bloodGroup: request.bloodGroup,
      component: request.component,
      status: 'available'
    });

    let shortageAlert = null;
    if (remainingAvailable < DEFAULT_LOW_STOCK_THRESHOLD) {
      const alertResult = await triggerAutoShortageAlert({
        req,
        hospitalDoc: request.hospitalId,
        hospitalId: targetHospitalId,
        bloodGroup: request.bloodGroup,
        component: request.component,
        availableUnits: remainingAvailable,
        deficitUnits: Math.max(request.deficitUnits, DEFAULT_LOW_STOCK_THRESHOLD - remainingAvailable),
        reason: `Stock dropped to ${remainingAvailable} units after allocating to ${request.requestId}.`
      });
      shortageAlert = alertResult.alert;
    }

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'ALLOCATE_BLOOD_UNITS',
      resourceType: 'BloodRequest',
      resourceId: request._id,
      patientId: request.patientId,
      details: {
        allocatedCount: allocatedUnits.length,
        unitNumbers: allocatedUnits.map((u) => u.unitNumber),
        remainingAvailable,
        clinicalUrgency: request.clinicalUrgency,
        fastTrackApplied: request.fastTrackApplied
      }
    });

    emitInventoryUpdated(req, {
      reason: 'request_allocated',
      hospitalId: targetHospitalId,
      bloodGroup: request.bloodGroup,
      component: request.component,
      remainingAvailable
    });

    res.json({
      success: true,
      allocatedCount: allocatedUnits.length,
      unitNumbers: allocatedUnits.map((u) => u.unitNumber),
      remainingAvailable,
      shortageAlert,
      message: `${allocatedUnits.length} unit(s) allocated from inventory (${remainingAvailable} remaining). Status: ${request.status.replace('_', ' ')}.`,
      request
    });
  } catch (error) {
    next(error);
  }
};

// @route   PUT /api/blood-requests/:id/issue
// @desc    Mark reserved blood units on a request as physically issued/dispatched
exports.issueBloodRequest = async (req, res, next) => {
  try {
    const request = await BloodRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ error: 'Blood request not found' });

    if (request.allocatedUnitIds && request.allocatedUnitIds.length > 0) {
      await BloodUnit.updateMany(
        { _id: { $in: request.allocatedUnitIds }, status: 'reserved' },
        { $set: { status: 'issued' } }
      );
    }

    request.status = 'issued';
    await request.save();

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'ISSUE_BLOOD_REQUEST',
      resourceType: 'BloodRequest',
      resourceId: request._id,
      patientId: request.patientId,
      details: {
        requestId: request.requestId,
        unitsAllocated: request.unitsAllocated
      }
    });

    emitInventoryUpdated(req, {
      reason: 'request_issued',
      hospitalId: request.hospitalId,
      bloodGroup: request.bloodGroup,
      component: request.component
    });

    res.json({
      success: true,
      message: `Blood request ${request.requestId} marked as issued.`,
      request
    });
  } catch (error) {
    next(error);
  }
};

// @route   POST /api/blood-inventory/adjust
// @desc    Direct blood stock management: add stock, walk-in blood issue, or discard/adjust out with auto shortage trigger
exports.adjustBloodStock = async (req, res, next) => {
  try {
    const {
      action,
      hospitalId,
      bloodGroup,
      component = 'Packed Red Blood Cells (PRBC)',
      units = 1,
      lowStockThreshold = DEFAULT_LOW_STOCK_THRESHOLD,
      recipientName = '',
      recipientPhone = '',
      reason = '',
      refrigeratorId = 'FRIDGE-A1',
      shelfNumber = 'SHELF-02',
      unitId = null
    } = req.body;

    if (!['add', 'walkin_issue', 'discard'].includes(action)) {
      return res.status(400).json({ error: 'Invalid stock action. Expected add, walkin_issue, or discard.' });
    }
    if (!bloodGroup && !unitId) {
      return res.status(400).json({ error: 'bloodGroup is required.' });
    }

    const unitsNum = Math.max(1, Math.min(100, parseInt(units, 10) || 1));
    const threshold = Math.max(1, parseInt(lowStockThreshold, 10) || DEFAULT_LOW_STOCK_THRESHOLD);
    const { hospitalId: targetHospitalId, hospitalDoc } = await resolveTargetHospital(req, hospitalId);

    if (!targetHospitalId) {
      return res.status(400).json({ error: 'No target hospital found for stock adjustment.' });
    }

    // Action 1: Add / Restock verified blood units directly
    if (action === 'add') {
      const now = new Date();
      const shelfLifeDays = getComponentShelfLifeDays(component);
      const expiryDate = new Date(Date.now() + shelfLifeDays * 24 * 60 * 60 * 1000);
      const codePrefix = (hospitalDoc?.code || 'HOSP').split('-')[0].toUpperCase();
      const bgSlug = bloodGroup.replace('+', 'P').replace('-', 'N');
      const compSlug = component.slice(0, 3).toUpperCase();

      const createdUnits = [];
      for (let i = 0; i < unitsNum; i++) {
        const unitNumber = `${codePrefix}-${bgSlug}-${compSlug}-${Date.now().toString().slice(-5)}-${i + 1}-${Math.floor(Math.random() * 90 + 10)}`;
        const created = await BloodUnit.create({
          unitNumber,
          hospitalId: targetHospitalId,
          bloodGroup,
          component,
          collectionDate: now,
          expiryDate,
          status: 'available',
          storageLocation: {
            refrigeratorId: refrigeratorId || 'FRIDGE-A1',
            shelfNumber: shelfNumber || 'SHELF-02'
          }
        });
        createdUnits.push(created);
      }

      const remainingAvailable = await BloodUnit.countDocuments({
        hospitalId: targetHospitalId,
        bloodGroup,
        component,
        status: 'available'
      });

      await logAudit({
        userId: req.user._id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'ADD_BLOOD_STOCK',
        resourceType: 'BloodUnit',
        details: {
          hospitalId: targetHospitalId,
          bloodGroup,
          component,
          unitsAdded: createdUnits.length,
          unitNumbers: createdUnits.map((u) => u.unitNumber),
          remainingAvailable,
          reason
        }
      });

      emitInventoryUpdated(req, {
        reason: 'stock_added',
        hospitalId: targetHospitalId,
        bloodGroup,
        component,
        remainingAvailable
      });

      return res.status(201).json({
        success: true,
        action,
        unitsAffected: createdUnits.length,
        unitNumbers: createdUnits.map((u) => u.unitNumber),
        remainingAvailable,
        autoShortageTriggered: false,
        message: `Added ${createdUnits.length} unit(s) of ${bloodGroup} ${component}. Live stock is now ${remainingAvailable} unit(s).`
      });
    }

    // Action 2 & 3: Walk-In Blood Issue or Discard/Expired Removal
    const newStatus = action === 'walkin_issue' ? 'issued' : 'discarded_expired';
    let targetGroup = bloodGroup;
    let targetComp = component;
    let matchingAvailable = [];

    if (unitId) {
      const singleUnit = await BloodUnit.findOne({ _id: unitId, status: 'available' });
      if (!singleUnit) {
        return res.status(404).json({ error: 'Selected blood unit is no longer available.' });
      }
      targetGroup = singleUnit.bloodGroup;
      targetComp = singleUnit.component;
      matchingAvailable = [singleUnit];
    } else {
      matchingAvailable = await BloodUnit.find({
        hospitalId: targetHospitalId,
        bloodGroup: targetGroup,
        component: targetComp,
        status: 'available'
      }).sort({ expiryDate: 1 });
    }

    if (matchingAvailable.length < unitsNum) {
      const shortfall = unitsNum - matchingAvailable.length;
      const alertResult = await triggerAutoShortageAlert({
        req,
        hospitalDoc,
        hospitalId: targetHospitalId,
        bloodGroup: targetGroup,
        component: targetComp,
        availableUnits: matchingAvailable.length,
        deficitUnits: Math.max(shortfall, threshold - matchingAvailable.length),
        minThreshold: threshold,
        urgency: 'High',
        reason: action === 'walkin_issue'
          ? `Walk-in recipient needed ${unitsNum} unit(s), only ${matchingAvailable.length} available.`
          : `Stock check detected deficit of ${shortfall} unit(s).`
      });

      emitInventoryUpdated(req, {
        reason: 'shortage_triggered',
        hospitalId: targetHospitalId,
        bloodGroup: targetGroup,
        component: targetComp,
        remainingAvailable: matchingAvailable.length
      });

      return res.status(400).json({
        error: `Only ${matchingAvailable.length} unit(s) of ${targetGroup} ${targetComp} available (requested ${unitsNum}). Automatic shortage request for ${alertResult.alert.unitsNeeded} unit(s) has been triggered!`,
        availableUnits: matchingAvailable.length,
        shortageAlert: alertResult.alert,
        matchedDonorsCount: alertResult.matchedDonorsCount,
        autoShortageTriggered: true
      });
    }

    const unitsToUpdate = [];
    for (const candidate of matchingAvailable) {
      if (unitsToUpdate.length >= unitsNum) break;
      const locked = await BloodUnit.findOneAndUpdate(
        { _id: candidate._id, status: 'available' },
        { $set: { status: newStatus } },
        { new: true }
      );
      if (locked) unitsToUpdate.push(locked);
    }

    const remainingAvailable = await BloodUnit.countDocuments({
      hospitalId: targetHospitalId,
      bloodGroup: targetGroup,
      component: targetComp,
      status: 'available'
    });

    let autoShortageTriggered = false;
    let shortageAlert = null;
    let matchedDonorsCount = 0;

    if (remainingAvailable < threshold) {
      const alertResult = await triggerAutoShortageAlert({
        req,
        hospitalDoc,
        hospitalId: targetHospitalId,
        bloodGroup: targetGroup,
        component: targetComp,
        availableUnits: remainingAvailable,
        deficitUnits: threshold - remainingAvailable,
        minThreshold: threshold,
        urgency: remainingAvailable === 0 ? 'Critical' : 'High',
        includeCompatible: remainingAvailable === 0,
        reason: action === 'walkin_issue'
          ? `Walk-in issue of ${unitsToUpdate.length} unit(s) left ${remainingAvailable} unit(s) in stock.`
          : `Stock removal of ${unitsToUpdate.length} unit(s) left ${remainingAvailable} unit(s) in stock.`
      });
      autoShortageTriggered = true;
      shortageAlert = alertResult.alert;
      matchedDonorsCount = alertResult.matchedDonorsCount;
    }

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: action === 'walkin_issue' ? 'WALKIN_BLOOD_ISSUE' : 'DISCARD_BLOOD_STOCK',
      resourceType: 'BloodUnit',
      details: {
        hospitalId: targetHospitalId,
        bloodGroup: targetGroup,
        component: targetComp,
        unitsAffected: unitsToUpdate.length,
        unitNumbers: unitsToUpdate.map((u) => u.unitNumber),
        remainingAvailable,
        recipientName,
        recipientPhone,
        reason,
        autoShortageTriggered,
        shortageAlertId: shortageAlert?._id
      }
    });

    emitInventoryUpdated(req, {
      reason: action,
      hospitalId: targetHospitalId,
      bloodGroup: targetGroup,
      component: targetComp,
      remainingAvailable
    });

    res.json({
      success: true,
      action,
      unitsAffected: unitsToUpdate.length,
      unitNumbers: unitsToUpdate.map((u) => u.unitNumber),
      remainingAvailable,
      lowStockThreshold: threshold,
      autoShortageTriggered,
      shortageAlert,
      matchedDonorsCount,
      message: autoShortageTriggered
        ? `${action === 'walkin_issue' ? 'Walk-in issue' : 'Stock removal'} completed (${unitsToUpdate.length} unit(s)). Only ${remainingAvailable} unit(s) left — automatic shortage request raised & ${matchedDonorsCount} donors notified!`
        : `${action === 'walkin_issue' ? 'Walk-in blood issued' : 'Stock updated'}: ${unitsToUpdate.length} unit(s) deducted. ${remainingAvailable} unit(s) remaining.`
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 5. FAMILY MEMBERS REGISTRY
// ==========================================

// @route   POST /api/family-links
exports.linkFamilyMember = async (req, res, next) => {
  try {
    const { familyMemberName, relationship, aadharOrGovIdNumber } = req.body;
    const donor = await Donor.findOne({ userId: req.user._id });
    if (!donor) return res.status(404).json({ error: 'Only registered donors can link family members for Fast-Track.' });

    const existing = await FamilyLink.findOne({ donorId: donor._id, familyMemberName });
    if (existing) return res.status(400).json({ error: 'This family member is already registered under your profile.' });

    const link = await FamilyLink.create({
      donorId: donor._id,
      familyMemberName,
      relationship,
      aadharOrGovIdNumber,
      verificationStatus: 'unverified'
    });

    res.status(201).json({
      success: true,
      message: 'Family link created. Pending Blood Bank Officer verification.',
      familyLink: link
    });
  } catch (error) {
    next(error);
  }
};

// @route   PUT /api/family-links/:id/verify
exports.verifyFamilyLink = async (req, res, next) => {
  try {
    const link = await FamilyLink.findById(req.params.id);
    if (!link) return res.status(404).json({ error: 'Family link record not found.' });

    link.verificationStatus = 'verified';
    link.verifiedByOfficerId = req.user._id;
    link.verifiedAt = new Date();
    await link.save();

    await logAudit({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'VERIFY_FAMILY_LINK',
      resourceType: 'FamilyLink',
      resourceId: link._id,
      details: {
        familyMemberName: link.familyMemberName,
        relationship: link.relationship,
        officer: req.user.name
      }
    });

    res.json({ success: true, familyLink: link });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 6. FAST-TRACK SETTINGS & GOVERNANCE
// ==========================================

// @route   GET /api/fast-track/settings
exports.getFastTrackSettings = async (req, res, next) => {
  try {
    res.json({ success: true, settings: fastTrackSettings });
  } catch (error) {
    next(error);
  }
};

// @route   PUT /api/fast-track/settings
exports.updateFastTrackSettings = async (req, res, next) => {
  try {
    const {
      minDonationsForFastTrack,
      activeDonationMaxMonths,
      waiveProcessingFee,
      waiveReplacementDonor,
      preVerifyPaperwork,
      annualCapPerFamily
    } = req.body;

    if (minDonationsForFastTrack !== undefined) fastTrackSettings.minDonationsForFastTrack = Number(minDonationsForFastTrack);
    if (activeDonationMaxMonths !== undefined) fastTrackSettings.activeDonationMaxMonths = Number(activeDonationMaxMonths);
    if (waiveProcessingFee !== undefined) fastTrackSettings.waiveProcessingFee = Boolean(waiveProcessingFee);
    if (waiveReplacementDonor !== undefined) fastTrackSettings.waiveReplacementDonor = Boolean(waiveReplacementDonor);
    if (preVerifyPaperwork !== undefined) fastTrackSettings.preVerifyPaperwork = Boolean(preVerifyPaperwork);
    if (annualCapPerFamily !== undefined) fastTrackSettings.annualCapPerFamily = Number(annualCapPerFamily);

    res.json({ success: true, message: 'Fast-Track policy settings updated.', settings: fastTrackSettings });
  } catch (error) {
    next(error);
  }
};

// @route   GET /api/fast-track/audit-logs
exports.getFastTrackAuditLogs = async (req, res, next) => {
  try {
    const logs = await AuditLog.find({ action: 'APPLY_DONOR_FAST_TRACK' })
      .populate('userId', 'name email role')
      .populate('patientId', 'name phone email')
      .sort({ timestamp: -1 })
      .limit(50);

    res.json({ success: true, count: logs.length, logs });
  } catch (error) {
    next(error);
  }
};
