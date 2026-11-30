import { ReactNode, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, ActivityIndicator, RefreshControl,
  TouchableOpacity, Image, I18nManager, useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import api from '../../src/lib/api';

/* ══════════════════════════════════════════════════════════════════
   الإحصائيات — مبنية على  GET /api/admin/stats/dashboard?range=
   كل النسب تُحسب هنا من الأرقام الأساسية (مبالغ + أعداد) لتكون
   متسقة مع بعضها، وكل قسمة محمية من الصفر.
   ══════════════════════════════════════════════════════════════════ */

type Range = 'day' | 'week' | 'month' | 'year';

interface DeadItem { id: number; name: string; stock: number; price: number; image: string | null }
interface Dashboard {
  financials: { gmv: number; shipping: number; profit: number; aov: number };
  operations: { total: number; delivered: number; lost: number };
  growth: { gmv: number; profit: number };
  deadStock: DeadItem[];
}

// ── التصميم ──
const C = {
  bg: '#f4f7fa', card: '#ffffff', border: '#e6ebf1', track: '#eef2f6',
  text: '#0f172a', sub: '#475569', muted: '#94a3b8',
  primary: '#0c6679', success: '#10b981', danger: '#ef4444', warning: '#f59e0b',
  info: '#3b82f6', purple: '#8b5cf6', amber: '#f5a006',
};
const MAX_W = 1100;
const PAD = 14;
const GAP = 12;
const tint = (c: string, a = '1A') => c + a;

// الواجهة عربية: نحدد اتجاه الصفوف بحسب إعداد RTL في التطبيق
const ROW: 'row' | 'row-reverse' = I18nManager.isRTL ? 'row' : 'row-reverse';
const START: 'flex-start' | 'flex-end' = I18nManager.isRTL ? 'flex-start' : 'flex-end';

const RANGES: { key: Range; short: string; long: string }[] = [
  { key: 'day', short: '24 ساعة', long: 'آخر 24 ساعة' },
  { key: 'week', short: '7 أيام', long: 'آخر 7 أيام' },
  { key: 'month', short: '30 يوماً', long: 'آخر 30 يوماً' },
  { key: 'year', short: 'سنة', long: 'آخر 365 يوماً' },
];

// ── أدوات الأرقام ──
const LRM = '\u200E';
const IQD = 'د.ع';
const n = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const group = (v: number) => String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const num = (v: number) => (Math.round(v) < 0 ? '-' : '') + group(v);
const money = (v: number) => LRM + num(v);
const minus = (v: number) => LRM + '−' + group(v);
const ratio = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const pct = (v: number | null, signed = false) => {
  if (v === null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) > 999) return LRM + (v > 0 ? '+' : '-') + '999%+';
  const r = Math.round(v * 10) / 10;
  return LRM + (signed && r > 0 ? '+' : '') + (r === 0 ? 0 : r).toFixed(1) + '%';
};
const clock = (ts: number) => {
  const d = new Date(ts);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h >= 12 ? 'م' : 'ص'}`;
};

// ── تطبيع استجابة السيرفر (أي حقل ناقص أو غير رقمي يصبح 0) ──
function normalize(raw: any): Dashboard {
  const f = raw?.financials ?? {}, o = raw?.operations ?? {}, g = raw?.growth ?? {};
  return {
    financials: { gmv: n(f.gmv), shipping: n(f.shipping), profit: n(f.profit), aov: n(f.aov) },
    operations: { total: n(o.totalOrders), delivered: n(o.deliveredOrders), lost: n(o.lostOrders) },
    growth: { gmv: n(g.gmvGrowth), profit: n(g.profitGrowth) },
    deadStock: (Array.isArray(raw?.deadStock) ? raw.deadStock : []).map((p: any) => ({
      id: n(p.id), name: String(p.name ?? ''), stock: n(p.stock), price: n(p.price),
      image: p.image_url ? String(p.image_url) : null,
    })),
  };
}

// ── المقاييس المشتقة ──
function derive(d: Dashboard) {
  const { gmv, shipping, profit, aov } = d.financials;
  const { total, delivered, lost } = d.operations;
  const goods = Math.max(0, gmv - shipping);          // مبيعات المنتجات (بدون التوصيل)
  const active = Math.max(0, total - delivered - lost); // معالجة + شحن + مؤجل
  return {
    gmv, shipping, profit, aov, goods, total, delivered, lost, active,
    rest: Math.max(0, goods - profit),                 // تكلفة البضاعة وحصة التجار
    marginGoods: ratio(profit, goods),
    marginGmv: ratio(profit, gmv),
    fulfilment: ratio(delivered, total),               // مسلّم ÷ كل الطلبات
    successClosed: ratio(delivered, delivered + lost), // مسلّم ÷ الطلبات المنتهية
    lossRate: ratio(lost, total),                      // (ملغي + مرتجع) ÷ كل الطلبات
    profitPerOrder: delivered > 0 ? profit / delivered : null,
  };
}
type Metrics = ReturnType<typeof derive>;

// ── مكونات صغيرة ──
function Card({ icon, color, title, hint, width, children }: {
  icon: any; color: string; title: string; hint?: string; width: number; children: ReactNode;
}) {
  return (
    <View style={[s.card, { width }]}>
      <View style={s.cardHead}>
        <View style={[s.cardIcon, { backgroundColor: tint(color) }]}>
          <Ionicons name={icon} size={16} color={color} />
        </View>
        <View style={s.flex1}>
          <Text style={s.cardTitle}>{title}</Text>
          {hint ? <Text style={s.cardHint}>{hint}</Text> : null}
        </View>
      </View>
      {children}
    </View>
  );
}

function Kpi({ icon, color, label, value, unit, sub, width }: {
  icon: any; color: string; label: string; value: string; unit?: string; sub?: string; width: number;
}) {
  return (
    <View style={[s.kpi, { width }]}>
      <View style={[s.kpiIcon, { backgroundColor: tint(color) }]}>
        <Ionicons name={icon} size={18} color={color} />
      </View>
      <Text style={s.kpiLabel} numberOfLines={1}>{label}</Text>
      <Text style={s.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}{unit ? <Text style={s.kpiUnit}> {unit}</Text> : null}
      </Text>
      {sub ? <Text style={s.kpiSub} numberOfLines={1}>{sub}</Text> : null}
    </View>
  );
}

function WaterfallRow({ label, text, start, width, color }: {
  label: string; text: string; start: number; width: number; color: string;
}) {
  const w = width > 0 ? Math.max(width, 1.5) : 0;
  return (
    <View style={s.wfRow}>
      <View style={s.wfHead}>
        <Text style={s.wfLabel} numberOfLines={1}>{label}</Text>
        <Text style={[s.wfVal, { color }]}>{text} <Text style={s.wfUnit}>{IQD}</Text></Text>
      </View>
      <View style={s.wfTrack}>
        <View style={{ flex: start }} />
        <View style={{ flex: w, backgroundColor: color, borderRadius: 6 }} />
        <View style={{ flex: Math.max(0, 100 - start - w) }} />
      </View>
    </View>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={s.stat}>
      <Text style={[s.statVal, { color }]}>{value}</Text>
      <Text style={s.statLabel} numberOfLines={2}>{label}</Text>
    </View>
  );
}

function GrowthBlock({ label, value }: { label: string; value: number }) {
  const has = Number.isFinite(value) && value !== 0; // السيرفر يرجع 0 عند غياب أساس المقارنة
  const up = value > 0;
  const c = !has ? C.muted : up ? C.success : C.danger;
  return (
    <View style={[s.growth, { backgroundColor: tint(c, '12'), borderColor: tint(c, '33') }]}>
      <View style={s.growthTop}>
        <Ionicons name={!has ? 'remove-outline' : up ? 'trending-up' : 'trending-down'} size={18} color={c} />
        <Text style={s.growthLabel}>{label}</Text>
      </View>
      <Text style={[s.growthVal, { color: c }]}>{has ? pct(value, true) : '—'}</Text>
      <Text style={s.growthSub}>{has ? 'مقارنة بالشهر الماضي' : 'لا توجد بيانات للمقارنة'}</Text>
    </View>
  );
}

function DeadRow({ item }: { item: DeadItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={s.deadRow}>
      {item.image && !failed ? (
        <Image source={{ uri: item.image }} style={s.thumb} onError={() => setFailed(true)} />
      ) : (
        <View style={[s.thumb, s.thumbEmpty]}><Ionicons name="cube-outline" size={20} color={C.muted} /></View>
      )}
      <View style={s.flex1}>
        <Text style={s.deadName} numberOfLines={2}>{item.name || `#${item.id}`}</Text>
        <Text style={s.deadSub}>{LRM}{num(item.stock)} قطعة × {money(item.price)} {IQD}</Text>
      </View>
      <View style={s.deadValBox}>
        <Text style={s.deadVal}>{money(item.stock * item.price)}</Text>
        <Text style={s.deadUnit}>{IQD}</Text>
      </View>
    </View>
  );
}

