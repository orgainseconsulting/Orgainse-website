import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from './AuthContext';
import BlogManager from './blog/BlogManager';
import CareersManager from './careers/CareersManager';
import NewsletterManager from './newsletter/NewsletterManager';
import AdminUsersManager from './admin/AdminUsersManager';
import AdminSettingsManager from './admin/AdminSettingsManager';
import LeadDetailsPanel from './admin/LeadDetailsPanel';
import SearchHealthPanel from './admin/SearchHealthPanel';
import { LayoutDashboard, FileText, Mail, Users, Settings, Briefcase, Search } from 'lucide-react';

/**
 * Flatten a lead document so the table & CSV exports show human-readable
 * values regardless of which collection it came from. Different lead types
 * nest the contact info in different sub-objects (`user_info`,
 * `business_inputs`, `consultation_details`) and store payloads as arrays
 * of objects — without this normalization the dashboard surfaces blanks or
 * "[object Object]".
 */
const normalizeLead = (item, collectionKey) => {
  if (!item || typeof item !== 'object') return {};

  const userInfo = item.user_info || {};
  const bizInputs = item.business_inputs || {};
  const calcMetrics = item.calculated_metrics || {};
  const consultDetails = item.consultation_details || {};

  // Choose the best identifier source
  const id = item.id || item.assessment_id || item.calculation_id || item.consultation_id || '';

  // Resolve name / email / company / phone across all known shapes
  const name =
    item.name ||
    item.first_name ||
    userInfo.name ||
    bizInputs.company_name ||
    consultDetails.full_name ||
    '';
  const email = item.email || userInfo.email || bizInputs.email || consultDetails.email || '';
  const company = item.company || userInfo.company || bizInputs.company_name || consultDetails.company || '';
  const phone = item.phone || userInfo.phone || bizInputs.phone || consultDetails.phone || '';

  // Build a "details" string that's actually informative per lead type
  let details = '';
  switch (collectionKey) {
    case 'ai_assessments': {
      const recs = Array.isArray(item.recommendations)
        ? item.recommendations.map((r) => r.title).filter(Boolean).join(', ')
        : '';
      details = [
        item.maturity_score != null ? `Score: ${item.maturity_score}/100 (${item.score_label || ''})` : '',
        recs ? `Top recs: ${recs}` : '',
      ]
        .filter(Boolean)
        .join(' • ');
      break;
    }
    case 'roi_calculators': {
      const symbol = calcMetrics.currency_symbol || '';
      const savings = calcMetrics.potential_savings;
      const roi = calcMetrics.roi_percentage;
      const payback = calcMetrics.payback_period_months;
      details = [
        bizInputs.industry ? `Industry: ${bizInputs.industry}` : '',
        savings != null ? `Savings: ${symbol}${Number(savings).toLocaleString()}` : '',
        roi != null ? `ROI: ${roi}%` : '',
        payback != null ? `Payback: ${payback} mo` : '',
      ]
        .filter(Boolean)
        .join(' • ');
      break;
    }
    case 'consultations': {
      const dt = item.preferred_datetime ? new Date(item.preferred_datetime).toLocaleString() : 'Not set';
      details = [
        consultDetails.consultation_type ? `Type: ${consultDetails.consultation_type}` : '',
        item.timezone ? `TZ: ${item.timezone}` : '',
        `Preferred: ${dt}`,
        consultDetails.requirements ? `Notes: ${consultDetails.requirements}` : '',
      ]
        .filter(Boolean)
        .join(' • ');
      break;
    }
    case 'service_inquiries':
      details = [item.service_type, item.message].filter(Boolean).join(' — ');
      break;
    case 'contacts':
    case 'orqyne_pilots':
      details = [item.service_type, item.subject, item.message].filter(Boolean).join(' — ');
      break;
    case 'newsletters':
    default:
      details = item.message || item.leadType || '';
      break;
  }

  return {
    id,
    name,
    email,
    company,
    phone,
    details,
    leadType: item.leadType || '',
    submitted_at: item.submitted_at || item.subscribed_at || item.timestamp || '',
    status: item.status || 'active',
    raw: item,
  };
};

/** Format any value safely for a CSV cell. Arrays become "; "-joined,
 *  objects render their primitive scalar keys as "k=v" pairs. */
