'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Wallet } from 'lucide-react';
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
  EmptyState,
  Input,
  LoadingCards,
  Select,
} from '@/components/ui/Primitives';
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
    void loadFinance();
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Personal & Project Finance</h1>
          <p className="text-xs text-[var(--arc-text-muted)]">
            Track income, expenses, budgets, savings goals, and project/business cashflow ({cur}).
          </p>
        </div>
        <Input
          type="month"
          value={month}
          onChange={(e) => {
            setMonth(e.target.value);
            void loadFinance(e.target.value);
          }}
          className="w-full sm:w-44"
        />
      </div>

      {/* Monthly KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card interactive>
          <div className="text-xs text-[var(--arc-text-muted)]">Income ({data.month})</div>
          <div className="mt-1 text-lg font-bold text-emerald-600 dark:text-emerald-400">
            <AnimatedNumber
              value={data.summary.income}
              prefix={cur === 'INR' ? '₹' : `${cur} `}
            />
          </div>
        </Card>
        <Card interactive>
          <div className="text-xs text-[var(--arc-text-muted)]">Expenses</div>
          <div className="mt-1 text-lg font-bold text-rose-600 dark:text-rose-400">
            <AnimatedNumber
              value={data.summary.expense}
              prefix={cur === 'INR' ? '₹' : `${cur} `}
            />
          </div>
        </Card>
        <Card interactive>
          <div className="text-xs text-[var(--arc-text-muted)]">Net Cashflow</div>
          <div className="mt-1 text-lg font-bold">
            {formatCurrency(data.summary.netCashflow, cur)}
          </div>
        </Card>
        <Card interactive>
          <div className="text-xs text-[var(--arc-text-muted)]">Business Revenue</div>
          <div className="mt-1 text-lg font-bold text-[#527553] dark:text-[#EECAC1]">
            <AnimatedNumber
              value={data.summary.businessRevenue}
              prefix={cur === 'INR' ? '₹' : `${cur} `}
            />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Add Transaction */}
        <Card className="space-y-3">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-[#527553] dark:text-[#EECAC1]" />
            <h2 className="text-sm font-semibold">Record Transaction</h2>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!amount || Number(amount) <= 0 || !category.trim()) return;
              await fetch('/api/finance', {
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
                  className={`min-h-[40px] rounded-xl text-xs font-medium capitalize border cursor-pointer ${
                    txType === t
                      ? 'border-[#3C4D3E] bg-gradient-to-r from-[#3C4D3E] to-[#527553] text-[#FFF3E7]'
                      : 'border-[var(--arc-border)]'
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
              placeholder="Description..."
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
              <Plus className="h-4 w-4" /> Save Transaction
            </Button>
          </form>
        </Card>

        {/* Budget, Savings Goals & Category Breakdown */}
        <Card className="space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Monthly Budget ({data.month})</h2>
              {data.summary.budgetUtilizationPercent !== null && (
                <Badge
                  tone={
                    data.summary.budgetUtilizationPercent > 90
                      ? 'red'
                      : data.summary.budgetUtilizationPercent > 70
                      ? 'amber'
                      : 'blue'
                  }
                >
                  {data.summary.budgetUtilizationPercent}% used
                </Badge>
              )}
            </div>
            <div className="mt-2 flex gap-2">
              <Input
                type="number"
                inputMode="decimal"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                placeholder={
                  data.summary.overallBudget !== null
                    ? `Current: ${data.summary.overallBudget}`
                    : `Set monthly budget (${cur})`
                }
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
                  setBudgetLimit('');
                  await loadFinance(month);
                }}
              >
                Set
              </Button>
            </div>
          </div>

          <div className="border-t border-[var(--arc-border)] pt-3">
            <h3 className="text-xs font-semibold mb-2">Expense Breakdown</h3>
            {data.summary.categoryBreakdown.length === 0 ? (
              <p className="text-xs text-[var(--arc-text-muted)]">
                No expenses recorded for {data.month}.
              </p>
            ) : (
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.summary.categoryBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="total" fill="#527553" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Savings Goals */}
      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Savings Goals</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Input
            value={goalName}
            onChange={(e) => setGoalName(e.target.value)}
            placeholder="Savings goal (e.g., Emergency Fund)"
          />
          <Input
            type="number"
            inputMode="decimal"
            value={goalTarget}
            onChange={(e) => setGoalTarget(e.target.value)}
            placeholder={`Target (${cur})`}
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
                  className="rounded-xl border border-[var(--arc-border)] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>{sg.name}</span>
                    <span>
                      {formatCurrency(sg.current_amount, cur)} /{' '}
                      {formatCurrency(sg.target_amount, cur)} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--arc-surface-muted)]">
                    <div
                      className="h-full bg-gradient-to-r from-[#3C4D3E] to-[#527553]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Transactions Ledger */}
      <Card className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="text-sm font-semibold">Transactions</h2>
          <div className="flex gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search description or category..."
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
            icon={<Wallet className="h-5 w-5" />}
            title="No transactions recorded"
            description="Log income, expenses, or savings transfers above to see real monthly cashflow."
          />
        ) : (
          <div className="space-y-2">
            {filteredTx.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--arc-border)] p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold truncate">
                    {t.description || t.category}
                  </div>
                  <div className="text-[var(--arc-text-muted)]">
                    {t.transaction_date} · {t.category}
                    {t.is_business ? ' · Business' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-bold ${
                      t.type === 'income'
                        ? 'text-emerald-600'
                        : t.type === 'expense'
                        ? 'text-rose-600'
                        : 'text-[#527553] dark:text-[#EECAC1]'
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
                      await loadFinance(month);
                    }}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
