export type StoreClassification = 'Excelente' | 'Buena' | 'Regular' | 'Baja';

export type StoreAnalytics = {
  classification: StoreClassification;
  totalSold: number;
  visitCount: number;
  averageTicket: number;
  lastSaleDate: string | null;
  lastVisitDate: string | null;
  daysWithoutVisit: number;
  favoriteProducts: string[];
  averagePurchase: number;
  warning: string | null;
};

type StoreHistoryLike = {
  total?: number | null;
  created_at?: string | null;
  visit_date?: string | null;
  visited_at?: string | null;
  date?: string | null;
  sale_date?: string | null;
  product_name?: string | null;
  product_id?: string | null;
  product?: string | null;
  quantity?: number | null;
  units?: number | null;
  amount?: number | null;
  total_amount?: number | null;
  total_price?: number | null;
  subtotal?: number | null;
  sales_count?: number | null;
};

type StoreVisitLike = {
  id?: string;
  created_at?: string | null;
  updated_at?: string | null;
  visit_date?: string | null;
  visited_at?: string | null;
  date?: string | null;
  status?: string | null;
};

const classificationThresholds = {
  Excelente: 0.85,
  Buena: 0.6,
  Regular: 0.35,
  Baja: 0,
} as const;

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function roundCurrency(value: number) {
  return Number(value.toFixed(2));
}

export function classifyStoreByHistory(history: StoreHistoryLike[] = []): StoreClassification {
  const totalSales = history.filter((entry) => typeof entry.total === 'number' && entry.total > 0).length;
  const totalValue = history.reduce((sum, entry) => sum + (typeof entry.total === 'number' ? entry.total : 0), 0);
  const recentScore = totalSales > 0 ? Math.min(1, totalValue / Math.max(1, totalSales * 1500)) : 0;
  if (recentScore >= classificationThresholds.Excelente) return 'Excelente';
  if (recentScore >= classificationThresholds.Buena) return 'Buena';
  if (recentScore >= classificationThresholds.Regular) return 'Regular';
  return 'Baja';
}

export function buildStoreAnalytics({
  history = [],
  visits = [],
  products = [],
  referenceDate = new Date(),
}: {
  history?: StoreHistoryLike[];
  visits?: StoreVisitLike[];
  products?: Array<{ name?: string | null; product_name?: string | null; product?: string | null }>;
  referenceDate?: Date;
}): StoreAnalytics {
  const completedVisits = visits.filter((visit) => {
    const status = (visit.status ?? '').toLowerCase();
    return status === 'cerrada' || status === 'completada' || status === 'completed' || status === 'closed';
  });

  const sortedVisits = [...completedVisits].sort((left, right) => {
    const leftDate = parseDate(left.visit_date ?? left.visited_at ?? left.updated_at ?? left.created_at) ?? new Date(0);
    const rightDate = parseDate(right.visit_date ?? right.visited_at ?? right.updated_at ?? right.created_at) ?? new Date(0);
    return rightDate.getTime() - leftDate.getTime();
  });

  const sortedSales = [...history].sort((left, right) => {
    const leftDate = parseDate(left.sale_date ?? left.created_at ?? left.date ?? left.visit_date) ?? new Date(0);
    const rightDate = parseDate(right.sale_date ?? right.created_at ?? right.date ?? right.visit_date) ?? new Date(0);
    return rightDate.getTime() - leftDate.getTime();
  });

  const totalSold = roundCurrency(history.reduce((sum, entry) => sum + (typeof entry.total === 'number' ? entry.total : 0), 0));
  const visitCount = completedVisits.length;
  const averageTicket = visitCount > 0 ? roundCurrency(totalSold / visitCount) : 0;
  const lastSaleDate = sortedSales[0] ? parseDate(sortedSales[0].sale_date ?? sortedSales[0].created_at ?? sortedSales[0].date ?? sortedSales[0].visit_date)?.toISOString() ?? null : null;
  const lastVisitDate = sortedVisits[0] ? parseDate(sortedVisits[0].visit_date ?? sortedVisits[0].visited_at ?? sortedVisits[0].updated_at ?? sortedVisits[0].created_at)?.toISOString() ?? null : null;

  const lastVisit = sortedVisits[0] ? parseDate(sortedVisits[0].visit_date ?? sortedVisits[0].visited_at ?? sortedVisits[0].updated_at ?? sortedVisits[0].created_at) : null;
  const daysWithoutVisit = lastVisit ? Math.max(0, Math.floor((referenceDate.getTime() - lastVisit.getTime()) / (1000 * 60 * 60 * 24))) : 0;

  const favoriteProducts = products
    .map((product) => product.name ?? product.product_name ?? product.product ?? null)
    .filter(Boolean)
    .slice(0, 3) as string[];

  const averagePurchase = history.length > 0 ? roundCurrency(totalSold / history.length) : 0;

  return {
    classification: classifyStoreByHistory(history),
    totalSold,
    visitCount,
    averageTicket,
    lastSaleDate,
    lastVisitDate,
    daysWithoutVisit,
    favoriteProducts,
    averagePurchase,
    warning: daysWithoutVisit >= 14 ? 'Advertencia: tienda sin visita por varios días.' : null,
  };
}
