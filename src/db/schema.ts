import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userSettings = pgTable('user_settings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  theme: text('theme').notNull().default('dark'),
  wallpaperId: text('wallpaper_id').notNull().default('obsidian_peaks'),
  accentColor: text('accent_color').notNull().default('sky'),
  fontScale: text('font_scale').notNull().default('normal'),
  reducedMotion: boolean('reduced_motion').notNull().default(false),
  lisaLanguage: text('lisa_language').notNull().default('auto'),
  lisaModel: text('lisa_model').notNull().default('helium'),
  installedApps: text('installed_apps').notNull().default('[]'),
  customWallpaperJson: text('custom_wallpaper_json'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const files = pgTable(
  'files',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    parentKey: text('parent_key'),
    name: text('name').notNull(),
    nodeType: text('node_type').notNull(),
    mimeType: text('mime_type'),
    content: text('content'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    isPinned: boolean('is_pinned').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('files_user_client_key_idx').on(table.userId, table.clientKey),
  ],
);

export const lisaMessages = pgTable('lisa_messages', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  orgId: integer('org_id'),
  threadId: text('thread_id').notNull().default('default'),
  role: text('role').notNull(),
  content: text('content').notNull(),
  thoughtSummary: text('thought_summary'),
  modelUsed: text('model_used'),
  actionsJson: text('actions_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const semanticEmbeddings = pgTable(
  'semantic_embeddings',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sourceType: text('source_type').notNull(),
    sourceKey: text('source_key').notNull(),
    title: text('title').notNull(),
    snippet: text('snippet').notNull(),
    vectorJson: text('vector_json').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('embeddings_user_source_idx').on(
      table.userId,
      table.sourceType,
      table.sourceKey,
    ),
  ],
);

export const businessCustomers = pgTable(
  'business_customers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    company: text('company').notNull().default(''),
    notes: text('notes').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('biz_customers_user_key_idx').on(table.userId, table.clientKey),
  ],
);

export const businessProducts = pgTable(
  'business_products',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    sku: text('sku').notNull().default(''),
    name: text('name').notNull(),
    category: text('category').notNull().default('General'),
    priceCents: integer('price_cents').notNull().default(0),
    costCents: integer('cost_cents').notNull().default(0),
    stockQty: integer('stock_qty').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
    isSample: boolean('is_sample').notNull().default(false),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('biz_products_user_key_idx').on(table.userId, table.clientKey),
  ],
);

export const businessStockLogs = pgTable('business_stock_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  productKey: text('product_key').notNull(),
  productName: text('product_name').notNull(),
  delta: integer('delta').notNull(),
  reason: text('reason').notNull().default('Adjustment'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const businessOrders = pgTable(
  'business_orders',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    orderNumber: text('order_number').notNull(),
    customerKey: text('customer_key'),
    customerName: text('customer_name').notNull(),
    itemsJson: text('items_json').notNull().default('[]'),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    status: text('status').notNull().default('pending'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('biz_orders_user_key_idx').on(table.userId, table.clientKey),
  ],
);

export const businessExpenses = pgTable(
  'business_expenses',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull().default('Operations'),
    amountCents: integer('amount_cents').notNull().default(0),
    expenseDate: text('expense_date').notNull(),
    notes: text('notes').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('biz_expenses_user_key_idx').on(table.userId, table.clientKey),
  ],
);

export const businessEmployees = pgTable(
  'business_employees',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull().default(''),
    email: text('email').notNull().default(''),
    department: text('department').notNull().default('General'),
    status: text('status').notNull().default('active'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('biz_employees_user_key_idx').on(table.userId, table.clientKey),
  ],
);

export const businessTasks = pgTable(
  'business_tasks',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    title: text('title').notNull(),
    assigneeName: text('assignee_name').notNull().default(''),
    priority: text('priority').notNull().default('medium'),
    status: text('status').notNull().default('todo'),
    dueDate: text('due_date').notNull().default(''),
    notes: text('notes').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('biz_tasks_user_key_idx').on(table.userId, table.clientKey),
  ],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  settings: one(userSettings, {
    fields: [users.id],
    references: [userSettings.userId],
  }),
  files: many(files),
  lisaMessages: many(lisaMessages),
  embeddings: many(semanticEmbeddings),
  customers: many(businessCustomers),
  products: many(businessProducts),
  orders: many(businessOrders),
  expenses: many(businessExpenses),
  employees: many(businessEmployees),
  tasks: many(businessTasks),
}));

