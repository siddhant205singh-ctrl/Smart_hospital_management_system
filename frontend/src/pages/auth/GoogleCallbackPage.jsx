import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { Loader2, AlertCircle, ArrowLeft } from 'lucide-react';

export default function GoogleCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { googleLogin } = useAuth();
  const [error, setError] = useState('');

  useEffect(() => {
    const runCallback = async () => {
      const oauthError = searchParams.get('error');
      if (oauthError) {
        setError(t('google.redirectCancelled', 'Google sign-in was cancelled or denied. Please try again.'));
        return;
      }

      const code = searchParams.get('code');
      const state = searchParams.get('state');
      if (!code) {
        setError(t('google.missingAuthCode', 'Missing Google authorization code. Please try signing in again.'));
        return;
      }

      let storedMeta = {};
      try {
        storedMeta = JSON.parse(sessionStorage.getItem('smartcare_google_oauth_state') || '{}');
      } catch {
        storedMeta = {};
      }
      sessionStorage.removeItem('smartcare_google_oauth_state');

      try {
        const res = await googleLogin({
          code,
          state,
          nonce: storedMeta.nonce,
          intent: storedMeta.intent || 'login',
          role: storedMeta.role || 'patient',
          redirectUri: storedMeta.redirectUri || `${window.location.origin}/auth/google/callback`
        });

        if (res.action === 'prefill_ready') {
          const slugRole = res.profile.role === 'hospital_admin'
            ? 'hospital-admin'
            : res.profile.role === 'blood_bank_officer'
            ? 'blood-bank-officer'
            : res.profile.role;
          navigate(`/register/${slugRole}`, {
            replace: true,
            state: { googlePrefill: res }
          });
          return;
        }

        if (res.action === 'complete_profile') {
          navigate('/complete-profile', {
            replace: true,
            state: { onboardingToken: res.onboardingToken, user: res.user }
          });
          return;
        }

        if (res.action === 'link_required') {
          navigate('/link-google', {
            replace: true,
            state: { linkRequestId: res.linkRequestId, email: res.email, hasPassword: res.hasPassword }
          });
          return;
        }

        if (res.requires2FA) {
          navigate('/login', {
            replace: true,
            state: { requires2FA: true, email: res.email, devOtpCode: res.devOtpCode }
          });
          return;
        }

        if (res.user) {
          const r = res.user.role;
          if (r === 'doctor') navigate('/doctor-console', { replace: true });
          else if (r === 'blood_bank_officer') navigate('/blood-bank-officer', { replace: true });
          else if (r === 'super_admin') navigate('/super-admin/approvals', { replace: true });
          else if (['admin', 'hospital_admin', 'receptionist', 'hospital'].includes(r)) {
            navigate('/hospital-dashboard', { replace: true });
          } else {
            navigate('/dashboard', { replace: true });
          }
        }
      } catch (err) {
        const resp = err.response?.data;
        if (resp?.status) {
          navigate(`/account-status?email=${encodeURIComponent(resp.email || '')}`, { replace: true });
          return;
        }
        setError(resp?.error || t('google.verifyFailed', 'Google verification failed. Please try signing in again.'));
      }
    };

    runCallback();
  }, [searchParams, googleLogin, navigate, t]);

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-3xl p-8 border border-slate-200 dark:border-slate-800 shadow-xl text-center space-y-4">
        {!error ? (
          <>
            <Loader2 className="w-10 h-10 text-teal-600 animate-spin mx-auto" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {t('google.completingSignIn', 'Verifying your Google sign-in...')}
            </h2>
            <p className="text-xs text-slate-500">
              {t('google.pleaseWait', 'Please wait while SmartCare verifies your credentials securely.')}
            </p>
          </>
        ) : (
          <>
            <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {t('google.signInErrorTitle', 'Google Sign-In Issue')}
            </h2>
            <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
            <Link
              to="/login"
              className="inline-flex items-center space-x-1.5 px-5 py-2.5 bg-teal-600 text-white font-bold rounded-xl text-xs"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t('auth.backToLogin', 'Back to Sign In')}</span>
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
