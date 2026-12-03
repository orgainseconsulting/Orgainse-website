import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw, ExternalLink } from 'lucide-react';
import { api } from '../../lib/api';

const Row = ({ item, base, testid }) => {
  const gaps = item.checks.filter((c) => !c.ok);
  return (
    <tr className="align-top" data-testid={testid}>
      <td className="px-4 py-3">
        <p className="text-sm font-semibold text-slate-900">{item.name}</p>
        <a href={`${base}${item.path}`} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1">
          {item.path} <ExternalLink className="h-3 w-3" />
        </a>
        {item.kind && <p className="text-[11px] text-slate-500 mt-0.5">{item.kind}</p>}
      </td>
      <td className="px-4 py-3">
        <span data-testid={`${testid}-score`} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${gaps.length ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
          {gaps.length ? <AlertTriangle className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
          {item.checks.length - gaps.length}/{item.checks.length}
        </span>
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap gap-1.5">
          {item.checks.map((c) => (
            <span key={c.key} title={c.note} className={`rounded-md px-2 py-0.5 text-[11px] ${c.ok ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
              {c.ok ? '✓' : '!'} {c.label}{!c.ok && c.note ? `: ${c.note}` : ''}
            </span>
          ))}
        </div>
      </td>
    </tr>
  );
};

const Table = ({ title, rows, base, prefix }) => (
  <div className="mt-6">
    <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 mb-2">{title}</h3>
    {rows.length === 0 ? (
      <p className="text-sm text-slate-500" data-testid={`${prefix}-empty`}>Nothing published yet.</p>
    ) : (
      <div className="overflow-x-auto border border-slate-200 rounded-lg">
        <table className="w-full">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500">
            <tr><th className="px-4 py-2">Page</th><th className="px-4 py-2">Score</th><th className="px-4 py-2">Checks</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((r, i) => <Row key={r.path} item={r} base={base} testid={`${prefix}-row-${i}`} />)}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

const SearchHealthPanel = () => {
  const [target, setTarget] = useState('current');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const runId = useRef(0);

  const run = useCallback(async () => {
    const id = ++runId.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.seoHealth(target);
      if (id === runId.current) setReport(result);
    } catch (e) {
      if (id === runId.current) setError(e.message || 'Could not run the check');
    } finally {
      if (id === runId.current) setLoading(false);
    }
  }, [target]);

  useEffect(() => { run(); }, [run]);

  const all = report ? [...report.pages, ...report.items] : [];
  const withGaps = all.filter((r) => r.checks.some((c) => !c.ok)).length;

  return (
    <div data-testid="search-health-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-slate-200 p-1" role="tablist">
          {[['current', 'This site'], ['live', 'Published site (orgainse.com)']].map(([id, label]) => (
            <button key={id} onClick={() => setTarget(id)} data-testid={`search-health-target-${id}`}
              className={`px-4 py-1.5 rounded-full text-sm font-semibold ${target === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}>
              {label}
            </button>
          ))}
        </div>
        <button onClick={run} disabled={loading} data-testid="search-health-refresh"
          className="inline-flex items-center gap-2 bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-slate-800 disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> {loading ? 'Checking…' : 'Run check'}
        </button>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Checks what search engines and AI tools receive: title, description, canonical link, main heading, in-short summary, structured data, FAQs and share image. Preview sites may serve the app shell, so check the published site after each publish.
      </p>
      {error && <p className="mt-4 text-sm text-red-600" data-testid="search-health-error">{error}</p>}
      {report && (
        <>
          <p className="mt-4 text-sm text-slate-700" data-testid="search-health-summary">
            {all.length - withGaps} of {all.length} pages pass every check{withGaps ? `; ${withGaps} need attention` : ''}. Checked {new Date(report.checked_at).toLocaleString()}.
          </p>
          <Table title="Site pages" rows={report.pages} base={report.base} prefix="search-health-page" />
          <Table title="Blog posts, newsletter issues and job openings" rows={report.items} base={report.base} prefix="search-health-item" />
        </>
      )}
    </div>
  );
};

export default SearchHealthPanel;
