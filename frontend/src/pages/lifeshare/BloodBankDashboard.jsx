import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import RaiseBloodAlertModal from './RaiseBloodAlertModal';
import RaiseBloodRequestModal from '../../components/lifeshare/RaiseBloodRequestModal';
import {
  Droplet,
  Shield,
  Plus,
  Minus,
  CheckCircle,
  AlertTriangle,
  Clock,
  Building2,
  Calendar,
  Sparkles,
  Users,
  Search,
  PackageCheck,
  Radio,
  CheckCircle2,
  Zap,
  Send,
  Bell,
  UserCheck,
  Trash2,
  RefreshCw
} from 'lucide-react';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const BLOOD_COMPONENTS = [
  'Packed Red Blood Cells (PRBC)',
  'Whole Blood',
  'Fresh Frozen Plasma (FFP)',
  'Platelets',
  'Cryoprecipitate'
];

export default function BloodBankDashboard() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const [activeSection, setActiveSection] = useState('requests');
  const [bloodRequests, setBloodRequests] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [hospitals, setHospitals] = useState([]);
  const [selectedHospitalId, setSelectedHospitalId] = useState('all');
  const [hospitalUnits, setHospitalUnits] = useState([]);
  const [lowStockThreshold, setLowStockThreshold] = useState(3);
  const [alerts, setAlerts] = useState([]);
  const [donorNotifications, setDonorNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showDonationModal, setShowDonationModal] = useState(false);
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [showBloodRequestModal, setShowBloodRequestModal] = useState(false);
  const [stockSubmitting, setStockSubmitting] = useState(false);
  const [stockFeedback, setStockFeedback] = useState(null);
  const [stockForm, setStockForm] = useState({
    action: 'walkin_issue',
    hospitalId: '',
    bloodGroup: 'O+',
    component: 'Packed Red Blood Cells (PRBC)',
    units: 1,
    recipientName: '',
    recipientPhone: '',
    reason: '',
    refrigeratorId: 'FRIDGE-A1'
  });

  // New Verified Donation Form
  const [donationForm, setDonationForm] = useState({
    donorId: '',
    unitNumber: `AP-O-${Date.now().toString().slice(-4)}`,
    bloodGroup: 'O+',
    component: 'Packed Red Blood Cells (PRBC)',
    volumeMl: 450,
    hemoglobinGdl: 14.0,
    screeningStatus: 'passed',
    officerNotes: 'Physical screening completed. Voluntary and unpaid declaration verified.'
  });

  const fetchData = async (hospitalFilter = selectedHospitalId) => {
    try {
      const invParams = hospitalFilter && hospitalFilter !== 'all' ? { hospitalId: hospitalFilter } : {};
      const [reqsRes, invRes, alertsRes, notifRes, hospRes] = await Promise.all([
        api.get('/blood-requests'),
        api.get('/blood-inventory/public', { params: invParams }),
        api.get('/blood-alerts/active'),
        api.get('/notifications').catch(() => ({ data: { notifications: [] } })),
        api.get('/hospitals').catch(() => ({ data: { hospitals: [] } }))
      ]);
      setBloodRequests(reqsRes.data.requests || []);
      const relevant = (notifRes.data?.notifications || []).filter((n) =>
        ['voluntary_donation_offer', 'blood_alert_response', 'blood_urgent_need'].includes(n.type)
      );
      setDonorNotifications(relevant);

      const hospitalList = hospRes.data?.hospitals || [];
      setHospitals(hospitalList);
      if (!stockForm.hospitalId && hospitalList.length > 0) {
        const defaultHospId = user?.hospitalId || hospitalList[0]._id;
        setStockForm((prev) => ({ ...prev, hospitalId: prev.hospitalId || defaultHospId }));
      }

      const activeHospForUnits =
        hospitalFilter && hospitalFilter !== 'all'
          ? hospitalFilter
          : (stockForm.hospitalId || user?.hospitalId || hospitalList[0]?._id);

      if (activeHospForUnits) {
        api.get(`/blood-inventory/hospital/${activeHospForUnits}`)
          .then((uRes) => setHospitalUnits(uRes.data?.units || []))
          .catch(() => setHospitalUnits([]));
      }
      
      let invList = invRes.data.inventory;
      if (!invList && invRes.data.bloodGroups) {
        invList = [];
        Object.entries(invRes.data.bloodGroups).forEach(([bg, info]) => {
          Object.entries(info.components || {}).forEach(([comp, count]) => {
            invList.push({
              bloodGroup: bg,
              component: comp,
              unitsAvailable: count
            });
          });
        });
      }
      setInventory(invList || []);
      setAlerts(alertsRes.data.alerts || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [selectedHospitalId]);

  useEffect(() => {
    if (!socket) return;
    const onOffer = () => fetchData();
    socket.on('blood_bank:voluntary_donor_offer', onOffer);
    socket.on('blood_alert:response_update', onOffer);
    socket.on('blood:inventory_updated', onOffer);
    socket.on('blood:shortage_voluntary_alert', onOffer);
    socket.on('blood_alert:new', onOffer);
    return () => {
      socket.off('blood_bank:voluntary_donor_offer', onOffer);
      socket.off('blood_alert:response_update', onOffer);
      socket.off('blood:inventory_updated', onOffer);
      socket.off('blood:shortage_voluntary_alert', onOffer);
      socket.off('blood_alert:new', onOffer);
    };
  }, [socket, selectedHospitalId]);

  const handleMarkDonorNotifRead = async (id) => {
    try {
      await api.put(`/notifications/${id}/read`);
      setDonorNotifications((prev) => prev.map((n) => (n._id === id ? { ...n, isRead: true } : n)));
    } catch {
      // ignore
    }
  };

  const handleRecordDonation = async (e) => {
    e.preventDefault();
    try {
      // Fetch Rahul's donor profile or search
      const donorsRes = await api.get('/donors/me').catch(() => null);
      const donorId = donorsRes?.data?.donor?._id || '675d00000000000000000099';

      await api.post('/donations', {
        ...donationForm,
        donorId
      });
      alert('Verified donation recorded successfully! Donor timeline, badge milestones & Fast-Track eligibility updated.');
      setShowDonationModal(false);
      fetchData();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to record donation');
    }
  };

  const handleAllocate = async (requestId) => {
    try {
      const res = await api.post(`/blood-requests/${requestId}/allocate`, {
        autoPick: true
      });
      alert(res.data?.message || 'Units allocated successfully! Status updated to cross-matching.');
      fetchData();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to allocate unit');
      fetchData();
    }
  };

  const handleIssueRequest = async (requestId) => {
    try {
      const res = await api.put(`/blood-requests/${requestId}/issue`);
      alert(res.data?.message || 'Blood units issued successfully.');
      fetchData();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to mark request as issued');
    }
  };

  const handleStockAdjust = async (e) => {
    e.preventDefault();
    setStockSubmitting(true);
    setStockFeedback(null);
    try {
      const res = await api.post('/blood-inventory/adjust', {
        ...stockForm,
        hospitalId: stockForm.hospitalId || (selectedHospitalId !== 'all' ? selectedHospitalId : hospitals[0]?._id),
        units: Number(stockForm.units),
        lowStockThreshold: Number(lowStockThreshold)
      });
      setStockFeedback({
        type: res.data.autoShortageTriggered ? 'warning' : 'success',
        message: res.data.message,
        unitNumbers: res.data.unitNumbers || [],
        shortageAlert: res.data.shortageAlert || null
      });
      fetchData();
    } catch (err) {
      const errData = err.response?.data || {};
      setStockFeedback({
        type: 'error',
        message: errData.error || 'Failed to update blood stock',
        shortageAlert: errData.shortageAlert || null
      });
      if (errData.autoShortageTriggered) {
        fetchData();
      }
    } finally {
      setStockSubmitting(false);
    }
  };

  const handleSingleUnitAction = async (unit, action) => {
    setStockFeedback(null);
    try {
      const res = await api.post('/blood-inventory/adjust', {
        action,
        unitId: unit._id,
        hospitalId: unit.hospitalId,
        bloodGroup: unit.bloodGroup,
        component: unit.component,
        units: 1,
        lowStockThreshold: Number(lowStockThreshold),
        reason: action === 'walkin_issue' ? 'Walk-in unit issue from Blood Stock Management' : 'Expired/damaged discard'
      });
      setStockFeedback({
        type: res.data.autoShortageTriggered ? 'warning' : 'success',
        message: res.data.message,
        unitNumbers: res.data.unitNumbers || [],
        shortageAlert: res.data.shortageAlert || null
      });
      fetchData();
    } catch (err) {
      setStockFeedback({
        type: 'error',
        message: err.response?.data?.error || 'Unit action failed',
        shortageAlert: err.response?.data?.shortageAlert || null
      });
      fetchData();
    }
  };

  const handleFulfillAlert = async (alertId) => {
    try {
      await api.put(`/blood-alerts/${alertId}/fulfill`);
      alert('Alert marked fulfilled and thank-you push dispatched to responders.');
      fetchData();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to fulfill alert');
    }
  };

  const unreadDonorCount = donorNotifications.filter((n) => !n.isRead).length;

  const sidebarSections = [
    { id: 'requests', label: 'Allocation Queue', icon: Clock, count: bloodRequests.length },
    { id: 'notifications', label: 'Donor Notifications', icon: Bell, count: unreadDonorCount },
    { id: 'alerts', label: 'Shortage Broadcasts', icon: Radio, count: alerts.length },
    { id: 'inventory', label: 'Blood Stock', icon: Droplet }
  ];

  const activeSectionMeta = sidebarSections.find((s) => s.id === activeSection) || sidebarSections[0];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Sidebar Navigation Menu */}
        <aside className="w-full lg:w-64 shrink-0 lg:sticky lg:top-20 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm p-3 sm:p-4 space-y-3">
          <div className="px-2 pt-1 pb-2 border-b border-slate-100 dark:border-slate-800 hidden lg:block">
            <div className="flex items-center space-x-2">
              <span className="w-2 h-2 rounded-full bg-rose-500 radar-live"></span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                LifeShare Command
              </span>
            </div>
            <h2 className="text-sm font-black text-slate-900 dark:text-white mt-1">
              Blood Bank Menu
            </h2>
          </div>

          <nav aria-label="Blood Bank sections" className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {sidebarSections.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl text-xs font-bold whitespace-nowrap transition text-left w-auto lg:w-full ${
                    isActive
                      ? 'bg-rose-600 text-white shadow-md shadow-rose-600/20'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center space-x-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.count === 'number' && item.count > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:block pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Quick Actions
            </p>
            <button
              type="button"
              onClick={() => setShowBloodRequestModal(true)}
              className="w-full px-3.5 py-2.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 font-bold text-xs rounded-2xl transition flex items-center space-x-2"
            >
              <Droplet className="w-4 h-4 shrink-0" />
              <span>Raise Blood Request</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAlertModal(true)}
              className="w-full px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs rounded-2xl transition flex items-center space-x-2"
            >
              <Radio className="w-4 h-4 text-rose-500 shrink-0" />
              <span>Raise Shortage Alert</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDonationModal(true)}
              className="w-full px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs rounded-2xl transition flex items-center space-x-2"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Record Donation</span>
            </button>
            <Link
              to="/lifeshare"
              className="w-full px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-rose-600 dark:text-rose-400 font-bold text-xs rounded-2xl transition flex items-center space-x-2"
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>LifeShare Network</span>
            </Link>
          </div>
        </aside>

        {/* Right Content Workspace */}
        <div className="flex-1 min-w-0 w-full space-y-6">
          {/* Header Banner */}
          <div className="bg-gradient-to-r from-rose-700 via-rose-600 to-amber-700 rounded-3xl p-6 text-white shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center space-x-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 radar-live"></span>
                <span className="text-xs font-bold uppercase tracking-wider text-rose-200">
                  LifeShare Blood Bank Command
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-black mt-1">
                {activeSectionMeta.label}
              </h1>
              <p className="text-xs text-rose-100 mt-0.5">
                Voluntary, unpaid donations screened under NBTC standards. Clinical urgency strictly prioritizes all requests.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row lg:hidden items-stretch sm:items-center gap-2 flex-shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setShowBloodRequestModal(true)}
                className="px-4 py-2.5 bg-white text-rose-700 hover:bg-rose-50 font-bold text-xs rounded-xl shadow-lg transition flex items-center justify-center space-x-1.5"
              >
                <Droplet className="w-4 h-4 fill-rose-600 text-rose-600" />
                <span>Raise Blood Request</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAlertModal(true)}
                className="px-4 py-2.5 bg-rose-950 hover:bg-rose-900 text-white font-bold text-xs rounded-xl shadow-lg transition flex items-center justify-center space-x-1.5"
              >
                <Radio className="w-4 h-4 text-rose-400 animate-pulse" />
                <span>Raise Shortage Alert</span>
              </button>

              <button
                type="button"
                onClick={() => setShowDonationModal(true)}
                className="px-4 py-2.5 bg-rose-800 hover:bg-rose-900 text-white font-bold text-xs rounded-xl shadow-lg transition flex items-center justify-center space-x-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Record Verified Donation</span>
              </button>
            </div>
          </div>

      {/* Incoming Voluntary Donor Notifications */}
      {activeSection === 'notifications' && (
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-rose-200 dark:border-rose-900/50 shadow-sm space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center space-x-2">
              <Users className="w-5 h-5 text-rose-600" />
              <span>Incoming Voluntary Donor Notifications ({donorNotifications.filter(n => !n.isRead).length} unread)</span>
            </h2>
            <p className="text-xs text-slate-500">
              Real-time alerts when patients volunteer to donate blood or are redirected to an emergency hospital.
            </p>
          </div>
        </div>

        {donorNotifications.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">
            No incoming voluntary donor offers yet. When a patient offers to donate blood, their details appear here immediately.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {donorNotifications.slice(0, 6).map((n) => (
              <div
                key={n._id}
                className={`p-4 rounded-2xl border text-xs flex items-start justify-between gap-3 ${
                  n.isRead
                    ? 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40'
                    : 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center space-x-2">
                    <span className="font-bold text-slate-900 dark:text-white">{n.title}</span>
                    {!n.isRead && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold uppercase">
                        New
                      </span>
                    )}
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{n.message}</p>
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => handleMarkDonorNotifRead(n._id)}
                    className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold text-[10px] shrink-0"
                  >
                    Mark Reviewed
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {/* Active Shortage Alerts Panel */}
      {activeSection === 'alerts' && (
        alerts.length > 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border-2 border-rose-200 dark:border-rose-900/60 shadow-md space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded-full bg-rose-500 animate-ping"></span>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Active Hospital Blood Shortage Broadcasts ({alerts.length})
              </h2>
            </div>
            <span className="text-xs font-semibold text-rose-600">Real-time Donor Matching Active</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {alerts.map((alt) => (
              <div
                key={alt._id}
                className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/20 space-y-3"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span className="text-2xl font-black text-rose-600 block">{alt.bloodGroup}</span>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">{alt.component}</span>
                    <span className="text-[11px] text-slate-500 block">{alt.hospitalId?.name}</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      alt.urgency === 'Critical'
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {alt.urgency}
                  </span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border text-xs space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>Units Required:</span>
                    <span>{alt.unitsNeeded}</span>
                  </div>
                  <div className="flex justify-between text-teal-700 dark:text-teal-300 font-bold">
                    <span>Eligible Matched Donors:</span>
                    <span>{alt.matchedUsersCount || 0}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-300 font-bold">
                    <span>Confirmed "Can Donate":</span>
                    <span>{alt.responseStats?.canDonateCount || 0}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] pt-1">
                  <span className="text-slate-400">Desk: {alt.contactDesk}</span>
                  <button
                    onClick={() => handleFulfillAlert(alt._id)}
                    className="px-3 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold text-xs"
                  >
                    Mark Fulfilled ✓
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
        ) : (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-sm text-center space-y-2">
          <Radio className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            No Active Hospital Shortage Broadcasts
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            All hospital blood stocks are currently stable. Use &ldquo;Raise Shortage Alert&rdquo; if an emergency stock shortage occurs.
          </p>
        </div>
        )
      )}

      {/* Priority Allocation Queue */}
      {activeSection === 'requests' && (
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center space-x-2">
              <Droplet className="w-5 h-5 text-rose-500 fill-rose-500" />
              <span>Blood Allocation Queue ({bloodRequests.length})</span>
            </h2>
            <p className="text-xs text-slate-500">
              Sorting: 1st Clinical Urgency → 2nd Fast-Track Administrative Processing → 3rd FIFO
            </p>
          </div>
          <button
            onClick={() => setShowBloodRequestModal(true)}
            className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-xl font-bold text-xs flex items-center space-x-1 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Raise Blood Request</span>
          </button>
        </div>

        <div className="overflow-x-auto -mx-6 px-6 sm:mx-0 sm:px-0">
          <table className="w-full text-left text-xs min-w-[750px]">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-400">
                <th className="pb-3">Request ID</th>
                <th className="pb-3">Patient / Case</th>
                <th className="pb-3">Blood & Component</th>
                <th className="pb-3">Clinical Urgency</th>
                <th className="pb-3">Voluntary Drive</th>
                <th className="pb-3">Donor Fast-Track</th>
                <th className="pb-3">Processing Fee</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {bloodRequests.map((req) => (
                <tr key={req._id} className="py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3 font-mono font-bold text-slate-800 dark:text-slate-200">
                    {req.requestId}
                  </td>
                  <td className="py-3 font-bold text-slate-900 dark:text-white">
                    {req.patientName || req.patientId?.name || 'Emergency Case'}
                    <span className="block text-[10px] text-slate-400 font-normal">
                      {req.clinicalDiagnosis || (req.requestedBy ? `Requested by ${req.requestedBy.name}` : '')}
                    </span>
                  </td>
                  <td className="py-3 font-bold text-teal-600 dark:text-teal-400">
                    {req.bloodGroup} • {req.unitsRequested} Unit(s)
                    <span className="block text-[10px] text-slate-500 font-semibold">
                      {req.unitsAllocated || 0}/{req.unitsRequested} reserved in stock
                    </span>
                    <span className="block text-[10px] text-slate-400 font-normal">{req.component}</span>
                  </td>
                  <td className="py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        req.clinicalUrgency === 'critical_emergency'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                          : req.clinicalUrgency === 'urgent_surgery'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {req.clinicalUrgency?.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-3">
                    {req.voluntaryDonationStarted ? (
                      <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 text-[10px] font-bold border border-rose-300 dark:border-rose-800">
                        <Radio className="w-3 h-3 text-rose-600 animate-pulse" />
                        <span>Active Drive</span>
                      </span>
                    ) : (
                      <span className="text-slate-400 text-[11px]">Stock Sufficient</span>
                    )}
                  </td>
                  <td className="py-3">
                    {req.fastTrackApplied || req.isPriorityDonorFamily ? (
                      <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px] font-bold border border-amber-300 dark:border-amber-700">
                        <Zap className="w-3 h-3 text-amber-500 fill-amber-500" />
                        <span>⚡ Fast-Track</span>
                      </span>
                    ) : (
                      <span className="text-slate-400 text-[11px]">Standard</span>
                    )}
                  </td>
                  <td className="py-3 font-bold">
                    {req.fastTrackBenefits?.feeWaived || req.processingFeeWaived ? (
                      <span className="text-emerald-600 font-bold">₹0 (Fast-Track Waived)</span>
                    ) : (
                      <span>₹{req.processingFeeAmount || 1200}</span>
                    )}
                  </td>
                  <td className="py-3">
                    <span className="font-semibold capitalize text-slate-700 dark:text-slate-300">
                      {req.status?.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-3 text-right">
                    {req.status === 'pending' ? (
                      <button
                        type="button"
                        onClick={() => handleAllocate(req._id)}
                        className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-lg shadow-sm"
                      >
                        Auto-Allocate Stock
                      </button>
                    ) : req.status === 'cross_matching' ? (
                      <button
                        type="button"
                        onClick={() => handleIssueRequest(req._id)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg shadow-sm"
                      >
                        Mark Issued
                      </button>
                    ) : (
                      <span className="text-emerald-600 font-bold text-xs flex items-center justify-end space-x-1">
                        <CheckCircle className="w-3.5 h-3.5" />
                        <span className="capitalize">{req.status?.replace('_', ' ')}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Blood Stock Management */}
      {activeSection === 'inventory' && (
      <div className="space-y-6">
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                <Droplet className="w-5 h-5 text-rose-600 fill-rose-600" />
                <span>Blood Stock Management & Live Inventory</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically reserves stock on hospital blood requests, records walk-in issues, updates stock manually, and auto-raises shortage requests when units drop below threshold.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center space-x-1.5 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                <Building2 className="w-3.5 h-3.5 text-teal-600" />
                <select
                  value={selectedHospitalId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedHospitalId(val);
                    if (val !== 'all') {
                      setStockForm((prev) => ({ ...prev, hospitalId: val }));
                    }
                  }}
                  aria-label="Filter blood stock by hospital"
                  className="bg-transparent font-bold text-slate-700 dark:text-slate-200 focus:outline-none"
                >
                  <option value="all">All Network Hospitals</option>
                  {hospitals.map((h) => (
                    <option key={h._id} value={h._id}>
                      {h.name} ({h.city})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center space-x-1.5 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 rounded-xl border border-amber-200 dark:border-amber-800 font-bold text-amber-800 dark:text-amber-200">
                <span>Auto-Shortage &lt;</span>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(Math.max(1, Number(e.target.value) || 1))}
                  className="w-11 text-center bg-white dark:bg-slate-900 rounded-lg border border-amber-300 dark:border-amber-700 py-0.5 font-black"
                />
                <span>units</span>
              </label>

              <button
                type="button"
                onClick={() => fetchData()}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                title="Refresh stock"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Blood Group Summary Grid */}
          <div className="grid grid-cols-4 sm:grid-cols-4 lg:grid-cols-8 gap-2 sm:gap-3">
            {BLOOD_GROUPS.map((bg) => {
              const count = inventory
                .filter((i) => i.bloodGroup === bg)
                .reduce((acc, curr) => acc + curr.unitsAvailable, 0);
              const isSelected = stockForm.bloodGroup === bg;
              const isLow = count < Number(lowStockThreshold);

              return (
                <button
                  key={bg}
                  type="button"
                  onClick={() => setStockForm((prev) => ({ ...prev, bloodGroup: bg }))}
                  className={`p-3.5 rounded-2xl border text-center transition ${
                    isSelected
                      ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40 ring-2 ring-rose-500/20'
                      : isLow
                      ? 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 hover:border-rose-400'
                      : 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 hover:border-slate-300'
                  }`}
                >
                  <span className="text-lg font-black text-rose-600 dark:text-rose-400 block">{bg}</span>
                  <span className="text-2xl font-black text-slate-900 dark:text-white my-0.5 block">{count}</span>
                  <span className={`text-[10px] uppercase font-bold block ${isLow ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                    {isLow ? 'Low Stock' : 'Units Ready'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Stock Update & Walk-In Issue Form */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Update Blood Stock / Walk-In Counter Dispatch
              </h3>
              <p className="text-xs text-slate-500">
                Record blood taken by a walk-in patient, add restocked units, or remove expired bags. Automatic shortage alerts fire if stock drops below {lowStockThreshold} units.
              </p>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl text-xs font-bold">
              <button
                type="button"
                onClick={() => setStockForm((prev) => ({ ...prev, action: 'walkin_issue' }))}
                className={`px-3 py-1.5 rounded-xl transition flex items-center space-x-1.5 ${
                  stockForm.action === 'walkin_issue'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Walk-In Issue</span>
              </button>
              <button
                type="button"
                onClick={() => setStockForm((prev) => ({ ...prev, action: 'add' }))}
                className={`px-3 py-1.5 rounded-xl transition flex items-center space-x-1.5 ${
                  stockForm.action === 'add'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Stock</span>
              </button>
              <button
                type="button"
                onClick={() => setStockForm((prev) => ({ ...prev, action: 'discard' }))}
                className={`px-3 py-1.5 rounded-xl transition flex items-center space-x-1.5 ${
                  stockForm.action === 'discard'
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Minus className="w-3.5 h-3.5" />
                <span>Discard / Out</span>
              </button>
            </div>
          </div>

          {stockFeedback && (
            <div
              className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${
                stockFeedback.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : stockFeedback.type === 'warning'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              <p className="font-bold">{stockFeedback.message}</p>
              {stockFeedback.unitNumbers?.length > 0 && (
                <p className="font-mono text-[11px]">
                  Units: {stockFeedback.unitNumbers.join(', ')}
                </p>
              )}
              {stockFeedback.shortageAlert && (
                <p className="font-semibold flex items-center space-x-1.5 text-rose-700 dark:text-rose-300">
                  <Radio className="w-3.5 h-3.5 animate-pulse" />
                  <span>
                    Auto Shortage Broadcast Active: {stockFeedback.shortageAlert.bloodGroup} ({stockFeedback.shortageAlert.unitsNeeded} units needed)
                  </span>
                </p>
              )}
            </div>
          )}

          <form onSubmit={handleStockAdjust} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Hospital Blood Bank</label>
              <select
                required
                value={stockForm.hospitalId}
                onChange={(e) => setStockForm({ ...stockForm, hospitalId: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
              >
                {hospitals.map((h) => (
                  <option key={h._id} value={h._id}>
                    {h.name} ({h.city})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Blood Group</label>
              <select
                value={stockForm.bloodGroup}
                onChange={(e) => setStockForm({ ...stockForm, bloodGroup: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-rose-600"
              >
                {BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>{bg}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Component</label>
              <select
                value={stockForm.component}
                onChange={(e) => setStockForm({ ...stockForm, component: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                {BLOOD_COMPONENTS.map((comp) => (
                  <option key={comp} value={comp}>{comp}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Units</label>
              <input
                type="number"
                min="1"
                max="100"
                required
                value={stockForm.units}
                onChange={(e) => setStockForm({ ...stockForm, units: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              />
            </div>

            {stockForm.action === 'walkin_issue' && (
              <>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Walk-In Recipient Name</label>
                  <input
                    type="text"
                    value={stockForm.recipientName}
                    onChange={(e) => setStockForm({ ...stockForm, recipientName: e.target.value })}
                    placeholder="e.g. Suresh Verma (optional)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Recipient Phone</label>
                  <input
                    type="text"
                    value={stockForm.recipientPhone}
                    onChange={(e) => setStockForm({ ...stockForm, recipientPhone: e.target.value })}
                    placeholder="+91-98..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {stockForm.action === 'add' && (
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Fridge / Storage</label>
                <input
                  type="text"
                  value={stockForm.refrigeratorId}
                  onChange={(e) => setStockForm({ ...stockForm, refrigeratorId: e.target.value })}
                  placeholder="FRIDGE-A1"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            )}

            <div className={stockForm.action === 'discard' ? 'sm:col-span-3' : 'sm:col-span-1'}>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">Notes / Reason</label>
              <input
                type="text"
                value={stockForm.reason}
                onChange={(e) => setStockForm({ ...stockForm, reason: e.target.value })}
                placeholder={stockForm.action === 'add' ? 'Transfer / Inventory count' : 'Counter slip / Audit note'}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={stockSubmitting}
                className={`w-full py-2.5 px-4 rounded-xl font-bold text-white shadow-md transition disabled:opacity-60 ${
                  stockForm.action === 'add'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : stockForm.action === 'discard'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {stockSubmitting
                  ? 'Updating Stock...'
                  : stockForm.action === 'add'
                  ? `Add ${stockForm.units || 1} Unit(s) to Stock`
                  : stockForm.action === 'discard'
                  ? `Remove ${stockForm.units || 1} Unit(s)`
                  : `Issue ${stockForm.units || 1} Walk-In Unit(s)`}
              </button>
            </div>
          </form>
        </div>

        {/* Unit-Level Stock Table for Selected Hospital */}
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Tracked Blood Bags ({hospitalUnits.filter((u) => u.status === 'available').length} Available / {hospitalUnits.length} Total)
              </h3>
              <p className="text-xs text-slate-500">
                Sorted earliest-expiry first (FEFO). Quick-dispatch individual bags for walk-in counter or discard expired stock.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs min-w-[680px]">
              <thead className="sticky top-0 bg-white dark:bg-slate-900">
                <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-400">
                  <th className="pb-2.5">Unit #</th>
                  <th className="pb-2.5">Blood Group</th>
                  <th className="pb-2.5">Component</th>
                  <th className="pb-2.5">Expiry Date</th>
                  <th className="pb-2.5">Status</th>
                  <th className="pb-2.5 text-right">Quick Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {hospitalUnits.slice(0, 40).map((unit) => (
                  <tr key={unit._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 font-mono font-bold text-slate-800 dark:text-slate-200">{unit.unitNumber}</td>
                    <td className="py-2.5 font-black text-rose-600 dark:text-rose-400">{unit.bloodGroup}</td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-300">{unit.component}</td>
                    <td className="py-2.5 text-slate-500">{unit.expiryDate ? new Date(unit.expiryDate).toLocaleDateString() : '-'}</td>
                    <td className="py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          unit.status === 'available'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : unit.status === 'reserved'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            : unit.status === 'issued'
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {unit.status?.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 text-right space-x-1.5">
                      {unit.status === 'available' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSingleUnitAction(unit, 'walkin_issue')}
                            className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg font-bold text-[11px]"
                          >
                            Walk-In Issue
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSingleUnitAction(unit, 'discard')}
                            className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg font-semibold text-[11px] inline-flex items-center"
                            title="Discard unit"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      )}
        </div>
      </div>

      {/* Record Verified Donation Modal */}
      {showDonationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 animate-in fade-in zoom-in-95">
            <h3 className="font-bold text-base text-slate-900 dark:text-white">Record Verified Blood Donation</h3>
            <p className="text-xs text-slate-500 mt-1">Only Blood Bank Officers can log verified physical donations.</p>

            <form onSubmit={handleRecordDonation} className="space-y-3.5 text-xs mt-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Blood Group</label>
                  <select
                    value={donationForm.bloodGroup}
                    onChange={(e) => setDonationForm({ ...donationForm, bloodGroup: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  >
                    <option value="A+">A+</option>
                    <option value="A-">A-</option>
                    <option value="B+">B+</option>
                    <option value="B-">B-</option>
                    <option value="AB+">AB+</option>
                    <option value="AB-">AB-</option>
                    <option value="O+">O+</option>
                    <option value="O-">O-</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Component</label>
                  <select
                    value={donationForm.component}
                    onChange={(e) => setDonationForm({ ...donationForm, component: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    <option value="Packed Red Blood Cells (PRBC)">PRBC</option>
                    <option value="Whole Blood">Whole Blood</option>
                    <option value="Fresh Frozen Plasma (FFP)">FFP</option>
                    <option value="Platelets">Platelets</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Unit Number</label>
                  <input
                    type="text"
                    required
                    value={donationForm.unitNumber}
                    onChange={(e) => setDonationForm({ ...donationForm, unitNumber: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Hemoglobin (g/dL)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="12.5"
                    required
                    value={donationForm.hemoglobinGdl}
                    onChange={(e) => setDonationForm({ ...donationForm, hemoglobinGdl: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold block mb-1">Screening Result</label>
                <select
                  value={donationForm.screeningStatus}
                  onChange={(e) => setDonationForm({ ...donationForm, screeningStatus: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                >
                  <option value="passed">Passed (Safe for Inventory)</option>
                  <option value="pending">Pending Secondary Lab Screen</option>
                  <option value="reactive_rejected">Reactive (Quarantine & Discard)</option>
                </select>
              </div>

              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-[11px] text-rose-900 dark:text-rose-200 font-semibold border border-rose-200 dark:border-rose-900">
                ✓ Enforces "Voluntary & Unpaid" declaration flag in immutable database log.
              </div>

              <div className="flex space-x-2 pt-2">
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow-md"
                >
                  Verify & Log to Health Timeline
                </button>
                <button
                  type="button"
                  onClick={() => setShowDonationModal(false)}
                  className="px-4 py-2.5 border rounded-xl font-semibold text-slate-500"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Raise Blood Shortage Alert Modal */}
      <RaiseBloodAlertModal
        isOpen={showAlertModal}
        onClose={() => setShowAlertModal(false)}
        onAlertCreated={() => fetchData()}
      />

      {/* Raise Blood Request Modal with Auto Voluntary Donation Check */}
      <RaiseBloodRequestModal
        isOpen={showBloodRequestModal}
        onClose={() => setShowBloodRequestModal(false)}
        onSuccess={() => fetchData()}
      />
    </div>
  );
}
