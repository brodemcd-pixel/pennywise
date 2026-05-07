import { useState, useEffect } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine,
} from 'recharts';
import { useHousehold } from '../contexts/HouseholdContext.jsx';
import { getNetWorthByMonth, saveNetWorthField, getAllNetWorth } from '../utils/firestore.js';
import { fmtAmount } from '../utils/format.js';
import { ALL_MONTH_KEYS, MONTH_NAMES } from '../utils/constants.js';
import styles from './NetWorth.module.css';

const ASSET_SECTIONS = [
  { label: 'Cash & Savings', fields: [
    { key: 'checking',    label: 'Checking' },
    { key: 'savings',     label: 'Savings' },
    { key: 'moneyMarket', label: 'Money Market' },
    { key: 'cds',         label: 'CDs' },
  ]},
  { label: 'Investments', fields: [
    { key: 'brokerage',   label: 'Brokerage' },
    { key: 'stocksBonds', label: 'Stocks / Bonds' },
  ]},
  { label: 'Retirement', fields: [
    { key: 'retirement401k', label: '401(k)' },
    { key: 'ira',            label: 'IRA' },
    { key: 'rothIra',        label: 'Roth IRA' },
  ]},
  { label: 'Real Estate', fields: [
    { key: 'homeValue',       label: 'Primary Home Value' },
    { key: 'otherProperties', label: 'Other Properties' },
  ]},
  { label: 'Personal Property', fields: [
    { key: 'vehicles',   label: 'Vehicles' },
    { key: 'otherAssets', label: 'Other (jewelry, collectibles, etc.)' },
  ]},
];

const LIABILITY_SECTIONS = [
  { label: 'Home', fields: [
    { key: 'mortgage', label: 'Mortgage Balance' },
  ]},
  { label: 'Loans', fields: [
    { key: 'autoLoan',     label: 'Auto Loan' },
    { key: 'studentLoan',  label: 'Student Loan' },
    { key: 'personalLoan', label: 'Personal Loan' },
  ]},
  { label: 'Revolving', fields: [
    { key: 'creditCards', label: 'Credit Card Balances' },
  ]},
  { label: 'Other', fields: [
    { key: 'otherDebt', label: 'Other Debt' },
  ]},
];

const ALL_ASSET_KEYS      = ASSET_SECTIONS.flatMap(s => s.fields.map(f => f.key));
const ALL_LIABILITY_KEYS  = LIABILITY_SECTIONS.flatMap(s => s.fields.map(f => f.key));

function computeTotals(values) {
  const totalAssets      = ALL_ASSET_KEYS.reduce((sum, k) => sum + (values[k] || 0), 0);
  const totalLiabilities = ALL_LIABILITY_KEYS.reduce((sum, k) => sum + (values[k] || 0), 0);
  return { totalAssets, totalLiabilities, netWorth: totalAssets - totalLiabilities };
}

function hasAnyData(data) {
  return data && Object.values(data).some(v => v !== 0 && v != null);
}

