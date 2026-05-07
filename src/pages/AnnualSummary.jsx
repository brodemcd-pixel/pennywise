import { useState, useEffect, useMemo } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import { getSettings, getExpensesByYear, getPaychecksByYear, getSavingsBuckets } from '../utils/firestore.js';
import { computeAnnualSummary } from '../utils/budgetMath.js';
import { MONTH_NAMES, APP_YEAR } from '../utils/constants.js';
import { fmtAmount } from '../utils/format.js';
import styles from './AnnualSummary.module.css';

// Colors for the stacked bar — one per category
const CATEGORY_COLORS_PALETTE = [
  '#4285f4', '#ea4335', '#34a853', '#fbbc04', '#9c27b0',
  '#00bcd4', '#ff9800', '#795548', '#5f8f3d', '#607d8b',
  '#e91e63', '#3f51b5', '#009688', '#ff5722', '#8bc34a',
];

function getCategoryColor(index) {
  return CATEGORY_COLORS_PALETTE[index % CATEGORY_COLORS_PALETTE.length];
}

export default function AnnualSummary({ monthKey }) {
  const { dataUid } = useHousehold();

  const [loading,   setLoading]   = useState(true);
  const [summary,   setSummary]   = useState(null);
  const [buckets,   setBuckets]   = useState([]);
  const [chartMode, setChartMode] = useState('spending'); // 'spending' | 'income'
  const [categoryMode, setCategoryMode] = useState('ytd'); // 'ytd' | 'mtd'

  useEffect(() => {
    if (!dataUid) return;
    let cancelled = false;
    setLoading(true);

    Promise.all([
      getSettings(dataUid),
      getExpensesByYear(dataUid, APP_YEAR),
      getPaychecksByYear(dataUid, APP_YEAR),
      getSavingsBuckets(dataUid),
    ]).then(([settings, allExpenses, allPaychecks, rawBuckets]) => {
      if (cancelled) return;
      const s = computeAnnualSummary(
        APP_YEAR,
        allExpenses,
        allPaychecks,
        settings?.categoryBudgets || {},
      );

      setSummary(s);
      setBuckets([...rawBuckets].sort((a, b) => a.priority - b.priority));
      setLoading(false);
    }).catch((err) => {
      console.error('AnnualSummary load error:', err);
      if (!cancelled) setLoading(false);
    });

    return () => { cancelled = true; };
  }, [dataUid]);

  // Build Recharts data
  const chartData = useMemo(() => {
    if (!summary) return [];
    return summary.byMonth.map((m, i) => {
      const row = { month: MONTH_NAMES[i].slice(0, 3) };
      if (chartMode === 'spending') {
        Object.keys(summary.ytdTotals || {}).forEach(cat => {
          row[cat] = m.categoriesSpent[cat] || 0;
        });
      } else {
        row['Income'] = m.income;
        row['Spending'] = m.spent;
      }
      return row;
    });
  }, [summary, chartMode]);

  const selectedMonthSummary = useMemo(() => {
    if (!summary) return null;
    return summary.byMonth.find((month) => month.monthKey === monthKey) || null;
  }, [summary, monthKey]);

  const categoryTotals = useMemo(() => {
    if (!summary) return {};
    if (categoryMode === 'mtd' && selectedMonthSummary) {
      return selectedMonthSummary.categoriesSpent || {};
    }
    return summary.ytdTotals || {};
  }, [summary, categoryMode, selectedMonthSummary]);

  if (loading) return <div className={styles.loading}>Loading…</div>;
  if (!summary) return <div className={styles.loading}>No data.</div>;

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{APP_YEAR} Annual Summary</h1>

      {/* ── YTD Summary Cards ──────────────────────────────── */}
      <div className={styles.summaryGrid}>
        <SummaryCard label="YTD Income"   value={fmtAmount(summary.ytdIncome)}  />
        <SummaryCard label="YTD Spending" value={fmtAmount(summary.ytdSpent)}   />
        <SummaryCard
          label="YTD Saved"
          value={fmtAmount(summary.ytdSavings)}
          accent={summary.ytdSavings >= 0 ? 'green' : 'red'}
        />
        <SummaryCard
          label="Savings Rate"
          value={summary.ytdIncome > 0
            ? `${Math.round((summary.ytdSavings / summary.ytdIncome) * 100)}%`
            : '—'}
          accent={summary.ytdSavings >= 0 ? 'green' : 'red'}
        />
      </div>

      {/* ── Chart ──────────────────────────────────────────── */}
      <section className={styles.section}>
        <div className={styles.chartHeader}>
          <h2 className={styles.sectionTitle}>Monthly Breakdown</h2>
          <div className={styles.chartToggle}>
            <button
              className={`${styles.toggleBtn} ${chartMode === 'spending' ? styles.toggleBtnActive : ''}`}
              onClick={() => setChartMode('spending')}
            >
              By Category
            </button>
            <button
              className={`${styles.toggleBtn} ${chartMode === 'income' ? styles.toggleBtnActive : ''}`}
              onClick={() => setChartMode('income')}
            >
              Income vs Spend
            </button>
          </div>
        </div>

        <div className={styles.chartWrap}>
          <ResponsiveContainer width="100%" height={220}>
            {chartMode === 'spending' ? (
              <BarChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={v => `$${(v/1000).toFixed(1)}k`} />
                <Tooltip formatter={(v) => fmtAmount(v)} />
                <Legend wrapperStyle={{ fontSize: '0.7rem' }} />
                {Object.keys(summary?.ytdTotals || {}).map((cat, i) => (
                  <Bar key={cat} dataKey={cat} stackId="a" fill={getCategoryColor(i)} />
                ))}
              </BarChart>
            ) : (
              <BarChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={v => `$${(v/1000).toFixed(1)}k`} />
                <Tooltip formatter={(v) => fmtAmount(v)} />
                <Legend wrapperStyle={{ fontSize: '0.7rem' }} />
                <Bar dataKey="Income"   fill="#34a853" />
                <Bar dataKey="Spending" fill="#ea4335" />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </section>

      {/* ── Monthly Table ──────────────────────────────────── */}
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Month by Month</h2>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.th}>Month</th>
                <th className={styles.th}>Income</th>
                <th className={styles.th}>Spent</th>
                <th className={styles.th}>Saved</th>
              </tr>
            </thead>
            <tbody>
              {summary.byMonth.map((m, i) => (
                <tr key={m.monthKey} className={styles.tr}>
                  <td className={styles.td}>{MONTH_NAMES[i].slice(0, 3)}</td>
                  <td className={styles.td}>{m.income > 0 ? fmtAmount(m.income) : '—'}</td>
                  <td className={styles.td}>{m.spent > 0 ? fmtAmount(m.spent) : '—'}</td>
                  <td className={`${styles.td} ${m.savings < 0 ? styles.negative : m.savings > 0 ? styles.positive : ''}`}>
                    {m.income > 0 || m.spent > 0 ? fmtAmount(m.savings) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={styles.totalRow}>
                <td className={styles.td}>Total</td>
                <td className={styles.td}>{fmtAmount(summary.ytdIncome)}</td>
                <td className={styles.td}>{fmtAmount(summary.ytdSpent)}</td>
                <td className={`${styles.td} ${summary.ytdSavings < 0 ? styles.negative : styles.positive}`}>
                  {fmtAmount(summary.ytdSavings)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* ── Category YTD Totals ────────────────────────────── */}
      <section className={styles.section}>
        <div className={styles.chartHeader}>
          <h2 className={styles.sectionTitle}>
            {categoryMode === 'ytd' ? 'YTD by Category' : `${monthKey} by Category`}
          </h2>
          <div className={styles.chartToggle}>
            <button
              className={`${styles.toggleBtn} ${categoryMode === 'ytd' ? styles.toggleBtnActive : ''}`}
              onClick={() => setCategoryMode('ytd')}
            >
              YTD
            </button>
            <button
              className={`${styles.toggleBtn} ${categoryMode === 'mtd' ? styles.toggleBtnActive : ''}`}
              onClick={() => setCategoryMode('mtd')}
            >
              MTD
            </button>
          </div>
        </div>
        <div className={styles.categoryRows}>
          {Object.keys(summary?.ytdTotals || {}).map((cat, i) => (
            <div key={cat} className={styles.catRow}>
              <span className={styles.catDot} style={{ background: getCategoryColor(i) }} />
              <span className={styles.catName}>{cat}</span>
              <span className={styles.catAmt}>{fmtAmount(categoryTotals[cat] || 0)}</span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Savings Bucket Progress ────────────────────────── */}
      {buckets.length > 0 && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Savings Progress</h2>
          <div className={styles.bucketRows}>
            {buckets.map(b => {
              const pct = b.target ? Math.min(100, Math.round((b.balance / b.target) * 100)) : null;
              return (
                <div key={b.id} className={styles.bucketRow}>
                  <div className={styles.bucketTop}>
                    <span className={styles.bucketName}>{b.priority}. {b.name}</span>
                    <span className={styles.bucketAmt}>
                      {fmtAmount(b.balance || 0)}
                      {b.target ? ` / ${fmtAmount(b.target)}` : ''}
                    </span>
                  </div>
                  {b.target && (
                    <div className={styles.bucketTrack}>
                      <div
                        className={styles.bucketFill}
                        style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--color-success)' : 'var(--color-primary)' }}
                      />
                    </div>
                  )}
                  {pct !== null && (
                    <span className={styles.bucketPct}>{pct}%{pct >= 100 ? ' — Target met!' : ''}</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function SummaryCard({ label, value, accent }) {
  return (
    <div className={styles.summaryCard}>
      <span className={styles.summaryLabel}>{label}</span>
      <span className={`${styles.summaryValue} ${accent === 'green' ? styles.green : accent === 'red' ? styles.red : ''}`}>
        {value}
      </span>
    </div>
  );
}
