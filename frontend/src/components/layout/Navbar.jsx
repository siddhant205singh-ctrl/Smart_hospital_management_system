import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useThemeA11y } from '../../contexts/ThemeA11yContext';
import { useTranslation } from 'react-i18next';
import api from '../../services/api';
import {
  Heart,
  Activity,
  Bell,
  Sun,
  Moon,
  Globe,
  User,
  LogOut,
  Droplet,
  Clock,
  Sparkles,
  ChevronDown,
  Menu,
  X,
  Stethoscope,
  Building2,
  FileText,
  ShieldCheck,
  Scale,
  ShieldAlert
} from 'lucide-react';
import EmergencyIntakeModal from '../emergency/EmergencyIntakeModal';
import BrandLogo from '../ui/BrandLogo';

export default function Navbar() {
  const { user, logout } = useAuth();
  const { darkMode, toggleDarkMode, currentLanguage, changeLanguage } = useThemeA11y();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  const [notifications, setNotifications] = useState([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const isDoctor = user?.role === 'doctor';
  const isPatient = user?.role === 'patient';
  const isBloodOfficer = user?.role === 'blood_bank_officer';
  const isAdminUser = ['admin', 'hospital_admin', 'super_admin', 'receptionist', 'hospital'].includes(user?.role);

  useEffect(() => {
    if (user) {
      api.get('/notifications')
        .then(res => {
          setNotifications(res.data.notifications || []);
          setUnreadCount(res.data.unreadCount || 0);
        })
        .catch(err => console.log('Notice error:', err.message));
    }
  }, [user]);

  // Close mobile drawer when route changes
  useEffect(() => {
    setMobileMenuOpen(false);
    setShowUserMenu(false);
    setShowNotifications(false);
  }, [location.pathname]);

  const handleMarkAsRead = async (id) => {
    try {
      await api.put(`/notifications/${id}/read`);
      setNotifications(prev => prev.map(n => n._id === id ? { ...n, isRead: true } : n));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 shadow-sm">
      {/* Main Navbar */}
      <div className={`${isPatient ? 'w-full' : 'max-w-7xl mx-auto'} px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4`}>
        {/* Brand Logo */}
        <Link to={isDoctor ? '/doctor-console' : '/'} className="flex items-center group shrink-0">
          <BrandLogo sizeClass="h-9 sm:h-11" className="group-hover:scale-[1.02] transition-transform" />
        </Link>

        {/* Center Nav Links (Desktop) */}
        {!isPatient && !isBloodOfficer && (
        <nav className="hidden md:flex items-center space-x-1 text-sm font-medium text-slate-600 dark:text-slate-300">
          {isDoctor ? (
            <>
              <Link to="/doctor-console" className="px-3 py-2 rounded-lg font-semibold text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition flex items-center space-x-1.5">
                <Clock className="w-4 h-4" />
                <span>Queue</span>
              </Link>
              <Link to="/lifeshare" className="px-3 py-2 rounded-lg hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition flex items-center space-x-1.5">
                <Droplet className="w-4 h-4 text-rose-500 fill-rose-500" />
                <span>{t('nav.lifeShare')}</span>
              </Link>
            </>
          ) : (
            <>
              {!isAdminUser && !isPatient && !isBloodOfficer && (
                <Link to="/doctors" className="px-3 py-2 rounded-lg hover:text-teal-600 hover:bg-slate-50 dark:hover:bg-slate-800 transition">
                  {t('nav.doctors')}
                </Link>
              )}
              {!isPatient && (
                <Link to="/lifeshare" className="px-3 py-2 rounded-lg hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition flex items-center space-x-1">
                  <Droplet className="w-4 h-4 text-rose-500 fill-rose-500" />
                  <span>{t('nav.lifeShare')}</span>
                </Link>
              )}
              {!isPatient && (
                <Link to="/blood-availability" className="px-3 py-2 rounded-lg hover:text-teal-600 hover:bg-slate-50 dark:hover:bg-slate-800 transition">
                  {t('nav.bloodBank')}
                </Link>
              )}
              {user && (
                <>
                  {(user.role === 'admin' || user.role === 'hospital_admin' || user.role === 'receptionist' || user.role === 'hospital') && (
                    <Link to="/hospital-dashboard" className="px-3 py-2 rounded-lg font-semibold text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition">
                      {t('nav.hospitalCommand')}
                    </Link>
                  )}
                  {user.role === 'super_admin' && (
                    <Link to="/super-admin/approvals" className="px-3 py-2 rounded-lg font-semibold text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-950/40 transition">
                      Super Admin Approvals
                    </Link>
                  )}
                  {user.role === 'blood_bank_officer' && (
                    <Link to="/blood-bank-officer" className="px-3 py-2 rounded-lg font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition">
                      {t('nav.bloodBankConsole')}
                    </Link>
                  )}
                  {!isAdminUser && !isPatient && !isBloodOfficer && (
                    <Link to="/ai-assistant" className="px-3 py-2 rounded-lg font-semibold text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition flex items-center space-x-1">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                      <span>AI Clinical Bot</span>
                    </Link>
                  )}
                </>
              )}
            </>
          )}
        </nav>
        )}

        {/* Right Tools & Profile */}
        <div className="flex items-center space-x-1 sm:space-x-2 ml-auto">
          {/* Emergency Intake Button (hidden for doctors, admins, and blood bank officers) */}
          {!isDoctor && !isAdminUser && !isBloodOfficer && (
            <button
              type="button"
              onClick={() => setShowEmergencyModal(true)}
              className="min-h-[42px] px-4 sm:px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-2xl font-extrabold text-sm shadow-lg shadow-rose-600/30 flex items-center space-x-2 transition flex-shrink-0"
              title={t('nav.emergencyTitle')}
            >
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <span>{t('nav.emergency') || 'Emergency'}</span>
            </button>
          )}

          {/* Language Switcher */}
          <div className="relative group">
            <button
              className="p-1.5 sm:p-2 text-slate-600 hover:text-teal-600 dark:text-slate-300 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center space-x-1 text-xs"
              title={t('nav.changeLang')}
            >
              <Globe className="w-4 h-4" />
              <span className="uppercase font-semibold text-[10px] sm:text-xs">{currentLanguage}</span>
            </button>
            <div className="absolute right-0 mt-1 w-32 py-1 bg-white dark:bg-slate-800 rounded-lg shadow-xl border border-slate-200 dark:border-slate-700 hidden group-hover:block z-50">
              <button
                onClick={() => changeLanguage('en')}
                className={`w-full text-left px-3 py-1.5 text-xs hover:bg-teal-50 dark:hover:bg-teal-950/50 ${currentLanguage === 'en' ? 'font-bold text-teal-600' : ''}`}
              >
                English
              </button>
              <button
                onClick={() => changeLanguage('hi')}
                className={`w-full text-left px-3 py-1.5 text-xs hover:bg-teal-50 dark:hover:bg-teal-950/50 ${currentLanguage === 'hi' ? 'font-bold text-teal-600' : ''}`}
              >
                हिन्दी (Hindi)
              </button>
              <button
                onClick={() => changeLanguage('bn')}
                className={`w-full text-left px-3 py-1.5 text-xs hover:bg-teal-50 dark:hover:bg-teal-950/50 ${currentLanguage === 'bn' ? 'font-bold text-teal-600' : ''}`}
              >
                বাংলা (Bengali)
              </button>
            </div>
          </div>

          {/* Dark Mode Toggle */}
          <button
            onClick={toggleDarkMode}
            className="p-1.5 sm:p-2 text-slate-600 hover:text-teal-600 dark:text-slate-300 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            title={t('nav.toggleTheme')}
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Notifications Dropdown */}
          {user && (
            <div className="relative">
              <button
                onClick={() => setShowNotifications(!showNotifications)}
                className="relative p-1.5 sm:p-2 text-slate-600 hover:text-teal-600 dark:text-slate-300 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-rose-500 rounded-full animate-ping"></span>
                )}
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-rose-500 rounded-full"></span>
                )}
              </button>

              {showNotifications && (
                <div className="absolute right-0 mt-2 w-72 sm:w-80 max-h-96 overflow-y-auto bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-2 z-50">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-slate-700 px-2">
                    <span className="font-semibold text-xs text-slate-700 dark:text-slate-200">{t('nav.notifications')}</span>
                    <span className="text-[10px] bg-teal-100 text-teal-800 px-1.5 py-0.5 rounded font-bold">{unreadCount}</span>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-400 p-3 text-center">{t('nav.noNotifications')}</p>
                  ) : (
                    notifications.map(n => (
                      <div
                        key={n._id}
                        onClick={() => handleMarkAsRead(n._id)}
                        className={`p-2.5 rounded-lg mb-1 cursor-pointer transition text-xs ${n.isRead ? 'opacity-60 bg-slate-50 dark:bg-slate-900/50' : 'bg-teal-50/70 dark:bg-teal-950/40 border-l-2 border-teal-500'}`}
                      >
                        <p className="font-semibold text-slate-800 dark:text-slate-100">{n.title}</p>
                        <p className="text-slate-600 dark:text-slate-300 text-[11px] mt-0.5">{n.message}</p>
                        <span className="text-[10px] text-slate-400 mt-1 block">{new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* User Profile / Auth State (Desktop) */}
          {user ? (
            isPatient ? (
              <Link
                to="/my-profile"
                className="hidden md:flex items-center space-x-2 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition shrink-0"
              >
                <img
                  src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name)}&background=0d9488&color=fff`}
                  alt={user.name}
                  className="w-8 h-8 rounded-full object-cover border border-teal-400"
                />
                <div className="text-left text-xs leading-tight">
                  <span className="font-semibold text-slate-800 dark:text-slate-100 block">{user.name}</span>
                  <span className="text-[10px] capitalize text-teal-600 dark:text-teal-400 font-semibold">{user.role}</span>
                </div>
              </Link>
            ) : (
            <div className="relative hidden md:block">
              <button
                onClick={() => setShowUserMenu(!showUserMenu)}
                className="flex items-center space-x-2 p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <img
                  src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name)}&background=0d9488&color=fff`}
                  alt={user.name}
                  className="w-8 h-8 rounded-full object-cover border border-teal-400"
                />
                <div className="hidden lg:block text-left text-xs leading-tight">
                  <span className="font-semibold text-slate-800 dark:text-slate-100 block">{user.name}</span>
                  <span className="text-[10px] capitalize text-teal-600 dark:text-teal-400 font-medium">{user.role}</span>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {showUserMenu && (
                <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 py-1 z-50 text-xs">
                  <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-700">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">{user.name}</p>
                    <p className="text-slate-400 text-[11px] truncate">{user.email}</p>
                  </div>
                  <Link
                    to={
                      user.role === 'doctor'
                        ? '/doctor-console'
                        : user.role === 'blood_bank_officer'
                        ? '/blood-bank-officer'
                        : user.role === 'admin' || user.role === 'hospital' || user.role === 'receptionist'
                        ? '/hospital-dashboard'
                        : '/dashboard'
                    }
                    onClick={() => setShowUserMenu(false)}
                    className="block px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/50 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    {user.role === 'doctor'
                      ? '🩺 Doctor Dashboard'
                      : user.role === 'blood_bank_officer'
                      ? '🩸 Blood Bank Dashboard'
                      : user.role === 'admin' || user.role === 'hospital'
                      ? '🏛️ Hospital Dashboard'
                      : '👤 Patient Dashboard'}
                  </Link>
                  <Link
                    to="/my-profile"
                    onClick={() => setShowUserMenu(false)}
                    className="block px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/50 text-slate-700 dark:text-slate-200 flex items-center space-x-1.5"
                  >
                    <User className="w-3.5 h-3.5 text-teal-600" />
                    <span>{t('nav.myProfile')}</span>
                  </Link>
                  <button
                    onClick={() => { setShowUserMenu(false); logout(); navigate('/'); }}
                    className="w-full text-left px-3 py-2 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 font-medium flex items-center space-x-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t('nav.logout')}</span>
                  </button>
                </div>
              )}
            </div>
            )
          ) : (
            <div className="hidden md:flex items-center space-x-2">
              <Link
                to="/login"
                className="px-3 py-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950 rounded-lg transition"
              >
                {t('nav.login')}
              </Link>
              <Link
                to="/register"
                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg shadow-sm shadow-teal-500/30 transition"
              >
                {t('nav.register')}
              </Link>
            </div>
          )}

          {/* Hamburger Menu Button (Mobile) */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5 text-teal-600" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Slide-out Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-white/98 dark:bg-slate-900/98 backdrop-blur-xl border-b border-slate-200 dark:border-slate-800 shadow-2xl px-4 py-4 space-y-4 max-h-[85vh] overflow-y-auto animate-in slide-in-from-top-2 duration-200">
          {/* User Profile Header if logged in */}
          {user ? (
            <div className="p-3 bg-teal-50 dark:bg-teal-950/40 rounded-2xl flex items-center justify-between border border-teal-200 dark:border-teal-800">
              <div className="flex items-center space-x-3">
                <img
                  src={user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.name)}&background=0d9488&color=fff`}
                  alt={user.name}
                  className="w-10 h-10 rounded-full object-cover border border-teal-500"
                />
                <div>
                  <h4 className="font-bold text-xs text-slate-900 dark:text-white">{user.name}</h4>
                  <span className="text-[10px] capitalize text-teal-600 dark:text-teal-400 font-semibold">{user.role}</span>
                </div>
              </div>
              <button
                onClick={() => { logout(); setMobileMenuOpen(false); navigate('/'); }}
                className="p-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="py-2.5 text-center text-xs font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950 rounded-xl"
              >
                {t('nav.login')}
              </Link>
              <Link
                to="/register"
                onClick={() => setMobileMenuOpen(false)}
                className="py-2.5 text-center text-xs font-bold text-white bg-teal-600 rounded-xl shadow-sm"
              >
                {t('nav.register')}
              </Link>
            </div>
          )}

          {/* Navigation Links List */}
          <div className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
            {isDoctor ? (
              <>
                <Link
                  to="/doctor-console"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center space-x-2.5 p-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 font-bold"
                >
                  <Clock className="w-4 h-4" />
                  <span>Queue</span>
                </Link>

                <Link
                  to="/lifeshare"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition text-rose-600 font-bold"
                >
                  <Droplet className="w-4 h-4 fill-rose-500" />
                  <span>{t('nav.lifeShare')}</span>
                </Link>

                <Link
                  to="/my-profile"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition text-slate-700 dark:text-slate-200"
                >
                  <User className="w-4 h-4 text-teal-600" />
                  <span>{t('nav.myProfile')}</span>
                </Link>
              </>
            ) : (
              <>
                {!isAdminUser && !isPatient && !isBloodOfficer && (
                  <Link
                    to="/doctors"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                  >
                    <Stethoscope className="w-4 h-4 text-teal-600" />
                    <span>{t('nav.doctors')}</span>
                  </Link>
                )}

                {!isPatient && !isBloodOfficer && (
                  <>
                    <Link
                      to="/my-queue"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition text-teal-600 font-bold"
                    >
                      <Clock className="w-4 h-4" />
                      <span>{t('nav.myQueue')}</span>
                    </Link>

                    <Link
                      to="/lifeshare"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition text-rose-600"
                    >
                      <Droplet className="w-4 h-4 fill-rose-500" />
                      <span>{t('nav.lifeShare')}</span>
                    </Link>

                    <Link
                      to="/blood-availability"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    >
                      <Building2 className="w-4 h-4 text-teal-600" />
                      <span>{t('nav.bloodBank')}</span>
                    </Link>

                    <Link
                      to="/health-timeline"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    >
                      <FileText className="w-4 h-4 text-cyan-600" />
                      <span>{t('nav.timeline')}</span>
                    </Link>

                    <Link
                      to="/consent"
                      onClick={() => setMobileMenuOpen(false)}
                      className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    >
                      <ShieldCheck className="w-4 h-4 text-indigo-600" />
                      <span>{t('nav.consent')}</span>
                    </Link>
                  </>
                )}

                {user && !isPatient && (
                  <Link
                    to="/my-profile"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center space-x-2.5 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition text-teal-700 dark:text-teal-300 font-bold"
                  >
                    <User className="w-4 h-4 text-teal-600" />
                    <span>{t('nav.myProfile')}</span>
                  </Link>
                )}

                {(user?.role === 'admin' || user?.role === 'hospital_admin' || user?.role === 'receptionist' || user?.role === 'hospital') && (
                  <Link
                    to="/hospital-dashboard"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center space-x-2.5 p-2.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 font-bold"
                  >
                    <Building2 className="w-4 h-4" />
                    <span>{t('nav.hospitalCommand')}</span>
                  </Link>
                )}

                {user?.role === 'super_admin' && (
                  <Link
                    to="/super-admin/approvals"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center space-x-2.5 p-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 font-bold"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Super Admin Approvals</span>
                  </Link>
                )}

                {user?.role === 'blood_bank_officer' && (
                  <Link
                    to="/blood-bank-officer"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center space-x-2.5 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-bold"
                  >
                    <Droplet className="w-4 h-4" />
                    <span>{t('nav.bloodBankConsole')}</span>
                  </Link>
                )}

                <Link
                  to="/legal-policy"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center space-x-2.5 p-2.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-[11px]"
                >
                  <Scale className="w-4 h-4" />
                  <span>NBTC Compliance & Policy Charter</span>
                </Link>
              </>
            )}
          </div>

          {/* Mobile Language Selector */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-[11px] font-semibold text-slate-500">Language:</span>
            <div className="flex items-center space-x-1 font-bold text-xs">
              <button
                onClick={() => changeLanguage('en')}
                className={`px-2 py-1 rounded-lg ${currentLanguage === 'en' ? 'bg-teal-600 text-white' : 'text-slate-500'}`}
              >
                EN
              </button>
              <button
                onClick={() => changeLanguage('hi')}
                className={`px-2 py-1 rounded-lg ${currentLanguage === 'hi' ? 'bg-teal-600 text-white' : 'text-slate-500'}`}
              >
                HI
              </button>
              <button
                onClick={() => changeLanguage('bn')}
                className={`px-2 py-1 rounded-lg ${currentLanguage === 'bn' ? 'bg-teal-600 text-white' : 'text-slate-500'}`}
              >
                BN
              </button>
            </div>
          </div>
        </div>
      )}

    </header>

    {/* Emergency Intake Modal */}
    <EmergencyIntakeModal
      isOpen={showEmergencyModal}
      onClose={() => setShowEmergencyModal(false)}
    />
  </>
);
}