export default function NetWorth({ monthKey }) {
  const { dataUid } = useHousehold();
  const [values, setValues]           = useState({});
  const [allMonthsData, setAllMonthsData] = useState({});
  const [loading, setLoading]         = useState(true);

  useEffect(() => {
    if (!dataUid) return;
    let cancelled = false;
    setLoading(true);

    const priorIdx     = ALL_MONTH_KEYS.indexOf(monthKey) - 1;
    const priorMonthKey = priorIdx >= 0 ? ALL_MONTH_KEYS[priorIdx] : null;

    Promise.all([
      getNetWorthByMonth(dataUid, monthKey),
      priorMonthKey ? getNetWorthByMonth(dataUid, priorMonthKey) : Promise.resolve(null),
      getAllNetWorth(dataUid),
    ]).then(([current, prior, allMonths]) => {
      if (cancelled) return;
      if (current) {
        setValues(current);
      } else if (prior) {
        const prefilled = {};
        Object.entries(prior).forEach(([k, v]) => {
          if (v !== 0 && v != null) prefilled[k] = v;
        });
        setValues(prefilled);
      } else {
        setValues({});
      }
      setAllMonthsData(allMonths);
      setLoading(false);
    }).catch(err => {
      console.error('NetWorth load error:', err);
      if (!cancelled) setLoading(false);
    });

    return () => { cancelled = true; };
  }, [dataUid, monthKey]);

  async function handleBlur(key, rawValue) {
    const num = parseFloat(String(rawValue).replace(/,/g, '')) || 0;
    setValues(prev => ({ ...prev, [key]: num }));
    setAllMonthsData(prev => ({
      ...prev,
      [monthKey]: { ...(prev[monthKey] || {}), [key]: num },
    }));
    await saveNetWorthField(dataUid, monthKey, key, num);
  }

  const { totalAssets, totalLiabilities, netWorth } = computeTotals(values);

  const priorIdx      = ALL_MONTH_KEYS.indexOf(monthKey) - 1;
  const priorMonthKey = priorIdx >= 0 ? ALL_MONTH_KEYS[priorIdx] : null;
  const priorData     = priorMonthKey ? allMonthsData[priorMonthKey] : null;
  const priorNetWorth = priorData ? computeTotals(priorData).netWorth : null;
  const delta         = priorNetWorth != null ? netWorth - priorNetWorth : null;

  const chartData = ALL_MONTH_KEYS.map((mk, i) => {
    const data = mk === monthKey ? values : allMonthsData[mk];
    if (!hasAnyData(data)) return { month: MONTH_NAMES[i].slice(0, 3), netWorth: null };
    return { month: MONTH_NAMES[i].slice(0, 3), netWorth: computeTotals(data).netWorth };
  });
  const hasChartData = chartData.some(d => d.netWorth != null);

  if (loading) return <div className={styles.loading}>Loading…</div>;

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Net Worth</h1>

      <div className={styles.summaryGrid}>
        <SummaryCard
          label="Net Worth"
          value={fmtAmount(netWorth)}
          accent={netWorth >= 0 ? 'green' : 'red'}
          large
        />
        {delta != null ? (
          <SummaryCard
            label="vs Last Month"
            value={(delta >= 0 ? '+' : '') + fmtAmount(delta)}
            accent={delta >= 0 ? 'green' : 'red'}
          />
        ) : <div />}
        <SummaryCard label="Total Assets"      value={fmtAmount(totalAssets)} />
        <SummaryCard label="Total Liabilities" value={fmtAmount(totalLiabilities)} />
      </div>

      {hasChartData && (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Net Worth Over Time</h2>
          <div className={styles.chartWrap}>
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={v => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={v => fmtAmount(v)} />
                <ReferenceLine y={0} stroke="var(--color-border)" strokeWidth={2} />
                <Line
                  type="monotone"
                  dataKey="netWorth"
                  stroke="var(--color-primary-dark)"
                  strokeWidth={2}
                  dot={{ r: 3, fill: 'var(--color-primary-dark)' }}
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Assets — {fmtAmount(totalAssets)}</h2>
        {ASSET_SECTIONS.map(section => (
          <FieldGroup
            key={section.label}
            label={section.label}
            fields={section.fields}
            values={values}
            onBlur={handleBlur}
          />
        ))}
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Liabilities — {fmtAmount(totalLiabilities)}</h2>
        {LIABILITY_SECTIONS.map(section => (
          <FieldGroup
            key={section.label}
            label={section.label}
            fields={section.fields}
            values={values}
            onBlur={handleBlur}
          />
        ))}
      </section>
    </div>
  );
}

function FieldGroup({ label, fields, values, onBlur }) {
  return (
    <div className={styles.fieldGroup}>
      <div className={styles.groupLabel}>{label}</div>
      {fields.map(({ key, label: fieldLabel }) => (
        <FieldRow
          key={key}
          fieldKey={key}
          label={fieldLabel}
          value={values[key] || 0}
          onBlur={onBlur}
        />
      ))}
    </div>
  );
}

function FieldRow({ fieldKey, label, value, onBlur }) {
  const [inputVal, setInputVal] = useState(value === 0 ? '' : String(value));

  useEffect(() => {
    setInputVal(value === 0 ? '' : String(value));
  }, [value]);

  return (
    <div className={styles.fieldRow}>
      <label className={styles.fieldLabel}>{label}</label>
      <div className={styles.inputWrap}>
        <span className={styles.dollarSign}>$</span>
        <input
          className={styles.input}
          type="text"
          inputMode="decimal"
          placeholder="0"
          value={inputVal}
          onChange={e => setInputVal(e.target.value)}
          onBlur={() => onBlur(fieldKey, inputVal || '0')}
        />
      </div>
    </div>
  );
}

function SummaryCard({ label, value, accent, large }) {
  return (
    <div className={`${styles.summaryCard} ${large ? styles.summaryCardLarge : ''}`}>
      <span className={styles.summaryLabel}>{label}</span>
      <span className={`${styles.summaryValue} ${large ? styles.summaryValueLarge : ''} ${accent === 'green' ? styles.green : accent === 'red' ? styles.red : ''}`}>
        {value}
      </span>
    </div>
  );
}
