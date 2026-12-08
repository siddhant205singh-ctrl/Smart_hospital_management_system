import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import { useTranslation } from 'react-i18next';
import api, { getMediaUrl } from '../../services/api';
import {
  Clock,
  Calendar,
  Users,
  ShieldCheck,
  Droplet,
  ArrowRight,
  Activity,
  FileText,
  Sparkles,
  PhoneCall,
  XCircle,
  AlertCircle,
  ShieldAlert,
  Bot,
  Heart,
  Stethoscope,
  Pill,
  HeartPulse,
  Paperclip,
  UploadCloud,
  CheckSquare,
  Square,
  Trash2,
  X,
  Shield,
  Eye,
  MapPin,
  Navigation
} from 'lucide-react';
import EmergencyIntakeModal from '../../components/emergency/EmergencyIntakeModal';

export default function PatientDashboard() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const { t } = useTranslation();
  const [appointments, setAppointments] = useState([]);
  const [donorData, setDonorData] = useState(null);
  const [matchingAlerts, setMatchingAlerts] = useState([]);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [respondingAlertId, setRespondingAlertId] = useState(null);
  const [hospitalRedirectModal, setHospitalRedirectModal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState(null);

  // Document Sharing Modal State for Active/Booked Appointments
  const [showDocModal, setShowDocModal] = useState(false);
  const [modalAppt, setModalAppt] = useState(null);
  const [apptDocs, setApptDocs] = useState([]);
  const [apptDocLoading, setApptDocLoading] = useState(false);
  const [availableReports, setAvailableReports] = useState([]);
  const [availableMedicines, setAvailableMedicines] = useState([]);
  const [selectedReportIds, setSelectedReportIds] = useState([]);
  const [selectedMedicineIds, setSelectedMedicineIds] = useState([]);
  const [uploadFiles, setUploadFiles] = useState([]);
  const [savingDocs, setSavingDocs] = useState(false);
  const [docConsent, setDocConsent] = useState(true);
  const [docTab, setDocTab] = useState('attached'); // 'attached', 'select', 'upload'

  const fetchAppointments = () => {
    api.get('/appointments/my')
      .then(res => setAppointments(res.data.appointments || []))
      .catch(err => console.error(err));
  };

  const handleOpenDocModal = async (appt) => {
    setModalAppt(appt);
    setShowDocModal(true);
    setApptDocLoading(true);
    setSelectedReportIds([]);
    setSelectedMedicineIds([]);
    setUploadFiles([]);
    setDocConsent(true);
    setDocTab('attached');

    try {
      const [docsRes, reportsRes, medsRes] = await Promise.all([
        api.get(`/appointments/${appt._id}/documents`),
        api.get('/reports/my').catch(() => ({ data: { reports: [] } })),
        api.get('/medicines').catch(() => ({ data: { medicines: [] } }))
      ]);

      setApptDocs(docsRes.data.documents || []);
      setAvailableReports(reportsRes.data.reports || []);
      setAvailableMedicines(medsRes.data.medicines || []);
      if (!docsRes.data.documents || docsRes.data.documents.length === 0) {
        setDocTab('select');
      }
    } catch (err) {
      console.warn('Error fetching appointment documents:', err);
    } finally {
      setApptDocLoading(false);
    }
  };

  const toggleSelectReport = (id) => {
    setSelectedReportIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const toggleSelectMedicine = (id) => {
    setSelectedMedicineIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleFileUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploadFiles(prev => [...prev, ...files]);
  };

  const removeUploadFile = (idx) => {
    setUploadFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSaveAppointmentDocs = async () => {
    if (!modalAppt) return;
    setSavingDocs(true);
    try {
      if (selectedReportIds.length > 0 || selectedMedicineIds.length > 0) {
        await api.post(`/appointments/${modalAppt._id}/documents/select`, {
          reportIds: selectedReportIds,
          selectedReportIds,
          medicineRecordIds: selectedMedicineIds,
          selectedMedicineIds
        });
      }

      if (uploadFiles.length > 0) {
        const formData = new FormData();
        uploadFiles.forEach(f => {
          formData.append('files', f);
          formData.append('documentFile', f);
        });
        await api.post(`/appointments/${modalAppt._id}/documents/upload`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      }

      if (docConsent) {
        await api.post(`/appointments/${modalAppt._id}/consent`, {
          consented: true,
          consentTextVersion: '1.0'
        });
      }

      // Refresh list
      const docsRes = await api.get(`/appointments/${modalAppt._id}/documents`);
      setApptDocs(docsRes.data.documents || []);
      setSelectedReportIds([]);
      setSelectedMedicineIds([]);
      setUploadFiles([]);
      setDocTab('attached');
      fetchAppointments();
      alert('Documents and reports successfully shared with your doctor!');
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to share documents with doctor.');
    } finally {
      setSavingDocs(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    Promise.all([
      api.get('/appointments/my'),
      api.get('/donors/me').catch(() => null),
      api.get('/blood-alerts/active').catch(() => ({ data: { alerts: [] } }))
    ]).then(([apptRes, donorRes, alertsRes]) => {
      setAppointments(apptRes.data.appointments || []);
      if (donorRes?.data) setDonorData(donorRes.data);
      setMatchingAlerts(alertsRes.data.alerts || []);
    }).catch(err => console.error(err))
      .finally(() => setLoading(false));
  }, [user]);

  // Listen for real-time appointment cancellation or queue refresh events
  useEffect(() => {
    if (!socket) return;

    socket.on('appointment:cancelled', (data) => {
      setAppointments(prev => prev.map(a => a._id === data.appointmentId ? { ...a, status: 'cancelled' } : a));
    });

    socket.on('queue:refresh', () => {
      fetchAppointments();
    });

    return () => {
      socket.off('appointment:cancelled');
      socket.off('queue:refresh');
    };
  }, [socket]);

  const handleRespondAlert = async (alertId, status) => {
    setRespondingAlertId(alertId);
    try {
      const res = await api.post(`/blood-alerts/${alertId}/respond`, { status });
      setMatchingAlerts(prev => prev.filter(a => a._id !== alertId));
      if (status === 'can_donate' && res.data?.directions) {
        setHospitalRedirectModal(res.data.directions);
      } else {
        alert(res.data.message);
      }
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to submit alert response');
    } finally {
      setRespondingAlertId(null);
    }
  };

  const handleCancelAppointment = async (appointmentId) => {
    const confirmed = window.confirm(
      'Are you sure you want to cancel this appointment? This will immediately release your queue token and recalculate wait times for all waiting patients.'
    );
    if (!confirmed) return;

    setCancellingId(appointmentId);
    // 1. Instantly reflect cancellation in local state for instantaneous 0ms feedback
    setAppointments(prev => prev.map(a => a._id === appointmentId ? { ...a, status: 'cancelled' } : a));

    try {
      await api.put(`/appointments/${appointmentId}/cancel`);
      // 2. Refresh from server to ensure full sync
      fetchAppointments();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to cancel appointment');
      fetchAppointments();
    } finally {
      setCancellingId(null);
    }
  };

  const activeAppt = appointments.find(a => ['scheduled', 'checked_in', 'called', 'in_consultation'].includes(a.status));

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-teal-700 via-teal-600 to-cyan-700 rounded-3xl p-6 sm:p-8 text-white shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-200">{t('patient.commandPortal')}</span>
          <h1 className="text-2xl sm:text-3xl font-black mt-1">{t('patient.welcome')} {user?.name}!</h1>
          <p className="text-xs text-teal-100 mt-1 max-w-lg">
            {t('patient.subtext')}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-shrink-0">
          <button
            onClick={() => setShowEmergencyModal(true)}
            className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-lg transition flex items-center justify-center space-x-1.5 animate-pulse"
          >
            <ShieldAlert className="w-4 h-4" />
            <span>{t('patient.emergencyIntake')}</span>
          </button>

          {donorData?.donor ? (
            <div className="p-3 bg-white/10 rounded-2xl backdrop-blur-sm border border-white/20 text-center">
              <span className="text-[10px] uppercase font-bold text-amber-300 block">{t('lifeshare.verifiedDonor')}</span>
              <span className="text-sm font-black text-white flex items-center justify-center gap-1">
                <Heart className="w-3.5 h-3.5 fill-rose-400 text-rose-400 inline" />
                {donorData.donor.totalDonations || 0} {t('lifeshare.totalDonations')} ({donorData.donor.totalDonations * 3} {t('lifeshare.livesImpacted')})
              </span>
              <span className="text-[10px] text-emerald-200 block font-semibold mt-0.5">
                ⚡ {t('lifeshare.fastTrackActive')}
              </span>
            </div>
          ) : (
            <Link
              to="/lifeshare"
              className="px-4 py-2.5 bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center space-x-1.5"
            >
              <Droplet className="w-4 h-4 fill-white" />
              <span>{t('patient.joinLifeShare')}</span>
            </Link>
          )}
        </div>
      </div>

      {/* Patient Health Dossier & Personalized AI Chatbot Card */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Profile Snapshot */}
        <div className="md:col-span-2 bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400 flex items-center space-x-1.5">
              <Activity className="w-4 h-4" />
              <span>Your Clinical Profile Dossier</span>
            </span>
            <Link to="/my-profile" className="text-xs font-bold text-teal-600 hover:underline">
              Edit Records →
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 font-semibold block">Blood Group</span>
              <span className="text-sm font-black text-rose-600 font-mono">
                {user?.patientHealth?.bloodGroup || 'B+'}
              </span>
              <span className="text-[9px] text-emerald-600 font-bold block">✓ Verified</span>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 font-semibold block">Known Allergies</span>
              <span className="text-xs font-bold text-rose-700 dark:text-rose-300 block truncate">
                {user?.patientHealth?.allergies?.join(', ') || 'Penicillin'}
              </span>
              <span className="text-[9px] text-rose-500 font-semibold block">Active Safety Alert</span>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 font-semibold block">Chronic Conditions</span>
              <span className="text-xs font-bold text-amber-700 dark:text-amber-300 block truncate">
                {user?.patientHealth?.existingConditions?.join(', ') || 'Mild Asthma'}
              </span>
              <span className="text-[9px] text-amber-600 font-semibold block">Tracked in Triage</span>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800">
              <span className="text-[10px] text-slate-400 font-semibold block">Active Medicines</span>
              <span className="text-xs font-bold text-teal-700 dark:text-teal-300 block truncate">
                {user?.patientHealth?.currentMedicines?.[0]?.name || 'Levocetirizine 5mg'}
              </span>
              <span className="text-[9px] text-slate-400 block">Adherence Monitored</span>
            </div>
          </div>
        </div>

        {/* Personalized AI Chatbot Quick Card */}
        <div className="bg-gradient-to-br from-teal-600 via-teal-700 to-cyan-800 rounded-3xl p-5 text-white shadow-md flex flex-col justify-between">
          <div>
            <div className="flex items-center space-x-1.5 mb-2">
              <div className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center">
                <Bot className="w-4 h-4 text-white" />
              </div>
              <span className="text-[10px] uppercase font-bold tracking-wider text-amber-200 bg-black/20 px-2 py-0.5 rounded-full">
                Customized for You
              </span>
            </div>
            <h3 className="font-bold text-sm leading-snug">
              HealthMS Clinical AI Assistant
            </h3>
            <p className="text-[11px] text-teal-100 mt-1">
              Evaluates your medical history, allergies & current symptoms to guide specialist care.
            </p>
          </div>

          <Link
            to="/ai-assistant"
            className="mt-4 w-full py-2.5 bg-white text-teal-800 hover:bg-teal-50 rounded-xl font-bold text-xs flex items-center justify-center space-x-1.5 shadow-md transition"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
            <span>Launch Clinical Assistant</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Matching Blood Shortage Emergency Alerts */}
      {matchingAlerts.length > 0 && (
        <div className="space-y-3">
          {matchingAlerts.map(alt => (
            <div
              key={alt._id}
              className="p-5 bg-gradient-to-r from-rose-950 via-slate-900 to-slate-900 rounded-3xl border-2 border-rose-500 text-white shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
            >
              <div className="flex items-start space-x-3.5">
                <div className="w-12 h-12 rounded-2xl bg-rose-600 flex items-center justify-center text-white font-black text-xl flex-shrink-0 shadow-lg">
                  {alt.bloodGroup}
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 uppercase tracking-wider">{alt.urgency} Shortage</span>
                    <span className="text-xs text-rose-300 font-semibold">{alt.hospitalId?.name}</span>
                  </div>
                  <h3 className="font-bold text-sm sm:text-base mt-0.5">
                    {alt.unitsNeeded} Units of {alt.bloodGroup} {alt.component} Urgently Needed
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Voluntary and unpaid donation under NBTC guidelines. Contact Desk: {alt.contactDesk} ({alt.contactPhone})
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2 w-full md:w-auto">
                <button
                  onClick={() => handleRespondAlert(alt._id, 'can_donate')}
                  disabled={respondingAlertId === alt._id}
                  className="flex-1 md:flex-initial px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-md transition"
                >
                  I Can Donate
                </button>
                <button
                  onClick={() => handleRespondAlert(alt._id, 'not_available')}
                  disabled={respondingAlertId === alt._id}
                  className="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-slate-300 font-semibold text-xs rounded-xl transition"
                >
                  Not Available
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Active Token Callout (if active appointment exists) */}
      {activeAppt ? (
        <div className="p-6 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-center space-x-4">
            <div className="w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-950 border border-teal-200 dark:border-teal-800 flex flex-col items-center justify-center text-center">
              <span className="text-[9px] uppercase font-bold text-teal-700 dark:text-teal-300">Token</span>
              <span className="text-2xl font-black text-slate-900 dark:text-white">#{activeAppt.tokenNumber}</span>
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {activeAppt.doctorId?.userId?.name || 'Doctor Consultation'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 text-teal-800 capitalize">
                  {activeAppt.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Hospital: <strong>{activeAppt.hospitalId?.name}</strong> • Slot: {activeAppt.timeSlot}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full md:w-auto">
            <button
              onClick={() => handleOpenDocModal(activeAppt)}
              className="w-full sm:w-auto px-4 py-3 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 rounded-xl font-bold text-xs transition flex items-center justify-center space-x-1.5 flex-shrink-0 hover:bg-teal-100"
            >
              <Paperclip className="w-4 h-4 text-teal-600" />
              <span>Share / View Reports ({activeAppt.documentsCount || 0})</span>
            </button>

            <Link
              to="/my-queue"
              className="w-full sm:w-auto px-5 py-3 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center justify-center space-x-2 flex-shrink-0"
            >
              <Clock className="w-4 h-4" />
              <span>Track Live Queue & Turn</span>
              <ArrowRight className="w-4 h-4" />
            </Link>

            {['scheduled', 'checked_in', 'called'].includes(activeAppt.status) && (
              <button
                onClick={() => handleCancelAppointment(activeAppt._id)}
                disabled={cancellingId === activeAppt._id}
                className="w-full sm:w-auto px-4 py-3 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/40 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-xl font-bold text-xs transition flex items-center justify-center space-x-1.5 flex-shrink-0"
              >
                <XCircle className="w-4 h-4 text-rose-500" />
                <span>{cancellingId === activeAppt._id ? 'Cancelling...' : 'Cancel Appointment'}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="p-6 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <Calendar className="w-8 h-8 text-teal-600" />
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">No Appointments Today</h3>
              <p className="text-xs text-slate-400">Search 16+ specialists across 3 connected hospitals.</p>
            </div>
          </div>
          <Link
            to="/doctors"
            className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl shadow-sm transition"
          >
            Find Doctors
          </Link>
        </div>
      )}

      {/* Quick Action Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link
          to="/doctors"
          className="p-5 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md transition space-y-2 group"
        >
          <div className="w-10 h-10 rounded-2xl bg-teal-100 dark:bg-teal-950 text-teal-600 flex items-center justify-center group-hover:scale-105 transition-transform">
            <Calendar className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">Book Appointment</h3>
          <p className="text-xs text-slate-400">View live slots and generate digital tokens instantly.</p>
        </Link>

        <Link
          to="/my-queue"
          className="p-5 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md transition space-y-2 group"
        >
          <div className="w-10 h-10 rounded-2xl bg-cyan-100 dark:bg-cyan-950 text-cyan-600 flex items-center justify-center group-hover:scale-105 transition-transform">
            <Clock className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">Live Queue</h3>
          <p className="text-xs text-slate-400">Real-time turn countdown and "Leave Now" alerts.</p>
        </Link>

        <Link
          to="/health-timeline"
          className="p-5 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md transition space-y-2 group"
        >
          <div className="w-10 h-10 rounded-2xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 flex items-center justify-center group-hover:scale-105 transition-transform">
            <FileText className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">Health Timeline</h3>
          <p className="text-xs text-slate-400">Prescriptions, labs & plain-language AI summaries.</p>
        </Link>

        <Link
          to="/lifeshare"
          className="p-5 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md transition space-y-2 group"
        >
          <div className="w-10 h-10 rounded-2xl bg-rose-100 dark:bg-rose-950 text-rose-600 flex items-center justify-center group-hover:scale-105 transition-transform">
            <Droplet className="w-5 h-5 fill-rose-500" />
          </div>
          <h3 className="font-bold text-sm text-slate-900 dark:text-white">LifeShare & Card</h3>
          <p className="text-xs text-slate-400">Digital Community Card & priority family blood.</p>
        </Link>
      </div>

      {/* Appointments List & Status */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center space-x-2">
            <Calendar className="w-4 h-4 text-teal-600" />
            <span>My Bookings & Queue Tokens ({appointments.length})</span>
          </h3>
          <Link
            to="/doctors"
            className="text-xs font-bold text-teal-600 hover:text-teal-700"
          >
            + Book New
          </Link>
        </div>

        {appointments.length === 0 ? (
          <p className="text-xs text-slate-400 py-3">No appointments found.</p>
        ) : (
          <div className="space-y-3">
            {appointments.map((appt) => {
              const isCancellable = ['scheduled', 'checked_in', 'called'].includes(appt.status);
              return (
                <div
                  key={appt._id}
                  className="p-4 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start space-x-3.5">
                    <div className="w-12 h-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center text-center flex-shrink-0 shadow-sm">
                      <span className="text-[8px] uppercase font-bold text-slate-400">Token</span>
                      <span className="text-lg font-black text-slate-900 dark:text-white">#{appt.tokenNumber}</span>
                    </div>
                    <div>
                      <div className="flex items-center space-x-2">
                        <h4 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                          {appt.doctorId?.userId?.name || 'Specialist Consultation'}
                        </h4>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                            appt.status === 'cancelled'
                              ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                              : appt.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                          }`}
                        >
                          {appt.status.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {appt.hospitalId?.name} • <strong>{appt.date}</strong> at {appt.timeSlot}
                      </p>
                      {appt.bookedForFamilyMember && (
                        <span className="text-[10px] text-teal-600 block mt-0.5">
                          Patient: {appt.bookedForFamilyMember}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 self-stretch sm:self-auto justify-end">
                    {appt.status !== 'cancelled' && (
                      <Link
                        to="/my-queue"
                        className="px-3.5 py-2 bg-teal-600 text-white rounded-xl text-xs font-bold shadow-sm hover:bg-teal-700 transition"
                      >
                        Queue Turn
                      </Link>
                    )}

                    {isCancellable ? (
                      <button
                        onClick={() => handleCancelAppointment(appt._id)}
                        disabled={cancellingId === appt._id}
                        className="px-3 py-2 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-900 rounded-xl text-xs font-bold transition flex items-center space-x-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{cancellingId === appt._id ? 'Cancelling...' : 'Cancel'}</span>
                      </button>
                    ) : appt.status === 'cancelled' ? (
                      <span className="text-[11px] text-rose-500 font-semibold px-2">Cancelled</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Family Members Card */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center space-x-2">
          <Users className="w-4 h-4 text-teal-600" />
          <span>Registered Family Members ({user?.familyMembers?.length || 0})</span>
        </h3>
        {user?.familyMembers && user.familyMembers.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {user.familyMembers.map((fm, idx) => (
              <div key={idx} className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100 block">{fm.name}</span>
                <span className="text-[11px] text-slate-500 capitalize">{fm.relation} • Age {fm.age || 30} • {fm.bloodGroup}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-400">No family members saved yet.</p>
        )}
      </div>

      {/* Modal: Share Documents with Doctor */}
      {showDocModal && modalAppt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto animate-in fade-in">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 my-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center space-x-2">
                  <Paperclip className="w-4 h-4 text-teal-600" />
                  <span>Share Documents with Dr. {modalAppt.doctorId?.userId?.name || 'Physician'}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Token #{modalAppt.tokenNumber} • {modalAppt.timeSlot} • Documents are securely shared for this consultation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDocModal(false)}
                className="p-1 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sub-Tabs: Attached Docs, Select from Profile, Upload New */}
            <div className="flex space-x-1 border-b border-slate-200 dark:border-slate-700 pb-2 text-xs">
              <button
                type="button"
                onClick={() => setDocTab('attached')}
                className={`px-3 py-1.5 rounded-xl font-bold transition ${
                  docTab === 'attached'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Shared with Doctor ({apptDocs.length})
              </button>
              <button
                type="button"
                onClick={() => setDocTab('select')}
                className={`px-3 py-1.5 rounded-xl font-bold transition ${
                  docTab === 'select'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                + Pick from Health Profile
              </button>
              <button
                type="button"
                onClick={() => setDocTab('upload')}
                className={`px-3 py-1.5 rounded-xl font-bold transition ${
                  docTab === 'upload'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                + Upload New Files ({uploadFiles.length})
              </button>
            </div>

            {/* TAB 1: Currently Attached Documents */}
            {docTab === 'attached' && (
              <div className="space-y-3">
                {apptDocLoading ? (
                  <p className="text-xs text-slate-400 text-center py-6">Loading attached consultation documents...</p>
                ) : apptDocs.length === 0 ? (
                  <div className="p-6 bg-slate-50 dark:bg-slate-800/50 rounded-2xl text-center space-y-2 border border-dashed">
                    <p className="text-xs text-slate-500 font-medium">No documents currently attached to this appointment.</p>
                    <button
                      type="button"
                      onClick={() => setDocTab('select')}
                      className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-xl shadow-xs"
                    >
                      Pick Records from Profile →
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {apptDocs.map(doc => (
                      <div
                        key={doc._id}
                        className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs"
                      >
                        <div className="space-y-0.5">
                          <span className="font-bold text-slate-900 dark:text-white block truncate max-w-sm">
                            {doc.title}
                          </span>
                          <span className="text-[10px] text-slate-400 block capitalize">
                            Type: {doc.reportType || doc.documentType} • Access verified for Dr. {modalAppt.doctorId?.userId?.name || 'Physician'}
                          </span>
                        </div>
                        {doc.fileUrl && (
                          <a
                            href={getMediaUrl(doc.fileUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg bg-white dark:bg-slate-700 hover:bg-teal-50 text-teal-600 border flex items-center space-x-1 text-[11px] font-semibold"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Select from Health Profile Reports & Medicines */}
            {docTab === 'select' && (
              <div className="space-y-3 text-xs">
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200 block mb-1">
                    Select Medical Reports from your profile:
                  </span>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {availableReports.length === 0 ? (
                      <p className="text-[11px] text-slate-400 py-2">No medical reports saved in your profile yet.</p>
                    ) : (
                      availableReports.map(rep => {
                        const isSelected = selectedReportIds.includes(rep._id);
                        return (
                          <div
                            key={rep._id}
                            onClick={() => toggleSelectReport(rep._id)}
                            className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                              isSelected
                                ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500'
                                : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center space-x-2">
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-teal-600 flex-shrink-0" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 flex-shrink-0" />
                              )}
                              <span className="font-bold text-slate-800 dark:text-slate-200 truncate max-w-xs">
                                {rep.title} ({rep.reportType})
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-400">
                              {new Date(rep.reportDate || rep.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200 block mb-1">
                    Select Medicines from "My Medicines":
                  </span>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {availableMedicines.length === 0 ? (
                      <p className="text-[11px] text-slate-400 py-2">No medicines saved in My Medicines.</p>
                    ) : (
                      availableMedicines.map(med => {
                        const isSelected = selectedMedicineIds.includes(med._id);
                        return (
                          <div
                            key={med._id}
                            onClick={() => toggleSelectMedicine(med._id)}
                            className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                              isSelected
                                ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500'
                                : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center space-x-2">
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-teal-600 flex-shrink-0" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 flex-shrink-0" />
                              )}
                              <span className="font-bold text-slate-800 dark:text-slate-200 truncate max-w-xs">
                                {med.brandName} {med.strength} ({med.dosageForm})
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-400 capitalize">
                              {med.status.replace('_', ' ')}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: Upload New Files */}
            {docTab === 'upload' && (
              <div className="space-y-3 text-xs">
                <label className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-4 text-center block cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition">
                  <UploadCloud className="w-8 h-8 text-teal-600 mx-auto mb-1.5" />
                  <span className="font-bold text-slate-800 dark:text-slate-200 block text-xs">
                    Click to select report files (PDF, JPG, PNG &lt; 10MB)
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">
                    Files will be synced to your health records and shared with Dr. {modalAppt.doctorId?.userId?.name || 'Physician'}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/png,image/jpeg,image/webp"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>

                {uploadFiles.length > 0 && (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {uploadFiles.map((file, idx) => (
                      <div key={idx} className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border text-xs">
                        <span className="truncate max-w-sm font-medium">{file.name} ({(file.size / 1024).toFixed(0)} KB)</span>
                        <button
                          type="button"
                          onClick={() => removeUploadFile(idx)}
                          className="text-rose-500 hover:text-rose-700 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Consent Confirmation Box */}
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl text-xs space-y-1.5">
              <label className="flex items-start space-x-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={docConsent}
                  onChange={e => setDocConsent(e.target.checked)}
                  className="mt-0.5 rounded text-teal-600 focus:ring-teal-500 w-4 h-4 cursor-pointer"
                />
                <span className="text-[11px] text-amber-900 dark:text-amber-200 font-medium leading-snug">
                  I consent to share the selected documents with Dr. {modalAppt.doctorId?.userId?.name || 'Assigned Doctor'} for this consultation. The doctor may use assistive software to help review them.
                </span>
              </label>
            </div>

            {/* Action Buttons */}
            <div className="flex space-x-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowDocModal(false)}
                className="px-4 py-2.5 border rounded-xl font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs"
              >
                Close
              </button>
              {(selectedReportIds.length > 0 || selectedMedicineIds.length > 0 || uploadFiles.length > 0) && (
                <button
                  type="button"
                  disabled={savingDocs || !docConsent}
                  onClick={handleSaveAppointmentDocs}
                  className="flex-1 py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl shadow-md transition disabled:opacity-50 text-xs flex items-center justify-center space-x-1.5"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>
                    {savingDocs
                      ? 'Sharing Records...'
                      : `Confirm & Share ${selectedReportIds.length + selectedMedicineIds.length + uploadFiles.length} Item(s) with Doctor`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Direct Hospital Blood Donation Pass Modal */}
      {hospitalRedirectModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 max-w-md w-full border-2 border-rose-500 shadow-2xl space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold uppercase">
                  Emergency Direct Donation Pass
                </span>
                <h3 className="text-lg font-black text-slate-900 dark:text-white mt-2">
                  Proceed to {hospitalRedirectModal.hospitalName}
                </h3>
              </div>
              <button type="button" onClick={() => setHospitalRedirectModal(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 space-y-2 text-xs">
              <p className="flex items-start space-x-2 text-slate-700 dark:text-slate-200">
                <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{hospitalRedirectModal.address || 'Hospital Emergency Blood Bank Wing'}</span>
              </p>
              <p className="text-slate-700 dark:text-slate-200">
                <strong>Report to Desk:</strong> {hospitalRedirectModal.desk}
              </p>
              {hospitalRedirectModal.phone && (
                <p className="text-slate-700 dark:text-slate-200">
                  <strong>Direct Helpline:</strong>{' '}
                  <a href={`tel:${hospitalRedirectModal.phone}`} className="font-bold text-rose-700 dark:text-rose-300 hover:underline">
                    {hospitalRedirectModal.phone}
                  </a>
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  `${hospitalRedirectModal.hospitalName || ''} ${hospitalRedirectModal.address || ''}`.trim()
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center space-x-1.5 shadow"
              >
                <Navigation className="w-4 h-4" />
                <span>Open Hospital Directions</span>
              </a>
              <button
                type="button"
                onClick={() => setHospitalRedirectModal(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Emergency Intake Modal */}
      <EmergencyIntakeModal
        isOpen={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
      />
    </div>
  );
}
