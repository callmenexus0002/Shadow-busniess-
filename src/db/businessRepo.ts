import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  businessCustomers,
  businessEmployees,
  businessExpenses,
  businessOrders,
  businessProducts,
  businessStockLogs,
  businessTasks,
} from './schema.ts';

function wrapDbError(label: string, error: unknown): never {
  console.error(`${label}:`, error);
  throw new Error('Database operation failed. Please try again later.', {
    cause: error,
  });
}

export async function getAllBusinessData(userId: number) {
  try {
    const [customers, products, stockLogs, orders, expenses, employees, tasks] =
      await Promise.all([
        db
          .select()
          .from(businessCustomers)
          .where(eq(businessCustomers.userId, userId))
          .orderBy(desc(businessCustomers.updatedAt))
          .limit(200),
        db
          .select()
          .from(businessProducts)
          .where(eq(businessProducts.userId, userId))
          .orderBy(desc(businessProducts.updatedAt))
          .limit(200),
        db
          .select()
          .from(businessStockLogs)
          .where(eq(businessStockLogs.userId, userId))
          .orderBy(desc(businessStockLogs.createdAt))
          .limit(120),
        db
          .select()
          .from(businessOrders)
          .where(eq(businessOrders.userId, userId))
          .orderBy(desc(businessOrders.createdAt))
          .limit(200),
        db
          .select()
          .from(businessExpenses)
          .where(eq(businessExpenses.userId, userId))
          .orderBy(desc(businessExpenses.expenseDate))
          .limit(200),
        db
          .select()
          .from(businessEmployees)
          .where(eq(businessEmployees.userId, userId))
          .orderBy(desc(businessEmployees.createdAt))
          .limit(100),
        db
          .select()
          .from(businessTasks)
          .where(eq(businessTasks.userId, userId))
          .orderBy(desc(businessTasks.updatedAt))
          .limit(200),
      ]);

    return {
      customers: customers.map((r) => ({
        id: r.clientKey,
        name: r.name,
        email: r.email,
        phone: r.phone,
        company: r.company,
        notes: r.notes,
        isSample: r.isSample,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      products: products.map((r) => ({
        id: r.clientKey,
        sku: r.sku,
        name: r.name,
        category: r.category,
        priceCents: r.priceCents,
        costCents: r.costCents,
        stockQty: r.stockQty,
        lowStockThreshold: r.lowStockThreshold,
        isSample: r.isSample,
        updatedAt: r.updatedAt.toISOString(),
      })),
      stockLogs: stockLogs.map((r) => ({
        id: String(r.id),
        productId: r.productKey,
        productName: r.productName,
        delta: r.delta,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      })),
      orders: orders.map((r) => {
        let items = [];
        try {
          items = JSON.parse(r.itemsJson || '[]');
        } catch {
          items = [];
        }
        return {
          id: r.clientKey,
          orderNumber: r.orderNumber,
          customerId: r.customerKey ?? undefined,
          customerName: r.customerName,
          items,
          subtotalCents: r.subtotalCents,
          taxCents: r.taxCents,
          totalCents: r.totalCents,
          status: r.status,
          isSample: r.isSample,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        };
      }),
      expenses: expenses.map((r) => ({
        id: r.clientKey,
        title: r.title,
        category: r.category,
        amountCents: r.amountCents,
        expenseDate: r.expenseDate,
        notes: r.notes,
        isSample: r.isSample,
        createdAt: r.createdAt.toISOString(),
      })),
      employees: employees.map((r) => ({
        id: r.clientKey,
        name: r.name,
        role: r.role,
        email: r.email,
        department: r.department,
        status: r.status,
        isSample: r.isSample,
        createdAt: r.createdAt.toISOString(),
      })),
      tasks: tasks.map((r) => ({
        id: r.clientKey,
        title: r.title,
        assigneeName: r.assigneeName,
        priority: r.priority,
        status: r.status,
        dueDate: r.dueDate,
        notes: r.notes,
        isSample: r.isSample,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    };
  } catch (error) {
    wrapDbError('Load business data failed', error);
  }
}

export async function upsertCustomer(
  userId: number,
  data: {
    id: string;
    name: string;
    email: string;
    phone: string;
    company: string;
    notes: string;
    isSample?: boolean;
  },
) {
  try {
    await db
      .insert(businessCustomers)
      .values({
        userId,
        clientKey: data.id,
        name: data.name,
        email: data.email,
        phone: data.phone,
        company: data.company,
        notes: data.notes,
        isSample: Boolean(data.isSample),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [businessCustomers.userId, businessCustomers.clientKey],
        set: {
          name: data.name,
          email: data.email,
          phone: data.phone,
          company: data.company,
          notes: data.notes,
          isSample: Boolean(data.isSample),
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    wrapDbError('Upsert customer failed', error);
  }
}

export async function upsertProduct(
  userId: number,
  data: {
    id: string;
    sku: string;
    name: string;
    category: string;
    priceCents: number;
    costCents: number;
    stockQty: number;
    lowStockThreshold: number;
    isSample?: boolean;
  },
) {
  try {
    await db
      .insert(businessProducts)
      .values({
        userId,
        clientKey: data.id,
        sku: data.sku,
        name: data.name,
        category: data.category,
        priceCents: data.priceCents,
        costCents: data.costCents,
        stockQty: data.stockQty,
        lowStockThreshold: data.lowStockThreshold,
        isSample: Boolean(data.isSample),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [businessProducts.userId, businessProducts.clientKey],
        set: {
          sku: data.sku,
          name: data.name,
          category: data.category,
          priceCents: data.priceCents,
          costCents: data.costCents,
          stockQty: data.stockQty,
          lowStockThreshold: data.lowStockThreshold,
          isSample: Boolean(data.isSample),
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    wrapDbError('Upsert product failed', error);
  }
}

export async function insertStockLog(
  userId: number,
  data: { productId: string; productName: string; delta: number; reason: string },
) {
  try {
    await db.insert(businessStockLogs).values({
      userId,
      productKey: data.productId,
      productName: data.productName,
      delta: data.delta,
      reason: data.reason,
    });
  } catch (error) {
    wrapDbError('Insert stock log failed', error);
  }
}

export async function upsertOrder(
  userId: number,
  data: {
    id: string;
    orderNumber: string;
    customerId?: string;
    customerName: string;
    items: Array<{
      productId: string;
      productName: string;
      qty: number;
      unitPriceCents: number;
    }>;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    status: string;
    isSample?: boolean;
  },
) {
  try {
    await db
      .insert(businessOrders)
      .values({
        userId,
        clientKey: data.id,
        orderNumber: data.orderNumber,
        customerKey: data.customerId ?? null,
        customerName: data.customerName,
        itemsJson: JSON.stringify(data.items),
        subtotalCents: data.subtotalCents,
        taxCents: data.taxCents,
        totalCents: data.totalCents,
        status: data.status,
        isSample: Boolean(data.isSample),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [businessOrders.userId, businessOrders.clientKey],
        set: {
          orderNumber: data.orderNumber,
          customerKey: data.customerId ?? null,
          customerName: data.customerName,
          itemsJson: JSON.stringify(data.items),
          subtotalCents: data.subtotalCents,
          taxCents: data.taxCents,
          totalCents: data.totalCents,
          status: data.status,
          isSample: Boolean(data.isSample),
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    wrapDbError('Upsert order failed', error);
  }
}

export async function upsertExpense(
  userId: number,
  data: {
    id: string;
    title: string;
    category: string;
    amountCents: number;
    expenseDate: string;
    notes: string;
    isSample?: boolean;
  },
) {
  try {
    await db
      .insert(businessExpenses)
      .values({
        userId,
        clientKey: data.id,
        title: data.title,
        category: data.category,
        amountCents: data.amountCents,
        expenseDate: data.expenseDate,
        notes: data.notes,
        isSample: Boolean(data.isSample),
      })
      .onConflictDoUpdate({
        target: [businessExpenses.userId, businessExpenses.clientKey],
        set: {
          title: data.title,
          category: data.category,
          amountCents: data.amountCents,
          expenseDate: data.expenseDate,
          notes: data.notes,
          isSample: Boolean(data.isSample),
        },
      });
  } catch (error) {
    wrapDbError('Upsert expense failed', error);
  }
}

export async function upsertEmployee(
  userId: number,
  data: {
    id: string;
    name: string;
    role: string;
    email: string;
    department: string;
    status: string;
    isSample?: boolean;
  },
) {
  try {
    await db
      .insert(businessEmployees)
      .values({
        userId,
        clientKey: data.id,
        name: data.name,
        role: data.role,
        email: data.email,
        department: data.department,
        status: data.status,
        isSample: Boolean(data.isSample),
      })
      .onConflictDoUpdate({
        target: [businessEmployees.userId, businessEmployees.clientKey],
        set: {
          name: data.name,
          role: data.role,
          email: data.email,
          department: data.department,
          status: data.status,
          isSample: Boolean(data.isSample),
        },
      });
  } catch (error) {
    wrapDbError('Upsert employee failed', error);
  }
}

export async function upsertTask(
  userId: number,
  data: {
    id: string;
    title: string;
    assigneeName: string;
    priority: string;
    status: string;
    dueDate: string;
    notes: string;
    isSample?: boolean;
  },
) {
  try {
    await db
      .insert(businessTasks)
      .values({
        userId,
        clientKey: data.id,
        title: data.title,
        assigneeName: data.assigneeName,
        priority: data.priority,
        status: data.status,
        dueDate: data.dueDate,
        notes: data.notes,
        isSample: Boolean(data.isSample),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [businessTasks.userId, businessTasks.clientKey],
        set: {
          title: data.title,
          assigneeName: data.assigneeName,
          priority: data.priority,
          status: data.status,
          dueDate: data.dueDate,
          notes: data.notes,
          isSample: Boolean(data.isSample),
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    wrapDbError('Upsert task failed', error);
  }
}

export async function deleteBusinessRecord(
  userId: number,
  collection: string,
  clientKey: string,
) {
  try {
    switch (collection) {
      case 'customers':
        await db
          .delete(businessCustomers)
          .where(
            and(
              eq(businessCustomers.userId, userId),
              eq(businessCustomers.clientKey, clientKey),
            ),
          );
        return true;
      case 'products':
        await db
          .delete(businessProducts)
          .where(
            and(
              eq(businessProducts.userId, userId),
              eq(businessProducts.clientKey, clientKey),
            ),
          );
        return true;
      case 'orders':
        await db
          .delete(businessOrders)
          .where(
            and(
              eq(businessOrders.userId, userId),
              eq(businessOrders.clientKey, clientKey),
            ),
          );
        return true;
      case 'expenses':
        await db
          .delete(businessExpenses)
          .where(
            and(
              eq(businessExpenses.userId, userId),
              eq(businessExpenses.clientKey, clientKey),
            ),
          );
        return true;
      case 'employees':
        await db
          .delete(businessEmployees)
          .where(
            and(
              eq(businessEmployees.userId, userId),
              eq(businessEmployees.clientKey, clientKey),
            ),
          );
        return true;
      case 'tasks':
        await db
          .delete(businessTasks)
          .where(
            and(
              eq(businessTasks.userId, userId),
              eq(businessTasks.clientKey, clientKey),
            ),
          );
        return true;
      default:
        return false;
    }
  } catch (error) {
    wrapDbError('Delete business record failed', error);
  }
}
