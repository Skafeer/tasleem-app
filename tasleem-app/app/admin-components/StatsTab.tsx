import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl,
  TouchableOpacity, Modal, Pressable, Image, I18nManager, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import api from '../../src/lib/api';

/* ══════════════════════════════════════════════════════════════════
   صفحة الإحصائيات — 6 أقسام + فلترة زمنية
   المصادر:  GET /api/admin/stats-data          (طلبات، تجار، منتجات، سحوبات)
             GET /api/admin/stats/app-costs     (مكافآت الإحالة والتحديات النقدية)
   كل الأرقام تُحسب من الأرقام المخزّنة في الطلب نفسه بمعادلات موحّدة (انظر fin()).
   ══════════════════════════════════════════════════════════════════ */

// ───────────────────────── الثوابت والتصميم ─────────────────────────
const C = {
  bg: '#f4f7fa', card: '#ffffff', border: '#e6ebf1', track: '#eef2f6', soft: '#f8fafc',
  text: '#0f172a', sub: '#475569', muted: '#94a3b8',
  primary: '#0c6679', success: '#10b981', danger: '#ef4444', warning: '#f59e0b',
  info: '#3b82f6', purple: '#8b5cf6', amber: '#f5a006',
};
const MAX_W = 1100, PAD = 14, GAP = 12, DAY_MS = 86_400_000;
const tint = (c: string, a = '1A') => c + a;
const ROW: 'row' | 'row-reverse' = I18nManager.isRTL ? 'row' : 'row-reverse';
const START: 'flex-start' | 'flex-end' = I18nManager.isRTL ? 'flex-start' : 'flex-end';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEK = ['س', 'ح', 'ن', 'ث', 'ر', 'خ', 'ج']; // الأسبوع يبدأ السبت
const TABS = [
  { key: 'overview', label: 'النظرة العامة', icon: 'grid-outline' },
  { key: 'orders', label: 'الطلبات', icon: 'bag-handle-outline' },
  { key: 'merchants', label: 'التجار', icon: 'storefront-outline' },
  { key: 'finance', label: 'الإيرادات المالية', icon: 'cash-outline' },
  { key: 'products', label: 'المنتجات', icon: 'cube-outline' },
  { key: 'withdrawals', label: 'السحوبات', icon: 'wallet-outline' },
] as const;
type TabKey = typeof TABS[number]['key'];

// ───────────────────────── أدوات الأرقام ─────────────────────────
const LRM = '\u200E';
const IQD = 'د.ع';
const n = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const group = (v: number) => String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const num = (v: number) => (Math.round(v) < 0 ? '-' : '') + group(v);
const money = (v: number) => LRM + num(v);
const minus = (v: number) => LRM + '−' + group(v);
const cnt = (v: number) => LRM + num(v);
const ratio = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const pct = (v: number | null) => {
  if (v === null || !Number.isFinite(v)) return '—';
  const r = Math.round(v * 10) / 10;
  return LRM + (r === 0 ? 0 : r).toFixed(1) + '%';
};
const clock = (ts: number) => {
  const d = new Date(ts), h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h >= 12 ? 'م' : 'ص'}`;
};

// ───────────────────────── الفلترة الزمنية ─────────────────────────
type Mode = 'all' | 'year' | 'month' | 'range' | 'day' | 'last7' | 'last24';
interface Filter { mode: Mode; year: number; month: number; day: Date; from: Date; to: Date }
interface Bounds { from: Date | null; to: Date | null; label: string }

const sod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, k: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + k);
const dmy = (d: Date) => `${LRM}${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;

// الحدود [from, to) — to حصري. الفترات المتحركة (7 أيام / 24 ساعة) بلا حد أعلى.
function resolveBounds(f: Filter, nowMs: number): Bounds {
  switch (f.mode) {
    case 'year': return { from: new Date(f.year, 0, 1), to: new Date(f.year + 1, 0, 1), label: `سنة ${f.year}` };
    case 'month': return { from: new Date(f.year, f.month, 1), to: new Date(f.year, f.month + 1, 1), label: `${MONTHS[f.month]} ${f.year}` };
    case 'day': return { from: sod(f.day), to: addDays(f.day, 1), label: dmy(f.day) };
    case 'range': {
      const a = f.from <= f.to ? f.from : f.to, z = f.from <= f.to ? f.to : f.from;
      return { from: sod(a), to: addDays(z, 1), label: `${dmy(a)} – ${dmy(z)}` };
    }
    case 'last7': return { from: new Date(nowMs - 7 * DAY_MS), to: null, label: 'آخر 7 أيام' };
    case 'last24': return { from: new Date(nowMs - DAY_MS), to: null, label: 'آخر 24 ساعة' };
    default: return { from: null, to: null, label: 'كل الفترات' };
  }
}
const within = (v: any, b: Bounds) => {
  if (!b.from && !b.to) return true;
  const t = new Date(v).getTime();
  if (!Number.isFinite(t)) return false;
  return (!b.from || t >= b.from.getTime()) && (!b.to || t < b.to.getTime());
};

// تقسيم الفترة إلى أعمدة (ساعة / يوم / شهر / سنة) بحسب طولها
function makeBuckets(times: number[], b: Bounds, nowMs: number) {
  const valid = times.filter(Number.isFinite);
  const startMs = b.from ? b.from.getTime() : valid.length ? valid.reduce((a, c) => Math.min(a, c), Infinity) : nowMs;
  const endMs = b.to ? b.to.getTime() : nowMs;
  const span = Math.max(0, endMs - startMs);
  const gran = span <= 2 * DAY_MS ? 'hour' : span <= 92 * DAY_MS ? 'day' : span <= 1100 * DAY_MS ? 'month' : 'year';
  const floor = (d: Date) => gran === 'hour' ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours())
    : gran === 'day' ? sod(d) : gran === 'month' ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(d.getFullYear(), 0, 1);
  const step = (d: Date) => gran === 'hour' ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1)
    : gran === 'day' ? addDays(d, 1) : gran === 'month' ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear() + 1, 0, 1);
  const key = (d: Date) => gran === 'hour' ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`
    : gran === 'day' ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : gran === 'month' ? `${d.getFullYear()}-${d.getMonth()}` : `${d.getFullYear()}`;
  const multiYear = new Date(startMs).getFullYear() !== new Date(endMs).getFullYear();
  const keys: string[] = [], labels: string[] = [];
  for (let c = floor(new Date(startMs)); c.getTime() < endMs && keys.length < 400; c = step(c)) {
    keys.push(key(c));
    labels.push(gran === 'hour' ? String(c.getHours()) : gran === 'day' ? String(c.getDate())
      : gran === 'month' ? MONTHS[c.getMonth()].slice(0, 3) + (multiYear ? ` ${String(c.getFullYear()).slice(2)}` : '') : String(c.getFullYear()));
  }
  const map = new Map(keys.map((k, i) => [k, i] as [string, number]));
  const unit = gran === 'hour' ? 'بالساعة' : gran === 'day' ? 'باليوم' : gran === 'month' ? 'بالشهر' : 'بالسنة';
  return { labels, unit, idx: (t: number) => map.get(key(new Date(t))) ?? -1 };
}

// ───────────────────────── المعادلات المالية (لكل طلب مسلَّم) ─────────────────────────
// T  = المبلغ الذي دفعه الزبون (شامل التوصيل وبعد الخصم)        P  = خصومات الأكواد
// M  = ربح التاجر المسجّل في الطلب                             CP0 = ربح الشركة بعد الخصم (المخزّن)
// CR = إيرادات الشركة = قيمة البضاعة بسعر الجملة للتاجر
// DL = تكاليف التوصيل = ما تبقّى من (T + P) بعد إيرادات الشركة وأرباح التجار
// GR = الإيرادات الإجمالية = CR + M          CP = ربح الشركة قبل التكاليف الداخلية = CR − K
// K  = تكاليف المنتجات (ما تدفعه الشركة لشراء البضاعة)
// التطابق:  T + P = GR + DL   (يتحقق دائماً)
interface Fin { T: number; P: number; M: number; CR: number; DL: number; CP: number; GR: number; K: number }
const zeroFin = (): Fin => ({ T: 0, P: 0, M: 0, CR: 0, DL: 0, CP: 0, GR: 0, K: 0 });
function fin(o: any): Fin {
  const T = n(o.totalAmount), P = n(o.promoDiscount), M = n(o.totalProfit);
  const wholesale = (Array.isArray(o.items) ? o.items : []).reduce((s: number, i: any) => s + n(i.cost) * (n(i.quantity) || 1), 0);
  const base = String(o.province || '').includes('البصرة') ? 3000 : 5000;
  const CR = wholesale > 0 ? wholesale : T + P - M - base;
  const DL = T + P - M - CR;
  const CP = n(o.companyProfit) + P;
  return { T, P, M, CR, DL, CP, GR: CR + M, K: CR - CP };
}
const addFin = (a: Fin, f: Fin) => { (Object.keys(f) as (keyof Fin)[]).forEach(k => { a[k] += f[k]; }); };

// ───────────────────────── حساب كل الإحصائيات للفترة ─────────────────────────
const ORDER_STATUS = [
  { key: 'delivered', label: 'مسلَّم', color: C.success },
  { key: 'processing', label: 'قيد المعالجة', color: C.info },
  { key: 'shipping', label: 'قيد الشحن', color: C.purple },
  { key: 'postponed', label: 'مؤجل', color: C.warning },
  { key: 'cancelled', label: 'ملغي', color: C.danger },
  { key: 'returned', label: 'مرتجع', color: '#b91c1c' },
];
const WD_STATUS = [
  { key: 'pending', label: 'معلق', color: C.warning },
  { key: 'approved', label: 'مقبول', color: C.info },
  { key: 'paid', label: 'مدفوع', color: C.success },
  { key: 'rejected', label: 'مرفوض', color: C.danger },
];

function compute(raw: any, b: Bounds, nowMs: number) {
  const orders: any[] = Array.isArray(raw?.orders) ? raw.orders : [];
  const users: any[] = Array.isArray(raw?.users) ? raw.users : [];
  const wds: any[] = Array.isArray(raw?.withdrawals) ? raw.withdrawals : [];
  const prods: any[] = Array.isArray(raw?.products) ? raw.products : [];
  const merchants = users.filter(u => u.role !== 'admin');
  const pById = new Map<number, any>(prods.map(p => [n(p.id), p] as [number, any]));
  const nameOf = new Map<number, string>(merchants.map(u => [n(u.id), String(u.storeName || u.phone || `#${u.id}`)] as [number, string]));

  // ── الطلبات ──
  const fo = orders.filter(o => within(o.createdAt, b));
  const st: Record<string, number> = {};
  fo.forEach(o => { st[o.status] = (st[o.status] || 0) + 1; });
  const delivered = fo.filter(o => o.status === 'delivered');
  const fins = delivered.map(o => ({ o, f: fin(o) }));
  const A = zeroFin();
  fins.forEach(x => addFin(A, x.f));
  const discountOrders = fins.filter(x => x.f.P > 0).length;
  const lost = (st.cancelled || 0) + (st.returned || 0);
  const active = (st.processing || 0) + (st.shipping || 0) + (st.postponed || 0);
  const provinces = new Map<string, number>();
  fo.forEach(o => { const p = String(o.province || 'غير محدد').trim() || 'غير محدد'; provinces.set(p, (provinces.get(p) || 0) + 1); });

  // ── السلاسل الزمنية ──
  const tm = (o: any) => new Date(o.createdAt).getTime();
  const bk = makeBuckets(fo.map(tm), b, nowMs);
  const z = () => bk.labels.map(() => 0);
  const series = { orders: z(), delivered: z(), gr: z(), cp: z() };
  fo.forEach(o => { const i = bk.idx(tm(o)); if (i >= 0) series.orders[i]++; });
  fins.forEach(({ o, f }) => { const i = bk.idx(tm(o)); if (i >= 0) { series.delivered[i]++; series.gr[i] += f.GR; series.cp[i] += f.CP; } });

  // ── التجار ──
  const pm = new Map<number, { id: number; name: string; orders: number; delivered: number; GR: number; M: number; CP: number }>();
  merchants.forEach(u => pm.set(n(u.id), { id: n(u.id), name: nameOf.get(n(u.id)) || '', orders: 0, delivered: 0, GR: 0, M: 0, CP: 0 }));
  fo.forEach(o => { const r = pm.get(n(o.merchantId)); if (r) r.orders++; });
  fins.forEach(({ o, f }) => { const r = pm.get(n(o.merchantId)); if (r) { r.delivered++; r.GR += f.GR; r.M += f.M; r.CP += f.CP; } });
  const perMerchant = [...pm.values()];
  const newMerchants = merchants.filter(u => within(u.createdAt, b)).length;
  const balances = merchants.reduce((s, u) => s + n(u.balance), 0);
  const pendingBalances = merchants.reduce((s, u) => s + n(u.pendingBalance), 0);

  // ── المنتجات ──
  const sold = new Map<number, { id: number; name: string; qty: number; rev: number; cat: string }>();
  delivered.forEach(o => (Array.isArray(o.items) ? o.items : []).forEach((it: any) => {
    const id = n(it.productId), p = pById.get(id), q = n(it.quantity) || 1;
    const r = sold.get(id) || { id, name: p?.name || it.product?.name || `#${id}`, qty: 0, rev: 0, cat: p?.category || 'غير مصنف' };
    r.qty += q; r.rev += n(it.price) * q; sold.set(id, r);
  }));
  const topProducts = [...sold.values()].sort((a, c) => c.qty - a.qty).slice(0, 5);
  const cats = new Map<string, { qty: number; rev: number }>();
  sold.forEach(r => { const c = cats.get(r.cat) || { qty: 0, rev: 0 }; c.qty += r.qty; c.rev += r.rev; cats.set(r.cat, c); });
  const topCats = [...cats.entries()].map(([name, v]) => ({ name, ...v })).sort((a, c) => c.rev - a.rev).slice(0, 5);
  const stockOf = (p: any) => n(p.stock);
  const inStock = prods.filter(p => stockOf(p) > 0);
  const stockCost = prods.reduce((s, p) => s + stockOf(p) * n(p.companyWholesalePrice), 0);
  const stockWholesale = prods.reduce((s, p) => s + stockOf(p) * n(p.wholesalePrice), 0);
  const sold30 = new Set<number>();
  orders.forEach(o => {
    if (o.status === 'delivered' && tm(o) >= nowMs - 30 * DAY_MS) (Array.isArray(o.items) ? o.items : []).forEach((it: any) => sold30.add(n(it.productId)));
  });
  const dead = prods.filter(p => stockOf(p) > 0 && p.isActive !== false && !sold30.has(n(p.id))).sort((a, c) => stockOf(c) - stockOf(a));

  // ── السحوبات ──
  const fw = wds.filter(w => within(w.createdAt, b));
  const wst: Record<string, { c: number; a: number }> = {};
  WD_STATUS.forEach(s => { wst[s.key] = { c: 0, a: 0 }; });
  const wByM = new Map<number, number>();
  fw.forEach(w => {
    const r = wst[w.status]; if (!r) return;
    r.c++; r.a += n(w.amount);
    if (w.status !== 'rejected') wByM.set(n(w.merchantId), (wByM.get(n(w.merchantId)) || 0) + n(w.amount));
  });
  const topWd = [...wByM.entries()].map(([id, a]) => ({ id, name: nameOf.get(id) || `#${id}`, a })).sort((x, y) => y.a - x.a).slice(0, 5);
  const outstanding = wds.filter(w => w.status === 'pending' || w.status === 'approved').reduce((s, w) => s + n(w.amount), 0);

  const minYear = orders.reduce((m, o) => { const y = new Date(o.createdAt).getFullYear(); return Number.isFinite(y) ? Math.min(m, y) : m; }, new Date(nowMs).getFullYear());

  return {
    A, st, total: fo.length, deliveredN: delivered.length, lost, active, discountOrders,
    storeOrders: fo.filter(o => o.source === 'store').length,
    provinces: [...provinces.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5),
    bk, series, perMerchant, merchantsN: merchants.length, newMerchants, balances, pendingBalances,
    topProducts, topCats, prodN: prods.length, inStockN: inStock.length,
    lowN: prods.filter(p => stockOf(p) > 0 && stockOf(p) <= 5).length, outN: prods.filter(p => stockOf(p) <= 0).length,
    stockCost, stockWholesale, dead, deadValue: dead.reduce((s, p) => s + stockOf(p) * n(p.companyWholesalePrice), 0),
    wst, wTotalN: fw.length, topWd, outstanding,
    wTotalA: fw.reduce((s, w) => s + n(w.amount), 0), minYear,
  };
}
type Stats = ReturnType<typeof compute>;