const formatForCSV = (value) => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value
      .map((v) => {
        if (v && typeof v === 'object') {
          // Prefer common title-ish keys, fall back to compact key=value list
          return v.title || v.name || v.label || Object.entries(v).map(([k, x]) => `${k}=${x}`).join(' | ');
        }
        return String(v);
      })
      .join('; ');
  }
  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join(' | ');
  }
  return String(value);
};

const csvEscape = (s) => `"${String(s).replace(/"/g, '""')}"`;

const AdminDashboard = () => {
  const { logout, user } = useAuth();
  const isSuper = !!user?.is_super_admin;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [section, setSection] = useState('leads'); // leads | blog | newsletter | careers | users | settings
  const [activeTab, setActiveTab] = useState('overview');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState(null);
  const [serviceFilter, setServiceFilter] = useState('all');
  const pageSize = 100;

  const fetchData = async () => {
    // Lead dashboard is only relevant in 'leads' section
    if (section !== 'leads') {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError('');
      const result = await api.adminDashboard(page, pageSize);
      setData(result);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        toast.error('Session expired. Please log in again.');
        logout();
        return;
      }
      setError(err.message || 'Failed to fetch data');
      toast.error(err.message || 'Failed to fetch data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, section]);

  const exportToCSV = (rawRows, filename, collectionKey) => {
    if (!rawRows || rawRows.length === 0) {
      toast.info('Nothing to export on this tab.');
      return;
    }

    const normalized = rawRows.map((r) => normalizeLead(r, collectionKey));
    const headers = ['id', 'name', 'email', 'company', 'phone', 'details', 'leadType', 'submitted_at', 'status'];
    const csvRows = normalized.map((n) => headers.map((h) => csvEscape(formatForCSV(n[h]))).join(','));
    const csvContent = [headers.join(','), ...csvRows].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename}_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  const exportAllLeadsToCSV = () => {
    if (!data || !data.data) return;

    const buckets = [
      { rows: data.data.newsletters || [], collectionKey: 'newsletters', category: 'Newsletter Subscription' },
      { rows: data.data.contact_messages || [], collectionKey: 'contacts', category: 'Contact Message' },
      { rows: data.data.ai_assessment_leads || [], collectionKey: 'ai_assessments', category: 'AI Assessment' },
      { rows: data.data.roi_calculator_leads || [], collectionKey: 'roi_calculators', category: 'ROI Calculator' },
      { rows: data.data.service_inquiries || [], collectionKey: 'service_inquiries', category: 'Service Inquiry' },
      { rows: data.data.consultation_leads || [], collectionKey: 'consultations', category: 'Consultation Request' },
      { rows: data.data.orqyne_pilot_leads || [], collectionKey: 'orqyne_pilots', category: 'ORQYNE Pilot Request' },
    ];

    const allLeads = buckets.flatMap(({ rows, collectionKey, category }) =>
      rows.map((row) => ({ ...normalizeLead(row, collectionKey), lead_category: category }))
    );

    if (allLeads.length === 0) {
      toast.info('No leads found to export.');
      return;
    }

    // Sort newest first
    allLeads.sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at));

    const headers = ['lead_category', 'id', 'name', 'email', 'company', 'phone', 'details', 'leadType', 'submitted_at', 'status'];
    const csvRows = allLeads.map((n) => headers.map((h) => csvEscape(formatForCSV(n[h]))).join(','));
    const csvContent = [headers.join(','), ...csvRows].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `all_leads_export_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  // Delete functionality
  const deleteAllLeads = async () => {
    if (!window.confirm('⚠️ WARNING: This will permanently delete ALL leads from ALL collections. This action cannot be undone. Are you absolutely sure?')) {
      return;
    }

    if (!window.confirm('🚨 FINAL CONFIRMATION: You are about to delete ALL lead data. Type confirmation in the next dialog if you want to proceed.')) {
      return;
    }

    const confirmation = window.prompt('Type "DELETE ALL LEADS" to confirm this destructive action:');
    if (confirmation !== 'DELETE ALL LEADS') {
      alert('Operation cancelled. Incorrect confirmation text.');
      return;
    }

    try {
      setLoading(true);
      const result = await api.adminDelete({ deleteType: 'all' });
      if (result.success) {
        toast.success(`Deleted ${result.deletedCount} leads`);
        setTimeout(fetchData, 800);
      } else {
        toast.error(result.message || result.error);
        setLoading(false);
      }
    } catch (error) {
      toast.error(error.message || 'Delete failed');
      setLoading(false);
    }
  };

  const deleteCollectionLeads = async (collection, collectionName) => {
    if (!window.confirm(`This will permanently delete ALL leads from ${collectionName}. Are you sure?`)) return;
    try {
      setLoading(true);
      const result = await api.adminDelete({ deleteType: 'collection', collection });
      if (result.success) {
        toast.success(`Deleted ${result.deletedCount} leads from ${collectionName}`);
        setTimeout(fetchData, 800);
      } else {
        toast.error(result.message || result.error);
        setLoading(false);
      }
    } catch (error) {
      toast.error(error.message || 'Delete failed');
      setLoading(false);
    }
  };

  const deleteSingleLead = async (leadId, collection, leadName) => {
    if (!window.confirm(`This will permanently delete the lead "${leadName || leadId}". Are you sure?`)) return;
    try {
      const result = await api.adminDelete({ deleteType: 'single', collection, leadId });
      if (result.success) {
        toast.success(`Deleted "${leadName || leadId}"`);
        fetchData();
      } else {
        toast.error(result.message || result.error);
      }
    } catch (error) {
      toast.error(error.message || 'Delete failed');
    }
  };

  const tabs = [
    { id: 'overview', name: 'Overview', count: data?.summary?.total_leads || 0 },
    { id: 'newsletters', name: 'Newsletter Subscriptions', count: data?.summary?.breakdown?.newsletters || 0 },
    { id: 'contacts', name: 'Contact Messages', count: data?.summary?.breakdown?.contact_messages || 0 },
    { id: 'ai_assessments', name: 'AI Assessments', count: data?.summary?.breakdown?.ai_assessments || 0 },
    { id: 'roi_calculators', name: 'ROI Calculators', count: data?.summary?.breakdown?.roi_calculators || 0 },
    { id: 'service_inquiries', name: 'Service Inquiries', count: data?.summary?.breakdown?.service_inquiries || 0 },
    { id: 'consultations', name: 'Consultations', count: data?.summary?.breakdown?.consultations || 0 },
    { id: 'orqyne_pilots', name: 'ORQYNE Pilot Requests', count: data?.summary?.breakdown?.orqyne_pilots || 0 }
  ];

  // Reset to page 1 whenever the active tab changes
  const handleTabChange = (tabId) => {
    if (tabId !== activeTab) {
      setPage(1);
      setExpandedId(null);
      setActiveTab(tabId);
    }
  };

  if (loading && section === 'leads') {
    return (
      <div className="min-h-screen bg-slate-100 p-8">
        <div className="max-w-7xl mx-auto">
          <div className="bg-white rounded-lg shadow p-8 text-center">
            <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-blue-600 mx-auto"></div>
            <p className="mt-4 text-slate-600">Loading dashboard data...</p>
          </div>
        </div>
      </div>
    );
  }

  if (error && section === 'leads') {
    return (
      <div className="min-h-screen bg-slate-100 p-8">
        <div className="max-w-7xl mx-auto">
          <div className="bg-white rounded-lg shadow p-8 text-center">
            <div className="text-red-500 mb-4">
              <svg className="w-16 h-16 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-slate-900 mb-2">Error Loading Data</h2>
            <p className="text-slate-600 mb-4">{error}</p>
            <button 
              onClick={fetchData}
              className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 transition-colors"
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderTabContent = () => {
    if (activeTab === 'overview') {
      return (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {tabs.slice(1).map(tab => {
            // Map tab IDs to collection names
            const collectionMap = {
              'newsletters': 'newsletter_subscriptions',
              'contacts': 'contact_messages',
              'ai_assessments': 'ai_assessment_leads',
              'roi_calculators': 'roi_calculator_leads',
              'service_inquiries': 'service_inquiries',
              'consultations': 'consultation_leads',
              'orqyne_pilots': 'orqyne_pilot_leads'
            };
            const collection = collectionMap[tab.id];
            
            return (
              <div key={tab.id} className="bg-white rounded-lg shadow p-6">
                <h3 className="text-lg font-semibold text-slate-900 mb-2">{tab.name}</h3>
                <p className="text-3xl font-bold text-blue-600">{tab.count}</p>
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => handleTabChange(tab.id)}
                    className="text-blue-600 hover:text-blue-800 text-sm font-medium"
                  >
                    View Details →
                  </button>
                  {tab.count > 0 && (
                    <button
                      onClick={() => deleteCollectionLeads(collection, tab.name)}
                      className="text-red-600 hover:text-red-800 text-sm font-medium ml-2"
                    >
                      Delete All
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    const getDataForTab = () => {
      switch (activeTab) {
        case 'newsletters': return data?.data?.newsletters || [];
        case 'contacts': return data?.data?.contact_messages || [];
        case 'ai_assessments': return data?.data?.ai_assessment_leads || [];
        case 'roi_calculators': return data?.data?.roi_calculator_leads || [];
        case 'service_inquiries': return data?.data?.service_inquiries || [];
        case 'consultations': return data?.data?.consultation_leads || [];
        case 'orqyne_pilots': return data?.data?.orqyne_pilot_leads || [];
        default: return [];
      }
    };

    const allTabData = getDataForTab();
    const serviceNames = activeTab === 'service_inquiries'
      ? [...new Set(allTabData.map((r) => r.service_type).filter(Boolean))].sort()
      : [];
    const tabData = activeTab === 'service_inquiries' && serviceFilter !== 'all'
      ? allTabData.filter((r) => r.service_type === serviceFilter)
      : allTabData;
    const currentTab = tabs.find(t => t.id === activeTab);

    return (
      <div className="bg-white rounded-lg shadow">
        <div className="p-6 border-b">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-bold text-slate-900">{currentTab?.name}</h2>
            <div className="flex gap-2">
              {activeTab === 'service_inquiries' && (
                <select
                  value={serviceFilter}
                  onChange={(e) => { setServiceFilter(e.target.value); setExpandedId(null); }}
                  data-testid="admin-service-filter"
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-700 bg-white"
                >
                  <option value="all">All services ({allTabData.length})</option>
                  {serviceNames.map((s) => (
                    <option key={s} value={s}>{s} ({allTabData.filter((r) => r.service_type === s).length})</option>
                  ))}
                </select>
              )}
              <button
                onClick={() => exportToCSV(tabData, activeTab, activeTab)}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors flex items-center"
              >
                <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                Export CSV
              </button>
              {tabData.length > 0 && (
                <button
                  onClick={() => {
                    const collectionMap = {
                      'newsletters': 'newsletter_subscriptions',
                      'contacts': 'contact_messages',
                      'ai_assessments': 'ai_assessment_leads',
                      'roi_calculators': 'roi_calculator_leads',
                      'service_inquiries': 'service_inquiries',
                      'consultations': 'consultation_leads',
                      'orqyne_pilots': 'orqyne_pilot_leads'
                    };
                    const collection = collectionMap[activeTab];
                    deleteCollectionLeads(collection, currentTab?.name);
                  }}
                  className="bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 transition-colors flex items-center"
                >
                  <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                  Delete All
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Name/Email</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Company</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Details</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-slate-200">
              {tabData.map((item, index) => {
                const collectionMap = {
                  'newsletters': 'newsletter_subscriptions',
                  'contacts': 'contact_messages',
                  'ai_assessments': 'ai_assessment_leads',
                  'roi_calculators': 'roi_calculator_leads',
                  'service_inquiries': 'service_inquiries',
                  'consultations': 'consultation_leads',
                  'orqyne_pilots': 'orqyne_pilot_leads'
                };
                const collection = collectionMap[activeTab];
                const n = normalizeLead(item, activeTab);
                const rowKey = n.id || index;
                const isExpanded = expandedId === rowKey;

                return (
                  <React.Fragment key={rowKey}>
                    <tr className="hover:bg-slate-50" data-testid={`admin-row-${activeTab}-${rowKey}`}>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div>
                          <div className="text-sm font-medium text-slate-900">
                            {n.name || <span className="italic text-slate-400">(no name)</span>}
                          </div>
                          <div className="text-sm text-slate-500">
                            {n.email || <span className="italic text-slate-400">(no email)</span>}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-900">
                        {n.company || <span className="italic text-slate-400">—</span>}
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-900 max-w-md">
                        {activeTab === 'service_inquiries' && item.service_type && (
                          <div className="mb-1">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
                              {item.service_type}
                            </span>
                          </div>
                        )}
                        <div className="whitespace-pre-wrap break-words" title={n.details}>
                          {n.details || <span className="italic text-slate-400">No details</span>}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-900">
                        {n.submitted_at ? new Date(n.submitted_at).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2 py-1 text-xs font-semibold rounded-full ${
                          n.status === 'active' || n.status === 'new'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-slate-100 text-slate-800'
                        }`}>
                          {n.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                        <div className="flex items-center gap-2">
                          <button
                            data-testid={`admin-row-expand-${rowKey}`}
                            onClick={() => setExpandedId(isExpanded ? null : rowKey)}
                            className="text-blue-600 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 px-3 py-1 rounded-md transition-colors text-xs font-medium"
                            title={isExpanded ? 'Hide details' : 'View full details'}
                          >
                            {isExpanded ? 'Hide' : 'Details'}
                          </button>
                          <button
                            onClick={() => deleteSingleLead(n.id, collection, n.name || n.email)}
                            className="text-red-600 hover:text-red-900 bg-red-50 hover:bg-red-100 px-3 py-1 rounded-md transition-colors"
                            title="Delete lead"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr data-testid={`admin-row-raw-${rowKey}`} className="bg-slate-50">
                        <td colSpan={6} className="px-6 py-4">
                          <LeadDetailsPanel lead={item} tabKey={activeTab} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          {tabData.length === 0 && (
            <div className="text-center py-8 text-slate-500">
              No {currentTab?.name.toLowerCase()} yet.
            </div>
          )}
        </div>

        {/* Pagination footer */}
        {(() => {
          const totalForTab = currentTab?.count || 0;
          const totalPages = Math.max(1, Math.ceil(totalForTab / pageSize));
          if (totalPages <= 1) return null;
          return (
            <div
              data-testid="admin-pagination"
              className="flex items-center justify-between px-6 py-3 border-t border-slate-200 bg-slate-50"
            >
              <div className="text-sm text-slate-600">
                Showing page <span className="font-semibold">{page}</span> of{" "}
                <span className="font-semibold">{totalPages}</span>
                <span className="ml-2 text-slate-400">
                  ({tabData.length} of {totalForTab} records on this page)
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  data-testid="admin-pagination-prev"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1.5 text-sm rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  ← Previous
                </button>
                <button
                  data-testid="admin-pagination-next"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="px-3 py-1.5 text-sm rounded-md bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next →
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-100 p-8">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-6">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-3xl font-bold text-slate-900 mb-1" data-testid="admin-section-title">
                {section === 'leads' && 'Lead Management Dashboard'}
                {section === 'blog' && 'Blog Post Management'}
                {section === 'newsletter' && 'Newsletter Center'}
                {section === 'careers' && 'Careers'}
                {section === 'search' && 'Search Health'}
                {section === 'users' && 'Admin Users'}
                {section === 'settings' && 'Settings'}
              </h1>
              <p className="text-slate-600">
                {section === 'leads' && 'Manage your captured leads by category'}
                {section === 'blog' && 'Write, publish and manage blog articles'}
                {section === 'newsletter' && 'Compose issues, manage subscribers, send branded emails'}
                {section === 'careers' && 'Post, edit and publish open roles on the public careers page'}
                {section === 'search' && 'See which pages are ready for search engines and AI answers, and what to fix'}
                {section === 'users' && 'Invite teammates, reset passwords, manage access'}
                {section === 'settings' && 'API keys, sender identity, and Book-a-Call hosts'}
              </p>
            </div>
            {section === 'leads' && (
              <div className="flex gap-3">
                <button
                  onClick={exportAllLeadsToCSV}
                  data-testid="admin-export-all-csv"
                  className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-lg transition-colors flex items-center shadow-lg hover:shadow-xl transform hover:scale-[1.02]"
                >
                  <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 10v6m0 0l-3-3m3 3l3-3M7 7h10a2 2 0 012 2v10a2 2 0 01-2 2H7a2 2 0 01-2-2V9a2 2 0 012-2z" />
                  </svg>
                  Export All Leads
                </button>
                <button
                  onClick={deleteAllLeads}
                  data-testid="admin-delete-all-leads"
                  className="bg-red-600 hover:bg-red-700 text-white px-6 py-3 rounded-lg transition-colors flex items-center shadow-lg hover:shadow-xl transform hover:scale-[1.02]"
                >
                  <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                  Delete All Leads
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Top-level section pills */}
        <div className="mb-8">
          <div className="inline-flex p-1 bg-white border border-slate-200 rounded-xl shadow-sm" role="tablist">
            {[
              { id: 'leads', label: 'Lead Management', icon: LayoutDashboard, testid: 'admin-section-leads', show: true },
              { id: 'blog', label: 'Blog Posts', icon: FileText, testid: 'admin-section-blog', show: true },
              { id: 'newsletter', label: 'Newsletter', icon: Mail, testid: 'admin-section-newsletter', show: true },
              { id: 'careers', label: 'Careers', icon: Briefcase, testid: 'admin-section-careers', show: true },
              { id: 'search', label: 'Search Health', icon: Search, testid: 'admin-section-search', show: true },
              { id: 'users', label: 'Users', icon: Users, testid: 'admin-section-users', show: isSuper },
              { id: 'settings', label: 'Settings', icon: Settings, testid: 'admin-section-settings', show: isSuper },
            ].filter((s) => s.show).map(({ id, label, icon: Icon, testid }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSection(id)}
                  role="tab"
                  data-testid={testid}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg transition-all
                    ${active ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'}`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Summary Cards (Lead section only) */}
        {section === 'leads' && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center">
              <div className="p-2 bg-blue-100 rounded-lg">
                <svg className="w-6 h-6 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 12a4 4 0 10-8 0 4 4 0 008 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.207" />
                </svg>
              </div>
              <div className="ml-4">
                <p className="text-sm text-slate-600">Total Leads</p>
                <p className="text-2xl font-bold text-slate-900">{data?.summary?.total_leads || 0}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center">
              <div className="p-2 bg-blue-100 rounded-lg">
                <svg className="w-6 h-6 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8l7.89 4.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>
              <div className="ml-4">
                <p className="text-sm text-slate-600">Newsletter Subscribers</p>
                <p className="text-2xl font-bold text-slate-900">{data?.summary?.breakdown?.newsletters || 0}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center">
              <div className="p-2 bg-violet-100 rounded-lg">
                <svg className="w-6 h-6 text-violet-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v4a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
              </div>
              <div className="ml-4">
                <p className="text-sm text-slate-600">AI Assessments</p>
                <p className="text-2xl font-bold text-slate-900">{data?.summary?.breakdown?.ai_assessments || 0}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center">
              <div className="p-2 bg-blue-100 rounded-lg">
                <svg className="w-6 h-6 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1" />
                </svg>
              </div>
              <div className="ml-4">
                <p className="text-sm text-slate-600">Service Inquiries</p>
                <p className="text-2xl font-bold text-slate-900">{data?.summary?.breakdown?.service_inquiries || 0}</p>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* Tabs (Lead section only) */}
        {section === 'leads' && (
        <div className="bg-white rounded-lg shadow mb-8">
          <div className="border-b">
            <nav className="-mb-px flex space-x-8 px-6" aria-label="Tabs">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  data-testid={`admin-tab-${tab.id}`}
                  onClick={() => handleTabChange(tab.id)}
                  className={`py-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === tab.id
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
                  }`}
                >
                  {tab.name}
                  {tab.count !== undefined && (
                    <span className="ml-2 px-2 py-1 text-xs rounded-full bg-slate-100 text-slate-900">
                      {tab.count}
                    </span>
                  )}
                </button>
              ))}
            </nav>
          </div>
          <div className="p-6">
            {renderTabContent()}
          </div>
        </div>
        )}

        {/* Blog section */}
        {section === 'blog' && (
          <div className="bg-white rounded-lg shadow mb-8 p-6">
            <BlogManager />
          </div>
        )}

        {/* Newsletter section */}
        {section === 'newsletter' && (
          <div className="bg-white rounded-lg shadow mb-8 p-6">
            <NewsletterManager />
          </div>
        )}

        {/* Careers section */}
        {section === 'careers' && (
          <div className="bg-white rounded-lg shadow mb-8 p-6">
            <CareersManager />
          </div>
        )}

        {section === 'search' && (
          <div className="bg-white rounded-lg shadow mb-8 p-6">
            <SearchHealthPanel />
          </div>
        )}

        {/* Admin Users section (super-admin only) */}
        {section === 'users' && isSuper && (
          <div className="bg-white rounded-lg shadow mb-8 p-6">
            <AdminUsersManager />
          </div>
        )}

        {/* Settings section (super-admin only) */}
        {section === 'settings' && isSuper && (
          <div className="bg-white rounded-lg shadow mb-8 p-6">
            <AdminSettingsManager />
          </div>
        )}

        {/* Refresh Button (Lead section only) */}
        {section === 'leads' && (
        <div className="text-center">
          <button
            onClick={fetchData}
            className="bg-slate-600 text-white px-6 py-2 rounded-lg hover:bg-slate-700 transition-colors flex items-center mx-auto"
          >
            <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refresh Data
          </button>
        </div>
        )}
      </div>
    </div>
  );
};

export default AdminDashboard;