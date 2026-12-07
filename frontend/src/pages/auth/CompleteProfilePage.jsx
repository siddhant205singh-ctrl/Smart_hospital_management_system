import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { Phone, Calendar, ShieldCheck, CheckCircle2, AlertCircle, ArrowRight, UserCheck } from 'lucide-react';

export default function CompleteProfilePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { completeGoogleProfile, user } = useAuth();

  const stored = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('smartcare_google_onboarding') || 'null');
    } catch {
      return null;
    }
  })();

  const onboardingToken = location.state?.onboardingToken || stored?.onboardingToken || '';
  const pendingUser = location.state?.user || stored?.user || user || null;

  const [formData, setFormData] = useState({
    phone: '',
    dateOfBirth: '',
    gender: 'male',
    consentTerms: false,
    consentDataProcessing: false
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user?.status === 'active' && user?.profileCompleted !== false) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate]);

  const validate = () => {
    const errs = {};
    const phoneTrimmed = formData.phone.trim();
    if (!phoneTrimmed || phoneTrimmed.length < 7 || !/^[+\d\s()-]{7,20}$/.test(phoneTrimmed)) {
      errs.phone = t('google.invalidPhone', 'Please enter a valid mobile phone number.');
    }
    if (!formData.dateOfBirth) {
      errs.dateOfBirth = t('google.dobRequired', 'Date of birth is required.');
    } else if (new Date(formData.dateOfBirth) > new Date()) {
      errs.dateOfBirth = t('google.dobFuture', 'Date of birth cannot be in the future.');
    }
    if (!['male', 'female', 'other'].includes(formData.gender)) {
      errs.gender = t('google.genderRequired', 'Please select your gender.');
    }
    if (!formData.consentTerms || !formData.consentDataProcessing) {
      errs.consent = t('google.consentRequired', 'Please accept the Terms, Privacy Policy, and health-data processing consent.');
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setServerError('');
    if (!validate()) return;

    if (!onboardingToken) {
      setServerError(t('google.sessionMissing', 'Your Google sign-up session expired. Please click Continue with Google again.'));
      return;
    }

    setSubmitting(true);
    try {
      await completeGoogleProfile({
        onboardingToken,
        phone: formData.phone.trim(),
        dateOfBirth: formData.dateOfBirth,
        gender: formData.gender,
        consentTerms: formData.consentTerms,
        consentDataProcessing: formData.consentDataProcessing
      });
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setServerError(err.response?.data?.error || t('google.completeFailed', 'Unable to complete your profile. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (!onboardingToken && !pendingUser) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-xl text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-xl font-black text-slate-900 dark:text-white">
            {t('google.onboardingExpiredTitle', 'Profile Completion Session Required')}
          </h2>
          <p className="text-xs text-slate-500">
            {t('google.onboardingExpiredDesc', 'Please sign in with Google again to continue setting up your patient profile.')}
          </p>
          <Link
            to="/login"
            className="inline-flex items-center space-x-2 px-5 py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl text-xs"
          >
            <span>{t('auth.signInBtn', 'Sign In')}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-lg w-full bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center mx-auto shadow-lg shadow-teal-600/30">
            <UserCheck className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
            {t('google.completeProfileTitle', 'Complete Your Profile')}
          </h1>
          <p className="text-xs text-slate-500">
            {t('google.completeProfileSubtitle', 'One quick step before activating your SmartCare patient account.')}
          </p>
        </div>

        {pendingUser && (
          <div className="p-3.5 rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 flex items-center space-x-3">
            {pendingUser.avatar ? (
              <img src={pendingUser.avatar} alt={pendingUser.name} className="w-10 h-10 rounded-full object-cover border border-teal-300" />
            ) : (
              <div className="w-10 h-10 rounded-full bg-teal-600 text-white flex items-center justify-center font-bold text-sm">
                {(pendingUser.name || 'P').charAt(0)}
              </div>
            )}
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-bold text-slate-900 dark:text-white truncate">{pendingUser.name}</p>
              <p className="text-slate-500 truncate flex items-center space-x-1">
                <span>{pendingUser.email}</span>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 inline shrink-0" />
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
              {t('google.googleVerified', 'Google Verified')}
            </span>
          </div>
        )}

        {serverError && (
          <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs" noValidate>
          <div>
            <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
              {t('auth.phoneLabel', 'Mobile Phone')} *
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="+91-9876543210"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
            {fieldErrors.phone && <p className="mt-1 text-[11px] text-rose-600">{fieldErrors.phone}</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                {t('google.dobLabel', 'Date of Birth')} *
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="date"
                  value={formData.dateOfBirth}
                  onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              {fieldErrors.dateOfBirth && <p className="mt-1 text-[11px] text-rose-600">{fieldErrors.dateOfBirth}</p>}
            </div>

            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                {t('google.genderLabel', 'Gender')} *
              </label>
              <select
                value={formData.gender}
                onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="male">{t('google.genderMale', 'Male')}</option>
                <option value="female">{t('google.genderFemale', 'Female')}</option>
                <option value="other">{t('google.genderOther', 'Other')}</option>
              </select>
              {fieldErrors.gender && <p className="mt-1 text-[11px] text-rose-600">{fieldErrors.gender}</p>}
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
            <label className="flex items-start space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.consentTerms}
                onChange={(e) => setFormData({ ...formData, consentTerms: e.target.checked })}
                className="rounded text-teal-600 focus:ring-teal-500 w-4 h-4 mt-0.5"
              />
              <span>
                {t('google.consentTermsPrefix', 'I agree to the SmartCare')}{' '}
                <Link to="/terms" className="text-teal-600 underline font-semibold">{t('footer.terms', 'Terms of Care')}</Link>{' '}
                {t('common.and', 'and')}{' '}
                <Link to="/privacy" className="text-teal-600 underline font-semibold">{t('footer.privacy', 'Privacy Policy')}</Link>.
              </span>
            </label>

            <label className="flex items-start space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.consentDataProcessing}
                onChange={(e) => setFormData({ ...formData, consentDataProcessing: e.target.checked })}
                className="rounded text-teal-600 focus:ring-teal-500 w-4 h-4 mt-0.5"
              />
              <span>
                {t('google.consentHealthData', 'I consent to the secure processing of my health records, queue alerts, and optional Google sign-in identity under DPDP privacy safeguards.')}
              </span>
            </label>

            {fieldErrors.consent && <p className="text-[11px] text-rose-600 font-medium">{fieldErrors.consent}</p>}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl shadow-lg shadow-teal-600/30 transition flex items-center justify-center space-x-2 disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{submitting ? t('common.loading', 'Activating...') : t('google.completeProfileSubmit', 'Activate Account & Continue')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
