import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchUser = async () => {
      const token = localStorage.getItem('smartcare_token');
      if (!token) {
        setLoading(false);
        return;
      }
      try {
        const res = await api.get('/auth/me');
        setUser(res.data.user);
      } catch (err) {
        console.error('[AuthContext] Load user error:', err.message);
        localStorage.removeItem('smartcare_token');
        localStorage.removeItem('smartcare_refresh_token');
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    fetchUser();
  }, []);

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    if (res.data.requires2FA) {
      return res.data; // Return requires2FA payload so caller can trigger 2FA modal
    }
    if (res.data.accessToken) {
      localStorage.setItem('smartcare_token', res.data.accessToken);
    }
    if (res.data.refreshToken) {
      localStorage.setItem('smartcare_refresh_token', res.data.refreshToken);
    }
    setUser(res.data.user);
    return res.data;
  };

  const complete2faLogin = async (email, otp) => {
    const res = await api.post('/auth/login/verify-2fa', { email, otp });
    if (res.data.accessToken) {
      localStorage.setItem('smartcare_token', res.data.accessToken);
    }
    if (res.data.refreshToken) {
      localStorage.setItem('smartcare_refresh_token', res.data.refreshToken);
    }
    setUser(res.data.user);
    return res.data;
  };

  const googleLogin = async (payload) => {
    const res = await api.post('/auth/google', payload);
    if (res.data.action === 'logged_in' && res.data.accessToken) {
      localStorage.setItem('smartcare_token', res.data.accessToken);
      if (res.data.refreshToken) {
        localStorage.setItem('smartcare_refresh_token', res.data.refreshToken);
      }
      setUser(res.data.user);
    } else if (res.data.action === 'complete_profile' && res.data.onboardingToken) {
      sessionStorage.setItem(
        'smartcare_google_onboarding',
        JSON.stringify({
          onboardingToken: res.data.onboardingToken,
          user: res.data.user
        })
      );
    } else if (res.data.action === 'link_required' && res.data.linkRequestId) {
      sessionStorage.setItem(
        'smartcare_google_link',
        JSON.stringify({
          linkRequestId: res.data.linkRequestId,
          email: res.data.email,
          hasPassword: res.data.hasPassword
        })
      );
    }
    return res.data;
  };

  const completeGoogleProfile = async (payload) => {
    const res = await api.post('/auth/google/complete-profile', payload);
    if (res.data.accessToken) {
      localStorage.setItem('smartcare_token', res.data.accessToken);
    }
    if (res.data.refreshToken) {
      localStorage.setItem('smartcare_refresh_token', res.data.refreshToken);
    }
    sessionStorage.removeItem('smartcare_google_onboarding');
    setUser(res.data.user);
    return res.data;
  };

  const refreshMe = async () => {
    const res = await api.get('/auth/me');
    setUser(res.data.user);
    return res.data.user;
  };

  const logout = async () => {
    try {
      const refreshToken = localStorage.getItem('smartcare_refresh_token');
      await api.post('/auth/logout', refreshToken ? { refreshToken } : {});
    } catch (e) {
      console.warn('[Logout] Error revoking token:', e.message);
    } finally {
      localStorage.removeItem('smartcare_token');
      localStorage.removeItem('smartcare_refresh_token');
      sessionStorage.removeItem('smartcare_google_onboarding');
      sessionStorage.removeItem('smartcare_google_link');
      setUser(null);
    }
  };

  const updateProfile = async (updates) => {
    const res = await api.put('/auth/profile', updates);
    setUser(prev => ({ ...prev, ...res.data.user }));
    return res.data;
  };

  const setAuthTokens = (userData, accessToken, refreshToken) => {
    if (accessToken) localStorage.setItem('smartcare_token', accessToken);
    if (refreshToken) localStorage.setItem('smartcare_refresh_token', refreshToken);
    setUser(userData);
  };

  // Quick switch for presentation demo (one-click role test)
  const quickSwitchDemoRole = async (email) => {
    return await login(email, 'Password123!');
  };

  return (
    <AuthContext.Provider value={{
      user,
      loading,
      login,
      complete2faLogin,
      googleLogin,
      completeGoogleProfile,
      refreshMe,
      logout,
      updateProfile,
      setAuthTokens,
      quickSwitchDemoRole,
      isAuthenticated: !!user,
      isPatient: user?.role === 'patient',
      isDoctor: user?.role === 'doctor',
      isAdmin: user?.role === 'admin' || user?.role === 'hospital_admin',
      isHospitalAdmin: user?.role === 'hospital_admin' || user?.role === 'admin',
      isSuperAdmin: user?.role === 'super_admin',
      isReceptionist: user?.role === 'receptionist',
      isBloodOfficer: user?.role === 'blood_bank_officer'
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
