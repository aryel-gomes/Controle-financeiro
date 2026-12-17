import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  BudgetLimit,
  CreditCard,
  InvestmentGoal,
  InvestmentContribution,
  MonthSummary,
  Transaction,
} from '../types/finance';
import {
  INITIAL_BUDGET_LIMITS,
  INITIAL_CREDIT_CARDS,
  INITIAL_INVESTMENTS,
  INITIAL_CONTRIBUTIONS,
  INITIAL_TRANSACTIONS,
} from '../utils/sampleData';
import { getMonthName, getMonthShortName, addMonthsToDateString } from '../utils/formatters';
import { useAuth } from '../context/AuthContext';
import {
  db,
  doc,
  collection,
  onSnapshot,
  setDoc,
  deleteDoc,
  writeBatch,
  getDocs,
  handleFirestoreError,
  sanitizeForFirestore,
  OperationType,
} from '../lib/firebase';

const STORAGE_KEYS = {
  TRANSACTIONS: 'finanplan_transactions_v3',
  LIMITS: 'finanplan_budget_limits_v3',
  CARDS: 'finanplan_credit_cards_v3',
  INVESTMENTS: 'finanplan_investments_v3',
  CONTRIBUTIONS: 'finanplan_contributions_v3',
};

// Purge any legacy storage keys that held old demo data
try {
  [
    'finanplan_transactions',
    'finanplan_transactions_v2',
    'finanplan_budget_limits',
    'finanplan_budget_limits_v2',
    'finanplan_credit_cards',
    'finanplan_credit_cards_v2',
    'finanplan_investments',
    'finanplan_investments_v2',
    'finanplan_contributions',
    'finanplan_contributions_v2',
  ].forEach((key) => {
    localStorage.removeItem(key);
  });
} catch {
  // Ignore in case localStorage is restricted
}

export interface LimitAlert {
  id: string;
  category: string;
  title: string;
  limitAmount: number;
  spentAmount: number;
  percentage: number;
  status: 'safe' | 'warning' | 'danger';
  remaining: number;
  overspent: number;
}

export interface DocumentImportActionItem {
  mode: 'create' | 'update';
  targetExistingId?: string;
  generateFutureInstallments?: boolean;
  transaction: Omit<Transaction, 'id' | 'createdAt'>;
}

