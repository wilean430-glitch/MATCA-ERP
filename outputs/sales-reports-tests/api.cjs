var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// outputs/sales-reports-tests/entry.ts
var entry_exports = {};
__export(entry_exports, {
  readSalesArchive: () => readSalesArchive,
  setSyncIdentity: () => setSyncIdentity
});
module.exports = __toCommonJS(entry_exports);

// outputs/sales-reports-tests/mock-client.ts
var supabase = { from: (table) => ({ select() {
  return this;
}, order() {
  return this;
}, in(field, values) {
  this.field = field;
  this.values = values;
  return this;
}, range(from, to) {
  this.start = from;
  this.end = to;
  return this;
}, returns() {
  return this;
}, then(resolve, reject) {
  const state = globalThis.qa;
  state.calls.push([table, this.start, this.end]);
  if (state.changeIdentity) state.changeIdentity();
  const data = (state.tables[table] || []).filter((r) => !this.field || this.values.includes(String(r[this.field]))).slice(this.start, this.end + 1);
  return Promise.resolve({ data, error: table === state.fail ? { message: "failed child read" } : null }).then(resolve, reject);
} }) };

// src/lib/offline/syncIdentity.ts
var actorUserId = null;
var generation = 0;
function setSyncIdentity(userId) {
  if (actorUserId !== userId) generation += 1;
  actorUserId = userId;
}
function getSyncIdentity() {
  return { userId: actorUserId, generation };
}
function assertSyncIdentity(expected) {
  if (expected.generation !== generation || expected.userId !== actorUserId) {
    throw Object.assign(new Error("La cuenta cambio durante la sincronizacion. Los datos pendientes siguen guardados."), { code: "SYNC_SESSION_CHANGED" });
  }
}

// src/lib/offline/readRemotePages.ts
async function readRemotePages(query) {
  const identity = getSyncIdentity();
  const rows = [];
  const size = 500;
  for (let from = 0; ; from += size) {
    assertSyncIdentity(identity);
    const result = await query(from, from + size - 1);
    assertSyncIdentity(identity);
    if (result.error) throw result.error;
    rows.push(...result.data ?? []);
    if ((result.data?.length ?? 0) < size) return rows;
  }
}

// src/features/reports/salesReportApi.ts
async function readSalesArchive() {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error("Inicia sesi\xF3n para consultar el historial.");
  if (!navigator.onLine) throw new Error("Con\xE9ctate para consultar las ventas guardadas en el servidor.");
  const read = (table, fields, parent, ids) => readRemotePages((from, to) => {
    let query = supabase.from(table).select(fields).order("id");
    if (parent && ids) query = query.in(parent, ids);
    return query.range(from, to).returns();
  });
  async function related(table, fields, parent, input) {
    const ids = [...new Set(input.filter(Boolean).map(String))], result = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
      assertSyncIdentity(identity);
      result.push(...await read(table, fields, parent, ids.slice(offset, offset + 100)));
    }
    return result;
  }
  const sales = await read("sales", "id,client_uuid,visit_id,store_id,seller_id,sale_number,sale_type,status,subtotal,discount_total,total,sold_at,created_at,deleted_at,superseded_by");
  const available = sales.filter((s) => !s.deleted_at && !s.superseded_by);
  const [items, payments, stores, profiles] = await Promise.all([
    related("sale_items", "id,sale_id,product_id,quantity,unit_price,discount_amount,subtotal,deleted_at,superseded_by", "sale_id", available.map((s) => s.id)),
    related("payments", "id,visit_id,seller_id,amount,status,paid_at,created_at,deleted_at,reference,seller_payment_method", "visit_id", available.map((s) => s.visit_id)),
    related("stores", "id,name,commercial_name", "id", available.map((s) => s.store_id)),
    related("user_profiles", "id,user_id,full_name,display_name", "user_id", available.map((s) => s.seller_id))
  ]);
  const products = await related("products", "id,name", "id", items.map((i) => i.product_id));
  assertSyncIdentity(identity);
  return { sales, items, payments, stores, products, profiles, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  readSalesArchive,
  setSyncIdentity
});
