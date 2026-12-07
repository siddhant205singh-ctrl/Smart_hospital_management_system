import React, { useState } from 'react';
import { GoogleLogin } from '@react-oauth/google';
import { useTranslation } from 'react-i18next';
import api from '../../services/api';
import { AlertCircle, ExternalLink, Loader2 } from 'lucide-react';

export default function GoogleSignInButton({
  onCredential,
  onError,
  intent = 'login',
  role = 'patient',
  text = 'continue_with',
  useOneTap = false,
  showDivider = true,
  dividerPosition = 'bottom',
  disabled = false,
  labelOverride = ''
}) {
  const { t } = useTranslation();
  const [redirecting, setRedirecting] = useState(false);
  const [popupNotice, setPopupNotice] = useState('');

  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  const isConfigured = Boolean(clientId && clientId !== 'unconfigured-google-client-id');

  const handleRedirectFallback = async () => {
    if (!isConfigured || redirecting || disabled) return;
    setRedirecting(true);
    setPopupNotice('');

    try {
      const res = await api.get(`/auth/google/state?intent=${encodeURIComponent(intent)}&role=${encodeURIComponent(role)}`);
      const { nonce, state } = res.data;
      const redirectUri = `${window.location.origin}/auth/google/callback`;

      sessionStorage.setItem(
        'smartcare_google_oauth_state',
        JSON.stringify({ nonce, state, intent, role, redirectUri })
      );

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        prompt: 'select_account'
      });

      window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
    } catch (err) {
      setRedirecting(false);
      const msg = err.response?.data?.error || t('auth.googleUnavailable', 'Google sign-in service is temporarily unavailable.');
      setPopupNotice(msg);
      onError?.(msg);
    }
  };

  const divider = showDivider ? (
    <div className="relative flex py-2 items-center">
      <div className="flex-grow border-t border-slate-200 dark:border-slate-700" />
      <span className="flex-shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {t('auth.orDivider', 'or')}
      </span>
      <div className="flex-grow border-t border-slate-200 dark:border-slate-700" />
    </div>
  ) : null;

  return (
    <div className="space-y-2.5">
      {dividerPosition === 'top' && divider}

      {!isConfigured ? (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
          <span>{t('auth.googleNotConfigured', 'Google Sign-In is unavailable in this environment (missing VITE_GOOGLE_CLIENT_ID).')}</span>
        </div>
      ) : (
        <div className="space-y-2">
          {labelOverride && (
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 text-center">
              {labelOverride}
            </p>
          )}

          <div className={`flex justify-center ${disabled || redirecting ? 'opacity-60 pointer-events-none' : ''}`}>
            <GoogleLogin
              onSuccess={(credentialResponse) => {
                setPopupNotice('');
                if (credentialResponse?.credential) {
                  onCredential?.(credentialResponse.credential);
                } else {
                  const msg = t('auth.googleVerifyFailed', 'Google verification did not return a credential. Please try again.');
                  setPopupNotice(msg);
                  onError?.(msg);
                }
              }}
              onError={() => {
                const msg = t('auth.googlePopupBlocked', 'Google sign-in popup was closed or blocked. You can retry or use redirect sign-in below.');
                setPopupNotice(msg);
                onError?.(msg);
              }}
              useOneTap={useOneTap}
              text={text}
              shape="pill"
              theme="outline"
              size="large"
              width="360"
            />
          </div>

          {popupNotice && (
            <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 text-center">
              {popupNotice}
            </div>
          )}

          <div className="text-center">
            <button
              type="button"
              onClick={handleRedirectFallback}
              disabled={redirecting || disabled}
              className="inline-flex items-center space-x-1 text-[11px] text-slate-500 hover:text-teal-600 dark:hover:text-teal-400 font-medium transition disabled:opacity-50"
            >
              {redirecting ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{t('auth.googleRedirecting', 'Redirecting to Google...')}</span>
                </>
              ) : (
                <>
                  <span>{t('auth.googlePopupFallback', 'Popup blocked? Continue via Google redirect')}</span>
                  <ExternalLink className="w-3 h-3" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {dividerPosition === 'bottom' && divider}
    </div>
  );
}