const DEFINITIONS = [
  'الفترة تُحسب من تاريخ إنشاء الطلب وبشكل متحرك (آخر 24 ساعة، 7، 30، 365 يوماً) وليست أيام تقويمية.',
  'GMV = مجموع مبالغ الطلبات المسلَّمة فقط، شاملة رسوم التوصيل التي دفعها الزبون.',
  'مبيعات المنتجات = GMV − رسوم التوصيل (بعد خصم أكواد الخصم).',
  'ربح الشركة = مجموع ربح الشركة في الطلبات المسلَّمة بعد خصومات الأكواد.',
  'الهامش = ربح الشركة ÷ مبيعات المنتجات (التوصيل مبلغ عابر فلا يدخل في المقام).',
  'نسبة التسليم = المسلَّمة ÷ كل الطلبات. معدل النجاح = المسلَّمة ÷ (المسلَّمة + الملغاة والمرتجعة) ويستثني الطلبات التي لم تُغلق بعد.',
  'النمو = الشهر الحالي حتى اليوم مقابل الشهر الماضي كاملاً، ولا يتأثر باختيار الفترة.',
  'المخزون الراكد = منتجات متوفرة لم تُسلَّم منها أي قطعة خلال آخر 30 يوماً (أعلى 10 حسب الكمية).',
];

