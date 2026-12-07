import React, { useState } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import OtpInputSixBox from '../../components/auth/OtpInputSixBox';
import { Link2, Lock, Mail, ArrowLeft, ArrowRight, AlertCircle, CheckCircle2, ShieldAlert } from 'lucide-react';

export default function LinkGoogleAccountPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { setAuthTokens } = useAuth();

  const stored = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('smartcare_google_link') || 'null');
    } catch {
      return null;
    }
  })();

  const linkRequestId = location.state?.linkRequestId || stored?.linkRequestId || '';
  const email = location.state?.email || stored?.email || '';
  const hasPassword = location.state?.hasPassword ?? stored?.hasPassword ?? true;

  const [method, setMethod] = useState(hasPassword ? 'password' : 'otp');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [devOtp, setDevOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const routeByRole = (userRole) => {
    if (userRole === 'doctor') navigate('/doctor-console', { replace: true });
    else if (userRole === 'blood_bank_officer') navigate('/blood-bank-officer', { replace: true });
    else if (userRole === 'super_admin') navigate('/super-admin/approvals', { replace: true });
    else if (['admin', 'hospital_admin', 'receptionist', 'hospital'].includes(userRole)) {
      navigate('/hospital-dashboard', { replace: true });
    } else {
      navigate('/dashboard', { replace: true });
    }
  };

  const handleSendOtp = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/google/link/start', { linkRequestId, method: 'otp' });
      setOtpSent(true);
      if (res.data.devOtpCode) {
        setDevOtp(res.data.devOtpCode);
        setOtp(res.data.devOtpCode);
      }
    } catch (err) {
      setError(err.response?.data?.error || t('google.linkOtpFailed', 'Failed to send verification code.'));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await api.post('/auth/google/link/confirm', {
        linkRequestId,
        method,
        password: method === 'password' ? password : '',
        otp: method === 'otp' ? otp : ''
      });

      sessionStorage.removeItem('smartcare_google_link');

      if (res.data.requires2FA) {
        navigate('/login', {
          replace: true,
          state: { requires2FA: true, email: res.data.email, devOtpCode: res.data.devOtpCode }
        });
        return;
      }

      if (res.data.accessToken && res.data.user) {
        setAuthTokens(res.data.user, res.data.accessToken, res.data.refreshToken);
        setSuccessMsg(t('google.linkSuccess', 'Google account linked! Redirecting...'));
        setTimeout(() => routeByRole(res.data.user.role), 800);
      }
    } catch (err) {
      const resp = err.response?.data;
      if (resp?.status) {
        sessionStorage.removeItem('smartcare_google_link');
        navigate('/account-status?email=' + encodeURIComponent(resp.email || email), { replace: true });
        return;
      }
      setError(resp?.error || t('google.linkConfirmFailed', 'Verification failed. Google account was not linked.'));
    } finally {
      setLoading(false);
    }
  };

  if (!linkRequestId) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-xl text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-xl font-black text-slate-900 dark:text-white">
            {t('google.linkExpiredTitle', 'Link Confirmation Expired')}
          </h2>
          <p className="text-xs text-slate-500">
            {t('google.linkExpiredDesc', 'Please return to the Sign In page and click Continue with Google again.')}
          </p>
          <Link to="/login" className="inline-flex items-center space-x-2 px-5 py-2.5 bg-teal-600 text-white font-bold rounded-xl text-xs">
            <span>{t('auth.signInBtn', 'Sign In')}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-amber-500 text-white flex items-center justify-center mx-auto shadow-lg shadow-amber-500/30">
            <Link2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
            {t('google.linkTitle', 'Link Your Google Account')}
          </h1>
          <p className="text-xs text-slate-500">
            {t('google.linkSubtitle', 'An account with {{email}} already exists. Verify ownership before linking Google sign-in.', { email })}
          </p>
        </div>

        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 flex items-start space-x-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {t('google.linkSecurityNotice', 'For your security, SmartCare never merges accounts automatically. Once confirmed, you can sign in using either method.')}
          </span>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-700 dark:text-emerald-300 flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {hasPassword && (
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold">
            <button
              type="button"
              onClick={() => setMethod('password')}
              className={`py-2 rounded-lg transition ${method === 'password' ? 'bg-white dark:bg-slate-900 text-teal-600 shadow-sm' : 'text-slate-500'}`}
            >
              {t('google.verifyWithPassword', 'With Password')}
            </button>
            <button
              type="button"
              onClick={() => setMethod('otp')}
              className={`py-2 rounded-lg transition ${method === 'otp' ? 'bg-white dark:bg-slate-900 text-teal-600 shadow-sm' : 'text-slate-500'}`}
            >
              {t('google.verifyWithOtp', 'With Email OTP')}
            </button>
          </div>
        )}

        <form onSubmit={handleConfirm} className="space-y-4 text-xs">
          {method === 'password' ? (
            <div>
              <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                {t('google.currentPasswordLabel', 'Existing Account Password')}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {!otpSent ? (
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={loading}
                  className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-800 dark:text-slate-100 font-bold rounded-xl flex items-center justify-center space-x-2"
                >
                  <Mail className="w-4 h-4 text-teal-600" />
                  <span>{t('google.sendLinkOtp', 'Send 6-Digit Verification Code to Email')}</span>
                </button>
              ) : (
                <>
                  {devOtp && (
                    <div className="p-2 bg-indigo-50 border border-indigo-200 rounded-xl text-[11px] text-indigo-800 flex justify-between items-center">
                      <span>Dev OTP: <strong className="font-mono">{devOtp}</strong></span>
                      <button type="button" onClick={() => setOtp(devOtp)} className="px-2 py-0.5 bg-indigo-600 text-white rounded text-[10px] font-bold">
                        Fill
                      </button>
                    </div>
                  )}
                  <OtpInputSixBox value={otp} email={email} onChange={setOtp} onResend={handleSendOtp} disabled={loading} />
                </>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || (method === 'otp' && otp.length !== 6) || (method === 'password' && !password)}
            className="w-full py-3 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl shadow-lg shadow-teal-600/30 transition flex items-center justify-center space-x-2 disabled:opacity-50"
          >
            <span>{loading ? t('common.loading', 'Verifying...') : t('google.confirmLinkBtn', 'Confirm & Link Google Sign-In')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="text-center text-xs">
          <Link to="/login" className="inline-flex items-center space-x-1 text-slate-500 hover:text-teal-600 font-semibold">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t('auth.backToLogin', 'Back to Sign In')}</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
