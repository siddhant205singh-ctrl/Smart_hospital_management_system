import React, { useState } from 'react';
import StaffCredentialingDesk from '../../components/admin/StaffCredentialingDesk';
import { ShieldCheck, Building2, Stethoscope, Droplet } from 'lucide-react';

export default function SuperAdminApprovalsPage() {
  const [section, setSection] = useState('all'); // 'all' | 'doctor' | 'hospital_admin' | 'blood_bank_officer'

  return (
    <div className="min-h-[85vh] py-8 px-4 sm:px-6 lg:px-8 max-w-6xl mx-auto space-y-6">
      {/* Super Admin Top Header */}
      <div className="p-6 rounded-3xl bg-gradient-to-r from-purple-900 to-indigo-900 text-white shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-purple-800/80 text-purple-200 text-xs font-bold border border-purple-700">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Platform Super Admin Oversight Desk</span>
          </div>
          <h1 className="text-2xl font-black tracking-tight">Super Admin Credential Verification Desk</h1>
          <p className="text-xs text-purple-200">
            Review Hospital Administrator facility licenses, Blood Bank Officers, and Independent Doctors who are not affiliated with a hospital.
          </p>
        </div>

        <div className="flex items-center space-x-3 text-xs">
          <div className="px-4 py-2.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 text-center">
            <span className="block text-[10px] text-purple-200 uppercase font-semibold">Verification Scope</span>
            <span className="font-bold text-white">Hospitals, Blood Officers &amp; Unaffiliated Doctors</span>
          </div>
        </div>
      </div>

      {/* Section Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
        <button
          type="button"
          onClick={() => setSection('all')}
          className={`px-4 py-2 rounded-2xl border transition flex items-center space-x-1.5 ${
            section === 'all'
              ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-purple-400'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>All Super Admin Approvals</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('doctor')}
          className={`px-4 py-2 rounded-2xl border transition flex items-center space-x-1.5 ${
            section === 'doctor'
              ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-purple-400'
          }`}
        >
          <Stethoscope className="w-4 h-4" />
          <span>Unaffiliated Doctors (Not Affiliated with a Hospital)</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('hospital_admin')}
          className={`px-4 py-2 rounded-2xl border transition flex items-center space-x-1.5 ${
            section === 'hospital_admin'
              ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-purple-400'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Hospital Administrators</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('blood_bank_officer')}
          className={`px-4 py-2 rounded-2xl border transition flex items-center space-x-1.5 ${
            section === 'blood_bank_officer'
              ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-rose-400'
          }`}
        >
          <Droplet className="w-4 h-4" />
          <span>Blood Bank Officers</span>
        </button>
      </div>

      {/* Embedded Desk */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm">
        <StaffCredentialingDesk roleFilter={section === 'all' ? null : section} />
      </div>
    </div>
  );
}