// ═════════════════════════ مكونات عامة ═════════════════════════
interface KpiProps { icon: any; color: string; label: string; value: string; unit?: string; sub?: string; onPress?: () => void }

function Card({ icon, color, title, hint, width, children }: { icon: any; color: string; title: string; hint?: string; width: number; children: ReactNode }) {
  return (
    <View style={[s.card, { width }]}>
      <View style={s.cardHead}>
        <View style={[s.cardIcon, { backgroundColor: tint(color) }]}><Ionicons name={icon} size={16} color={color} /></View>
        <View style={s.flex1}>
          <Text style={s.cardTitle}>{title}</Text>
          {hint ? <Text style={s.cardHint}>{hint}</Text> : null}
        </View>
      </View>
      {children}
    </View>
  );
}

function Kpi({ icon, color, label, value, unit, sub, onPress, width }: KpiProps & { width: number }) {
  const body = (
    <>
      <View style={[s.kpiIcon, { backgroundColor: tint(color) }]}><Ionicons name={icon} size={18} color={color} /></View>
      <Text style={s.kpiLabel} numberOfLines={1}>{label}</Text>
      <Text style={s.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}{unit ? <Text style={s.kpiUnit}> {unit}</Text> : null}
      </Text>
      {sub ? <Text style={s.kpiSub} numberOfLines={2}>{sub}</Text> : null}
    </>
  );
  return onPress
    ? <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={[s.kpi, { width }]}>{body}</TouchableOpacity>
    : <View style={[s.kpi, { width }]}>{body}</View>;
}

// عدد الأعمدة: أكبر قيمة تقسم عدد البطاقات بالتساوي ولا تصغّر البطاقة عن 150
function Tiles({ items, w }: { items: KpiProps[]; w: number }) {
  const cols = [4, 3, 2].find(c => items.length % c === 0 && (w - GAP * (c - 1)) / c >= 150) || 2;
  const tw = Math.floor((w - GAP * (cols - 1)) / cols);
  return <View style={s.grid}>{items.map(k => <Kpi key={k.label} {...k} width={tw} />)}</View>;
}

