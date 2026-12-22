import type {
  DateRangeFilter,
  EnterpriseWorkspaceData,
  OrgOrder,
} from '../types/enterprise.ts';

export function filterByDateRange<T extends { createdAt: string }>(
  records: T[],
  filter: DateRangeFilter,
  dateAccessor?: (item: T) => string,
): T[] {
  if (filter.preset === 'all') return records;
  const now = new Date();
  let startMs = 0;
  let endMs = Number.MAX_SAFE_INTEGER;

  if (filter.preset === 'today') {
    startMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  } else if (filter.preset === 'week') {
    startMs = now.getTime() - 7 * 86_400_000;
  } else if (filter.preset === 'month') {
    startMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  } else if (filter.preset === 'quarter') {
    const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
    startMs = new Date(now.getFullYear(), qStartMonth, 1).getTime();
  } else if (filter.preset === 'year') {
    startMs = new Date(now.getFullYear(), 0, 1).getTime();
  } else if (filter.preset === 'custom') {
    if (filter.startDate) {
      const parsed = new Date(`${filter.startDate}T00:00:00`).getTime();
      if (!Number.isNaN(parsed)) startMs = parsed;
    }
    if (filter.endDate) {
      const parsed = new Date(`${filter.endDate}T23:59:59`).getTime();
      if (!Number.isNaN(parsed)) endMs = parsed;
    }
  }

  return records.filter((item) => {
    const raw = dateAccessor ? dateAccessor(item) : item.createdAt;
    const ms = new Date(raw).getTime();
    if (Number.isNaN(ms)) return true;
    return ms >= startMs && ms <= endMs;
  });
}

export interface ComputedBusinessIntelligence {
  executive: {
    totalRevenueCents: number;
    totalExpensesCents: number;
    cogsCents: number;
    grossProfitCents: number;
    grossMarginPct: number;
    netProfitCents: number;
    taxCollectedCents: number;
    refundsCents: number;
    cashFlowCents: number;
    outstandingInvoicesCents: number;
    ordersReceived: number;
    ordersCompleted: number;
    ordersPending: number;
    ordersCancelled: number;
    ordersReturned: number;
    deliveryOnTimeRatePct: number | null;
    delayedShipments: number;
    inventoryValueCents: number;
    lowStockCount: number;
    customerCount: number;
    repeatCustomerCount: number;
    openTasksCount: number;
  };
  products: Array<{
    id: string;
    sku: string;
    name: string;
    category: string;
    stockQty: number;
    availableQty: number;
    incomingQty: number;
    unitsSold: number;
    revenueCents: number;
    costTotalCents: number;
    profitCents: number;
    marginPct: number;
    returnQty: number;
    returnRatePct: number;
    demandTag: 'Best Seller' | 'High Margin' | 'Slow Moving' | 'Low Margin' | 'Standard';
    shortageForecastDays: number | null;
    suggestedReorderQty: number;
  }>;
  orders: {
    averageOrderValueCents: number;
    averageFulfilmentHours: number | null;
    byStatus: Record<string, number>;
    bySource: Array<{ source: string; count: number; revenueCents: number }>;
  };
  customers: Array<{
    id: string;
    name: string;
    email: string;
    company: string;
    totalOrders: number;
    totalSpentCents: number;
    avgOrderValueCents: number;
    isRepeat: boolean;
    segment: string;
  }>;
  expensesByCategory: Array<{ category: string; amountCents: number; pct: number }>;
  salesTrend: Array<{ label: string; revenueCents: number; expenseCents: number }>;
  dataClassifications: {
    revenue: 'confirmed' | 'sample' | 'missing';
    grossProfit: 'confirmed' | 'estimate' | 'sample' | 'missing';
    shortageForecast: 'forecast' | 'missing';
    deliveryRate: 'confirmed' | 'missing';
  };
  filterOptions: {
    categories: string[];
    warehouses: string[];
    sources: string[];
  };
  sampleDataDetected: boolean;
  warnings: string[];
}

