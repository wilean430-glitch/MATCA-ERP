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

// src/features/reports/reportDateRange.ts
function calendarDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day + "T12:00:00Z")) || (/* @__PURE__ */ new Date(day + "T12:00:00Z")).toISOString().slice(0, 10) !== day) throw new Error("Revisa las fechas del reporte.");
  return day;
}
function reportDayStart(day) {
  const target = Date.parse(calendarDay(day) + "T00:00:00Z");
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  let instant = target;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = format.formatToParts(new Date(instant));
    const part = (name) => parts.find((p) => p.type === name)?.value;
    const observed = Date.parse(`${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}Z`);
    const offset = target - observed;
    if (!offset) return new Date(instant).toISOString();
    instant += offset;
  }
  throw new Error("No fue posible confirmar la zona horaria de esas fechas.");
}
function salesDateFilter({ from, to } = {}) {
  if (from) calendarDay(from);
  if (to) calendarDay(to);
  if (from && to && from > to) throw new Error("La fecha de inicio debe ser anterior o igual a la fecha final.");
  const sold = [], created = ["sold_at.is.null"];
  if (from) {
    const start = reportDayStart(from);
    sold.push("sold_at.gte." + start);
    created.push("created_at.gte." + start);
  }
  if (to) {
    const next = new Date(Date.parse(to + "T12:00:00Z") + 864e5).toISOString().slice(0, 10);
    const end = reportDayStart(next);
    sold.push("sold_at.lt." + end);
    created.push("created_at.lt." + end);
  }
  return sold.length ? `and(${sold.join(",")}),and(${created.join(",")})` : "";
}

// src/features/reports/salesReportApi.ts
async function readSalesArchive(dates = {}, signal) {
  const identity = getSyncIdentity();
  if (!identity.userId) throw new Error("Inicia sesi\xF3n para consultar el historial.");
  if (!navigator.onLine) throw new Error("Con\xE9ctate para consultar las ventas guardadas en el servidor.");
  const dateFilter = salesDateFilter(dates);
  const read = (table, fields, parent, ids) => readRemotePages((from, to) => {
    let query = supabase.from(table).select(fields).order("id");
    if (parent && ids) query = query.in(parent, ids);
    if (table === "sales" && !parent && dateFilter) query = query.or(dateFilter);
    if (signal) query = query.abortSignal(signal);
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
  const [items, payments, stores, profiles, contextSales] = await Promise.all([
    related("sale_items", "id,sale_id,product_id,quantity,unit_price,discount_amount,subtotal,deleted_at,superseded_by", "sale_id", available.map((s) => s.id)),
    related("payments", "id,visit_id,seller_id,amount,status,paid_at,created_at,deleted_at,reference,seller_payment_method", "visit_id", available.map((s) => s.visit_id)),
    related("stores", "id,name,commercial_name", "id", available.map((s) => s.store_id)),
    related("user_profiles", "id,user_id,full_name,display_name", "user_id", available.map((s) => s.seller_id)),
    // A payment tied to a visit stays ambiguous if another live sale exists
    // outside the chosen dates. Headers suffice; do not fetch its old detail.
    dateFilter ? related("sales", "id,visit_id,status,deleted_at,superseded_by", "visit_id", available.map((s) => s.visit_id)) : Promise.resolve([])
  ]);
  const products = await related("products", "id,name", "id", items.map((i) => i.product_id));
  assertSyncIdentity(identity);
  return { sales, items, payments, stores, products, profiles, contextSales, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  readSalesArchive,
  setSyncIdentity
});