function Hero({ label, pill, value, chips }: { label: string; pill: string; value: string; chips: { icon: any; text: string }[] }) {
  return (
    <View style={s.hero}>
      <View style={s.heroDeco1} /><View style={s.heroDeco2} />
      <View style={s.heroTop}>
        <Text style={s.heroLabel}>{label}</Text>
        <View style={s.heroPill}><Text style={s.heroPillTxt}>{pill}</Text></View>
      </View>
      <Text style={s.heroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
        {value}<Text style={s.heroUnit}> {IQD}</Text>
      </Text>
      <View style={s.heroChips}>
        {chips.map(c => (
          <View key={c.text} style={s.heroChip}><Ionicons name={c.icon} size={13} color="#fff" /><Text style={s.heroChipTxt}>{c.text}</Text></View>
        ))}
      </View>
    </View>
  );
}

function Empty({ text = 'لا توجد بيانات في هذه الفترة' }: { text?: string }) {
  return <View style={s.emptyBox}><Ionicons name="file-tray-outline" size={26} color={C.muted} /><Text style={s.emptyTxt}>{text}</Text></View>;
}

function BarList({ rows }: { rows: { key: string; label: string; value: number; text: string; sub?: string; color: string }[] }) {
  if (!rows.length) return <Empty />;
  const max = Math.max(...rows.map(r => r.value), 0);
  return (
    <View style={s.gap10}>
      {rows.map(r => {
        const fill = max > 0 && r.value > 0 ? Math.max(2, (r.value / max) * 100) : 0;
        return (
          <View key={r.key} style={s.gap5}>
            <View style={s.blHead}>
              <Text style={s.blLabel} numberOfLines={1}>{r.label}</Text>
              <Text style={s.blText}>{r.text}</Text>
            </View>
            <View style={s.blTrack}>
              <View style={{ flex: fill, backgroundColor: r.color, borderRadius: 5 }} />
              <View style={{ flex: 100 - fill }} />
            </View>
            {r.sub ? <Text style={s.blSub}>{r.sub}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

function SegBar({ segs, total }: { segs: { key: string; label: string; count: number; color: string }[]; total: number }) {
  return (
    <View style={s.gap10}>
      <View style={s.segBar}>
        {segs.filter(x => x.count > 0).map((x, i) => (
          <View key={x.key} style={{ flex: x.count, backgroundColor: x.color, borderStartWidth: i > 0 ? 2 : 0, borderColor: '#fff' }} />
        ))}
        {total === 0 && <View style={{ flex: 1 }} />}
      </View>
      {segs.map(x => (
        <View key={x.key} style={s.legendRow}>
          <View style={[s.dot, { backgroundColor: x.color }]} />
          <Text style={s.legendLabel}>{x.label}</Text>
          <Text style={s.legendCount}>{cnt(x.count)}</Text>
          <Text style={s.legendPct}>{pct(ratio(x.count, total))}</Text>
        </View>
      ))}
    </View>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={s.stat}>
      <Text style={[s.statVal, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{value}</Text>
      <Text style={s.statLabel} numberOfLines={2}>{label}</Text>
    </View>
  );
}

function Pills<T extends string | number>({ options, value, onChange }: { options: { v: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.pillsRow}>
      {options.map(o => (
        <TouchableOpacity key={String(o.v)} activeOpacity={0.8} onPress={() => onChange(o.v)} style={[s.pill, value === o.v && s.pillOn]}>
          <Text style={[s.pillTxt, value === o.v && s.pillTxtOn]}>{o.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// رسم أعمدة متجاور (مجموعات) — يتمرّر أفقياً عند كثرة الأعمدة
function Trend({ labels, unit, series, width }: {
  labels: string[]; unit: string; width: number;
  series: { name: string; color: string; data: number[]; fmt: (v: number) => string }[];
}) {
  const inner = width - 32, H = 120, k = series.length;
  const max = Math.max(...series.flatMap(x => x.data), 0);
  if (!labels.length || max <= 0) return <Empty />;
  const slot = Math.max(k * 8 + 8, Math.floor(inner / labels.length));
  const bw = Math.max(4, Math.min(18, Math.floor((slot - 6) / k) - 2));
  const lead = series[0], peak = lead.data.indexOf(Math.max(...lead.data));
  return (
    <View style={s.gap10}>
      <View style={s.legendInline}>
        {series.map(x => (
          <View key={x.name} style={s.legendInlineItem}><View style={[s.dot, { backgroundColor: x.color }]} /><Text style={s.legendInlineTxt}>{x.name}</Text></View>
        ))}
        <Text style={s.trUnit}>{unit}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ width: Math.max(slot * labels.length, inner), flexDirection: ROW }}>
          {labels.map((lb, i) => (
            <View key={i} style={{ width: slot, alignItems: 'center', gap: 4 }}>
              <View style={{ height: H, flexDirection: ROW, alignItems: 'flex-end', gap: 2 }}>
                {series.map(x => (
                  <View key={x.name} style={{ width: bw, height: x.data[i] > 0 ? Math.max(3, (x.data[i] / max) * H) : 0, backgroundColor: x.color, borderRadius: 3 }} />
                ))}
              </View>
              <Text style={s.trLabel} numberOfLines={1}>{lb}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      <Text style={s.note}>أعلى {lead.name}: {lead.fmt(lead.data[peak])} ({labels[peak]})</Text>
    </View>
  );
}

function Defs({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={s.gap10}>
      <TouchableOpacity style={s.defsToggle} onPress={() => setOpen(v => !v)} activeOpacity={0.8}>
        <Ionicons name="calculator-outline" size={16} color={C.sub} />
        <Text style={s.defsTitle}>كيف تُحسب أرقام هذا القسم؟</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={C.muted} />
      </TouchableOpacity>
      {open && (
        <View style={s.defsBox}>
          {lines.map((t, i) => (
            <View key={i} style={s.defRow}><Text style={s.defBullet}>•</Text><Text style={s.defTxt}>{t}</Text></View>
          ))}
        </View>
      )}
    </View>
  );
}

function Thumb({ uri }: { uri?: string | null }) {
  const [bad, setBad] = useState(false);
  return uri && !bad
    ? <Image source={{ uri }} style={s.thumb} onError={() => setBad(true)} />
    : <View style={[s.thumb, s.thumbEmpty]}><Ionicons name="cube-outline" size={20} color={C.muted} /></View>;
}

// ═════════════════════════ نافذة الفلترة ═════════════════════════
function Calendar({ from, to, onPick }: { from: Date; to: Date; onPick: (d: Date) => void }) {
  const [cur, setCur] = useState(new Date(from.getFullYear(), from.getMonth(), 1));
  const first = (cur.getDay() + 1) % 7;
  const dim = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: dim }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const lo = sod(from).getTime(), hi = sod(to).getTime();
  return (
    <View style={s.cal}>
      <View style={s.calHead}>
        <TouchableOpacity style={s.calNav} onPress={() => setCur(new Date(cur.getFullYear(), cur.getMonth() - 1, 1))}><Ionicons name="chevron-forward" size={18} color={C.primary} /></TouchableOpacity>
        <Text style={s.calTitle}>{MONTHS[cur.getMonth()]} {cur.getFullYear()}</Text>
        <TouchableOpacity style={s.calNav} onPress={() => setCur(new Date(cur.getFullYear(), cur.getMonth() + 1, 1))}><Ionicons name="chevron-back" size={18} color={C.primary} /></TouchableOpacity>
      </View>
      <View style={s.calRow}>{WEEK.map(w => <Text key={w} style={s.calWeek}>{w}</Text>)}</View>
      <View style={s.calRow}>
        {cells.map((d, i) => {
          if (!d) return <View key={i} style={s.calCell} />;
          const t = new Date(cur.getFullYear(), cur.getMonth(), d).getTime();
          const edge = t === lo || t === hi, mid = t > lo && t < hi;
          return (
            <TouchableOpacity key={i} style={s.calCell} activeOpacity={0.7} onPress={() => onPick(new Date(cur.getFullYear(), cur.getMonth(), d))}>
              <View style={[s.calDay, mid && s.calMid, edge && s.calEdge]}>
                <Text style={[s.calDayTxt, edge && s.calDayTxtOn]}>{d}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const MODES: { v: Mode; label: string }[] = [
  { v: 'all', label: 'الكل' }, { v: 'year', label: 'سنة محددة' }, { v: 'month', label: 'شهر محدد' },
  { v: 'range', label: 'من – إلى' }, { v: 'day', label: 'يوم محدد' }, { v: 'last7', label: 'آخر 7 أيام' }, { v: 'last24', label: 'آخر 24 ساعة' },
];

function FilterSheet({ visible, value, minYear, onClose, onApply }: {
  visible: boolean; value: Filter; minYear: number; onClose: () => void; onApply: (f: Filter) => void;
}) {
  const [d, setD] = useState<Filter>(value);
  const [phase, setPhase] = useState<'from' | 'to'>('from');
  useEffect(() => { if (visible) { setD(value); setPhase('from'); } }, [visible]);
  const thisYear = new Date().getFullYear();
  const years: { v: number; label: string }[] = [];
  for (let y = thisYear; y >= Math.min(minYear, thisYear); y--) years.push({ v: y, label: String(y) });
  const pick = (date: Date) => {
    if (d.mode === 'day') return setD({ ...d, day: date });
    if (phase === 'from') { setD({ ...d, from: date, to: date }); setPhase('to'); }
    else { setD(date < d.from ? { ...d, from: date, to: d.from } : { ...d, to: date }); setPhase('from'); }
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={s.sheet}>
        <View style={s.sheetGrip} />
        <Text style={s.sheetTitle}>فلترة الفترة</Text>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={s.gap14}>
          <Pills options={MODES} value={d.mode} onChange={v => { setD({ ...d, mode: v }); setPhase('from'); }} />
          {(d.mode === 'year' || d.mode === 'month') && (
            <View style={s.gap8}>
              <Text style={s.sheetLabel}>السنة</Text>
              <Pills options={years} value={d.year} onChange={v => setD({ ...d, year: v })} />
            </View>
          )}
          {d.mode === 'month' && (
            <View style={s.gap8}>
              <Text style={s.sheetLabel}>الشهر</Text>
              <Pills options={MONTHS.map((m, i) => ({ v: i, label: m }))} value={d.month} onChange={v => setD({ ...d, month: v })} />
            </View>
          )}
          {(d.mode === 'day' || d.mode === 'range') && (
            <View style={s.gap8}>
              <Text style={s.sheetLabel}>
                {d.mode === 'day' ? `اليوم: ${dmy(d.day)}` : phase === 'from' ? `اختر تاريخ البداية — الحالي ${dmy(d.from)} – ${dmy(d.to)}` : `اختر تاريخ النهاية — البداية ${dmy(d.from)}`}
              </Text>
              <Calendar from={d.mode === 'day' ? d.day : d.from} to={d.mode === 'day' ? d.day : d.to} onPick={pick} />
            </View>
          )}
        </ScrollView>
        <View style={s.sheetBtns}>
          <TouchableOpacity style={s.btnGhost} onPress={onClose}><Text style={s.btnGhostTxt}>إلغاء</Text></TouchableOpacity>
          <TouchableOpacity style={s.btnMain} onPress={() => { onApply(d); onClose(); }}><Text style={s.btnMainTxt}>تطبيق</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

// ═════════════════════════ الأقسام ═════════════════════════
interface Costs { ref: { count: number; total: number }; camp: { count: number; total: number } }
interface SecProps { S: Stats; W: number; half: number; label: string; F: ReturnType<typeof financials>; costsState: 'ok' | 'loading' | 'error'; goto: (t: TabKey) => void }

// الملخص المالي: يجمع مبالغ الطلبات والتكاليف الداخلية
function financials(S: Stats, costs: Costs | null) {
  const a = S.A, ref = costs?.ref.total ?? 0, camp = costs?.camp.total ?? 0;
  const inApp = a.P + ref + camp, net = a.CP - inApp;
  return { ...a, ref, camp, inApp, net, marginGross: ratio(a.CP, a.CR), marginNet: ratio(net, a.CR) };
}

function Section({ title, label, children }: { title: string; label: string; children: ReactNode }) {
  return (
    <View style={s.gap12}>
      <View style={s.secHead}>
        <Text style={s.secTitle}>{title}</Text>
        <View style={s.secPill}><Ionicons name="calendar-outline" size={12} color={C.primary} /><Text style={s.secPillTxt}>{label}</Text></View>
      </View>
      {children}
    </View>
  );
}

// ── 1) النظرة العامة ──
function Overview({ S, W, F, label, costsState, goto }: SecProps) {
  const activeM = S.perMerchant.filter(m => m.orders > 0).length;
  return (
    <Section title="النظرة العامة للتطبيق" label={label}>
      <Hero label="ربح الشركة" pill={label} value={money(F.CP)}
        chips={[
          { icon: 'pie-chart-outline', text: `هامش ${pct(F.marginGross)}` },
          { icon: 'remove-circle-outline', text: `الصافي بعد التكاليف الداخلية ${money(F.net)} ${IQD}${costsState !== 'ok' ? ' (غير مكتمل)' : ''}` },
        ]} />
      <Tiles w={W} items={[
        { icon: 'trending-up-outline', color: C.success, label: 'الإيرادات الإجمالية', value: money(F.GR), unit: IQD, sub: 'إيرادات الشركة + أرباح التجار', onPress: () => goto('finance') },
        { icon: 'business-outline', color: C.primary, label: 'إيرادات الشركة', value: money(F.CR), unit: IQD, sub: 'بدون أرباح التجار والتوصيل', onPress: () => goto('finance') },
        { icon: 'people-outline', color: C.purple, label: 'أرباح التجار', value: money(F.M), unit: IQD, sub: 'المستحقة للتجار', onPress: () => goto('finance') },
        { icon: 'car-outline', color: C.info, label: 'تكاليف التوصيل', value: money(F.DL), unit: IQD, sub: `${cnt(S.deliveredN)} طلب مسلَّم`, onPress: () => goto('finance') },
        { icon: 'bag-handle-outline', color: C.primary, label: 'الطلبات', value: cnt(S.total), sub: `${cnt(S.deliveredN)} مسلَّم • ${pct(ratio(S.deliveredN, S.total))}`, onPress: () => goto('orders') },
        { icon: 'storefront-outline', color: C.amber, label: 'التجار النشطون', value: cnt(activeM), sub: `من ${cnt(S.merchantsN)} تاجر`, onPress: () => goto('merchants') },
        { icon: 'cube-outline', color: C.warning, label: 'المنتجات', value: cnt(S.prodN), sub: `${cnt(S.outN)} نفد • ${cnt(S.lowN)} منخفض`, onPress: () => goto('products') },
        { icon: 'wallet-outline', color: C.danger, label: 'سحوبات غير مدفوعة', value: money(S.outstanding), unit: IQD, sub: 'معلق + مقبول (حالياً)', onPress: () => goto('withdrawals') },
      ]} />
      <Card width={W} icon="stats-chart-outline" color={C.primary} title="الإيرادات والأرباح" hint="الإيرادات الإجمالية وربح الشركة للطلبات المسلَّمة">
        <Trend width={W} labels={S.bk.labels} unit={S.bk.unit} series={[
          { name: 'الإيرادات الإجمالية', color: C.primary, data: S.series.gr, fmt: v => `${money(v)} ${IQD}` },
          { name: 'ربح الشركة', color: C.success, data: S.series.cp, fmt: v => `${money(v)} ${IQD}` },
        ]} />
      </Card>
    </Section>
  );
}

// ── 2) الطلبات ──
function Orders({ S, W, half, label }: SecProps) {
  const a = S.A;
  const segs = ORDER_STATUS.map(x => ({ key: x.key, label: x.label, color: x.color, count: S.st[x.key] || 0 }));
  const closed = S.deliveredN + S.lost;
  return (
    <Section title="إحصائيات الطلبات" label={label}>
      <Tiles w={W} items={[
        { icon: 'bag-handle-outline', color: C.primary, label: 'إجمالي الطلبات', value: cnt(S.total), sub: 'كل الحالات' },
        { icon: 'checkmark-done-outline', color: C.success, label: 'الطلبات المسلَّمة', value: cnt(S.deliveredN), sub: pct(ratio(S.deliveredN, S.total)) + ' من الكل' },
        { icon: 'basket-outline', color: C.purple, label: 'متوسط قيمة الطلب', value: S.deliveredN ? money(a.T / S.deliveredN) : '—', unit: S.deliveredN ? IQD : undefined, sub: 'المسلَّم، شامل التوصيل' },
        { icon: 'globe-outline', color: C.info, label: 'طلبات المتاجر الإلكترونية', value: cnt(S.storeOrders), sub: pct(ratio(S.storeOrders, S.total)) + ' من الكل' },
      ]} />
      <View style={s.panels}>
        <Card width={half} icon="git-branch-outline" color={C.info} title="حالات الطلبات" hint={`${cnt(S.total)} طلب في الفترة`}>
          <SegBar segs={segs} total={S.total} />
          <View style={s.divider} />
          <View style={s.statsRow}>
            <Stat label="نسبة التسليم (من الكل)" value={pct(ratio(S.deliveredN, S.total))} color={C.success} />
            <Stat label="معدل النجاح (للمنتهية)" value={pct(ratio(S.deliveredN, closed))} color={C.primary} />
            <Stat label="نسبة الفقد (ملغي + مرتجع)" value={pct(ratio(S.lost, S.total))} color={C.danger} />
          </View>
        </Card>
        <Card width={half} icon="location-outline" color={C.amber} title="أكثر المحافظات طلباً">
          <BarList rows={S.provinces.map(([name, c]) => ({ key: name, label: name, value: c, text: `${cnt(c)} • ${pct(ratio(c, S.total))}`, color: C.amber }))} />
        </Card>
      </View>
      <Card width={W} icon="bar-chart-outline" color={C.primary} title="الطلبات عبر الزمن" hint="كل الطلبات مقابل المسلَّمة">
        <Trend width={W} labels={S.bk.labels} unit={S.bk.unit} series={[
          { name: 'كل الطلبات', color: C.primary, data: S.series.orders, fmt: v => cnt(v) },
          { name: 'المسلَّمة', color: C.success, data: S.series.delivered, fmt: v => cnt(v) },
        ]} />
      </Card>
      <Defs lines={[
        'الفترة تُحسب من تاريخ إنشاء الطلب.',
        'نسبة التسليم = المسلَّمة ÷ كل الطلبات. معدل النجاح = المسلَّمة ÷ (المسلَّمة + الملغاة + المرتجعة) ويستثني الطلبات التي لم تُغلق بعد.',
        'متوسط قيمة الطلب = مجموع ما دفعه الزبائن في الطلبات المسلَّمة ÷ عددها.',
      ]} />
    </Section>
  );
}

// ── 3) التجار ──
function Merchants({ S, W, half, label }: SecProps) {
  const [th, setTh] = useState(1);
  const [basis, setBasis] = useState<'delivered' | 'orders'>('delivered');
  const [all, setAll] = useState(false);
  const c = (m: Stats['perMerchant'][number]) => basis === 'delivered' ? m.delivered : m.orders;
  const total = S.perMerchant.length;
  const ok = S.perMerchant.filter(m => c(m) >= th).sort((x, y) => c(y) - c(x));
  const buckets = [
    { key: 'b0', label: 'بدون طلبات', color: C.muted, test: (v: number) => v === 0 },
    { key: 'b1', label: 'طلب واحد', color: C.warning, test: (v: number) => v === 1 },
    { key: 'b2', label: '2 – 4 طلبات', color: C.info, test: (v: number) => v >= 2 && v <= 4 },
    { key: 'b3', label: '5 – 9 طلبات', color: C.primary, test: (v: number) => v >= 5 && v <= 9 },
    { key: 'b4', label: '10 طلبات فأكثر', color: C.success, test: (v: number) => v >= 10 },
  ].map(b => ({ key: b.key, label: b.label, color: b.color, count: S.perMerchant.filter(m => b.test(c(m))).length }));
  const top = S.perMerchant.filter(m => m.orders > 0).sort((x, y) => y.orders - x.orders).slice(0, 5);
  const shown = all ? ok : ok.slice(0, 8);
  const activeM = S.perMerchant.filter(m => m.orders > 0).length;
  return (
    <Section title="إحصائيات التجار" label={label}>
      <Tiles w={W} items={[
        { icon: 'storefront-outline', color: C.primary, label: 'إجمالي التجار', value: cnt(S.merchantsN) },
        { icon: 'person-add-outline', color: C.success, label: 'تجار جدد', value: cnt(S.newMerchants), sub: 'سجّلوا خلال الفترة' },
        { icon: 'flash-outline', color: C.amber, label: 'تجار نشطون', value: cnt(activeM), sub: `${pct(ratio(activeM, S.merchantsN))} حققوا طلباً في الفترة` },
        { icon: 'moon-outline', color: C.muted, label: 'تجار غير نشطين', value: cnt(S.merchantsN - activeM), sub: 'بدون أي طلب في الفترة' },
        { icon: 'cash-outline', color: C.success, label: 'أرصدة التجار', value: money(S.balances), unit: IQD, sub: 'القابلة للسحب حالياً' },
        { icon: 'hourglass-outline', color: C.warning, label: 'أرصدة معلقة', value: money(S.pendingBalances), unit: IQD, sub: 'أرباح طلبات لم تُسلَّم بعد' },
      ]} />
      <View style={s.panels}>
        <Card width={half} icon="pulse-outline" color={C.amber} title="نشاط التجار" hint="كم تاجراً حقق عدداً معيناً من الطلبات فأكثر">
          <Text style={s.sheetLabel}>الحد الأدنى للطلبات</Text>
          <Pills options={[1, 2, 3, 5, 10, 20].map(v => ({ v, label: `${v}+` }))} value={th} onChange={setTh} />
          <Text style={s.sheetLabel}>نوع الطلبات</Text>
          <Pills options={[{ v: 'delivered' as const, label: 'المسلَّمة فقط' }, { v: 'orders' as const, label: 'كل الحالات' }]} value={basis} onChange={setBasis} />
          <View style={s.activityBox}>
            <Text style={s.activityNum}>{cnt(ok.length)}</Text>
            <Text style={s.activityTxt}>
              من {cnt(total)} تاجر ({pct(ratio(ok.length, total))}) حققوا {th === 1 ? 'طلباً واحداً على الأقل' : `${th} طلبات فأكثر`}
            </Text>
          </View>
          <View style={s.divider} />
          <SegBar segs={buckets} total={total} />
        </Card>
        <Card width={half} icon="list-outline" color={C.primary} title={`التجار الذين حققوا ${th}+ طلب`} hint="مرتبون حسب عدد الطلبات">
          {ok.length === 0 ? <Empty text="لا يوجد تجار بهذا الحد" /> : (
            <View style={s.gap10}>
              {shown.map((m, i) => (
                <View key={m.id} style={s.mRow}>
                  <Text style={s.mRank}>{i + 1}</Text>
                  <Text style={s.mName} numberOfLines={1}>{m.name}</Text>
                  <Text style={s.mCount}>{cnt(c(m))} طلب</Text>
                </View>
              ))}
              {ok.length > 8 && (
                <TouchableOpacity style={s.moreBtn} onPress={() => setAll(v => !v)}>
                  <Text style={s.moreTxt}>{all ? 'عرض أقل' : `عرض الكل (${ok.length})`}</Text>
                  <Ionicons name={all ? 'chevron-up' : 'chevron-down'} size={14} color={C.primary} />
                </TouchableOpacity>
              )}
            </View>
          )}
        </Card>
      </View>
      <Card width={W} icon="trophy-outline" color={C.amber} title="أفضل 5 تجار" hint="حسب عدد الطلبات في الفترة">
        <BarList rows={top.map(m => ({
          key: String(m.id), label: m.name, value: m.orders, color: C.amber, text: `${cnt(m.orders)} طلب • ${cnt(m.delivered)} مسلَّم`,
          sub: `الإيرادات ${money(m.GR)} • ربح التاجر ${money(m.M)} • ربح الشركة ${money(m.CP)} ${IQD}`,
        }))} />
      </Card>
      <Defs lines={[
        'نشط = لديه طلب واحد على الأقل أُنشئ ضمن الفترة. يمكنك احتساب المسلَّمة فقط أو كل الحالات.',
        'الأرصدة (القابلة للسحب والمعلقة) لقطة حالية ولا تتأثر بالفلتر. التجار الجدد يُحسبون بتاريخ التسجيل.',
        'الإيرادات وأرباح التجار وربح الشركة في قائمة أفضل التجار من الطلبات المسلَّمة فقط.',
      ]} />
    </Section>
  );
}

// ── 4) الإيرادات المالية ──
function Finance({ S, W, half, label, F, costsState }: SecProps) {
  const base = Math.max(F.GR, 1);
  const P = (v: number) => Math.min(100, Math.max(0, (v / base) * 100));
  let run = F.GR;
  const steps: { label: string; value: number; kind: 'total' | 'down'; color: string }[] = [
    { label: 'الإيرادات الإجمالية', value: F.GR, kind: 'total', color: C.primary },
    { label: 'أرباح التجار', value: F.M, kind: 'down', color: C.purple },
    { label: 'إيرادات الشركة', value: F.CR, kind: 'total', color: C.info },
    { label: 'تكاليف المنتجات', value: F.K, kind: 'down', color: C.amber },
    { label: 'ربح الشركة', value: F.CP, kind: 'total', color: C.success },
    { label: 'الخصومات', value: F.P, kind: 'down', color: C.danger },
    { label: 'مكافآت الإحالة', value: F.ref, kind: 'down', color: C.danger },
    { label: 'مكافآت التحديات', value: F.camp, kind: 'down', color: C.danger },
    { label: 'صافي ربح الشركة', value: F.net, kind: 'total', color: F.net >= 0 ? C.success : C.danger },
  ];
  const rows = steps.map(st => {
    let start = 0, width = P(Math.max(0, st.value));
    if (st.kind === 'down') { start = P(Math.max(0, run - st.value)); width = P(Math.max(0, Math.min(st.value, run))); run -= st.value; }
    else run = st.value;
    const w = width > 0 ? Math.max(width, 1.5) : 0;
    return { ...st, start, w, text: st.kind === 'down' ? minus(st.value) : money(st.value) };
  });
  const costRows = [
    { label: 'خصومات الأكواد', sub: `${cnt(S.discountOrders)} طلب مسلَّم استخدم كوداً`, value: F.P, icon: 'pricetag-outline' },
    { label: 'مكافآت نظام الإحالة', sub: costsState === 'ok' ? 'مكافآت مدفوعة' : 'غير متاح', value: F.ref, icon: 'people-circle-outline' },
    { label: 'مكافآت التحديات (نقدية)', sub: costsState === 'ok' ? 'كاش باك مصروف' : 'غير متاح', value: F.camp, icon: 'trophy-outline' },
  ];
  return (
    <Section title="الإيرادات المالية" label={label}>
      <Tiles w={W} items={[
        { icon: 'trending-up-outline', color: C.primary, label: 'الإيرادات الإجمالية', value: money(F.GR), unit: IQD, sub: 'إيرادات الشركة + أرباح التجار' },
        { icon: 'business-outline', color: C.info, label: 'إيرادات الشركة', value: money(F.CR), unit: IQD, sub: 'المبيعات عدا أرباح التجار والتوصيل' },
        { icon: 'ribbon-outline', color: C.success, label: 'ربح الشركة', value: money(F.CP), unit: IQD, sub: 'بعد تكاليف المنتجات' },
        { icon: 'people-outline', color: C.purple, label: 'أرباح التجار', value: money(F.M), unit: IQD, sub: 'ما استحقه التجار' },
        { icon: 'car-outline', color: C.warning, label: 'تكاليف التوصيل', value: money(F.DL), unit: IQD, sub: 'عدا إيرادات الشركة والمنتجات' },
        { icon: 'pie-chart-outline', color: F.net >= 0 ? C.success : C.danger, label: 'هامش ربح الشركة', value: pct(F.marginGross), sub: `الصافي بعد التكاليف الداخلية ${pct(F.marginNet)}` },
      ]} />
      <View style={s.panels}>
        <Card width={half} icon="layers-outline" color={C.primary} title="الشلال المالي" hint="من الإيرادات الإجمالية إلى صافي ربح الشركة">
          <View style={s.gap12}>
            {rows.map(r => (
              <View key={r.label} style={s.gap5}>
                <View style={s.blHead}>
                  <Text style={s.blLabel} numberOfLines={1}>{r.kind === 'down' ? '− ' : r.label === 'ربح الشركة' || r.label === 'صافي ربح الشركة' || r.label === 'إيرادات الشركة' ? '= ' : ''}{r.label}</Text>
                  <Text style={[s.blText, { color: r.color }]}>{r.text} <Text style={s.wfUnit}>{IQD}</Text></Text>
                </View>
                <View style={s.wfTrack}>
                  <View style={{ flex: r.start }} />
                  <View style={{ flex: r.w, backgroundColor: r.color, borderRadius: 6 }} />
                  <View style={{ flex: Math.max(0, 100 - r.start - r.w) }} />
                </View>
              </View>
            ))}
          </View>
        </Card>
        <Card width={half} icon="flame-outline" color={C.danger} title="التكاليف المستهلكة داخل التطبيق" hint="الخصومات والمكافآت التي تتحملها الشركة">
          <View style={s.gap12}>
            {costRows.map(r => (
              <View key={r.label} style={s.costRow}>
                <View style={[s.cardIcon, { backgroundColor: tint(C.danger) }]}><Ionicons name={r.icon as any} size={16} color={C.danger} /></View>
                <View style={s.flex1}>
                  <Text style={s.costLabel}>{r.label}</Text>
                  <Text style={s.costSub}>{r.sub}</Text>
                </View>
                <Text style={s.costVal}>{money(r.value)} <Text style={s.wfUnit}>{IQD}</Text></Text>
              </View>
            ))}
          </View>
          <View style={s.divider} />
          <View style={s.costRow}>
            <Text style={[s.costLabel, s.flex1]}>إجمالي التكاليف الداخلية</Text>
            <Text style={[s.costVal, { color: C.danger }]}>{money(F.inApp)} <Text style={s.wfUnit}>{IQD}</Text></Text>
          </View>
          <View style={s.statsRow}>
            <Stat label="من ربح الشركة" value={pct(ratio(F.inApp, F.CP))} color={C.danger} />
            <Stat label="هامش الربح قبل التكاليف" value={pct(F.marginGross)} color={C.primary} />
            <Stat label="هامش الربح الصافي" value={pct(F.marginNet)} color={F.net >= 0 ? C.success : C.danger} />
          </View>
          {costsState !== 'ok' && (
            <Text style={[s.note, { color: C.warning }]}>
              {costsState === 'loading' ? 'جارٍ تحميل مكافآت الإحالة والتحديات…' : 'تعذّر تحميل مكافآت الإحالة والتحديات — الصافي المعروض غير شامل لها. تأكد من إضافة المسار /api/admin/stats/app-costs.'}
            </Text>
          )}
        </Card>
      </View>
      <Defs lines={[
        'كل الأرقام من الطلبات المسلَّمة فقط ضمن الفترة (حسب تاريخ إنشاء الطلب).',
        'الإيرادات الإجمالية = إيرادات الشركة + أرباح التجار، أي مبالغ الطلبات بدون تكاليف التوصيل.',
        'إيرادات الشركة = جميع المبيعات عدا أرباح التجار وتكاليف التوصيل (قيمة البضاعة بسعر الجملة للتاجر).',
        'ربح الشركة = إيرادات الشركة − تكاليف المنتجات، أي (سعر الشركة − سعر الجملة) × الكمية.',
        'أرباح التجار = ربح التاجر المسجّل في كل طلب. تكاليف التوصيل = ما تبقى من مبلغ الطلب بعد إيرادات الشركة وأرباح التجار.',
        'التكاليف الداخلية = خصومات الأكواد + مكافآت الإحالة المدفوعة + مكافآت التحديات النقدية. مكافآت التحديات على شكل أكواد تُحتسب ضمن الخصومات عند استخدامها فلا تتكرر.',
        'الهامش = الربح ÷ إيرادات الشركة. الصافي = ربح الشركة − التكاليف الداخلية.',
      ]} />
    </Section>
  );
}

// ── 5) المنتجات ──
function Products({ S, W, half, label }: SecProps) {
  const [all, setAll] = useState(false);
  const dead = all ? S.dead.slice(0, 10) : S.dead.slice(0, 5);
  return (
    <Section title="إحصائيات المنتجات" label={label}>
      <Tiles w={W} items={[
        { icon: 'cube-outline', color: C.primary, label: 'إجمالي المنتجات', value: cnt(S.prodN) },
        { icon: 'checkmark-circle-outline', color: C.success, label: 'متوفرة', value: cnt(S.inStockN), sub: pct(ratio(S.inStockN, S.prodN)) + ' من المنتجات' },
        { icon: 'alert-circle-outline', color: C.warning, label: 'مخزون منخفض', value: cnt(S.lowN), sub: '5 قطع أو أقل' },
        { icon: 'close-circle-outline', color: C.danger, label: 'نفد المخزون', value: cnt(S.outN) },
        { icon: 'archive-outline', color: C.info, label: 'قيمة المخزون', value: money(S.stockCost), unit: IQD, sub: 'بسعر تكلفة الشركة' },
        { icon: 'pricetags-outline', color: C.purple, label: 'قيمته بسعر الجملة', value: money(S.stockWholesale), unit: IQD, sub: `ربح محتمل ${money(S.stockWholesale - S.stockCost)}` },
      ]} />
      <View style={s.panels}>
        <Card width={half} icon="flame-outline" color={C.success} title="الأكثر مبيعاً" hint="المسلَّمة ضمن الفترة حسب الكمية">
          <BarList rows={S.topProducts.map(p => ({ key: String(p.id), label: p.name, value: p.qty, color: C.success, text: `${cnt(p.qty)} قطعة`, sub: `مبيعات ${money(p.rev)} ${IQD}` }))} />
        </Card>
        <Card width={half} icon="apps-outline" color={C.info} title="المبيعات حسب التصنيف" hint="حسب قيمة المبيعات">
          <BarList rows={S.topCats.map(c => ({ key: c.name, label: c.name, value: c.rev, color: C.info, text: `${money(c.rev)} ${IQD}`, sub: `${cnt(c.qty)} قطعة` }))} />
        </Card>
      </View>
      <Card width={W} icon="snow-outline" color={C.amber} title="مخزون راكد" hint="متوفر ولم يُسلَّم منه شيء خلال آخر 30 يوماً (لا يتأثر بالفلتر)">
        {S.dead.length === 0 ? <Empty text="لا يوجد مخزون راكد" /> : (
          <View style={s.gap10}>
            <View style={s.deadSummary}>
              <Text style={s.deadSummaryLabel}>{cnt(S.dead.length)} منتج راكد • قيمتها بسعر التكلفة</Text>
              <Text style={s.deadSummaryVal}>{money(S.deadValue)} {IQD}</Text>
            </View>
            {dead.map(p => (
              <View key={p.id} style={s.deadRow}>
                <Thumb uri={p.imageUrl || p.image_url} />
                <View style={s.flex1}>
                  <Text style={s.deadName} numberOfLines={2}>{p.name}</Text>
                  <Text style={s.deadSub}>{cnt(n(p.stock))} قطعة × {money(n(p.companyWholesalePrice))} {IQD}</Text>
                </View>
                <Text style={s.deadVal}>{money(n(p.stock) * n(p.companyWholesalePrice))}</Text>
              </View>
            ))}
            {S.dead.length > 5 && (
              <TouchableOpacity style={s.moreBtn} onPress={() => setAll(v => !v)}>
                <Text style={s.moreTxt}>{all ? 'عرض أقل' : 'عرض أكثر'}</Text>
                <Ionicons name={all ? 'chevron-up' : 'chevron-down'} size={14} color={C.primary} />
              </TouchableOpacity>
            )}
          </View>
        )}
      </Card>
      <Defs lines={[
        'المبيعات من الطلبات المسلَّمة ضمن الفترة بسعر البيع للزبون (قبل خصومات الأكواد).',
        'قيمة المخزون = الكمية × سعر تكلفة الشركة. الربح المحتمل = (سعر الجملة − سعر الشركة) × الكمية.',
        'أرقام المخزون لقطة حالية. الراكد = منتج فعّال بمخزون أكبر من صفر وبدون أي تسليم خلال 30 يوماً.',
      ]} />
    </Section>
  );
}

// ── 6) السحوبات ──
function Withdrawals({ S, W, half, label }: SecProps) {
  const w = S.wst;
  const net = S.wTotalA - w.rejected.a;
  return (
    <Section title="إحصائيات السحوبات" label={label}>
      <Tiles w={W} items={[
        { icon: 'document-text-outline', color: C.primary, label: 'عدد الطلبات', value: cnt(S.wTotalN), sub: 'طلبات سحب في الفترة' },
        { icon: 'cash-outline', color: C.info, label: 'إجمالي المطلوب', value: money(S.wTotalA), unit: IQD, sub: `الصافي بعد المرفوض ${money(net)}` },
        { icon: 'checkmark-done-outline', color: C.success, label: 'المدفوع', value: money(w.paid.a), unit: IQD, sub: `${cnt(w.paid.c)} طلب` },
        { icon: 'hourglass-outline', color: C.warning, label: 'بانتظار الدفع', value: money(w.pending.a + w.approved.a), unit: IQD, sub: `${cnt(w.pending.c + w.approved.c)} طلب (معلق + مقبول)` },
      ]} />
      <View style={s.panels}>
        <Card width={half} icon="swap-vertical-outline" color={C.primary} title="حالات السحوبات" hint="حسب تاريخ إنشاء الطلب">
          <SegBar segs={WD_STATUS.map(x => ({ key: x.key, label: x.label, color: x.color, count: w[x.key].c }))} total={S.wTotalN} />
          <View style={s.divider} />
          <View style={s.gap10}>
            {WD_STATUS.map(x => (
              <View key={x.key} style={s.legendRow}>
                <View style={[s.dot, { backgroundColor: x.color }]} />
                <Text style={s.legendLabel}>{x.label}</Text>
                <Text style={s.legendCount}>{money(w[x.key].a)} <Text style={s.wfUnit}>{IQD}</Text></Text>
              </View>
            ))}
          </View>
          <View style={s.divider} />
          <View style={s.statsRow}>
            <Stat label="متوسط قيمة السحب" value={S.wTotalN ? money(S.wTotalA / S.wTotalN) : '—'} color={C.primary} />
            <Stat label="نسبة الرفض" value={pct(ratio(w.rejected.c, S.wTotalN))} color={C.danger} />
            <Stat label="نسبة المدفوع" value={pct(ratio(w.paid.c, S.wTotalN))} color={C.success} />
          </View>
        </Card>
        <Card width={half} icon="trophy-outline" color={C.amber} title="أكثر التجار سحباً" hint="بدون الطلبات المرفوضة">
          <BarList rows={S.topWd.map(t => ({ key: String(t.id), label: t.name, value: t.a, color: C.amber, text: `${money(t.a)} ${IQD}` }))} />
        </Card>
      </View>
      <Card width={W} icon="scale-outline" color={C.purple} title="التزامات الشركة تجاه التجار" hint="لقطة حالية — لا تتأثر بالفلتر">
        <View style={s.statsRow}>
          <Stat label="أرصدة قابلة للسحب" value={money(S.balances)} color={C.success} />
          <Stat label="سحوبات غير مدفوعة" value={money(S.outstanding)} color={C.warning} />
          <Stat label="أرصدة معلقة" value={money(S.pendingBalances)} color={C.info} />
        </View>
        <Text style={s.note}>مبلغ السحب يُخصم من رصيد التاجر لحظة الطلب، لذلك لا يتكرر بين الرصيد والسحوبات غير المدفوعة.</Text>
      </Card>
      <Defs lines={[
        'السحوبات تُصنَّف بتاريخ إنشاء الطلب. الصافي = الإجمالي − المرفوض.',
        'بانتظار الدفع = المعلق + المقبول غير المدفوع.',
        'الالتزامات الحالية = الأرصدة القابلة للسحب + السحوبات غير المدفوعة؛ الأرصدة المعلقة أرباح طلبات لم تُسلَّم بعد.',
      ]} />
    </Section>
  );
}

// ═════════════════════════ الشاشة الرئيسية ═════════════════════════
export default function StatsTab() {
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<TabKey>('overview');
  const [sheet, setSheet] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stamp, setStamp] = useState(() => Math.floor(Date.now() / 60000));
  const [filter, setFilter] = useState<Filter>(() => {
    const t = new Date();
    return { mode: 'all', year: t.getFullYear(), month: t.getMonth(), day: sod(t), from: sod(t), to: sod(t) };
  });
  useEffect(() => {
    const id = setInterval(() => setStamp(Math.floor(Date.now() / 60000)), 60000);
    return () => clearInterval(id);
  }, []);
  const nowMs = stamp * 60000;
  const bounds = useMemo(() => resolveBounds(filter, nowMs), [filter, nowMs]);

  // المفتاح يبدأ بـ admin-stats-data فتبقى أي عملية invalidate قديمة فعّالة
  const main = useQuery<any>({
    queryKey: ['admin-stats-data', 'all'],
    queryFn: async () => (await api.get('/api/admin/stats-data')).data,
    staleTime: 30_000, refetchInterval: 60_000, retry: 2, retryDelay: 2000,
  });
  const fromISO = bounds.from ? bounds.from.toISOString() : '';
  const toISO = bounds.to ? bounds.to.toISOString() : '';
  const costsQ = useQuery<Costs>({
    queryKey: ['admin-stats-data', 'app-costs', fromISO, toISO],
    queryFn: async () => {
      const r = (await api.get('/api/admin/stats/app-costs', { params: { from: fromISO || undefined, to: toISO || undefined } })).data;
      return { ref: { count: n(r?.referral?.count), total: n(r?.referral?.total) }, camp: { count: n(r?.campaigns?.count), total: n(r?.campaigns?.total) } };
    },
    staleTime: 30_000, retry: 1,
  });
  const lastCosts = useRef<Costs | null>(null);
  if (costsQ.data) lastCosts.current = costsQ.data;
  const costs = costsQ.data ?? lastCosts.current;
  const costsState: 'ok' | 'loading' | 'error' = costsQ.data ? 'ok' : costsQ.isError ? 'error' : 'loading';

  const S = useMemo(() => (main.data ? compute(main.data, bounds, nowMs) : null), [main.data, bounds, nowMs]);
  const F = useMemo(() => (S ? financials(S, costs) : null), [S, costs]);

  const onRefresh = async () => {
    setRefreshing(true);
    setStamp(Math.floor(Date.now() / 60000));
    try { await Promise.all([main.refetch(), costsQ.refetch()]); } finally { setRefreshing(false); }
  };

  if (!S || !F) {
    if (main.isError) {
      return (
        <View style={s.center}>
          <Ionicons name="cloud-offline-outline" size={52} color={C.danger} />
          <Text style={s.errTitle}>تعذر تحميل الإحصائيات</Text>
          <Text style={s.errSub}>تحقق من الاتصال بالسيرفر ثم أعد المحاولة</Text>
          <TouchableOpacity style={s.retryBtn} onPress={() => main.refetch()} activeOpacity={0.85}>
            <Ionicons name="refresh-outline" size={16} color="#fff" /><Text style={s.retryTxt}>إعادة المحاولة</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return <View style={s.center}><ActivityIndicator size="large" color={C.primary} /><Text style={s.loadingTxt}>جاري تحميل الإحصائيات...</Text></View>;
  }

  const W = Math.min(width, MAX_W) - PAD * 2;
  const half = width >= 900 ? Math.floor((W - GAP) / 2) : W;
  const props: SecProps = { S, W, half, label: bounds.label, F, costsState, goto: setTab };

  return (
    <>
      <ScrollView
        style={s.root} showsVerticalScrollIndicator={false} stickyHeaderIndices={[0]} contentContainerStyle={s.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
      >
        <View style={s.header}>
          <View style={[s.headerInner, { width: W }]}>
            <View style={s.filterRow}>
              <TouchableOpacity style={s.filterBtn} activeOpacity={0.85} onPress={() => setSheet(true)}>
                <Ionicons name="calendar-outline" size={18} color={C.primary} />
                <View style={s.flex1}>
                  <Text style={s.filterLabel}>الفترة</Text>
                  <Text style={s.filterValue} numberOfLines={1}>{bounds.label}</Text>
                </View>
                <Ionicons name="chevron-down" size={16} color={C.muted} />
              </TouchableOpacity>
              <TouchableOpacity style={s.refreshBtn} activeOpacity={0.85} onPress={onRefresh}>
                {main.isFetching || refreshing ? <ActivityIndicator size="small" color={C.primary} /> : <Ionicons name="refresh-outline" size={20} color={C.primary} />}
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabsRow}>
              {TABS.map(t => {
                const on = t.key === tab;
                return (
                  <TouchableOpacity key={t.key} activeOpacity={0.85} onPress={() => setTab(t.key)}
                    accessibilityRole="button" accessibilityState={{ selected: on }} style={[s.tab, on && s.tabOn]}>
                    <Ionicons name={t.icon as any} size={15} color={on ? '#fff' : C.sub} />
                    <Text style={[s.tabTxt, on && s.tabTxtOn]}>{t.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>

        <View style={[s.body, { width: W }]}>
          {main.isError && (
            <TouchableOpacity style={s.banner} onPress={() => main.refetch()} activeOpacity={0.85}>
              <Ionicons name="alert-circle-outline" size={18} color={C.warning} />
              <Text style={s.bannerTxt}>تعذّر التحديث، يتم عرض آخر بيانات محمّلة. اضغط للمحاولة مجدداً</Text>
            </TouchableOpacity>
          )}
          {tab === 'overview' && <Overview {...props} />}
          {tab === 'orders' && <Orders {...props} />}
          {tab === 'merchants' && <Merchants {...props} />}
          {tab === 'finance' && <Finance {...props} />}
          {tab === 'products' && <Products {...props} />}
          {tab === 'withdrawals' && <Withdrawals {...props} />}
          <Text style={s.footer}>آخر تحديث {main.dataUpdatedAt ? clock(main.dataUpdatedAt) : '—'}</Text>
        </View>
      </ScrollView>
      <FilterSheet visible={sheet} value={filter} minYear={S.minYear} onClose={() => setSheet(false)} onApply={setFilter} />
    </>
  );
}

// ═════════════════════════ الأنماط ═════════════════════════
const shadow = { shadowColor: '#0f172a', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 1 } as const;

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { alignItems: 'center', paddingBottom: 48 },
  flex1: { flex: 1 },
  gap5: { gap: 5 }, gap8: { gap: 8 }, gap10: { gap: 10 }, gap12: { gap: 12 }, gap14: { gap: 14, paddingBottom: 8 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10, padding: 24, backgroundColor: C.bg },
  loadingTxt: { fontSize: 14, color: C.muted, marginTop: 6 },
  errTitle: { fontSize: 17, fontWeight: '800', color: C.text, marginTop: 6 },
  errSub: { fontSize: 13, color: C.muted, textAlign: 'center' },
  retryBtn: { flexDirection: ROW, alignItems: 'center', gap: 8, backgroundColor: C.primary, paddingHorizontal: 22, paddingVertical: 11, borderRadius: 14, marginTop: 10 },
  retryTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },

  header: { alignSelf: 'stretch', alignItems: 'center', backgroundColor: C.bg, paddingTop: 10, paddingBottom: 8, paddingHorizontal: PAD },
  headerInner: { gap: 10 },
  filterRow: { flexDirection: ROW, gap: 8 },
  filterBtn: { flex: 1, flexDirection: ROW, alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 9, ...shadow },
  filterLabel: { fontSize: 10.5, color: C.muted, fontWeight: '700', textAlign: 'right' },
  filterValue: { fontSize: 14, color: C.text, fontWeight: '800', textAlign: 'right' },
  refreshBtn: { width: 48, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: C.border, justifyContent: 'center', alignItems: 'center', ...shadow },
  tabsRow: { flexDirection: ROW, gap: 8, paddingVertical: 2 },
  tab: { flexDirection: ROW, alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 14, backgroundColor: '#e8edf3' },
  tabOn: { backgroundColor: C.primary },
  tabTxt: { fontSize: 12.5, fontWeight: '700', color: C.sub },
  tabTxtOn: { color: '#fff' },

  body: { gap: GAP },
  banner: { flexDirection: ROW, alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 12 },
  bannerTxt: { flex: 1, fontSize: 12.5, color: C.sub, fontWeight: '600', textAlign: 'right' },
  footer: { textAlign: 'center', fontSize: 11, color: C.muted, marginTop: 4 },
  secHead: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  secTitle: { fontSize: 18, fontWeight: '800', color: C.text },
  secPill: { flexDirection: ROW, alignItems: 'center', gap: 5, backgroundColor: tint(C.primary, '12'), paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, maxWidth: '60%' },
  secPillTxt: { fontSize: 11.5, fontWeight: '700', color: C.primary },

  hero: { backgroundColor: C.primary, borderRadius: 24, padding: 20, gap: 10, overflow: 'hidden' },
  heroDeco1: { position: 'absolute', width: 190, height: 190, borderRadius: 95, backgroundColor: 'rgba(255,255,255,0.07)', top: -70, end: -50 },
  heroDeco2: { position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: 'rgba(255,255,255,0.06)', bottom: -45, start: 20 },
  heroTop: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  heroLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: '700' },
  heroPill: { backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, maxWidth: '60%' },
  heroPillTxt: { color: '#fff', fontSize: 11.5, fontWeight: '700' },
  heroValue: { color: '#fff', fontSize: 34, fontWeight: '800', textAlign: 'right', fontVariant: ['tabular-nums'] },
  heroUnit: { fontSize: 15, fontWeight: '600', color: 'rgba(255,255,255,0.8)' },
  heroChips: { flexDirection: ROW, flexWrap: 'wrap', gap: 8 },
  heroChip: { flexDirection: ROW, alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12 },
  heroChipTxt: { color: '#fff', fontSize: 11.5, fontWeight: '700' },

  grid: { flexDirection: ROW, flexWrap: 'wrap', gap: GAP },
  kpi: { backgroundColor: C.card, borderRadius: 20, padding: 14, gap: 4, alignItems: START, borderWidth: 1, borderColor: C.border, ...shadow },
  kpiIcon: { width: 36, height: 36, borderRadius: 11, justifyContent: 'center', alignItems: 'center', marginBottom: 4 },
  kpiLabel: { fontSize: 12, color: C.sub, fontWeight: '700', textAlign: 'right', alignSelf: 'stretch' },
  kpiValue: { fontSize: 19, fontWeight: '800', color: C.text, textAlign: 'right', alignSelf: 'stretch', fontVariant: ['tabular-nums'] },
  kpiUnit: { fontSize: 11, fontWeight: '600', color: C.muted },
  kpiSub: { fontSize: 11, color: C.muted, textAlign: 'right', alignSelf: 'stretch' },

  panels: { flexDirection: ROW, flexWrap: 'wrap', gap: GAP, alignItems: 'flex-start' },
  card: { backgroundColor: C.card, borderRadius: 22, padding: 16, gap: 12, borderWidth: 1, borderColor: C.border, ...shadow },
  cardHead: { flexDirection: ROW, alignItems: 'center', gap: 10 },
  cardIcon: { width: 32, height: 32, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  cardTitle: { fontSize: 15, fontWeight: '800', color: C.text, textAlign: 'right' },
  cardHint: { fontSize: 11.5, color: C.muted, textAlign: 'right', marginTop: 1 },
  divider: { height: 1, backgroundColor: C.border },
  note: { fontSize: 11.5, color: C.muted, lineHeight: 18, textAlign: 'right' },
  emptyBox: { alignItems: 'center', gap: 6, paddingVertical: 14 },
  emptyTxt: { fontSize: 13, color: C.muted, fontWeight: '600' },

  blHead: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  blLabel: { flex: 1, fontSize: 12.5, color: C.sub, fontWeight: '700', textAlign: 'right' },
  blText: { fontSize: 13, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },
  blTrack: { flexDirection: ROW, height: 10, borderRadius: 5, backgroundColor: C.track, overflow: 'hidden' },
  blSub: { fontSize: 11, color: C.muted, textAlign: 'right' },
  wfTrack: { flexDirection: ROW, height: 14, borderRadius: 7, backgroundColor: C.track, overflow: 'hidden' },
  wfUnit: { fontSize: 10.5, fontWeight: '600', color: C.muted },

  segBar: { flexDirection: ROW, height: 16, borderRadius: 8, overflow: 'hidden', backgroundColor: C.track },
  legendRow: { flexDirection: ROW, alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  legendLabel: { flex: 1, fontSize: 13, color: C.sub, fontWeight: '700', textAlign: 'right' },
  legendCount: { fontSize: 13.5, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },
  legendPct: { width: 58, fontSize: 12, color: C.muted, fontWeight: '700', textAlign: 'left' },
  statsRow: { flexDirection: ROW, gap: 8 },
  stat: { flex: 1, backgroundColor: C.soft, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 6, alignItems: 'center', gap: 3 },
  statVal: { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 10.5, color: C.muted, fontWeight: '700', textAlign: 'center' },

  pillsRow: { flexDirection: ROW, flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: C.soft, borderWidth: 1, borderColor: C.border },
  pillOn: { backgroundColor: C.primary, borderColor: C.primary },
  pillTxt: { fontSize: 12.5, fontWeight: '700', color: C.sub },
  pillTxtOn: { color: '#fff' },

  legendInline: { flexDirection: ROW, alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  legendInlineItem: { flexDirection: ROW, alignItems: 'center', gap: 6 },
  legendInlineTxt: { fontSize: 12, fontWeight: '700', color: C.sub },
  trUnit: { fontSize: 11, color: C.muted, fontWeight: '700', marginStart: 'auto' },
  trLabel: { fontSize: 9.5, color: C.muted, fontWeight: '700' },

  activityBox: { backgroundColor: tint(C.amber, '14'), borderRadius: 16, padding: 14, alignItems: START, gap: 2 },
  activityNum: { fontSize: 30, fontWeight: '800', color: C.amber },
  activityTxt: { fontSize: 12.5, color: C.sub, fontWeight: '700', textAlign: 'right', lineHeight: 19 },
  mRow: { flexDirection: ROW, alignItems: 'center', gap: 10 },
  mRank: { width: 24, height: 24, borderRadius: 12, backgroundColor: tint(C.primary, '14'), textAlign: 'center', lineHeight: 24, fontSize: 12, fontWeight: '800', color: C.primary, overflow: 'hidden' },
  mName: { flex: 1, fontSize: 13, fontWeight: '700', color: C.text, textAlign: 'right' },
  mCount: { fontSize: 12.5, fontWeight: '800', color: C.primary },
  moreBtn: { flexDirection: ROW, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  moreTxt: { fontSize: 12.5, color: C.primary, fontWeight: '800' },

  costRow: { flexDirection: ROW, alignItems: 'center', gap: 10 },
  costLabel: { fontSize: 13, fontWeight: '700', color: C.text, textAlign: 'right' },
  costSub: { fontSize: 11, color: C.muted, textAlign: 'right' },
  costVal: { fontSize: 14, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },

  deadSummary: { backgroundColor: tint(C.amber, '14'), borderRadius: 14, padding: 12, gap: 2 },
  deadSummaryLabel: { fontSize: 11.5, color: C.sub, fontWeight: '700', textAlign: 'right' },
  deadSummaryVal: { fontSize: 17, fontWeight: '800', color: C.amber, textAlign: 'right', fontVariant: ['tabular-nums'] },
  deadRow: { flexDirection: ROW, alignItems: 'center', gap: 12 },
  thumb: { width: 46, height: 46, borderRadius: 12, backgroundColor: C.track },
  thumbEmpty: { justifyContent: 'center', alignItems: 'center' },
  deadName: { fontSize: 13, fontWeight: '700', color: C.text, textAlign: 'right' },
  deadSub: { fontSize: 11, color: C.muted, textAlign: 'right', marginTop: 2 },
  deadVal: { fontSize: 13, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },

  defsToggle: { flexDirection: ROW, alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 14 },
  defsTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: C.sub, textAlign: 'right' },
  defsBox: { backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
  defRow: { flexDirection: ROW, gap: 8 },
  defBullet: { color: C.primary, fontWeight: '800' },
  defTxt: { flex: 1, fontSize: 12, color: C.sub, lineHeight: 19, textAlign: 'right' },

  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, maxHeight: '88%', gap: 12 },
  sheetGrip: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.border },
  sheetTitle: { fontSize: 17, fontWeight: '800', color: C.text, textAlign: 'right' },
  sheetLabel: { fontSize: 12, fontWeight: '700', color: C.sub, textAlign: 'right' },
  sheetBtns: { flexDirection: ROW, gap: 10, paddingTop: 4 },
  btnMain: { flex: 2, backgroundColor: C.primary, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  btnMainTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  btnGhost: { flex: 1, backgroundColor: C.soft, borderRadius: 14, paddingVertical: 13, alignItems: 'center', borderWidth: 1, borderColor: C.border },
  btnGhostTxt: { color: C.sub, fontWeight: '700', fontSize: 14 },

  cal: { backgroundColor: C.soft, borderRadius: 18, padding: 10, gap: 6, borderWidth: 1, borderColor: C.border },
  calHead: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between' },
  calNav: { width: 36, height: 36, borderRadius: 12, backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center' },
  calTitle: { fontSize: 14, fontWeight: '800', color: C.text },
  calRow: { flexDirection: ROW, flexWrap: 'wrap' },
  calWeek: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '700', color: C.muted, paddingVertical: 4 },
  calCell: { width: `${100 / 7}%`, height: 38, alignItems: 'center', justifyContent: 'center' },
  calDay: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  calMid: { backgroundColor: tint(C.primary, '22') },
  calEdge: { backgroundColor: C.primary },
  calDayTxt: { fontSize: 13, fontWeight: '700', color: C.text },
  calDayTxtOn: { color: '#fff' },
});