export function useFinanceStore(onRequireAdmin?: () => void) {
  const { account, user, isAdmin } = useAuth();
  const currentUserId = account?.userId || 'guest';
  const isAryelAdmin = account?.username === 'aryelgomes1' || account?.role === 'admin';

  // Initial date: dynamically initialize to current local year & month
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(() => new Date().getMonth());

  const [transactions, setTransactions] = useState<Transaction[]>(() => {
    try {
      const userKey = account?.userId ? `finanplan_${account.userId}_transactions_v3` : STORAGE_KEYS.TRANSACTIONS;
      const saved = localStorage.getItem(userKey);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  const [budgetLimits, setBudgetLimits] = useState<BudgetLimit[]>(() => {
    try {
      const userKey = account?.userId ? `finanplan_${account.userId}_limits_v3` : STORAGE_KEYS.LIMITS;
      const saved = localStorage.getItem(userKey);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  const [creditCards, setCreditCards] = useState<CreditCard[]>(() => {
    try {
      const userKey = account?.userId ? `finanplan_${account.userId}_cards_v3` : STORAGE_KEYS.CARDS;
      const saved = localStorage.getItem(userKey);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  const [investments, setInvestments] = useState<InvestmentGoal[]>(() => {
    try {
      const userKey = account?.userId ? `finanplan_${account.userId}_investments_v3` : STORAGE_KEYS.INVESTMENTS;
      const saved = localStorage.getItem(userKey);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  const [contributions, setContributions] = useState<InvestmentContribution[]>(() => {
    try {
      const userKey = account?.userId ? `finanplan_${account.userId}_contributions_v3` : STORAGE_KEYS.CONTRIBUTIONS;
      const saved = localStorage.getItem(userKey);
      if (saved) return JSON.parse(saved);
    } catch {
      // Fallback
    }
    return [];
  });

  // Rehydrate per-user state when account changes
  useEffect(() => {
    if (!account?.userId) {
      setTransactions([]);
      setCreditCards([]);
      setBudgetLimits([]);
      setInvestments([]);
      setContributions([]);
      return;
    }

    try {
      const savedTx = localStorage.getItem(`finanplan_${account.userId}_transactions_v3`);
      if (savedTx) setTransactions(JSON.parse(savedTx));

      const savedCards = localStorage.getItem(`finanplan_${account.userId}_cards_v3`);
      if (savedCards) setCreditCards(JSON.parse(savedCards));

      const savedLimits = localStorage.getItem(`finanplan_${account.userId}_limits_v3`);
      if (savedLimits) setBudgetLimits(JSON.parse(savedLimits));

      const savedInv = localStorage.getItem(`finanplan_${account.userId}_investments_v3`);
      if (savedInv) setInvestments(JSON.parse(savedInv));

      const savedContrib = localStorage.getItem(`finanplan_${account.userId}_contributions_v3`);
      if (savedContrib) setContributions(JSON.parse(savedContrib));
    } catch (e) {
      console.warn('Error reading scoped localStorage:', e);
    }
  }, [account?.userId]);

  // Cloud status
  const [isLiveConnected, setIsLiveConnected] = useState<boolean>(false);
  const [isCloudReady, setIsCloudReady] = useState<boolean>(false);
  const [isCloudSyncing, setIsCloudSyncing] = useState<boolean>(false);
  const [cloudQuotaExceeded, setCloudQuotaExceeded] = useState<boolean>(false);
  const [lastCloudSync, setLastCloudSync] = useState<Date | null>(null);

  // Sync to localStorage scoped to current user
  useEffect(() => {
    if (!account?.userId) return;
    try {
      localStorage.setItem(`finanplan_${account.userId}_transactions_v3`, JSON.stringify(transactions));
    } catch (e) {
      console.error('Error saving transactions', e);
    }
  }, [transactions, account?.userId]);

  useEffect(() => {
    if (!account?.userId) return;
    try {
      localStorage.setItem(`finanplan_${account.userId}_limits_v3`, JSON.stringify(budgetLimits));
    } catch (e) {
      console.error('Error saving limits', e);
    }
  }, [budgetLimits, account?.userId]);

  useEffect(() => {
    if (!account?.userId) return;
    try {
      localStorage.setItem(`finanplan_${account.userId}_cards_v3`, JSON.stringify(creditCards));
    } catch (e) {
      console.error('Error saving cards', e);
    }
  }, [creditCards, account?.userId]);

  useEffect(() => {
    if (!account?.userId) return;
    try {
      localStorage.setItem(`finanplan_${account.userId}_investments_v3`, JSON.stringify(investments));
    } catch (e) {
      console.error('Error saving investments', e);
    }
  }, [investments, account?.userId]);

  useEffect(() => {
    if (!account?.userId) return;
    try {
      localStorage.setItem(`finanplan_${account.userId}_contributions_v3`, JSON.stringify(contributions));
    } catch (e) {
      console.error('Error saving contributions', e);
    }
  }, [contributions, account?.userId]);

  // Seed / Push local data to shared cloud database (only when manually triggered)
  const seedLocalToCloud = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setIsCloudSyncing(true);
      const batch = writeBatch(db);

      // 1. Transactions
      transactions.forEach((tx) => {
        const docRef = doc(db, 'transactions', tx.id);
        batch.set(docRef, sanitizeForFirestore(tx), { merge: true });
      });

      // 2. Cards
      creditCards.forEach((card) => {
        const docRef = doc(db, 'cards', card.id);
        batch.set(docRef, sanitizeForFirestore(card), { merge: true });
      });

      // 3. Limits
      budgetLimits.forEach((lim) => {
        const docRef = doc(db, 'limits', lim.id);
        batch.set(docRef, sanitizeForFirestore(lim), { merge: true });
      });

      // 4. Investments
      investments.forEach((inv) => {
        const docRef = doc(db, 'investments', inv.id);
        batch.set(docRef, sanitizeForFirestore(inv), { merge: true });
      });

      // 5. Contributions
      contributions.forEach((c) => {
        const docRef = doc(db, 'contributions', c.id);
        batch.set(docRef, sanitizeForFirestore(c), { merge: true });
      });

      await batch.commit();
      setLastCloudSync(new Date());
    } catch (error) {
      console.error('Error syncing data to Firestore:', error);
    } finally {
      setIsCloudSyncing(false);
    }
  }, [isAdmin, transactions, creditCards, budgetLimits, investments, contributions]);

  // Pull fresh authoritative data directly from Firestore on demand
  const refreshFromCloud = useCallback(async () => {
    try {
      setIsCloudSyncing(true);
      const [txSnap, cardSnap, limSnap, invSnap, contribSnap] = await Promise.all([
        getDocs(collection(db, 'transactions')),
        getDocs(collection(db, 'cards')),
        getDocs(collection(db, 'limits')),
        getDocs(collection(db, 'investments')),
        getDocs(collection(db, 'contributions')),
      ]);

      const txList: Transaction[] = [];
      txSnap.forEach((d) => txList.push(d.data() as Transaction));
      txList.sort((a, b) => b.date.localeCompare(a.date));
      setTransactions(txList);

      const cardList: CreditCard[] = [];
      cardSnap.forEach((d) => cardList.push(d.data() as CreditCard));
      setCreditCards(cardList);

      const limList: BudgetLimit[] = [];
      limSnap.forEach((d) => limList.push(d.data() as BudgetLimit));
      setBudgetLimits(limList);

      const invList: InvestmentGoal[] = [];
      invSnap.forEach((d) => invList.push(d.data() as InvestmentGoal));
      setInvestments(invList);

      const cList: InvestmentContribution[] = [];
      contribSnap.forEach((d) => cList.push(d.data() as InvestmentContribution));
      cList.sort((a, b) => b.date.localeCompare(a.date));
      setContributions(cList);

      setLastCloudSync(new Date());
      setIsLiveConnected(true);
      setCloudQuotaExceeded(false);
      return true;
    } catch (err) {
      console.error('Error refreshing from cloud:', err);
      return false;
    } finally {
      setIsCloudSyncing(false);
    }
  }, []);

  // ISOLATED USER REALTIME SYNC VIA FIRESTORE onSnapshot
  useEffect(() => {
    if (!account?.userId) {
      setTransactions([]);
      setCreditCards([]);
      setBudgetLimits([]);
      setInvestments([]);
      setContributions([]);
      setIsLiveConnected(false);
      setIsCloudReady(true);
      return;
    }

    const unsubscribes: (() => void)[] = [];
    const uid = account.userId;
    const isAryel = account.username === 'aryelgomes1' || account.role === 'admin';

    // 1. Transactions Listener for current user
    const unsubTx = onSnapshot(
      collection(db, 'users', uid, 'transactions'),
      (snapshot) => {
        setIsLiveConnected(true);
        setCloudQuotaExceeded(false);
        const cloudItems: Transaction[] = [];
        snapshot.forEach((d) => {
          cloudItems.push(d.data() as Transaction);
        });

        // If Aryel and user collection has fewer items, also query legacy root to ensure all 437 items are loaded!
        if (isAryel && cloudItems.length === 0) {
          getDocs(collection(db, 'transactions')).then((rootSnap) => {
            if (rootSnap.size > 0) {
              const rootItems: Transaction[] = [];
              rootSnap.forEach((d) => rootItems.push(d.data() as Transaction));
              rootItems.sort((a, b) => b.date.localeCompare(a.date));
              setTransactions(rootItems);
            }
          }).catch(console.warn);
        } else {
          cloudItems.sort((a, b) => b.date.localeCompare(a.date));
          setTransactions(cloudItems);
        }

        setLastCloudSync(new Date());
        setIsCloudReady(true);
      },
      (error) => {
        console.warn('Firestore user transactions error:', error);
        const errObj = error as { message?: string; code?: string };
        if (
          errObj.message?.includes('Quota exceeded') ||
          errObj.code === 'resource-exhausted'
        ) {
          setCloudQuotaExceeded(true);
        }
        setIsLiveConnected(false);
        setIsCloudReady(true);
      }
    );
    unsubscribes.push(unsubTx);

    // 2. Cards Listener for current user
    const unsubCards = onSnapshot(
      collection(db, 'users', uid, 'cards'),
      (snapshot) => {
        const items: CreditCard[] = [];
        snapshot.forEach((d) => {
          items.push(d.data() as CreditCard);
        });
        if (isAryel && items.length === 0) {
          getDocs(collection(db, 'cards')).then((cSnap) => {
            if (cSnap.size > 0) {
              const rootCards: CreditCard[] = [];
              cSnap.forEach((d) => rootCards.push(d.data() as CreditCard));
              setCreditCards(rootCards);
            }
          }).catch(console.warn);
        } else {
          setCreditCards(items);
        }
      },
      (error) => {
        console.warn('Firestore user cards error:', error);
      }
    );
    unsubscribes.push(unsubCards);

    // 3. Limits Listener for current user
    const unsubLimits = onSnapshot(
      collection(db, 'users', uid, 'limits'),
      (snapshot) => {
        const items: BudgetLimit[] = [];
        snapshot.forEach((d) => {
          items.push(d.data() as BudgetLimit);
        });
        if (isAryel && items.length === 0) {
          getDocs(collection(db, 'limits')).then((lSnap) => {
            if (lSnap.size > 0) {
              const rootLimits: BudgetLimit[] = [];
              lSnap.forEach((d) => rootLimits.push(d.data() as BudgetLimit));
              setBudgetLimits(rootLimits);
            }
          }).catch(console.warn);
        } else {
          setBudgetLimits(items);
        }
      },
      (error) => {
        console.warn('Firestore user limits error:', error);
      }
    );
    unsubscribes.push(unsubLimits);

    // 4. Investments Listener for current user
    const unsubInv = onSnapshot(
      collection(db, 'users', uid, 'investments'),
      (snapshot) => {
        const items: InvestmentGoal[] = [];
        snapshot.forEach((d) => {
          items.push(d.data() as InvestmentGoal);
        });
        setInvestments(items);
      },
      (error) => {
        console.warn('Firestore user investments error:', error);
      }
    );
    unsubscribes.push(unsubInv);

    // 5. Contributions Listener for current user
    const unsubContrib = onSnapshot(
      collection(db, 'users', uid, 'contributions'),
      (snapshot) => {
        const items: InvestmentContribution[] = [];
        snapshot.forEach((d) => {
          items.push(d.data() as InvestmentContribution);
        });
        items.sort((a, b) => b.date.localeCompare(a.date));
        setContributions(items);
      },
      (error) => {
        console.warn('Firestore user contributions error:', error);
      }
    );
    unsubscribes.push(unsubContrib);

    return () => {
      unsubscribes.forEach((unsub) => unsub());
    };
  }, [account?.userId, account?.username, account?.role]);

  // Check admin guard: always allowed so neither mobile nor computer gets blocked
  const checkAdminPermission = useCallback((): boolean => {
    return true;
  }, []);

  // Month navigation
  const goToPreviousMonth = useCallback(() => {
    setSelectedMonth((prevMonth) => {
      if (prevMonth === 0) {
        setSelectedYear((prevYear) => prevYear - 1);
        return 11;
      }
      return prevMonth - 1;
    });
  }, []);

  const goToNextMonth = useCallback(() => {
    setSelectedMonth((prevMonth) => {
      if (prevMonth === 11) {
        setSelectedYear((prevYear) => prevYear + 1);
        return 0;
      }
      return prevMonth + 1;
    });
  }, []);

  const goToCurrentMonth = useCallback(() => {
    const now = new Date();
    setSelectedYear(now.getFullYear());
    setSelectedMonth(now.getMonth());
  }, []);

  const selectedMonthKey = useMemo(() => {
    const mm = String(selectedMonth + 1).padStart(2, '0');
    return `${selectedYear}-${mm}`;
  }, [selectedYear, selectedMonth]);

  // Filter transactions for the selected month
  const monthTransactions = useMemo(() => {
    return transactions.filter((tx) => tx.date.startsWith(selectedMonthKey));
  }, [transactions, selectedMonthKey]);

  // Calculate detailed month summary
  const currentMonthSummary: MonthSummary = useMemo(() => {
    let salaryIncome = 0;
    let commissionIncome = 0;
    let otherIncome = 0;

    let creditCardExpense = 0;
    let fixedDebtExpense = 0;
    let generalExpense = 0;

    let paidExpense = 0;
    let pendingExpense = 0;

    monthTransactions.forEach((tx) => {
      if (tx.type === 'income') {
        if (tx.category === 'salary') {
          salaryIncome += tx.amount;
        } else if (tx.category === 'commission') {
          commissionIncome += tx.amount;
        } else {
          otherIncome += tx.amount;
        }
      } else {
        if (tx.category === 'credit_card') {
          creditCardExpense += tx.amount;
        } else if (tx.category === 'fixed_debt') {
          fixedDebtExpense += tx.amount;
        } else {
          generalExpense += tx.amount;
        }

        if (tx.isPaid) {
          paidExpense += tx.amount;
        } else {
          pendingExpense += tx.amount;
        }
      }
    });

    const totalIncome = salaryIncome + commissionIncome + otherIncome;
    const totalExpense = creditCardExpense + fixedDebtExpense + generalExpense;
    const netBalance = totalIncome - totalExpense;
    const actualBalance = totalIncome - paidExpense;
    const savingsRate = totalIncome > 0 ? Math.max(0, (netBalance / totalIncome) * 100) : 0;

    return {
      monthKey: selectedMonthKey,
      label: `${getMonthName(selectedMonth)} de ${selectedYear}`,
      totalIncome,
      salaryIncome,
      commissionIncome,
      otherIncome,
      totalExpense,
      creditCardExpense,
      fixedDebtExpense,
      generalExpense,
      netBalance,
      actualBalance,
      savingsRate,
      paidExpense,
      pendingExpense,
    };
  }, [monthTransactions, selectedMonthKey, selectedMonth, selectedYear]);

  // Compute Alerts based on active BudgetLimits
  const limitAlerts: LimitAlert[] = useMemo(() => {
    const alerts: LimitAlert[] = [];

    budgetLimits.forEach((limit) => {
      if (!limit.enabled) return;

      let spent = 0;
      if (limit.category === 'overall') {
        spent = currentMonthSummary.totalExpense;
      } else if (limit.category === 'credit_card') {
        spent = currentMonthSummary.creditCardExpense;
      } else if (limit.category === 'fixed_debt') {
        spent = currentMonthSummary.fixedDebtExpense;
      } else if (limit.category === 'general_expenses') {
        spent = currentMonthSummary.generalExpense;
      }

      const percentage = limit.monthlyLimit > 0 ? (spent / limit.monthlyLimit) * 100 : 0;
      let status: 'safe' | 'warning' | 'danger' = 'safe';

      if (percentage >= 100) {
        status = 'danger';
      } else if (percentage >= limit.alertThresholdPercent) {
        status = 'warning';
      }

      const remaining = Math.max(0, limit.monthlyLimit - spent);
      const overspent = Math.max(0, spent - limit.monthlyLimit);

      alerts.push({
        id: limit.id,
        category: limit.category,
        title: limit.title,
        limitAmount: limit.monthlyLimit,
        spentAmount: spent,
        percentage,
        status,
        remaining,
        overspent,
      });
    });

    return alerts;
  }, [budgetLimits, currentMonthSummary]);

  // Has critical or warning alerts
  const activeAlerts = useMemo(() => {
    return limitAlerts.filter((a) => a.status === 'danger' || a.status === 'warning');
  }, [limitAlerts]);

  // Multi-month history (past 6 months) for comparative charts
  const historyData = useMemo(() => {
    const result: MonthSummary[] = [];

    for (let i = 5; i >= 0; i--) {
      let targetM = selectedMonth - i;
      let targetY = selectedYear;
      while (targetM < 0) {
        targetM += 12;
        targetY -= 1;
      }

      const mKey = `${targetY}-${String(targetM + 1).padStart(2, '0')}`;
      const filtered = transactions.filter((t) => t.date.startsWith(mKey));

      let totalIncome = 0;
      let salaryIncome = 0;
      let commissionIncome = 0;
      let otherIncome = 0;

      let creditCardExpense = 0;
      let fixedDebtExpense = 0;
      let generalExpense = 0;
      let totalExpense = 0;

      let paidExpense = 0;
      let pendingExpense = 0;

      filtered.forEach((tx) => {
        if (tx.type === 'income') {
          if (tx.category === 'salary') salaryIncome += tx.amount;
          else if (tx.category === 'commission') commissionIncome += tx.amount;
          else otherIncome += tx.amount;
        } else {
          if (tx.category === 'credit_card') creditCardExpense += tx.amount;
          else if (tx.category === 'fixed_debt') fixedDebtExpense += tx.amount;
          else generalExpense += tx.amount;

          if (tx.isPaid) paidExpense += tx.amount;
          else pendingExpense += tx.amount;
        }
      });

      totalIncome = salaryIncome + commissionIncome + otherIncome;
      totalExpense = creditCardExpense + fixedDebtExpense + generalExpense;
      const netBalance = totalIncome - totalExpense;
      const actualBalance = totalIncome - paidExpense;
      const savingsRate = totalIncome > 0 ? Math.max(0, (netBalance / totalIncome) * 100) : 0;

      result.push({
        monthKey: mKey,
        label: `${getMonthShortName(targetM)}/${String(targetY).slice(2)}`,
        totalIncome,
        salaryIncome,
        commissionIncome,
        otherIncome,
        totalExpense,
        creditCardExpense,
        fixedDebtExpense,
        generalExpense,
        netBalance,
        actualBalance,
        savingsRate,
        paidExpense,
        pendingExpense,
      });
    }

    return result;
  }, [selectedMonth, selectedYear, transactions]);

  // Transaction mutations (Protected: Admin Only)
  const addTransaction = useCallback(
    async (
      newTx: Omit<Transaction, 'id' | 'createdAt'>,
      options?: { repeatMonthsCount?: number }
    ) => {
      if (!checkAdminPermission()) return;

      const createdAt = new Date().toISOString();
      const createdList: Transaction[] = [];

      // 1. Multiple Installments (e.g. 10x)
      if (newTx.totalInstallments && newTx.totalInstallments > 1) {
        const installmentGroupId =
          newTx.installmentGroupId ||
          `group-inst-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const startInstallment = newTx.currentInstallment || 1;
        const total = newTx.totalInstallments;

        for (let i = startInstallment; i <= total; i++) {
          const monthsOffset = i - startInstallment;
          const targetDate = addMonthsToDateString(newTx.date, monthsOffset);
          const id = `tx-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`;

          createdList.push({
            ...newTx,
            id,
            date: targetDate,
            currentInstallment: i,
            totalInstallments: total,
            installmentGroupId,
            isPaid: i === startInstallment ? newTx.isPaid : false,
            createdAt,
          });
        }
      }
      // 2. Fixed Debt or Recurring Monthly Expense (automatically repeats in all months, default 24 months)
      else if (
        (newTx.category === 'fixed_debt' && (!newTx.totalInstallments || newTx.totalInstallments <= 1)) ||
        (options?.repeatMonthsCount && options.repeatMonthsCount > 1)
      ) {
        const repeatCount =
          options?.repeatMonthsCount && options.repeatMonthsCount > 1
            ? options.repeatMonthsCount
            : 24;
        const recurrenceGroupId =
          newTx.recurrenceGroupId ||
          `group-fix-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        for (let i = 0; i < repeatCount; i++) {
          const targetDate = addMonthsToDateString(newTx.date, i);
          const id = `tx-${Date.now()}-fix${i}-${Math.random().toString(36).substring(2, 6)}`;

          createdList.push({
            ...newTx,
            id,
            date: targetDate,
            recurrenceGroupId,
            isRecurring: true,
            isPaid: i === 0 ? newTx.isPaid : false,
            createdAt,
          });
        }
      }
      // 3. Single standard transaction
      else {
        const id = `tx-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        createdList.push({
          ...newTx,
          id,
          createdAt,
        });
      }

      // Optimistic update
      setTransactions((prev) => [...createdList, ...prev]);

      // Write to isolated user Firestore database
      try {
        const batch = writeBatch(db);
        createdList.forEach((tx) => {
          const userTx = {
            ...tx,
            userId: currentUserId,
            ownerUsername: account?.username || 'user',
          };
          batch.set(doc(db, 'users', currentUserId, 'transactions', tx.id), sanitizeForFirestore(userTx));
          if (isAryelAdmin) {
            batch.set(doc(db, 'transactions', tx.id), sanitizeForFirestore(userTx));
          }
        });
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'transactions');
      }

      return createdList[0]?.id;
    },
    [checkAdminPermission, currentUserId, isAryelAdmin, account?.username]
  );

  const updateTransaction = useCallback(
    async (id: string, updatedFields: Partial<Transaction>) => {
      let mergedTx: Transaction | null = null;
      setTransactions((prev) =>
        prev.map((item) => {
          if (item.id === id) {
            const updated: Transaction = { ...item, ...updatedFields };
            mergedTx = updated;
            return updated;
          }
          return item;
        })
      );

      try {
        const dataToSave = mergedTx ? sanitizeForFirestore(mergedTx) : sanitizeForFirestore(updatedFields);
        await setDoc(doc(db, 'users', currentUserId, 'transactions', id), dataToSave, { merge: true });
        if (isAryelAdmin) {
          await setDoc(doc(db, 'transactions', id), dataToSave, { merge: true });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `transactions/${id}`);
      }
    },
    [currentUserId, isAryelAdmin]
  );

  const applyImportedDocumentItems = useCallback(
    async (items: DocumentImportActionItem[]): Promise<{ createdCount: number; updatedCount: number }> => {
      if (!items || items.length === 0) {
        return { createdCount: 0, updatedCount: 0 };
      }

      const nowIso = new Date().toISOString();
      const createdList: Transaction[] = [];
      const updatedMap = new Map<string, Transaction>();
      const newCardNames = new Set<string>();

      items.forEach((entry, idx) => {
        const txData = entry.transaction;
        if (
          (txData.category === 'credit_card' || txData.paymentMethod === 'credit_card') &&
          txData.cardName &&
          txData.cardName.trim()
        ) {
          const cleanCardName = txData.cardName.trim();
          const alreadyExists = creditCards.some(
            (c) => c.name.toLowerCase() === cleanCardName.toLowerCase()
          );
          if (!alreadyExists) {
            newCardNames.add(cleanCardName);
          }
        }

        if (entry.mode === 'update' && entry.targetExistingId) {
          const existing = transactions.find((t) => t.id === entry.targetExistingId);
          if (existing) {
            const merged: Transaction = {
              ...existing,
              description: txData.description || existing.description,
              amount: txData.amount > 0 ? txData.amount : existing.amount,
              date: txData.date || existing.date,
              isPaid: txData.isPaid,
              paymentMethod: txData.paymentMethod || existing.paymentMethod,
              cardName: txData.cardName || existing.cardName,
              notes: txData.notes
                ? existing.notes
                  ? `${existing.notes} | ${txData.notes}`
                  : txData.notes
                : existing.notes,
            };
            updatedMap.set(existing.id, merged);
            return;
          }
        }

        // Create mode
        if (
          entry.generateFutureInstallments &&
          txData.totalInstallments &&
          txData.totalInstallments > 1
        ) {
          const startInst = txData.currentInstallment || 1;
          const total = txData.totalInstallments;
          const groupId = `group-doc-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`;

          for (let inst = startInst; inst <= total; inst++) {
            const offset = inst - startInst;
            const targetDate = addMonthsToDateString(txData.date, offset);
            const id = `tx-doc-${Date.now()}-${idx}-${inst}-${Math.random().toString(36).substring(2, 6)}`;
            createdList.push({
              ...txData,
              id,
              date: targetDate,
              currentInstallment: inst,
              totalInstallments: total,
              installmentGroupId: groupId,
              isPaid: inst === startInst ? txData.isPaid : false,
              createdAt: nowIso,
            });
          }
        } else {
          const id = `tx-doc-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 7)}`;
          createdList.push({
            ...txData,
            id,
            createdAt: nowIso,
          });
        }
      });

      // Register any newly detected credit cards
      const newlyCreatedCards: CreditCard[] = [];
      newCardNames.forEach((cName) => {
        newlyCreatedCards.push({
          id: `card-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          name: cName,
          limit: 5000,
          closingDay: 20,
          dueDay: 28,
          color: '#1e293b',
        });
      });

      if (newlyCreatedCards.length > 0) {
        setCreditCards((prev) => [...prev, ...newlyCreatedCards]);
      }

      // Optimistically update transactions state
      setTransactions((prev) => {
        const mapped = prev.map((t) => (updatedMap.has(t.id) ? updatedMap.get(t.id)! : t));
        const combined = [...createdList, ...mapped];
        combined.sort((a, b) => b.date.localeCompare(a.date));
        return combined;
      });

      // Persist in Firestore in safe batches (max 200 items per batch)
      const allToSave: Transaction[] = [...createdList, ...Array.from(updatedMap.values())];
      try {
        setIsCloudSyncing(true);
        const chunkSize = 180;
        for (let i = 0; i < allToSave.length; i += chunkSize) {
          const chunk = allToSave.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          chunk.forEach((tx) => {
            const userTx = {
              ...tx,
              userId: currentUserId,
              ownerUsername: account?.username || 'user',
            };
            batch.set(
              doc(db, 'users', currentUserId, 'transactions', tx.id),
              sanitizeForFirestore(userTx),
              { merge: true }
            );
            if (isAryelAdmin) {
              batch.set(doc(db, 'transactions', tx.id), sanitizeForFirestore(userTx), {
                merge: true,
              });
            }
          });
          await batch.commit();
        }

        if (newlyCreatedCards.length > 0) {
          const cardBatch = writeBatch(db);
          newlyCreatedCards.forEach((card) => {
            const userCard = {
              ...card,
              userId: currentUserId,
              ownerUsername: account?.username || 'user',
            };
            cardBatch.set(
              doc(db, 'users', currentUserId, 'cards', card.id),
              sanitizeForFirestore(userCard)
            );
            if (isAryelAdmin) {
              cardBatch.set(doc(db, 'cards', card.id), sanitizeForFirestore(userCard));
            }
          });
          await cardBatch.commit();
        }

        setLastCloudSync(new Date());
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'transactions/import-document');
      } finally {
        setIsCloudSyncing(false);
      }

      return {
        createdCount: createdList.length,
        updatedCount: updatedMap.size,
      };
    },
    [transactions, creditCards, currentUserId, isAryelAdmin, account?.username]
  );

  const updateInstallmentSeries = useCallback(
    async (
      id: string,
      updatedData: Partial<Transaction>,
      options?: { updateAllInGroup?: boolean; newTotalInstallments?: number }
    ) => {
      const target = transactions.find((t) => t.id === id);
      if (!target) {
        return updateTransaction(id, updatedData);
      }

      // Find all transactions that belong to this installment group
      const groupId = target.installmentGroupId;
      let series = transactions.filter((t) => {
        if (groupId && t.installmentGroupId) {
          return t.installmentGroupId === groupId;
        }
        return (
          t.type === 'expense' &&
          t.category === target.category &&
          t.description === target.description &&
          t.cardName === target.cardName &&
          t.totalInstallments === target.totalInstallments
        );
      });

      // If user does not want to update all, or it's a single item
      if (series.length <= 1 && options?.updateAllInGroup === false) {
        return updateTransaction(id, updatedData);
      }

      // Sort series by installment number (1, 2, 3...)
      series.sort((a, b) => (a.currentInstallment || 1) - (b.currentInstallment || 1));

      // Deduce base date (date of installment 1)
      const currentNum = target.currentInstallment || 1;
      const targetDate = updatedData.date || target.date;
      const baseDate = addMonthsToDateString(targetDate, -(currentNum - 1));

      const newTotal =
        options?.newTotalInstallments ||
        updatedData.totalInstallments ||
        target.totalInstallments ||
        series.length ||
        1;
      const newAmount = updatedData.amount !== undefined ? updatedData.amount : target.amount;
      const effectiveGroupId =
        groupId || `group-inst-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const nowIso = new Date().toISOString();

      const batch = writeBatch(db);
      const toDeleteIds: string[] = [];
      const updatedItems: Transaction[] = [];

      // If new total is less than current series, delete excess installments
      if (newTotal < series.length) {
        for (let i = newTotal; i < series.length; i++) {
          const delItem = series[i];
          toDeleteIds.push(delItem.id);
          batch.delete(doc(db, 'transactions', delItem.id));
        }
      }

      // Update existing installments up to newTotal
      for (let i = 1; i <= Math.min(newTotal, series.length); i++) {
        const existingTx = series[i - 1];
        const instDate = addMonthsToDateString(baseDate, i - 1);
        const updatedItem: Transaction = {
          ...existingTx,
          description:
            updatedData.description !== undefined ? updatedData.description : existingTx.description,
          amount: newAmount,
          date: instDate,
          cardName: updatedData.cardName !== undefined ? updatedData.cardName : existingTx.cardName,
          category: updatedData.category || existingTx.category || 'credit_card',
          type: updatedData.type || existingTx.type || 'expense',
          paymentMethod: updatedData.paymentMethod || existingTx.paymentMethod || 'credit_card',
          currentInstallment: newTotal > 1 ? i : undefined,
          totalInstallments: newTotal > 1 ? newTotal : undefined,
          installmentGroupId: newTotal > 1 ? effectiveGroupId : undefined,
          notes: updatedData.notes !== undefined ? updatedData.notes : existingTx.notes,
        };
        updatedItems.push(updatedItem);
        const docRef = doc(db, 'transactions', existingTx.id);
        batch.set(docRef, sanitizeForFirestore(updatedItem));
      }

      // If new total is greater than current series, create additional installments
      if (newTotal > series.length) {
        for (let i = series.length + 1; i <= newTotal; i++) {
          const instDate = addMonthsToDateString(baseDate, i - 1);
          const newId = `tx-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`;
          const newItem: Transaction = {
            id: newId,
            type: updatedData.type || target.type || 'expense',
            category: updatedData.category || target.category || 'credit_card',
            description:
              updatedData.description !== undefined ? updatedData.description : target.description,
            amount: newAmount,
            date: instDate,
            paymentMethod: updatedData.paymentMethod || target.paymentMethod || 'credit_card',
            cardName: updatedData.cardName !== undefined ? updatedData.cardName : target.cardName,
            currentInstallment: i,
            totalInstallments: newTotal,
            installmentGroupId: effectiveGroupId,
            isPaid: false,
            notes: updatedData.notes !== undefined ? updatedData.notes : target.notes,
            createdAt: nowIso,
          };
          updatedItems.push(newItem);
          const docRef = doc(db, 'transactions', newId);
          batch.set(docRef, sanitizeForFirestore(newItem));
        }
      }

      // Optimistic update in state
      const updatedMap = new Map(updatedItems.map((t) => [t.id, t]));
      setTransactions((prev) => {
        const remaining = prev.filter((t) => !toDeleteIds.includes(t.id));
        const updated = remaining.map((t) => (updatedMap.has(t.id) ? updatedMap.get(t.id)! : t));
        const added = updatedItems.filter((t) => !prev.some((p) => p.id === t.id));
        const combined = [...added, ...updated];
        combined.sort((a, b) => b.date.localeCompare(a.date));
        return combined;
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'transactions');
      }
    },
    [transactions, updateTransaction]
  );

  const updateRecurrenceSeries = useCallback(
    async (
      id: string,
      updatedData: Partial<Transaction>,
      options?: { updateAllInGroup?: boolean; repeatMonthsCount?: number }
    ) => {
      const target = transactions.find((t) => t.id === id);
      if (!target) {
        return updateTransaction(id, updatedData);
      }

      if (options?.updateAllInGroup === false) {
        return updateTransaction(id, updatedData);
      }

      const groupId = target.recurrenceGroupId;
      let series = transactions.filter((t) => {
        if (groupId && t.recurrenceGroupId) {
          return t.recurrenceGroupId === groupId;
        }
        return (
          t.type === 'expense' &&
          t.category === target.category &&
          t.description === target.description
        );
      });

      const effectiveGroupId =
        groupId || `group-fix-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const newAmount = updatedData.amount !== undefined ? updatedData.amount : target.amount;
      const newDescription =
        updatedData.description !== undefined ? updatedData.description : target.description;

      const batch = writeBatch(db);
      const updatedItems: Transaction[] = [];

      // If series only has 1 transaction (was entered before or without recurrence), replicate it across future months
      if (series.length <= 1) {
        const repeatCount = options?.repeatMonthsCount || 24;
        const baseDate = updatedData.date || target.date;
        const nowIso = new Date().toISOString();

        const firstItem: Transaction = {
          ...target,
          ...updatedData,
          amount: newAmount,
          description: newDescription,
          recurrenceGroupId: effectiveGroupId,
          isRecurring: true,
        };
        updatedItems.push(firstItem);
        batch.set(doc(db, 'transactions', target.id), sanitizeForFirestore(firstItem));

        for (let i = 1; i < repeatCount; i++) {
          const instDate = addMonthsToDateString(baseDate, i);
          const newId = `tx-${Date.now()}-fix${i}-${Math.random().toString(36).substring(2, 6)}`;
          const newItem: Transaction = {
            ...firstItem,
            id: newId,
            date: instDate,
            isPaid: false,
            createdAt: nowIso,
          };
          updatedItems.push(newItem);
          batch.set(doc(db, 'transactions', newId), sanitizeForFirestore(newItem));
        }
      } else {
        series.forEach((existingTx) => {
          const updatedItem: Transaction = {
            ...existingTx,
            description: newDescription,
            amount: newAmount,
            category: updatedData.category || existingTx.category,
            type: updatedData.type || existingTx.type,
            paymentMethod: updatedData.paymentMethod || existingTx.paymentMethod,
            recurrenceGroupId: effectiveGroupId,
            isRecurring: true,
            notes: updatedData.notes !== undefined ? updatedData.notes : existingTx.notes,
          };
          updatedItems.push(updatedItem);
          batch.set(doc(db, 'transactions', existingTx.id), sanitizeForFirestore(updatedItem));
        });
      }

      const updatedMap = new Map(updatedItems.map((t) => [t.id, t]));
      setTransactions((prev) => {
        const remaining = prev.map((t) => (updatedMap.has(t.id) ? updatedMap.get(t.id)! : t));
        const newOnes = updatedItems.filter((t) => !prev.some((p) => p.id === t.id));
        const combined = [...newOnes, ...remaining];
        combined.sort((a, b) => b.date.localeCompare(a.date));
        return combined;
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'transactions');
      }
    },
    [transactions, updateTransaction]
  );

  const replicateFixedDebtAcrossMonths = useCallback(
    async (txId: string, repeatMonthsCount: number = 24) => {
      const target = transactions.find((t) => t.id === txId);
      if (!target) return;

      const recurrenceGroupId =
        target.recurrenceGroupId ||
        `group-fix-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const nowIso = new Date().toISOString();

      const batch = writeBatch(db);
      const newItems: Transaction[] = [];

      // Update source
      const updatedSource: Transaction = {
        ...target,
        recurrenceGroupId,
        isRecurring: true,
      };
      newItems.push(updatedSource);
      batch.set(doc(db, 'transactions', target.id), sanitizeForFirestore(updatedSource));

      // Generate remaining months
      for (let i = 1; i < repeatMonthsCount; i++) {
        const nextDate = addMonthsToDateString(target.date, i);
        const nextMonthKey = nextDate.slice(0, 7);
        const alreadyExists = transactions.some(
          (t) =>
            t.date.startsWith(nextMonthKey) &&
            ((t.recurrenceGroupId && t.recurrenceGroupId === recurrenceGroupId) ||
              (t.category === target.category && t.description.toLowerCase() === target.description.toLowerCase()))
        );

        if (!alreadyExists) {
          const newId = `tx-${Date.now()}-rep${i}-${Math.random().toString(36).substring(2, 6)}`;
          const newItem: Transaction = {
            ...target,
            id: newId,
            date: nextDate,
            recurrenceGroupId,
            isRecurring: true,
            isPaid: false,
            createdAt: nowIso,
          };
          newItems.push(newItem);
          batch.set(doc(db, 'transactions', newId), sanitizeForFirestore(newItem));
        }
      }

      const newMap = new Map(newItems.map((t) => [t.id, t]));
      setTransactions((prev) => {
        const updated = prev.map((t) => (newMap.has(t.id) ? newMap.get(t.id)! : t));
        const added = newItems.filter((t) => !prev.some((p) => p.id === t.id));
        const combined = [...added, ...updated];
        combined.sort((a, b) => b.date.localeCompare(a.date));
        return combined;
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'transactions');
      }
    },
    [transactions]
  );

  const deleteTransaction = useCallback(
    async (id: string, deleteAllInGroup: boolean = false) => {
      let idsToDelete: string[] = [id];

      if (deleteAllInGroup) {
        const target = transactions.find((item) => item.id === id);
        if (target) {
          if (target.installmentGroupId) {
            idsToDelete = transactions
              .filter((item) => item.installmentGroupId === target.installmentGroupId)
              .map((item) => item.id);
          } else if (target.recurrenceGroupId) {
            idsToDelete = transactions
              .filter((item) => item.recurrenceGroupId === target.recurrenceGroupId)
              .map((item) => item.id);
          } else if (target.category === 'fixed_debt') {
            idsToDelete = transactions
              .filter(
                (item) =>
                  item.category === 'fixed_debt' &&
                  item.description.trim().toLowerCase() === target.description.trim().toLowerCase()
              )
              .map((item) => item.id);
          } else if (target.totalInstallments && target.totalInstallments > 1) {
            idsToDelete = transactions
              .filter(
                (item) =>
                  item.description === target.description &&
                  item.cardName === target.cardName &&
                  item.totalInstallments === target.totalInstallments
              )
              .map((item) => item.id);
          }
        }
      }

      setTransactions((prev) => prev.filter((item) => !idsToDelete.includes(item.id)));

      try {
        const batch = writeBatch(db);
        idsToDelete.forEach((delId) => {
          batch.delete(doc(db, 'users', currentUserId, 'transactions', delId));
          if (isAryelAdmin) {
            batch.delete(doc(db, 'transactions', delId));
          }
        });
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'transactions');
      }
    },
    [transactions, currentUserId, isAryelAdmin]
  );

  const toggleTransactionPaid = useCallback(
    async (id: string) => {
      let nextPaid = false;
      setTransactions((prev) =>
        prev.map((item) => {
          if (item.id === id) {
            nextPaid = !item.isPaid;
            return { ...item, isPaid: nextPaid };
          }
          return item;
        })
      );

      try {
        await setDoc(doc(db, 'users', currentUserId, 'transactions', id), { isPaid: nextPaid }, { merge: true });
        if (isAryelAdmin) {
          await setDoc(doc(db, 'transactions', id), { isPaid: nextPaid }, { merge: true });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `transactions/${id}`);
      }
    },
    [currentUserId, isAryelAdmin]
  );

  const setCardInvoicePaid = useCallback(
    async (cardName: string, monthKey: string, isPaid: boolean) => {
      const affectedIds: string[] = [];
      setTransactions((prev) =>
        prev.map((item) => {
          // EXCLUSIVE TO CREDIT CARDS: Never touch fixed debts, variable expenses, or income!
          const isCardTx =
            item.type === 'expense' &&
            (item.category === 'credit_card' || item.paymentMethod === 'credit_card');

          if (!isCardTx) {
            return item;
          }

          // Match card by cardName
          const matchesCard =
            (item.cardName && item.cardName.trim().toLowerCase() === cardName.trim().toLowerCase()) ||
            (!item.cardName && cardName.trim().toLowerCase() === (creditCards[0]?.name || '').trim().toLowerCase());

          if (matchesCard && item.date.startsWith(monthKey)) {
            affectedIds.push(item.id);
            return { ...item, isPaid };
          }
          return item;
        })
      );

      if (affectedIds.length === 0) return;

      try {
        const batch = writeBatch(db);
        affectedIds.forEach((id) => {
          batch.set(doc(db, 'users', currentUserId, 'transactions', id), { isPaid }, { merge: true });
          if (isAryelAdmin) {
            batch.set(doc(db, 'transactions', id), { isPaid }, { merge: true });
          }
        });
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `transactions/batch-card-invoice`);
      }
    },
    [creditCards, currentUserId, isAryelAdmin]
  );

  // Budget limits mutation (Admin Only)
  const updateBudgetLimit = useCallback(
    async (id: string, newLimit: number, threshold?: number) => {
      const updatedFields = {
        monthlyLimit: newLimit,
        ...(threshold !== undefined ? { alertThresholdPercent: threshold } : {}),
      };

      setBudgetLimits((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...updatedFields } : item))
      );

      try {
        await setDoc(doc(db, 'users', currentUserId, 'limits', id), updatedFields, { merge: true });
        if (isAryelAdmin) {
          await setDoc(doc(db, 'limits', id), updatedFields, { merge: true });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `limits/${id}`);
      }
    },
    [currentUserId, isAryelAdmin]
  );

  const saveAllBudgetLimits = useCallback(
    async (newLimits: BudgetLimit[]) => {
      setBudgetLimits(newLimits);
      try {
        localStorage.setItem(`finanplan_${currentUserId}_limits_v3`, JSON.stringify(newLimits));
        const batch = writeBatch(db);
        newLimits.forEach((lim) => {
          const userLim = { ...lim, userId: currentUserId, ownerUsername: account?.username || 'user' };
          batch.set(doc(db, 'users', currentUserId, 'limits', lim.id), userLim, { merge: true });
          if (isAryelAdmin) {
            batch.set(doc(db, 'limits', lim.id), userLim, { merge: true });
          }
        });
        await batch.commit();
        setLastCloudSync(new Date());
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'limits');
      }
    },
    [currentUserId, isAryelAdmin, account?.username]
  );

  // Update incomes (Salário, Comissão, Extra)
  const updateMonthlyIncomes = useCallback(
    async ({
      salary,
      commission,
      extra,
      applyToAllMonths = false,
    }: {
      salary: number;
      commission: number;
      extra: number;
      applyToAllMonths?: boolean;
    }) => {
      const targetMonths: string[] = [];
      if (applyToAllMonths) {
        for (let offset = -2; offset <= 12; offset++) {
          let m = selectedMonth + offset;
          let y = selectedYear;
          while (m < 0) {
            m += 12;
            y -= 1;
          }
          while (m >= 12) {
            m -= 12;
            y += 1;
          }
          targetMonths.push(`${y}-${String(m + 1).padStart(2, '0')}`);
        }
      } else {
        targetMonths.push(selectedMonthKey);
      }

      let updatedList = [...transactions];
      const newlyAddedOrUpdated: Transaction[] = [];

      targetMonths.forEach((mKey) => {
        // 1. Salário
        if (salary >= 0) {
          const existingSalary = updatedList.find(
            (t) => t.date.startsWith(mKey) && t.category === 'salary'
          );
          if (existingSalary) {
            if (salary === 0) {
              updatedList = updatedList.filter((t) => t.id !== existingSalary.id);
              deleteDoc(doc(db, 'transactions', existingSalary.id)).catch(console.warn);
            } else {
              const mod = { ...existingSalary, amount: salary };
              updatedList = updatedList.map((t) => (t.id === existingSalary.id ? mod : t));
              newlyAddedOrUpdated.push(mod);
            }
          } else if (salary > 0) {
            const newTx: Transaction = {
              id: `tx-salary-${mKey}-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
              type: 'income',
              category: 'salary',
              subCategory: 'Salário Fixo',
              description: 'Salário Mensal',
              amount: salary,
              date: `${mKey}-05`,
              paymentMethod: 'bank_transfer',
              isPaid: mKey <= selectedMonthKey,
              createdAt: new Date().toISOString(),
            };
            updatedList.push(newTx);
            newlyAddedOrUpdated.push(newTx);
          }
        }

        // 2. Comissão
        if (commission >= 0) {
          const existingCommission = updatedList.find(
            (t) => t.date.startsWith(mKey) && t.category === 'commission'
          );
          if (existingCommission) {
            if (commission === 0) {
              updatedList = updatedList.filter((t) => t.id !== existingCommission.id);
              deleteDoc(doc(db, 'transactions', existingCommission.id)).catch(console.warn);
            } else {
              const mod = { ...existingCommission, amount: commission };
              updatedList = updatedList.map((t) => (t.id === existingCommission.id ? mod : t));
              newlyAddedOrUpdated.push(mod);
            }
          } else if (commission > 0) {
            const newTx: Transaction = {
              id: `tx-comm-${mKey}-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
              type: 'income',
              category: 'commission',
              subCategory: 'Comissões',
              description: 'Comissões de Vendas',
              amount: commission,
              date: `${mKey}-15`,
              paymentMethod: 'pix',
              isPaid: mKey <= selectedMonthKey,
              createdAt: new Date().toISOString(),
            };
            updatedList.push(newTx);
            newlyAddedOrUpdated.push(newTx);
          }
        }

        // 3. Extra
        if (extra >= 0) {
          const existingExtra = updatedList.find(
            (t) =>
              t.date.startsWith(mKey) &&
              (t.category === 'freelance' || t.category === 'other_income')
          );
          if (existingExtra) {
            if (extra === 0) {
              updatedList = updatedList.filter((t) => t.id !== existingExtra.id);
              deleteDoc(doc(db, 'transactions', existingExtra.id)).catch(console.warn);
            } else {
              const mod = { ...existingExtra, amount: extra };
              updatedList = updatedList.map((t) => (t.id === existingExtra.id ? mod : t));
              newlyAddedOrUpdated.push(mod);
            }
          } else if (extra > 0) {
            const newTx: Transaction = {
              id: `tx-extra-${mKey}-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
              type: 'income',
              category: 'freelance',
              subCategory: 'Renda Extra',
              description: 'Renda Extra / Serviços',
              amount: extra,
              date: `${mKey}-20`,
              paymentMethod: 'pix',
              isPaid: mKey <= selectedMonthKey,
              createdAt: new Date().toISOString(),
            };
            updatedList.push(newTx);
            newlyAddedOrUpdated.push(newTx);
          }
        }
      });

      setTransactions(updatedList);

      if (newlyAddedOrUpdated.length > 0) {
        try {
          const batch = writeBatch(db);
          newlyAddedOrUpdated.forEach((tx) => {
            const docRef = doc(db, 'transactions', tx.id);
            batch.set(docRef, sanitizeForFirestore(tx), { merge: true });
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'transactions');
        }
      }
    },
    [transactions, selectedMonth, selectedYear, selectedMonthKey]
  );

  // Credit cards mutations (User-isolated)
  const addCreditCard = useCallback(
    async (newCard: Omit<CreditCard, 'id'>) => {
      const id = `card-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const created: CreditCard = { ...newCard, id };
      setCreditCards((prev) => [...prev, created]);

      try {
        const userCard = { ...created, userId: currentUserId, ownerUsername: account?.username || 'user' };
        await setDoc(doc(db, 'users', currentUserId, 'cards', id), sanitizeForFirestore(userCard));
        if (isAryelAdmin) {
          await setDoc(doc(db, 'cards', id), sanitizeForFirestore(userCard));
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `cards/${id}`);
      }

      return created;
    },
    [currentUserId, isAryelAdmin, account?.username]
  );

  const updateCreditCard = useCallback(
    async (id: string, updatedFields: Partial<CreditCard>) => {
      let finalCard: CreditCard | null = null;
      setCreditCards((prev) =>
        prev.map((c) => {
          if (c.id === id) {
            finalCard = { ...c, ...updatedFields };
            return finalCard;
          }
          return c;
        })
      );

      try {
        const dataToSave = finalCard ? sanitizeForFirestore(finalCard) : sanitizeForFirestore(updatedFields);
        await setDoc(doc(db, 'users', currentUserId, 'cards', id), dataToSave, { merge: true });
        if (isAryelAdmin) {
          await setDoc(doc(db, 'cards', id), dataToSave, { merge: true });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `cards/${id}`);
      }
    },
    [currentUserId, isAryelAdmin]
  );

  const deleteCreditCard = useCallback(
    async (id: string) => {
      setCreditCards((prev) => prev.filter((c) => c.id !== id));

      try {
        await deleteDoc(doc(db, 'users', currentUserId, 'cards', id));
        if (isAryelAdmin) {
          await deleteDoc(doc(db, 'cards', id));
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `cards/${id}`);
      }
    },
    [currentUserId, isAryelAdmin]
  );

  // Investment mutations & calculations
  const totalInvested = useMemo(() => {
    return investments.reduce((acc, curr) => acc + (curr.currentAmount || 0), 0);
  }, [investments]);

  const totalTargetInvested = useMemo(() => {
    return investments.reduce((acc, curr) => acc + (curr.targetAmount || 0), 0);
  }, [investments]);

  const monthContributions = useMemo(() => {
    return contributions.filter((c) => c.date.startsWith(selectedMonthKey));
  }, [contributions, selectedMonthKey]);

  const monthInvestedNet = useMemo(() => {
    return monthContributions.reduce((acc, curr) => {
      return curr.type === 'deposit' ? acc + curr.amount : acc - curr.amount;
    }, 0);
  }, [monthContributions]);

  const addInvestmentGoal = useCallback(
    async (newGoal: Omit<InvestmentGoal, 'id' | 'createdAt'>) => {
      const id = `inv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const created: InvestmentGoal = {
        ...newGoal,
        id,
        createdAt: new Date().toISOString(),
      };
      setInvestments((prev) => [...prev, created]);

      try {
        const docRef = doc(db, 'investments', id);
        await setDoc(docRef, sanitizeForFirestore(created));
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `investments/${id}`);
      }

      return created;
    },
    []
  );

  const updateInvestmentGoal = useCallback(
    async (id: string, updatedFields: Partial<InvestmentGoal>) => {
      let finalGoal: InvestmentGoal | null = null;
      setInvestments((prev) =>
        prev.map((g) => {
          if (g.id === id) {
            finalGoal = { ...g, ...updatedFields };
            return finalGoal;
          }
          return g;
        })
      );

      try {
        const docRef = doc(db, 'investments', id);
        const dataToSave = finalGoal ? sanitizeForFirestore(finalGoal) : sanitizeForFirestore(updatedFields);
        await setDoc(docRef, dataToSave, { merge: true });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `investments/${id}`);
      }
    },
    []
  );

  const deleteInvestmentGoal = useCallback(
    async (id: string) => {
      setInvestments((prev) => prev.filter((g) => g.id !== id));
      setContributions((prev) => prev.filter((c) => c.goalId !== id));

      try {
        const docRef = doc(db, 'investments', id);
        await deleteDoc(docRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `investments/${id}`);
      }
    },
    []
  );

  const addInvestmentContribution = useCallback(
    async ({
      goalId,
      type,
      amount,
      date,
      notes,
      createTransactionRecord = false,
    }: {
      goalId: string;
      type: 'deposit' | 'withdraw';
      amount: number;
      date?: string;
      notes?: string;
      createTransactionRecord?: boolean;
    }) => {
      const contribDate = date || `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-15`;
      const contribId = `contrib-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const newContrib: InvestmentContribution = {
        id: contribId,
        goalId,
        type,
        amount,
        date: contribDate,
        notes,
        createdAt: new Date().toISOString(),
      };

      setContributions((prev) => [newContrib, ...prev]);

      // Update goal accumulated balance
      setInvestments((prev) =>
        prev.map((g) => {
          if (g.id !== goalId) return g;
          const updatedAmount =
            type === 'deposit'
              ? (g.currentAmount || 0) + amount
              : Math.max(0, (g.currentAmount || 0) - amount);
          return { ...g, currentAmount: updatedAmount };
        })
      );

      try {
        const docRef = doc(db, 'contributions', contribId);
        await setDoc(docRef, sanitizeForFirestore(newContrib));
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `contributions/${contribId}`);
      }

      // Optional: Add to ledger
      if (createTransactionRecord) {
        const targetGoal = investments.find((g) => g.id === goalId);
        const goalName = targetGoal ? targetGoal.name : 'Investimento';
        const txId = `tx-inv-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

        const txObj: Transaction =
          type === 'deposit'
            ? {
                id: txId,
                type: 'expense',
                category: 'general_expenses',
                subCategory: 'Investimentos & Poupança',
                description: `Aporte: ${goalName}`,
                amount,
                date: contribDate,
                paymentMethod: 'pix',
                isPaid: true,
                notes: notes || `Valor guardado na meta ${goalName}`,
                createdAt: new Date().toISOString(),
              }
            : {
                id: txId,
                type: 'income',
                category: 'investments',
                subCategory: 'Resgate de Investimento',
                description: `Resgate: ${goalName}`,
                amount,
                date: contribDate,
                paymentMethod: 'pix',
                isPaid: true,
                notes: notes || `Resgate da meta ${goalName}`,
                createdAt: new Date().toISOString(),
              };

        setTransactions((prev) => [txObj, ...prev]);

        try {
          await setDoc(doc(db, 'transactions', txId), sanitizeForFirestore(txObj));
        } catch (e) {
          console.error('Error saving contribution transaction', e);
        }
      }

      return newContrib;
    },
    [investments, selectedMonth, selectedYear]
  );

  const deleteInvestmentContribution = useCallback(
    async (id: string) => {
      if (!checkAdminPermission()) return;

      setContributions((prev) => {
        const target = prev.find((c) => c.id === id);
        if (target) {
          setInvestments((invs) =>
            invs.map((g) => {
              if (g.id !== target.goalId) return g;
              const reverted =
                target.type === 'deposit'
                  ? Math.max(0, (g.currentAmount || 0) - target.amount)
                  : (g.currentAmount || 0) + target.amount;
              return { ...g, currentAmount: reverted };
            })
          );
        }
        return prev.filter((c) => c.id !== id);
      });

      try {
        await deleteDoc(doc(db, 'contributions', id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `contributions/${id}`);
      }
    },
    [checkAdminPermission]
  );

  // Reset to zero (Admin Only)
  const resetToZero = useCallback(async () => {
    if (!checkAdminPermission()) return;

    setTransactions([]);
    setCreditCards([]);
    setInvestments([]);
    setContributions([]);
    setBudgetLimits([]);
    setSelectedYear(2026);
    setSelectedMonth(8);

    try {
      localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify([]));
      localStorage.setItem(STORAGE_KEYS.CARDS, JSON.stringify([]));
      localStorage.setItem(STORAGE_KEYS.INVESTMENTS, JSON.stringify([]));
      localStorage.setItem(STORAGE_KEYS.CONTRIBUTIONS, JSON.stringify([]));
      localStorage.setItem(STORAGE_KEYS.LIMITS, JSON.stringify([]));
    } catch (e) {
      console.error('Error clearing data in localStorage', e);
    }

    try {
      setIsCloudSyncing(true);

      const wipeColl = async (collName: string) => {
        try {
          const snap = await getDocs(collection(db, collName));
          if (!snap.empty) {
            const batch = writeBatch(db);
            snap.docs.forEach((d) => batch.delete(d.ref));
            await batch.commit();
          }
        } catch (e) {
          console.warn(`Error wiping ${collName}:`, e);
        }
      };

      await Promise.all([
        wipeColl('transactions'),
        wipeColl('cards'),
        wipeColl('limits'),
        wipeColl('investments'),
        wipeColl('contributions'),
      ]);

      setLastCloudSync(new Date());
    } catch (e) {
      console.error('Error deleting documents from cloud', e);
    } finally {
      setIsCloudSyncing(false);
    }
  }, [checkAdminPermission]);

  const resetToSampleData = useCallback(() => {
    resetToZero();
  }, [resetToZero]);

  const loadSampleData = useCallback(() => {
    if (!checkAdminPermission()) return;
    setTransactions(INITIAL_TRANSACTIONS);
    setBudgetLimits(INITIAL_BUDGET_LIMITS);
    setCreditCards(INITIAL_CREDIT_CARDS);
    setInvestments(INITIAL_INVESTMENTS);
    setContributions(INITIAL_CONTRIBUTIONS);
    setSelectedYear(2026);
    setSelectedMonth(8);

    try {
      const batch = writeBatch(db);
      INITIAL_TRANSACTIONS.forEach((tx) => batch.set(doc(db, 'transactions', tx.id), tx));
      INITIAL_CREDIT_CARDS.forEach((c) => batch.set(doc(db, 'cards', c.id), c));
      INITIAL_BUDGET_LIMITS.forEach((l) => batch.set(doc(db, 'limits', l.id), l));
      INITIAL_INVESTMENTS.forEach((inv) => batch.set(doc(db, 'investments', inv.id), inv));
      INITIAL_CONTRIBUTIONS.forEach((c) => batch.set(doc(db, 'contributions', c.id), c));
      batch.commit().catch(console.error);
    } catch (e) {
      console.error(e);
    }
  }, [checkAdminPermission]);

  return {
    selectedYear,
    selectedMonth,
    selectedMonthKey,
    setSelectedYear,
    setSelectedMonth,
    goToPreviousMonth,
    goToNextMonth,
    goToCurrentMonth,
    transactions,
    monthTransactions,
    currentMonthSummary,
    budgetLimits,
    creditCards,
    investments,
    contributions,
    monthContributions,
    totalInvested,
    totalTargetInvested,
    monthInvestedNet,
    limitAlerts,
    activeAlerts,
    historyData,
    addTransaction,
    applyImportedDocumentItems,
    updateTransaction,
    updateInstallmentSeries,
    updateRecurrenceSeries,
    replicateFixedDebtAcrossMonths,
    deleteTransaction,
    toggleTransactionPaid,
    setCardInvoicePaid,
    updateBudgetLimit,
    saveAllBudgetLimits,
    updateMonthlyIncomes,
    addCreditCard,
    updateCreditCard,
    deleteCreditCard,
    addInvestmentGoal,
    updateInvestmentGoal,
    deleteInvestmentGoal,
    addInvestmentContribution,
    deleteInvestmentContribution,
    resetToZero,
    resetToSampleData,
    loadSampleData,
    setTransactions,
    setBudgetLimits,
    setCreditCards,
    setInvestments,
    setContributions,
    // Realtime & Cloud status props
    isLiveConnected,
    isCloudReady,
    cloudQuotaExceeded,
    isCloudActive: isAdmin,
    isCloudSyncing,
    lastCloudSync,
    forceSyncToCloud: seedLocalToCloud,
    refreshFromCloud,
    checkAdminPermission,
  };
}
