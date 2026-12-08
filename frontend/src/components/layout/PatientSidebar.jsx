import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import {
  LayoutDashboard,
  Stethoscope,
  Clock,
  FileText,
  ShieldCheck,
  Droplet,
  User,
  LogOut,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

export default function PatientSidebar() {
  const { user, logout } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);

  if (!user || user.role !== 'patient') return null;

  const menuItems = [
    { to: '/dashboard', label: t('nav.dashboard') || 'Dashboard', icon: LayoutDashboard },
    { to: '/doctors', label: t('nav.doctors') || 'Find Doctors', icon: Stethoscope },
    { to: '/my-queue', label: t('nav.myQueue') || 'Live Queue', icon: Clock },
    { to: '/health-timeline', label: t('nav.timeline') || 'Health Timeline', icon: FileText },
    { to: '/consent', label: t('nav.consent') || 'Consent Manager', icon: ShieldCheck },
    { to: '/lifeshare', label: t('nav.lifeShare') || 'LifeShare Donor', icon: Droplet, rose: true },
    { to: '/my-profile', label: t('nav.myProfile') || 'My Profile', icon: User },
  ];

  return (
    <aside
      aria-label="Patient navigation"
      className={`shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 transition-all duration-200 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] flex flex-col ${
        collapsed ? 'lg:w-20' : 'lg:w-64'
      }`}
    >
      {/* Top Sidebar Title & Collapse Button (Desktop) */}
      <div className="hidden lg:flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
        {!collapsed && (
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-teal-600 block">
              Patient Portal
            </span>
            <p className="text-xs font-black text-slate-900 dark:text-white truncate max-w-[150px]">
              {user.name}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="p-1.5 rounded-lg text-slate-500 hover:text-teal-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition mx-auto lg:mx-0"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      {/* Menu Items */}
      <nav className="flex-1 p-2.5 sm:p-3 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto">
        {menuItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center ${
                  collapsed ? 'lg:justify-center' : 'space-x-2.5'
                } px-3 py-2.5 rounded-2xl text-xs font-bold whitespace-nowrap transition shrink-0 ${
                  isActive
                    ? item.rose
                      ? 'bg-rose-600 text-white shadow-md shadow-rose-600/20'
                      : 'bg-teal-600 text-white shadow-md shadow-teal-600/20'
                    : item.rose
                    ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Sign Out (Desktop) */}
      <div className="hidden lg:block p-3 border-t border-slate-100 dark:border-slate-800">
        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/');
          }}
          title={collapsed ? t('nav.logout') || 'Sign Out' : undefined}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center' : 'space-x-2.5'
          } px-3 py-2.5 rounded-2xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition`}
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!collapsed && <span>{t('nav.logout') || 'Sign Out'}</span>}
        </button>
      </div>
    </aside>
  );
}