export function computeBusinessIntelligence(
  data: EnterpriseWorkspaceData,
  filter: DateRangeFilter = { preset: 'all' },
): ComputedBusinessIntelligence {
  const filterOptions = {
    categories: Array.from(new Set(data.products.map((p) => p.category).filter(Boolean))).sort(),
    warehouses: Array.from(new Set(data.products.map((p) => p.warehouseName).filter(Boolean))).sort(),
    sources: Array.from(new Set(data.orders.map((o) => o.source || 'Direct'))).sort(),
  };

  const scopedProducts = data.products.filter((p) => {
    if (filter.productId && p.id !== filter.productId) return false;
    if (filter.category && p.category !== filter.category) return false;
    if (filter.warehouseName && p.warehouseName !== filter.warehouseName) return false;
    return true;
  });
  const allowedProductIds = new Set(scopedProducts.map((p) => p.id));
  const hasProductScope = Boolean(filter.productId || filter.category || filter.warehouseName);

  const dateOrders = filterByDateRange(data.orders, filter);
  const orders = dateOrders.filter((o) => {
    if (filter.source && (o.source || 'Direct') !== filter.source) return false;
    if (hasProductScope) {
      return o.items.some((l) => allowedProductIds.has(l.productId));
    }
    return true;
  });
  const expenses = filterByDateRange(data.expenses, filter, (e) => e.expenseDate || e.createdAt);
  const returns = filterByDateRange(data.returns, filter);
  const shipments = filterByDateRange(data.shipments, filter);

  const activeOrders = orders.filter((o) => o.status !== 'cancelled');
  const totalRevenueCents = activeOrders.reduce((s, o) => s + (o.totalCents || 0), 0);
  const ordersWithExplicitRefund = new Set(
    activeOrders.filter((o) => (o.refundCents || 0) > 0).map((o) => o.id),
  );
  const refundsCents =
    activeOrders.reduce((s, o) => s + (o.refundCents || 0), 0) +
    returns
      .filter(
        (r) =>
          (r.status === 'approved' || r.status === 'received') &&
          !(r.orderId && ordersWithExplicitRefund.has(r.orderId)),
      )
      .reduce((s, r) => s + (r.refundCents || 0), 0);
  const taxCollectedCents = activeOrders.reduce((s, o) => s + (o.taxCents || 0), 0);
  const totalExpensesCents = expenses.reduce((s, e) => s + (e.amountCents || 0), 0);

  // Build product cost lookup map for deterministic COGS
  const productMap = new Map(scopedProducts.map((p) => [p.id, p]));
  const productUnitsSold = new Map<string, number>();
  const productRevenue = new Map<string, number>();
  const productCost = new Map<string, number>();
  const productReturns = new Map<string, number>();

  let cogsCents = 0;
  for (const ord of activeOrders) {
    for (const line of ord.items) {
      const key = line.productId || `name:${line.productName.toLowerCase()}`;
      const prod = line.productId ? productMap.get(line.productId) : undefined;
      const unitCost = line.unitCostCents ?? prod?.costCents ?? 0;
      const lineRev = line.qty * line.unitPriceCents;
      const lineCost = line.qty * unitCost;
      cogsCents += lineCost;
      productUnitsSold.set(key, (productUnitsSold.get(key) ?? 0) + line.qty);
      productRevenue.set(key, (productRevenue.get(key) ?? 0) + lineRev);
      productCost.set(key, (productCost.get(key) ?? 0) + lineCost);
    }
  }
  for (const ret of returns) {
    const prodMatch = data.products.find(
      (p) => p.name.toLowerCase() === ret.productName.toLowerCase(),
    );
    const key = prodMatch ? prodMatch.id : `name:${ret.productName.toLowerCase()}`;
    productReturns.set(key, (productReturns.get(key) ?? 0) + ret.qty);
  }

  const netRevenueAfterRefunds = Math.max(0, totalRevenueCents - taxCollectedCents - refundsCents);
  const grossProfitCents = netRevenueAfterRefunds - cogsCents;
  const grossMarginPct =
    netRevenueAfterRefunds > 0
      ? Number(((grossProfitCents / netRevenueAfterRefunds) * 100).toFixed(1))
      : 0;
  const netProfitCents = grossProfitCents - totalExpensesCents;

  const paidCashCents = activeOrders
    .filter((o) => o.paymentStatus === 'paid' || o.status === 'paid' || o.status === 'fulfilled')
    .reduce((s, o) => s + o.totalCents, 0);
  const outstandingInvoicesCents = activeOrders
    .filter((o) => o.paymentStatus !== 'paid' && o.paymentStatus !== 'refunded' && o.status !== 'cancelled')
    .reduce((s, o) => s + o.totalCents, 0);
  const cashFlowCents = paidCashCents - totalExpensesCents - refundsCents;

  // Orders funnel
  const byStatus: Record<string, number> = {
    pending: 0,
    processed: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    returned: 0,
  };
  const sourceAgg = new Map<string, { count: number; revenueCents: number }>();
  const fulfilmentDurationsHours: number[] = [];

  for (const o of orders) {
    const st = o.fulfilmentStatus || (o.status === 'cancelled' ? 'cancelled' : 'pending');
    byStatus[st] = (byStatus[st] ?? 0) + 1;
    if (o.status !== 'cancelled') {
      const src = o.source || 'Direct';
      const cur = sourceAgg.get(src) ?? { count: 0, revenueCents: 0 };
      sourceAgg.set(src, { count: cur.count + 1, revenueCents: cur.revenueCents + o.totalCents });
    }
    if (o.fulfilledAt) {
      const diffMs = new Date(o.fulfilledAt).getTime() - new Date(o.createdAt).getTime();
      if (diffMs > 0) fulfilmentDurationsHours.push(diffMs / 3_600_000);
    }
  }

  const deliveredShipments = shipments.filter((s) => s.status === 'delivered');
  const delayedShipments = shipments.filter(
    (s) => s.status === 'delayed' || s.status === 'failed',
  ).length;
  const onTimeCount = deliveredShipments.filter(
    (s) => !s.expectedDelivery || !s.actualDelivery || s.actualDelivery <= s.expectedDelivery,
  ).length;
  const deliveryOnTimeRatePct =
    deliveredShipments.length > 0
      ? Number(((onTimeCount / deliveredShipments.length) * 100).toFixed(1))
      : null;

  // Product intelligence + shortage forecast
  let customDays = 30;
  if (filter.preset === 'custom' && filter.startDate && filter.endDate) {
    const startMs = new Date(`${filter.startDate}T00:00:00`).getTime();
    const endMs = new Date(`${filter.endDate}T23:59:59`).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      customDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000));
    }
  }
  const observationDays =
    filter.preset === 'today'
      ? 1
      : filter.preset === 'week'
        ? 7
        : filter.preset === 'month'
          ? 30
          : filter.preset === 'quarter'
            ? 90
            : filter.preset === 'year'
              ? 365
              : filter.preset === 'custom'
                ? customDays
                : 30;

  const productsIntel = scopedProducts.map((p) => {
    const sold = productUnitsSold.get(p.id) ?? 0;
    const rev = productRevenue.get(p.id) ?? 0;
    const cost = productCost.get(p.id) ?? 0;
    const profit = rev - cost;
    const marginPct = rev > 0 ? Number(((profit / rev) * 100).toFixed(1)) : p.priceCents > 0 ? Number((((p.priceCents - p.costCents) / p.priceCents) * 100).toFixed(1)) : 0;
    const retQty = productReturns.get(p.id) ?? 0;
    const returnRatePct = sold > 0 ? Number(((retQty / sold) * 100).toFixed(1)) : 0;
    const availableQty = Math.max(0, p.stockQty - p.reservedQty - p.damagedQty);
    const dailyVelocity = sold > 0 ? sold / observationDays : 0;
    const projectedStock = availableQty + p.incomingQty;
    const shortageForecastDays =
      dailyVelocity > 0 ? Math.round(projectedStock / dailyVelocity) : null;
    const suggestedReorderQty =
      availableQty <= p.lowStockThreshold || (shortageForecastDays !== null && shortageForecastDays < 14)
        ? Math.max(p.reorderQty, Math.ceil(dailyVelocity * 30) - projectedStock)
        : 0;

    let demandTag: ComputedBusinessIntelligence['products'][number]['demandTag'] = 'Standard';
    if (sold >= 5) demandTag = 'Best Seller';
    else if (sold === 0 && availableQty > 0) demandTag = 'Slow Moving';
    else if (marginPct >= 40) demandTag = 'High Margin';
    else if (marginPct < 15) demandTag = 'Low Margin';

    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      stockQty: p.stockQty,
      availableQty,
      incomingQty: p.incomingQty,
      unitsSold: sold,
      revenueCents: rev,
      costTotalCents: cost,
      profitCents: profit,
      marginPct,
      returnQty: retQty,
      returnRatePct,
      demandTag,
      shortageForecastDays,
      suggestedReorderQty: Math.max(0, suggestedReorderQty),
    };
  });

  // Customer intelligence
  const custOrdersMap = new Map<string, OrgOrder[]>();
  for (const o of activeOrders) {
    const key = o.customerId || `name:${o.customerName.toLowerCase()}`;
    const list = custOrdersMap.get(key) ?? [];
    list.push(o);
    custOrdersMap.set(key, list);
  }
  const customersIntel = data.customers.map((c) => {
    const list =
      custOrdersMap.get(c.id) ?? custOrdersMap.get(`name:${c.name.toLowerCase()}`) ?? [];
    const totalSpentCents = list.reduce((s, o) => s + o.totalCents, 0);
    const totalOrders = list.length;
    return {
      id: c.id,
      name: c.name,
      email: c.email,
      company: c.company,
      totalOrders,
      totalSpentCents,
      avgOrderValueCents: totalOrders > 0 ? Math.round(totalSpentCents / totalOrders) : 0,
      isRepeat: totalOrders >= 2,
      segment: c.segment || (totalOrders >= 3 ? 'VIP' : totalOrders >= 2 ? 'Repeat' : 'Standard'),
    };
  });

  // Expense category breakdown
  const expMap = new Map<string, number>();
  for (const e of expenses) {
    expMap.set(e.category || 'Other', (expMap.get(e.category || 'Other') ?? 0) + e.amountCents);
  }
  const expensesByCategory = Array.from(expMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, amountCents]) => ({
      category,
      amountCents,
      pct:
        totalExpensesCents > 0
          ? Number(((amountCents / totalExpensesCents) * 100).toFixed(1))
          : 0,
    }));

  // Simple monthly/bucket trend
  const trendMap = new Map<string, { revenueCents: number; expenseCents: number }>();
  for (const o of activeOrders) {
    const label = o.createdAt.slice(0, 7);
    const cur = trendMap.get(label) ?? { revenueCents: 0, expenseCents: 0 };
    cur.revenueCents += o.totalCents;
    trendMap.set(label, cur);
  }
  for (const e of expenses) {
    const label = (e.expenseDate || e.createdAt).slice(0, 7);
    const cur = trendMap.get(label) ?? { revenueCents: 0, expenseCents: 0 };
    cur.expenseCents += e.amountCents;
    trendMap.set(label, cur);
  }
  const salesTrend = Array.from(trendMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-8)
    .map(([label, vals]) => ({ label, ...vals }));

  const inventoryValueCents = scopedProducts.reduce(
    (s, p) => s + Math.max(0, p.stockQty - p.damagedQty) * p.costCents,
    0,
  );
  const lowStockCount = scopedProducts.filter(
    (p) => p.stockQty - p.reservedQty - p.damagedQty <= p.lowStockThreshold,
  ).length;

  const sampleDataDetected =
    data.customers.some((c) => c.isSample) ||
    data.products.some((p) => p.isSample) ||
    data.orders.some((o) => o.isSample) ||
    data.expenses.some((e) => e.isSample);

  const warnings: string[] = [];
  if (sampleDataDetected) {
    warnings.push('Sample/demo records are currently included in these calculations.');
  }
  if (cogsCents === 0 && activeOrders.length > 0) {
    warnings.push('Some order items have no recorded product cost; gross margin may appear overstated.');
  }
  if (lowStockCount > 0) {
    warnings.push(`${lowStockCount} product(s) are at or below their reorder threshold.`);
  }
  if (delayedShipments > 0) {
    warnings.push(`${delayedShipments} shipment(s) are marked delayed or failed.`);
  }

  return {
    executive: {
      totalRevenueCents,
      totalExpensesCents,
      cogsCents,
      grossProfitCents,
      grossMarginPct,
      netProfitCents,
      taxCollectedCents,
      refundsCents,
      cashFlowCents,
      outstandingInvoicesCents,
      ordersReceived: orders.length,
      ordersCompleted: orders.filter(
        (o) => o.status !== 'cancelled' && (o.status === 'fulfilled' || o.fulfilmentStatus === 'delivered'),
      ).length,
      ordersPending: orders.filter((o) => o.status === 'pending' || o.status === 'draft').length,
      ordersCancelled: orders.filter((o) => o.status === 'cancelled').length,
      ordersReturned: returns.length,
      deliveryOnTimeRatePct,
      delayedShipments,
      inventoryValueCents,
      lowStockCount,
      customerCount: data.customers.length,
      repeatCustomerCount: customersIntel.filter((c) => c.isRepeat).length,
      openTasksCount: data.tasks.filter((t) => t.status !== 'done').length,
    },
    products: productsIntel.sort((a, b) => b.revenueCents - a.revenueCents),
    orders: {
      averageOrderValueCents:
        activeOrders.length > 0 ? Math.round(totalRevenueCents / activeOrders.length) : 0,
      averageFulfilmentHours:
        fulfilmentDurationsHours.length > 0
          ? Number(
              (
                fulfilmentDurationsHours.reduce((s, h) => s + h, 0) /
                fulfilmentDurationsHours.length
              ).toFixed(1),
            )
          : null,
      byStatus,
      bySource: Array.from(sourceAgg.entries()).map(([source, v]) => ({ source, ...v })),
    },
    customers: customersIntel.sort((a, b) => b.totalSpentCents - a.totalSpentCents),
    expensesByCategory,
    salesTrend,
    dataClassifications: {
      revenue:
        activeOrders.length === 0 ? 'missing' : sampleDataDetected ? 'sample' : 'confirmed',
      grossProfit:
        activeOrders.length === 0
          ? 'missing'
          : cogsCents === 0
            ? 'estimate'
            : sampleDataDetected
              ? 'sample'
              : 'confirmed',
      shortageForecast: productsIntel.some((p) => p.shortageForecastDays !== null)
        ? 'forecast'
        : 'missing',
      deliveryRate: deliveryOnTimeRatePct !== null ? 'confirmed' : 'missing',
    },
    filterOptions,
    sampleDataDetected,
    warnings,
  };
}