// ══════════════════════════════════════════════════════════════════
export default function StatsTab() {
  const { width } = useWindowDimensions();
  const [range, setRange] = useState<Range>('month');
  const [refreshing, setRefreshing] = useState(false);
  const [showAllDead, setShowAllDead] = useState(false);
  const [showDefs, setShowDefs] = useState(false);

  // مفتاح يبدأ بـ admin-stats-data لتبقى أي عملية invalidate قديمة فعّالة
  const { data, isError, refetch, dataUpdatedAt, isFetching } = useQuery<Dashboard>({
    queryKey: ['admin-stats-data', 'dashboard', range],
    queryFn: async () => {
      const res = await api.get('/api/admin/stats/dashboard', { params: { range } });
      return normalize(res.data);
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 2,
    retryDelay: 2000,
  });

  // نعرض آخر بيانات ناجحة أثناء تحميل فترة جديدة بدل شاشة فارغة
  const last = useRef<{ range: Range; data: Dashboard } | null>(null);
  if (data) last.current = { range, data };
  const view = data ?? last.current?.data ?? null;
  const viewRange: Range = data ? range : last.current?.range ?? range;
  const switching = !data && !!view;

  const m: Metrics | null = useMemo(() => (view ? derive(view) : null), [view]);

  const onRefresh = async () => {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); }
  };

  // ── تخطيط متجاوب ──
  const contentW = Math.min(width, MAX_W) - PAD * 2;
  const kpiCols = width >= 600 ? 3 : 2;
  const kpiW = Math.floor((contentW - GAP * (kpiCols - 1)) / kpiCols);
  const panelW = width >= 900 ? Math.floor((contentW - GAP) / 2) : contentW;

  if (!view || !m) {
    if (isError) {
      return (
        <View style={s.center}>
          <Ionicons name="cloud-offline-outline" size={52} color={C.danger} />
          <Text style={s.errTitle}>تعذر تحميل الإحصائيات</Text>
          <Text style={s.errSub}>تحقق من الاتصال بالسيرفر ثم أعد المحاولة</Text>
          <TouchableOpacity style={s.retryBtn} onPress={() => refetch()} activeOpacity={0.85}>
            <Ionicons name="refresh-outline" size={16} color="#fff" />
            <Text style={s.retryTxt}>إعادة المحاولة</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" color={C.primary} />
        <Text style={s.loadingTxt}>جاري تحميل الإحصائيات...</Text>
      </View>
    );
  }

  // ── الشلال المالي (نسب من GMV) ──
  const base = m.gmv > 0 ? m.gmv : 1;
  const P = (v: number) => Math.min(100, Math.max(0, (v / base) * 100));
  const goodsPct = P(m.goods);
  const shipPct = P(m.shipping);
  const profitPct = P(Math.max(0, m.profit));
  const profitColor = m.profit >= 0 ? C.success : C.danger;

  const funnel = [
    { label: 'مُسلَّم', count: m.delivered, color: C.success },
    { label: 'قيد التنفيذ', count: m.active, color: C.info },
    { label: 'ملغي / مرتجع', count: m.lost, color: C.danger },
  ];

  // ── نمو الشهر ──
  const now = new Date();
  const dom = now.getDate();
  const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  const dead = view.deadStock;
  const deadShown = showAllDead ? dead : dead.slice(0, 5);
  const deadTotal = dead.reduce((sum, p) => sum + p.stock * p.price, 0);

  return (
    <ScrollView
      style={s.root}
      showsVerticalScrollIndicator={false}
      stickyHeaderIndices={[0]}
      contentContainerStyle={s.scroll}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} />}
    >
      {/* ── الترويسة + اختيار الفترة (ثابتة) ── */}
      <View style={s.header}>
        <View style={[s.headerInner, { width: contentW }]}>
          <View style={s.headerTop}>
            <Text style={s.headerTitle}>نظرة عامة</Text>
            <View style={s.updated}>
              {isFetching ? <ActivityIndicator size="small" color={C.primary} /> : <Ionicons name="time-outline" size={13} color={C.muted} />}
              <Text style={s.updatedTxt}>{dataUpdatedAt ? `آخر تحديث ${clock(dataUpdatedAt)}` : 'جاري التحديث'}</Text>
            </View>
          </View>
          <View style={s.seg}>
            {RANGES.map(r => {
              const on = r.key === range;
              return (
                <TouchableOpacity
                  key={r.key} activeOpacity={0.8} onPress={() => setRange(r.key)}
                  accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={[s.segItem, on && s.segItemOn]}
                >
                  <Text style={[s.segTxt, on && s.segTxtOn]}>{r.short}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>

      <View style={[s.body, { width: contentW }, switching && s.dim]}>
        {isError && (
          <TouchableOpacity style={s.banner} onPress={() => refetch()} activeOpacity={0.85}>
            <Ionicons name="alert-circle-outline" size={18} color={C.warning} />
            <Text style={s.bannerTxt}>تعذّر التحديث، يتم عرض آخر بيانات محمّلة. اضغط للمحاولة مجدداً</Text>
          </TouchableOpacity>
        )}
        {m.total === 0 && (
          <View style={s.banner}>
            <Ionicons name="information-circle-outline" size={18} color={C.info} />
            <Text style={s.bannerTxt}>لا توجد طلبات في هذه الفترة</Text>
          </View>
        )}

        {/* ── البطاقة الرئيسية: ربح الشركة ── */}
        <View style={s.hero}>
          <View style={s.heroDeco1} />
          <View style={s.heroDeco2} />
          <View style={s.heroTop}>
            <Text style={s.heroLabel}>ربح الشركة</Text>
            <View style={s.heroPill}><Text style={s.heroPillTxt}>{RANGES.find(r => r.key === viewRange)?.long}</Text></View>
          </View>
          <Text style={s.heroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
            {money(m.profit)}<Text style={s.heroUnit}> {IQD}</Text>
          </Text>
          <View style={s.heroChips}>
            <View style={s.heroChip}>
              <Ionicons name="pie-chart-outline" size={13} color="#fff" />
              <Text style={s.heroChipTxt}>هامش {pct(m.marginGoods)} من مبيعات المنتجات</Text>
            </View>
            {m.profitPerOrder !== null && (
              <View style={s.heroChip}>
                <Ionicons name="receipt-outline" size={13} color="#fff" />
                <Text style={s.heroChipTxt}>{money(m.profitPerOrder)} {IQD} لكل طلب</Text>
              </View>
            )}
          </View>
        </View>

        {/* ── المؤشرات ── */}
        <View style={s.grid}>
          <Kpi width={kpiW} icon="cash-outline" color={C.success} label="إجمالي المبيعات GMV"
            value={money(m.gmv)} unit={IQD} sub={`${LRM}${num(m.delivered)} طلب مسلَّم`} />
          <Kpi width={kpiW} icon="pricetags-outline" color={C.primary} label="مبيعات المنتجات"
            value={money(m.goods)} unit={IQD} sub="بدون رسوم التوصيل" />
          <Kpi width={kpiW} icon="car-outline" color={C.info} label="رسوم التوصيل"
            value={money(m.shipping)} unit={IQD} sub={`${pct(ratio(m.shipping, m.gmv))} من GMV`} />
          <Kpi width={kpiW} icon="basket-outline" color={C.purple} label="متوسط قيمة الطلب"
            value={m.delivered > 0 ? money(m.aov) : '—'} unit={m.delivered > 0 ? IQD : undefined} sub="شامل التوصيل" />
          <Kpi width={kpiW} icon="checkmark-done-outline" color={C.success} label="الطلبات المسلَّمة"
            value={LRM + num(m.delivered)} sub={`من ${LRM}${num(m.total)} طلب`} />
          <Kpi width={kpiW} icon="trending-up-outline" color={profitColor} label="هامش الربح"
            value={pct(m.marginGoods)} sub={`${pct(m.marginGmv)} من GMV`} />
        </View>

        {/* ── الشلال المالي + مسار الطلبات ── */}
        <View style={s.panels}>
          <Card width={panelW} icon="layers-outline" color={C.primary} title="الشلال المالي"
            hint="من إجمالي المبيعات إلى ربح الشركة">
            <WaterfallRow label="إجمالي المبيعات (GMV)" text={money(m.gmv)} start={0} width={100} color={C.primary} />
            <WaterfallRow label="رسوم التوصيل" text={minus(m.shipping)} start={goodsPct} width={shipPct} color={C.info} />
            <WaterfallRow label="تكلفة البضاعة وحصة التجار" text={minus(m.rest)}
              start={profitPct} width={Math.max(0, goodsPct - profitPct)} color={C.amber} />
            <View style={s.wfDivider} />
            <WaterfallRow label="ربح الشركة" text={money(m.profit)} start={0} width={profitPct} color={profitColor} />
          </Card>

          <Card width={panelW} icon="git-branch-outline" color={C.info} title="مسار الطلبات"
            hint={`${LRM}${num(m.total)} طلب في الفترة`}>
            <View style={s.funnelBar}>
              {funnel.filter(f => f.count > 0).map((f, i) => (
                <View key={f.label} style={{ flex: f.count, backgroundColor: f.color, borderStartWidth: i > 0 ? 2 : 0, borderColor: '#fff' }} />
              ))}
              {m.total === 0 && <View style={{ flex: 1, backgroundColor: C.track }} />}
            </View>
            {funnel.map(f => (
              <View key={f.label} style={s.legendRow}>
                <View style={[s.dot, { backgroundColor: f.color }]} />
                <Text style={s.legendLabel}>{f.label}</Text>
                <Text style={s.legendCount}>{LRM}{num(f.count)}</Text>
                <Text style={s.legendPct}>{pct(ratio(f.count, m.total))}</Text>
              </View>
            ))}
            <View style={s.wfDivider} />
            <View style={s.statsRow}>
              <Stat label="نسبة التسليم" value={pct(m.fulfilment)} color={C.success} />
              <Stat label="معدل النجاح (للمنتهية)" value={pct(m.successClosed)} color={C.primary} />
              <Stat label="نسبة الفقد" value={pct(m.lossRate)} color={C.danger} />
            </View>
          </Card>
        </View>

        {/* ── النمو الشهري ── */}
        <Card width={contentW} icon="stats-chart-outline" color={C.success} title="النمو الشهري"
          hint="الشهر الحالي مقابل الشهر الماضي — لا يتأثر باختيار الفترة">
          <View style={s.growthRow}>
            <GrowthBlock label="إجمالي المبيعات" value={view.growth.gmv} />
            <GrowthBlock label="ربح الشركة" value={view.growth.profit} />
          </View>
          {dom < dim && (
            <Text style={s.note}>
              الشهر الحالي لم يكتمل (اليوم {dom} من {dim}) بينما يُقارن بالشهر الماضي كاملاً، لذا يبدو النمو أقل في بداية الشهر.
            </Text>
          )}
        </Card>

        {/* ── المخزون الراكد ── */}
        <Card width={contentW} icon="snow-outline" color={C.amber} title="مخزون راكد"
          hint="متوفر ولم يُسلَّم منه شيء خلال آخر 30 يوماً">
          {dead.length === 0 ? (
            <View style={s.emptyBox}>
              <Ionicons name="checkmark-circle-outline" size={30} color={C.success} />
              <Text style={s.emptyTxt}>لا يوجد مخزون راكد</Text>
            </View>
          ) : (
            <>
              <View style={s.deadSummary}>
                <Text style={s.deadSummaryLabel}>قيمة أعلى {dead.length} منتجات راكدة (بسعر الجملة)</Text>
                <Text style={s.deadSummaryVal}>{money(deadTotal)} {IQD}</Text>
              </View>
              {deadShown.map(p => <DeadRow key={p.id} item={p} />)}
              {dead.length > 5 && (
                <TouchableOpacity style={s.moreBtn} onPress={() => setShowAllDead(v => !v)} activeOpacity={0.8}>
                  <Text style={s.moreTxt}>{showAllDead ? 'عرض أقل' : `عرض الكل (${dead.length})`}</Text>
                  <Ionicons name={showAllDead ? 'chevron-up' : 'chevron-down'} size={14} color={C.primary} />
                </TouchableOpacity>
              )}
            </>
          )}
        </Card>

        {/* ── طريقة الحساب ── */}
        <TouchableOpacity style={s.defsToggle} onPress={() => setShowDefs(v => !v)} activeOpacity={0.8}>
          <Ionicons name="calculator-outline" size={16} color={C.sub} />
          <Text style={s.defsTitle}>كيف تُحسب الأرقام؟</Text>
          <Ionicons name={showDefs ? 'chevron-up' : 'chevron-down'} size={16} color={C.muted} />
        </TouchableOpacity>
        {showDefs && (
          <View style={s.defsBox}>
            {DEFINITIONS.map((t, i) => (
              <View key={i} style={s.defRow}>
                <Text style={s.defBullet}>•</Text>
                <Text style={s.defTxt}>{t}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

// ══════════════════════════════════════════════════════════════════
const shadow = {
  shadowColor: '#0f172a', shadowOpacity: 0.05, shadowRadius: 10,
  shadowOffset: { width: 0, height: 3 }, elevation: 1,
} as const;

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { alignItems: 'center', paddingBottom: 48 },
  flex1: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10, padding: 24, backgroundColor: C.bg },
  loadingTxt: { fontSize: 14, color: C.muted, marginTop: 6 },
  errTitle: { fontSize: 17, fontWeight: '800', color: C.text, marginTop: 6 },
  errSub: { fontSize: 13, color: C.muted, textAlign: 'center' },
  retryBtn: { flexDirection: ROW, alignItems: 'center', gap: 8, backgroundColor: C.primary, paddingHorizontal: 22, paddingVertical: 11, borderRadius: 14, marginTop: 10 },
  retryTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },

  header: { alignSelf: 'stretch', alignItems: 'center', backgroundColor: C.bg, paddingTop: 12, paddingBottom: 10, paddingHorizontal: PAD },
  headerInner: { gap: 10 },
  headerTop: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between' },
  headerTitle: { fontSize: 20, fontWeight: '800', color: C.text },
  updated: { flexDirection: ROW, alignItems: 'center', gap: 5 },
  updatedTxt: { fontSize: 11.5, color: C.muted, fontWeight: '600' },
  seg: { flexDirection: ROW, backgroundColor: '#e8edf3', borderRadius: 14, padding: 3, gap: 3 },
  segItem: { flex: 1, paddingVertical: 9, borderRadius: 11, alignItems: 'center' },
  segItemOn: { backgroundColor: '#fff', ...shadow },
  segTxt: { fontSize: 12.5, fontWeight: '700', color: C.sub },
  segTxtOn: { color: C.primary },

  body: { gap: GAP },
  dim: { opacity: 0.55 },
  banner: { flexDirection: ROW, alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.border, padding: 12 },
  bannerTxt: { flex: 1, fontSize: 12.5, color: C.sub, fontWeight: '600', textAlign: 'right' },

  hero: { backgroundColor: C.primary, borderRadius: 24, padding: 20, gap: 10, overflow: 'hidden' },
  heroDeco1: { position: 'absolute', width: 190, height: 190, borderRadius: 95, backgroundColor: 'rgba(255,255,255,0.07)', top: -70, end: -50 },
  heroDeco2: { position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: 'rgba(255,255,255,0.06)', bottom: -45, start: 20 },
  heroTop: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between' },
  heroLabel: { color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: '700' },
  heroPill: { backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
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

  wfRow: { gap: 6 },
  wfHead: { flexDirection: ROW, alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  wfLabel: { flex: 1, fontSize: 12.5, color: C.sub, fontWeight: '700', textAlign: 'right' },
  wfVal: { fontSize: 13.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  wfUnit: { fontSize: 10.5, fontWeight: '600', color: C.muted },
  wfTrack: { flexDirection: ROW, height: 14, borderRadius: 7, backgroundColor: C.track, overflow: 'hidden' },
  wfDivider: { height: 1, backgroundColor: C.border },

  funnelBar: { flexDirection: ROW, height: 16, borderRadius: 8, overflow: 'hidden', backgroundColor: C.track },
  legendRow: { flexDirection: ROW, alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  legendLabel: { flex: 1, fontSize: 13, color: C.sub, fontWeight: '700', textAlign: 'right' },
  legendCount: { fontSize: 13.5, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },
  legendPct: { width: 58, fontSize: 12, color: C.muted, fontWeight: '700', textAlign: 'left' },
  statsRow: { flexDirection: ROW, gap: 8 },
  stat: { flex: 1, backgroundColor: '#f8fafc', borderRadius: 14, paddingVertical: 10, paddingHorizontal: 6, alignItems: 'center', gap: 3 },
  statVal: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 10.5, color: C.muted, fontWeight: '700', textAlign: 'center' },

  growthRow: { flexDirection: ROW, flexWrap: 'wrap', gap: GAP },
  growth: { flexGrow: 1, flexBasis: 150, borderRadius: 16, borderWidth: 1, padding: 14, gap: 4 },
  growthTop: { flexDirection: ROW, alignItems: 'center', gap: 6 },
  growthLabel: { fontSize: 12.5, fontWeight: '700', color: C.sub },
  growthVal: { fontSize: 26, fontWeight: '800', textAlign: 'right', fontVariant: ['tabular-nums'] },
  growthSub: { fontSize: 11, color: C.muted, textAlign: 'right' },
  note: { fontSize: 11.5, color: C.muted, lineHeight: 18, textAlign: 'right' },

  emptyBox: { alignItems: 'center', gap: 6, paddingVertical: 14 },
  emptyTxt: { fontSize: 13, color: C.muted, fontWeight: '600' },
  deadSummary: { backgroundColor: tint(C.amber, '14'), borderRadius: 14, padding: 12, gap: 2 },
  deadSummaryLabel: { fontSize: 11.5, color: C.sub, fontWeight: '700', textAlign: 'right' },
  deadSummaryVal: { fontSize: 17, fontWeight: '800', color: C.amber, textAlign: 'right', fontVariant: ['tabular-nums'] },
  deadRow: { flexDirection: ROW, alignItems: 'center', gap: 12, paddingVertical: 4 },
  thumb: { width: 46, height: 46, borderRadius: 12, backgroundColor: C.track },
  thumbEmpty: { justifyContent: 'center', alignItems: 'center' },
  deadName: { fontSize: 13, fontWeight: '700', color: C.text, textAlign: 'right' },
  deadSub: { fontSize: 11, color: C.muted, textAlign: 'right', marginTop: 2 },
  deadValBox: { alignItems: 'center', minWidth: 76 },
  deadVal: { fontSize: 13.5, fontWeight: '800', color: C.text, fontVariant: ['tabular-nums'] },
  deadUnit: { fontSize: 10, color: C.muted, fontWeight: '600' },
  moreBtn: { flexDirection: ROW, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  moreTxt: { fontSize: 12.5, color: C.primary, fontWeight: '800' },

  defsToggle: { flexDirection: ROW, alignItems: 'center', gap: 8, backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 14 },
  defsTitle: { flex: 1, fontSize: 13, fontWeight: '700', color: C.sub, textAlign: 'right' },
  defsBox: { backgroundColor: C.card, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 14, gap: 8 },
  defRow: { flexDirection: ROW, gap: 8 },
  defBullet: { color: C.primary, fontWeight: '800' },
  defTxt: { flex: 1, fontSize: 12, color: C.sub, lineHeight: 19, textAlign: 'right' },
});