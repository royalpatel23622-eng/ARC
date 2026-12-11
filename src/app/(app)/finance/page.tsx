'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Plus, Trash2, Wallet } from 'lucide-react';
import { WinkCharacter } from '@/components/brand/ArcCharacters';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AnimatedNumber } from '@/components/motion/MotionPrimitives';
import {
  Badge,
  Button,
  Card,
  EditorialTable,
  EmptyState,
  HatchedBar,
  Input,
  LoadingCards,
  Select,
} from '@/components/ui/Primitives';
import { useToast } from '@/components/ui/ToastProvider';
import { formatCurrency } from '@/lib/domain/calculations';
import type { Project, SavingsGoal, Transaction, TransactionType } from '@/lib/types';

interface FinancePayload {
  currency: string;
  month: string;
  todayStr: string;
  summary: {
    month: string;
    income: number;
    expense: number;
    savings: number;
    netCashflow: number;
    businessRevenue: number;
    businessExpense: number;
    overallBudget: number | null;
    budgetUtilizationPercent: number | null;
    categoryBreakdown: Array<{ category: string; total: number }>;
    projectBreakdown: Array<{ projectId: string; income: number; expense: number }>;
  };
  transactions: Transaction[];
  savingsGoals: SavingsGoal[];
  projects: Project[];
}