// =========================================================================
// MULTI-TENANT ENTERPRISE BUSINESS OPERATING SYSTEM TABLES
// =========================================================================

export const organizations = pgTable(
  'organizations',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),
    businessModel: text('business_model').notNull().default(''),
    logoUrl: text('logo_url').notNull().default(''),
    archivedAt: timestamp('archived_at'),
    deletedAt: timestamp('deleted_at'),
    scheduledPurgeAt: timestamp('scheduled_purge_at'),
    deletionRequestedByEmail: text('deletion_requested_by_email'),
    deletionReason: text('deletion_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
);

export const organizationRoles = pgTable('organization_roles', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  label: text('label').notNull(),
  description: text('description').notNull().default(''),
  permissionsJson: text('permissions_json').notNull().default('[]'),
});

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    roleKey: text('role_key').notNull().default('viewer'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_members_org_user_idx').on(table.orgId, table.userId),
  ],
);

export const organizationSettings = pgTable('organization_settings', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  enabledModulesJson: text('enabled_modules_json').notNull().default('[]'),
  fiscalYearStart: text('fiscal_year_start').notNull().default('01-01'),
  automationEnabled: boolean('automation_enabled').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const companyProfiles = pgTable('company_profiles', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  companyName: text('company_name').notNull(),
  brandName: text('brand_name').notNull().default(''),
  businessType: text('business_type').notNull().default('small_business'),
  industry: text('industry').notNull().default(''),
  description: text('description').notNull().default(''),
  productsServices: text('products_services').notNull().default(''),
  website: text('website').notNull().default(''),
  country: text('country').notNull().default(''),
  countryCode: text('country_code').notNull().default(''),
  location: text('location').notNull().default(''),
  currency: text('currency').notNull().default('USD'),
  locale: text('locale').notNull().default('en-US'),
  logoUrl: text('logo_url').notNull().default(''),
  timeZone: text('time_zone').notNull().default('UTC'),
  taxName: text('tax_name').notNull().default('Tax'),
  taxRatePercent: integer('tax_rate_bps').notNull().default(0),
  taxRegime: text('tax_regime').notNull().default('standard'),
  gstNumber: text('gst_number'),
  financialYearStart: text('financial_year_start').notNull().default('04-01'),
  operatingHours: text('operating_hours').notNull().default('09:00 - 18:00'),
  teamSize: text('team_size').notNull().default('1-5'),
  salesChannelsJson: text('sales_channels_json').notNull().default('[]'),
  existingSystemsJson: text('existing_systems_json').notNull().default('[]'),
  onboardingCompleted: boolean('onboarding_completed').notNull().default(false),
  onboardingStep: integer('onboarding_step').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const companyIntegrations = pgTable(
  'company_integrations',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    providerKey: text('provider_key').notNull(),
    category: text('category').notNull(),
    displayName: text('display_name').notNull(),
    status: text('status').notNull().default('not_configured'),
    note: text('note').notNull().default(''),
    lastSyncAt: timestamp('last_sync_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_integrations_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const organizationAuditLogs = pgTable('organization_audit_logs', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  actorUserId: integer('actor_user_id'),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull().default(''),
  summary: text('summary').notNull(),
  metadataJson: text('metadata_json').notNull().default('{}'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orgCustomers = pgTable(
  'org_customers',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    company: text('company').notNull().default(''),
    segment: text('segment').notNull().default('Standard'),
    preferences: text('preferences').notNull().default(''),
    feedback: text('feedback').notNull().default(''),
    notes: text('notes').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_customers_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgWarehouses = pgTable(
  'org_warehouses',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    location: text('location').notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_warehouses_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgProducts = pgTable(
  'org_products',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    sku: text('sku').notNull().default(''),
    name: text('name').notNull(),
    category: text('category').notNull().default('General'),
    variantLabel: text('variant_label').notNull().default('Default'),
    warehouseName: text('warehouse_name').notNull().default('Main Warehouse'),
    priceCents: integer('price_cents').notNull().default(0),
    costCents: integer('cost_cents').notNull().default(0),
    stockQty: integer('stock_qty').notNull().default(0),
    reservedQty: integer('reserved_qty').notNull().default(0),
    damagedQty: integer('damaged_qty').notNull().default(0),
    incomingQty: integer('incoming_qty').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
    reorderQty: integer('reorder_qty').notNull().default(20),
    isSample: boolean('is_sample').notNull().default(false),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_products_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgInventoryMovements = pgTable('org_inventory_movements', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  clientKey: text('client_key').notNull(),
  productKey: text('product_key').notNull(),
  productName: text('product_name').notNull(),
  movementType: text('movement_type').notNull().default('adjustment'),
  delta: integer('delta').notNull(),
  reason: text('reason').notNull().default('Adjustment'),
  warehouseName: text('warehouse_name').notNull().default('Main Warehouse'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orgOrders = pgTable(
  'org_orders',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    orderNumber: text('order_number').notNull(),
    customerKey: text('customer_key'),
    customerName: text('customer_name').notNull(),
    source: text('source').notNull().default('Direct'),
    itemsJson: text('items_json').notNull().default('[]'),
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    refundCents: integer('refund_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    paymentStatus: text('payment_status').notNull().default('unpaid'),
    fulfilmentStatus: text('fulfilment_status').notNull().default('pending'),
    status: text('status').notNull().default('pending'),
    currencyCode: text('currency_code'),
    fxRateText: text('fx_rate_text'),
    convertedReportingMinor: integer('converted_reporting_minor'),
    fulfilledAt: timestamp('fulfilled_at'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_orders_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgShipments = pgTable(
  'org_shipments',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    orderKey: text('order_key').notNull(),
    orderNumber: text('order_number').notNull(),
    carrier: text('carrier').notNull().default(''),
    trackingRef: text('tracking_ref').notNull().default(''),
    dispatchDate: text('dispatch_date').notNull().default(''),
    expectedDelivery: text('expected_delivery').notNull().default(''),
    actualDelivery: text('actual_delivery').notNull().default(''),
    status: text('status').notNull().default('preparing'),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_shipments_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgReturns = pgTable(
  'org_returns',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    orderKey: text('order_key').notNull(),
    orderNumber: text('order_number').notNull(),
    productName: text('product_name').notNull(),
    qty: integer('qty').notNull().default(1),
    refundCents: integer('refund_cents').notNull().default(0),
    reason: text('reason').notNull().default(''),
    status: text('status').notNull().default('requested'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_returns_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgExpenses = pgTable(
  'org_expenses',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull().default('Operations'),
    amountCents: integer('amount_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    expenseDate: text('expense_date').notNull(),
    notes: text('notes').notNull().default(''),
    currencyCode: text('currency_code'),
    fxRateText: text('fx_rate_text'),
    convertedReportingMinor: integer('converted_reporting_minor'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_expenses_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgSuppliers = pgTable(
  'org_suppliers',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    leadTimeDays: integer('lead_time_days').notNull().default(7),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_suppliers_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgPurchaseOrders = pgTable(
  'org_purchase_orders',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    poNumber: text('po_number').notNull(),
    supplierName: text('supplier_name').notNull().default('Primary Supplier'),
    productKey: text('product_key').notNull(),
    productName: text('product_name').notNull(),
    qty: integer('qty').notNull().default(1),
    unitCostCents: integer('unit_cost_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    status: text('status').notNull().default('proposed'),
    createdByAgent: text('created_by_agent').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_pos_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgEmployees = pgTable(
  'org_employees',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull().default(''),
    email: text('email').notNull().default(''),
    department: text('department').notNull().default('General'),
    responsibilities: text('responsibilities').notNull().default(''),
    status: text('status').notNull().default('active'),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_employees_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgTasks = pgTable(
  'org_tasks',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    title: text('title').notNull(),
    assigneeName: text('assignee_name').notNull().default(''),
    department: text('department').notNull().default('General'),
    priority: text('priority').notNull().default('medium'),
    status: text('status').notNull().default('todo'),
    dueDate: text('due_date').notNull().default(''),
    notes: text('notes').notNull().default(''),
    isSample: boolean('is_sample').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_tasks_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgDataImports = pgTable('org_data_imports', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  clientKey: text('client_key').notNull(),
  sourceName: text('source_name').notNull(),
  sourceType: text('source_type').notNull().default('csv'),
  targetEntity: text('target_entity').notNull().default('products'),
  rowCount: integer('row_count').notNull().default(0),
  importedCount: integer('imported_count').notNull().default(0),
  duplicateCount: integer('duplicate_count').notNull().default(0),
  errorCount: integer('error_count').notNull().default(0),
  errorsSampleJson: text('errors_sample_json').notNull().default('[]'),
  status: text('status').notNull().default('completed'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orgKnowledgeDocs = pgTable(
  'org_knowledge_docs',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull().default('sop'),
    content: text('content').notNull(),
    sourceRef: text('source_ref').notNull().default('Manual entry'),
    updatedBy: text('updated_by').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_docs_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgAutomationRules = pgTable(
  'org_automation_rules',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    templateKey: text('template_key').notNull().default('custom'),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    triggerType: text('trigger_type').notNull(),
    conditionSummary: text('condition_summary').notNull().default(''),
    proposedActionType: text('proposed_action_type').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    requireApproval: boolean('require_approval').notNull().default(true),
    maxRetries: integer('max_retries').notNull().default(2),
    lastRunAt: timestamp('last_run_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_auto_rules_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgAutomationExecutions = pgTable(
  'org_automation_executions',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    ruleKey: text('rule_key').notNull(),
    ruleName: text('rule_name').notNull(),
    status: text('status').notNull().default('awaiting_approval'),
    analysisSummary: text('analysis_summary').notNull(),
    proposedPayloadJson: text('proposed_payload_json').notNull().default('{}'),
    payloadHash: text('payload_hash'),
    payloadVersion: integer('payload_version').notNull().default(1),
    idempotencyKey: text('idempotency_key'),
    modificationNote: text('modification_note'),
    expiresAt: timestamp('expires_at'),
    errorText: text('error_text'),
    retryCount: integer('retry_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at'),
  },
  (table) => [
    uniqueIndex('org_auto_exec_org_idemp_idx')
      .on(table.orgId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
);

export const orgAiJobs = pgTable('org_ai_jobs', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  clientKey: text('client_key').notNull(),
  goal: text('goal').notNull(),
  status: text('status').notNull().default('completed'),
  agentsUsedJson: text('agents_used_json').notNull().default('[]'),
  consolidatedReport: text('consolidated_report').notNull().default(''),
  verificationJson: text('verification_json').notNull().default('[]'),
  limitationsJson: text('limitations_json').notNull().default('[]'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Concurrency-safe multi-instance rate limiting
export const apiRateLimits = pgTable('api_rate_limits', {
  bucketKey: text('bucket_key').primaryKey(),
  requestCount: integer('request_count').notNull().default(1),
  resetAt: timestamp('reset_at').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Persistent per-user and per-organization daily AI usage quotas
export const aiUsageQuotas = pgTable(
  'ai_usage_quotas',
  {
    id: serial('id').primaryKey(),
    scopeKey: text('scope_key').notNull(),
    scopeType: text('scope_type').notNull(),
    dayKey: text('day_key').notNull(),
    requestCount: integer('request_count').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ai_quotas_scope_day_idx').on(table.scopeKey, table.dayKey),
  ],
);

// Organization invitations (hashed token stored, never raw token)
export const orgInvitations = pgTable('org_invitations', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  roleKey: text('role_key').notNull().default('employee'),
  invitedByEmail: text('invited_by_email').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  status: text('status').notNull().default('pending'),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orgDepartments = pgTable(
  'org_departments',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    headName: text('head_name').notNull().default(''),
    description: text('description').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_departments_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

export const orgNotifications = pgTable(
  'org_notifications',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    category: text('category').notNull().default('system'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_notifications_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

// Persistent cross-device desktop layout, window geometry, icon positions, and taskbar prefs
export const userWorkspaceSnapshots = pgTable('user_workspace_snapshots', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  schemaVersion: integer('schema_version').notNull().default(2),
  version: integer('version').notNull().default(1),
  stateJson: text('state_json').notNull().default('{}'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Organization projects tracking
export const orgProjects = pgTable(
  'org_projects',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    name: text('name').notNull(),
    ownerName: text('owner_name').notNull().default(''),
    status: text('status').notNull().default('active'),
    dueDate: text('due_date').notNull().default(''),
    budgetCents: integer('budget_cents').notNull().default(0),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_projects_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

// Envelope-encrypted company backups with integrity checksums & retention metadata
export const orgBackups = pgTable(
  'org_backups',
  {
    id: serial('id').primaryKey(),
    orgId: integer('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    clientKey: text('client_key').notNull(),
    createdByEmail: text('created_by_email').notNull(),
    backupType: text('backup_type').notNull().default('manual'),
    encryptedPayload: text('encrypted_payload').notNull(),
    keyVersion: text('key_version').notNull(),
    sha256Hash: text('sha256_hash').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    retentionDays: integer('retention_days').notNull().default(90),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_backups_org_key_idx').on(table.orgId, table.clientKey),
  ],
);

// Encrypted cloud file storage metadata (strict owner/org isolation + integrity checksums)
export const storedFiles = pgTable(
  'stored_files',
  {
    id: serial('id').primaryKey(),
    fileKey: text('file_key').notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    orgId: integer('org_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    parentKey: text('parent_key'),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull().default('application/octet-stream'),
    nodeType: text('node_type').notNull().default('binary'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    encryptedSizeBytes: integer('encrypted_size_bytes').notNull().default(0),
    sha256Hash: text('sha256_hash').notNull(),
    keyVersion: text('key_version').notNull().default('env-v1'),
    totalChunks: integer('total_chunks').notNull().default(1),
    uploadedChunks: integer('uploaded_chunks').notNull().default(0),
    status: text('status').notNull().default('uploading'),
    activeVersion: integer('active_version').notNull().default(1),
    stagingVersion: integer('staging_version'),
    stagingFilename: text('staging_filename'),
    stagingMimeType: text('staging_mime_type'),
    stagingNodeType: text('staging_node_type'),
    stagingParentKey: text('staging_parent_key'),
    stagingSizeBytes: integer('staging_size_bytes'),
    stagingSha256Hash: text('staging_sha256_hash'),
    stagingTotalChunks: integer('staging_total_chunks'),
    stagingUploadedChunks: integer('staging_uploaded_chunks').notNull().default(0),
    stagingEncryptedSizeBytes: integer('staging_encrypted_size_bytes').notNull().default(0),
    stagingKeyVersion: text('staging_key_version'),
    stagingIsWallpaper: boolean('staging_is_wallpaper'),
    isWallpaper: boolean('is_wallpaper').notNull().default(false),
    storageBackend: text('storage_backend').notNull().default('postgres_encrypted'),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stored_files_org_file_key_idx')
      .on(table.orgId, table.fileKey)
      .where(sql`${table.orgId} IS NOT NULL`),
    uniqueIndex('stored_files_personal_owner_file_key_idx')
      .on(table.ownerUserId, table.fileKey)
      .where(sql`${table.orgId} IS NULL`),
  ],
);

// Envelope-encrypted binary chunks for resumable uploads and verified cloud recovery
export const storedFileChunks = pgTable(
  'stored_file_chunks',
  {
    id: serial('id').primaryKey(),
    storedFileId: integer('stored_file_id')
      .references(() => storedFiles.id, { onDelete: 'cascade' })
      .notNull(),
    version: integer('version').notNull().default(1),
    chunkIndex: integer('chunk_index').notNull(),
    encryptedPayload: text('encrypted_payload').notNull(),
    chunkSha256: text('chunk_sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stored_file_chunks_file_idx').on(
      table.storedFileId,
      table.version,
      table.chunkIndex,
    ),
  ],
);

// Deletion request audit table (intentionally NOT FK-cascaded so audit records survive permanent purge)
export const orgDeletionRequests = pgTable('org_deletion_requests', {
  id: serial('id').primaryKey(),
  orgIdRef: integer('org_id_ref').notNull(),
  orgName: text('org_name').notNull(),
  actorUserId: integer('actor_user_id').notNull(),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  reason: text('reason').notNull().default(''),
  affectedCountsJson: text('affected_counts_json').notNull().default('{}'),
  backupVerified: boolean('backup_verified').notNull().default(false),
  exportConfirmed: boolean('export_confirmed').notNull().default(false),
  scheduledPurgeAt: timestamp('scheduled_purge_at'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Explicit organization FX rate records (manual owner / historical import / configured provider)
export const orgCurrencyRates = pgTable('org_currency_rates', {
  id: serial('id').primaryKey(),
  orgId: integer('org_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  fromCurrency: text('from_currency').notNull(),
  toCurrency: text('to_currency').notNull(),
  rateText: text('rate_text').notNull(),
  source: text('source').notNull().default('manual_owner'),
  providerName: text('provider_name'),
  effectiveAt: timestamp('effective_at').defaultNow().notNull(),
  createdByEmail: text('created_by_email').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