export default function FinancePage() {
  const { showToast } = useToast();
  const [data, setData] = useState<FinancePayload | null>(null);
  const [month, setMonth] = useState('');
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Transaction form
  const [txType, setTxType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [txDate, setTxDate] = useState('');
  const [projectId, setProjectId] = useState('');
  const [isBusiness, setIsBusiness] = useState(false);

  // Budget & Savings form
  const [budgetLimit, setBudgetLimit] = useState('');
  const [goalName, setGoalName] = useState('');
  const [goalTarget, setGoalTarget] = useState('');

  const loadFinance = useCallback(async (targetMonth?: string) => {
    try {
      const qs = targetMonth ? `?month=${encodeURIComponent(targetMonth)}` : '';
      const res = await fetch(`/api/finance${qs}`);
      if (res.ok) {
        const json = (await res.json()) as FinancePayload;
        setData(json);
        setMonth(json.month);
        setTxDate((prev) => prev || json.todayStr);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadFinance(), 0);
    return () => window.clearTimeout(timer);
  }, [loadFinance]);

  const filteredTx = useMemo(() => {
    if (!data) return [];
    return data.transactions.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (
        search.trim() &&
        !t.description.toLowerCase().includes(search.toLowerCase()) &&
        !t.category.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [data, typeFilter, search]);

  if (loading || !data) return <LoadingCards count={4} />;

  const cur = data.currency || 'INR';

  return (
    <div className="space-y-5">
      {/* Obsidian Capital Terminal Banner */}
      <section className="rounded-[22px] border border-[#2F2F36] bg-[#141416] p-5 sm:p-6 text-[#FAF3E1] arc-dot-grid shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="arc-mono flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#FF6D1F]">
              <Wallet className="h-3.5 w-3.5" />
              Capital Room · {cur} Ledger
            </div>
            <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight text-[#FAF3E1]">
              Personal &amp; Venture Ledger
            </h1>
            <p className="text-xs sm:text-sm text-[#A39E93]">
              Monospace balance sheet, ceiling pacing, venture cashflow, and reserve goals.
            </p>
          </div>
          <div className="w-full sm:w-44">
            <Input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                void loadFinance(e.target.value);
              }}
              className="w-full arc-mono bg-[#1E1E22] border-[#33333A] text-[#FAF3E1]"
            />
          </div>
        </div>
      </section>

      {/* Monospace KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card interactive>
          <div className="flex items-center justify-between text-xs text-[var(--arc-text-muted)]">
            <span>Income ({data.month})</span>
            <ArrowDownLeft className="h-3.5 w-3.5 text-[var(--arc-success)]" />
          </div>
          <div className="arc-mono mt-1.5 text-lg sm:text-xl font-bold text-[var(--arc-success)]">
            <AnimatedNumber
              value={data.summary.income}
              prefix={cur === 'INR' ? '₹' : `${cur} `}
            />
          </div>
        </Card>
        <Card interactive>
          <div className="flex items-center justify-between text-xs text-[var(--arc-text-muted)]">
            <span>Expenses</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-[var(--arc-danger)]" />
          </div>
          <div className="arc-mono mt-1.5 text-lg sm:text-xl font-bold text-[var(--arc-danger)]">
            <AnimatedNumber
              value={data.summary.expense}
              prefix={cur === 'INR' ? '₹' : `${cur} `}
            />
          </div>
        </Card>
        <Card interactive>
          <div className="text-xs text-[var(--arc-text-muted)]">Net Cashflow</div>
          <div className="arc-mono mt-1.5 text-lg sm:text-xl font-bold">
            {formatCurrency(data.summary.netCashflow, cur)}
          </div>
        </Card>
        <Card accent>
          <div className="text-xs font-medium text-[#222222]/85">Business Revenue</div>
          <div className="arc-mono mt-1.5 text-lg sm:text-xl font-bold text-[#222222]">
            <AnimatedNumber
              value={data.summary.businessRevenue}
              prefix={cur === 'INR' ? '₹' : `${cur} `}
            />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Record Ledger Entry */}
        <Card className="space-y-3">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[var(--arc-accent-text)]" />
            <h2 className="font-editorial text-lg font-medium">Post Ledger Entry</h2>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!amount || Number(amount) <= 0 || !category.trim()) return;
              const res = await fetch('/api/finance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'create_transaction',
                  type: txType,
                  amount: Number(amount),
                  category: category.trim(),
                  description: description.trim(),
                  transaction_date: txDate || data.todayStr,
                  project_id: projectId || null,
                  is_business: isBusiness,
                }),
              });
              if (res.ok) {
                showToast({
                  title: `${txType.toUpperCase()} recorded`,
                  description: `${formatCurrency(Number(amount), cur)} · ${category.trim()}`,
                  tone: 'green',
                });
              }
              setAmount('');
              setCategory('');
              setDescription('');
              await loadFinance(month);
            }}
            className="space-y-2.5"
          >
            <div className="grid grid-cols-3 gap-2">
              {(['expense', 'income', 'savings'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTxType(t)}
                  className={`min-h-[40px] rounded-md text-xs font-medium capitalize border cursor-pointer transition-colors ${
                    txType === t
                      ? 'border-[var(--arc-accent)] bg-[var(--arc-accent)] text-[var(--arc-accent-ink)] font-semibold'
                      : 'border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] text-[var(--arc-text-secondary)]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={`Amount (${cur})`}
                className="arc-mono"
                required
              />
              <Input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Category (e.g., Food, SaaS)"
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="arc-mono"
              />
              <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">Personal (No project)</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    Project: {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Memo / counterparty..."
            />
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={isBusiness}
                onChange={(e) => setIsBusiness(e.target.checked)}
              />
              Tag as Business / Venture transaction
            </label>
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4" /> Commit Entry
            </Button>
          </form>
        </Card>

        {/* Budget Ceiling & Category Breakdown */}
        <Card className="space-y-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-editorial text-lg font-medium">
                Monthly Budget ({data.month})
              </h2>
              {data.summary.budgetUtilizationPercent !== null && (
                <Badge
                  withStatusIcon
                  tone={
                    data.summary.budgetUtilizationPercent > 90
                      ? 'red'
                      : data.summary.budgetUtilizationPercent > 70
                      ? 'amber'
                      : 'green'
                  }
                >
                  {data.summary.budgetUtilizationPercent}% utilized
                </Badge>
              )}
            </div>
            {data.summary.budgetUtilizationPercent !== null && (
              <HatchedBar
                percent={data.summary.budgetUtilizationPercent}
                color={
                  data.summary.budgetUtilizationPercent > 90
                    ? 'red'
                    : data.summary.budgetUtilizationPercent > 70
                    ? 'amber'
                    : 'green'
                }
                heightClass="h-2.5"
              />
            )}
            <div className="flex gap-2">
              <Input
                type="number"
                inputMode="decimal"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                placeholder={
                  data.summary.overallBudget !== null
                    ? `Current ceiling: ${data.summary.overallBudget}`
                    : `Set monthly ceiling (${cur})`
                }
                className="arc-mono"
              />
              <Button
                size="sm"
                onClick={async () => {
                  if (!budgetLimit) return;
                  await fetch('/api/finance', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'set_budget',
                      month: data.month,
                      category: 'Overall',
                      limit_amount: Number(budgetLimit),
                    }),
                  });
                  showToast({ title: 'Monthly ceiling updated', tone: 'green' });
                  setBudgetLimit('');
                  await loadFinance(month);
                }}
              >
                Set
              </Button>
            </div>
          </div>

          <div className="border-t border-[var(--arc-border)] pt-3">
            <h3 className="arc-mono text-[11px] uppercase tracking-wider text-[var(--arc-text-muted)] mb-2">
              Expense Allocation Breakdown
            </h3>
            {data.summary.categoryBreakdown.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)] py-6 text-center">
                No expenses posted for {data.month}.
              </p>
            ) : (
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.summary.categoryBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--arc-border)" />
                    <XAxis
                      dataKey="category"
                      tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }}
                    />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--arc-text-muted)' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--arc-surface)',
                        border: '1px solid var(--arc-border-strong)',
                        borderRadius: '4px',
                        color: 'var(--arc-text)',
                      }}
                    />
                    <Bar dataKey="total" fill="#FF6D1F" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Savings Goals */}
      <Card className="space-y-3">
        <h2 className="font-editorial text-lg font-medium">Capital Reserves &amp; Savings Goals</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Input
            value={goalName}
            onChange={(e) => setGoalName(e.target.value)}
            placeholder="Reserve name (e.g., Runway Fund)"
          />
          <Input
            type="number"
            inputMode="decimal"
            value={goalTarget}
            onChange={(e) => setGoalTarget(e.target.value)}
            placeholder={`Target (${cur})`}
            className="arc-mono"
          />
          <Button
            onClick={async () => {
              if (!goalName.trim() || !goalTarget) return;
              await fetch('/api/finance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'create_savings_goal',
                  name: goalName.trim(),
                  target_amount: Number(goalTarget),
                }),
              });
              showToast({ title: 'Savings reserve added', tone: 'green' });
              setGoalName('');
              setGoalTarget('');
              await loadFinance(month);
            }}
          >
            Add Savings Goal
          </Button>
        </div>
        {data.savingsGoals.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            {data.savingsGoals.map((sg) => {
              const pct = Math.min(
                100,
                Math.round((sg.current_amount / sg.target_amount) * 100)
              );
              return (
                <div
                  key={sg.id}
                  className="rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>{sg.name}</span>
                    <span className="arc-mono">
                      {formatCurrency(sg.current_amount, cur)} /{' '}
                      {formatCurrency(sg.target_amount, cur)} ({pct}%)
                    </span>
                  </div>
                  <HatchedBar percent={pct} color="green" heightClass="h-2" />
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Striped Editorial Ledger */}
      <Card className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="font-editorial text-lg font-medium">Transaction Ledger</h2>
          <div className="flex gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter memo or category..."
            />
            <Select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="w-36"
            >
              <option value="all">All</option>
              <option value="income">Income</option>
              <option value="expense">Expense</option>
              <option value="savings">Savings</option>
            </Select>
          </div>
        </div>

        {filteredTx.length === 0 ? (
          <EmptyState
            icon={<WinkCharacter mood="chill" size={38} />}
            title="Ledger is empty"
            description="Post income, expenses, or savings above to audit real monthly cashflow."
          />
        ) : (
          <>
            {/* Desktop / Tablet Striped Terminal Ledger Table */}
            <div className="hidden sm:block">
              <EditorialTable>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Memo</th>
                    <th>Category</th>
                    <th>Type</th>
                    <th className="text-right">Amount</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTx.map((t) => (
                    <tr key={t.id}>
                      <td className="arc-mono text-xs text-[var(--arc-text-muted)] whitespace-nowrap">
                        {t.transaction_date}
                      </td>
                      <td className="font-medium">
                        {t.description || t.category}
                        {t.is_business && (
                          <Badge tone="accent" className="ml-2">
                            Venture
                          </Badge>
                        )}
                      </td>
                      <td className="text-[var(--arc-text-secondary)]">{t.category}</td>
                      <td>
                        <Badge
                          withStatusIcon
                          tone={
                            t.type === 'income'
                              ? 'green'
                              : t.type === 'expense'
                              ? 'red'
                              : 'amber'
                          }
                        >
                          {t.type}
                        </Badge>
                      </td>
                      <td
                        className={`arc-mono text-right font-semibold whitespace-nowrap ${
                          t.type === 'income'
                            ? 'text-[var(--arc-success)]'
                            : t.type === 'expense'
                            ? 'text-[var(--arc-danger)]'
                            : 'text-[var(--arc-warning)]'
                        }`}
                      >
                        {t.type === 'expense' ? '-' : '+'}
                        {formatCurrency(t.amount, t.currency)}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/finance?entity=transactions&id=${t.id}`, {
                              method: 'DELETE',
                            });
                            showToast({ title: 'Entry deleted', tone: 'neutral' });
                            await loadFinance(month);
                          }}
                          aria-label={`Delete ${t.description || t.category}`}
                          className="text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </EditorialTable>
            </div>

            {/* Mobile Stacked Ledger Cards (<640px) */}
            <div className="sm:hidden space-y-2">
              {filteredTx.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--arc-border)] bg-[var(--arc-surface-elevated)] p-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {t.description || t.category}
                    </div>
                    <div className="arc-mono text-[11px] text-[var(--arc-text-muted)]">
                      {t.transaction_date} · {t.category}
                      {t.is_business ? ' · Venture' : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`arc-mono font-bold ${
                        t.type === 'income'
                          ? 'text-[var(--arc-success)]'
                          : t.type === 'expense'
                          ? 'text-[var(--arc-danger)]'
                          : 'text-[var(--arc-warning)]'
                      }`}
                    >
                      {t.type === 'expense' ? '-' : '+'}
                      {formatCurrency(t.amount, t.currency)}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/finance?entity=transactions&id=${t.id}`, {
                          method: 'DELETE',
                        });
                        showToast({ title: 'Entry deleted', tone: 'neutral' });
                        await loadFinance(month);
                      }}
                      aria-label={`Delete ${t.description || t.category}`}
                      className="text-[var(--arc-text-muted)] hover:text-[var(--arc-danger)] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
