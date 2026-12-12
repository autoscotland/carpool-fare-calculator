"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { estimateEtcToll, findEtcRoute, type EtcNetwork, type EtcRoute } from "../lib/etc";
import { migrateLegacyPassengers, syncPassengersToPeople } from "../lib/passengers";
import {
  isValidFuelPriceData,
  nextMileageRate,
  type FuelPriceData,
  type FuelRateState,
} from "../lib/fuel";

import { calculateTrip, type RoundTo, type Trip } from "../lib/trip";

const demo: Trip = {
  id: "current",
  name: "",
  route: "",
  distance: "",
  mode: "everyone",
  rate: 7,
  autoFuelRate: true,
  fuelReferencePrice: 31.3,
  fuelEffectiveDate: "2026-07-20",
  efficiency: 9,
  fuelPrice: 31.3,
  autoPureFuelPrice: true,
  etcEstimate: 0,
  etcActual: "",
  parking: 0,
  other: 0,
  roundTo: 10,
  totalPeople: 4,
  freePassengers: 0,
  passengers: [
    { id: "driver", name: "司機", weight: 100 },
    { id: "p1", name: "乘客 1", weight: 100 },
    { id: "p2", name: "乘客 2", weight: 100 },
    { id: "p3", name: "乘客 3", weight: 100 },
  ],
};

const fallbackFuelState: FuelRateState = {
  source: "台灣中油",
  fuelType: "95無鉛汽油",
  price: 31.3,
  effectiveDate: "2026-07-20",
  updatedAt: "2026-07-24T00:00:00.000Z",
  rate: 7,
};

const liveFuelPriceUrl =
  "https://autoscotland.github.io/carpool-fare-calculator/data/fuel-price.json";

const money = (value: number) =>
  new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency: "TWD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);

function NumberField({
  label,
  value,
  onChange,
  suffix,
  min = 0,
  step = 1,
  disabled = false,
}: {
  label: string;
  value: number | "";
  onChange: (value: number | "") => void;
  suffix?: string;
  min?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="input-wrap">
        <input
          type="number"
          min={min}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value === "" ? "" : Math.max(min, Number(event.target.value)))}
        />
        {suffix && <em>{suffix}</em>}
      </div>
    </label>
  );
}

export default function Home() {
  const [trip, setTrip] = useState<Trip>(demo);
  const [history, setHistory] = useState<Trip[]>([]);
  const [tab, setTab] = useState<"calculator" | "history" | "settings">("calculator");
  const [detail, setDetail] = useState(false);
  const [toast, setToast] = useState("");
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [etcNetwork, setEtcNetwork] = useState<EtcNetwork | null>(null);
  const [etcStartRoad, setEtcStartRoad] = useState("國道十號");
  const [etcEndRoad, setEtcEndRoad] = useState("國道三號");
  const [etcStart, setEtcStart] = useState("");
  const [etcEnd, setEtcEnd] = useState("");
  const [etcRoundTrip, setEtcRoundTrip] = useState(true);
  const [etcSameDay, setEtcSameDay] = useState(true);
  const [etcPricing, setEtcPricing] = useState<"etag" | "standard" | "gross">("etag");
  const [etcRoute, setEtcRoute] = useState<EtcRoute | null>(null);
  const [showStickyResult, setShowStickyResult] = useState(false);
  const [fuelRateState, setFuelRateState] = useState<FuelRateState>(fallbackFuelState);
  const [fuelDataStale, setFuelDataStale] = useState(false);
  const [fuelDataLoading, setFuelDataLoading] = useState(false);
  const heroRef = useRef<HTMLElement>(null);
  const result = useMemo(() => calculateTrip(trip), [trip]);
  const modeLabel = trip.mode === "everyone" ? "全員平均" : trip.mode === "owner" ? "車主保本" : "純油資";
  const suggestedFare = result.lowestFare;
  const etcNeedsRecalc = trip.etcEstimateOrigin === "pending" && trip.etcActual === "";
  const fareReady = result.ready && !etcNeedsRecalc;
  const inputHint = etcNeedsRecalc ? "請重新試算 ETC 或手動填寫金額" :
    !result.hasDistance ? "請先輸入總公里數" :
    !result.hasFuelInputs ? "請填寫有效的油耗與油價" : "請確認輸入的金額";
  const fareDisplay = result.eligible ? money(suggestedFare) : "無需向乘客收費";
  const ratesDiffer = result.paidShares.some(person => person.suggested !== suggestedFare);

  useEffect(() => {
    const publicBase =
      window.location.hostname.endsWith("github.io")
        ? "/carpool-fare-calculator"
        : "";
    const saved = localStorage.getItem("carpool-state");
    const storageVersion = localStorage.getItem("carpool-schema-version");
    const savedHistory = localStorage.getItem("carpool-history");
    const savedTheme = localStorage.getItem("carpool-theme") as typeof theme | null;
    const savedFuelRate = localStorage.getItem("carpool-fuel-rate");
    let previousFuelState = fallbackFuelState;
    if (savedFuelRate) {
      try {
        previousFuelState = { ...fallbackFuelState, ...JSON.parse(savedFuelRate) };
      } catch {
        previousFuelState = fallbackFuelState;
      }
    }
    queueMicrotask(() => {
      setFuelRateState(previousFuelState);
      if (storageVersion === "7" && saved) {
        const restored = JSON.parse(saved);
        setTrip({ ...demo, ...restored, autoPureFuelPrice: restored.autoPureFuelPrice ?? (!restored.savedAt && (restored.fuelPrice === undefined || restored.fuelPrice === demo.fuelPrice)), passengers: syncPassengersToPeople(restored.passengers ?? [], restored.totalPeople ?? demo.totalPeople), id: "current" });
      } else if (saved) {
        const restored = JSON.parse(saved);
        setTrip({ ...demo, ...restored, autoPureFuelPrice: restored.autoPureFuelPrice ?? (!restored.savedAt && (restored.fuelPrice === undefined || restored.fuelPrice === demo.fuelPrice)), passengers: migrateLegacyPassengers(restored.passengers ?? [], restored.totalPeople ?? demo.totalPeople), id: "current" });
        localStorage.setItem("carpool-schema-version", "7");
      } else {
        setTrip({ ...demo });
        localStorage.setItem("carpool-schema-version", "7");
      }
      if (savedHistory) {
        const parsedHistory = JSON.parse(savedHistory);
        setHistory(parsedHistory.map((item: Trip) => ({ ...item, passengers: migrateLegacyPassengers(item.passengers ?? [], item.totalPeople ?? demo.totalPeople) })));
      }
      if (savedTheme) setTheme(savedTheme);
    });
    fetch(`${publicBase}/data/etc-network.json`).then((response) => response.json()).then(setEtcNetwork).catch(() => undefined);
    const loadFuelPrice = async () => {
      const liveResponse = await fetch(`${liveFuelPriceUrl}?v=${Date.now()}`, {
        cache: "no-store",
      });
      if (!liveResponse.ok) throw new Error("live fuel price unavailable");
      return liveResponse.json();
    };

    loadFuelPrice()
      .catch(async () => {
        const bundledResponse = await fetch(`${publicBase}/data/fuel-price.json`, {
          cache: "no-store",
        });
        if (!bundledResponse.ok) throw new Error("bundled fuel price unavailable");
        return bundledResponse.json();
      })
      .then((response) => {
        return response;
      })
      .then((data: FuelPriceData) => {
        if (!isValidFuelPriceData(data) || data.effectiveDate < previousFuelState.effectiveDate) throw new Error("invalid or older fuel price");
        const rate =
          previousFuelState.effectiveDate === data.effectiveDate && previousFuelState.price === data.price
            ? previousFuelState.rate
            : nextMileageRate(previousFuelState.rate, data.price);
        const nextState = { ...data, rate };
        setFuelRateState(nextState);
        localStorage.setItem("carpool-fuel-rate", JSON.stringify(nextState));
        setTrip((current) => current.savedAt ? current : {
          ...current,
          ...(current.autoFuelRate ? { rate, fuelReferencePrice: data.price, fuelEffectiveDate: data.effectiveDate } : {}),
          ...(current.autoPureFuelPrice ? { fuelPrice: data.price } : {}),
        });
      })
      .catch(() => setFuelDataStale(true));
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register(`${publicBase}/sw.js`, { scope: `${publicBase}/` })
        .catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem("carpool-state", JSON.stringify(trip));
  }, [trip]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("carpool-theme", theme);
  }, [theme]);

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setShowStickyResult(!entry.isIntersecting),
      { threshold: 0 },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, [tab]);

  const update = <K extends keyof Trip>(key: K, value: Trip[K]) =>
    setTrip((current) => ({ ...current, [key]: value }));

  const updateTotalPeople = (value: number | "") => {
    const totalPeople = Math.min(100, Math.max(2, Math.floor(Number(value))));
    setTrip((current) => ({
      ...current,
      totalPeople,
      freePassengers: Math.min(current.freePassengers, totalPeople - 1),
      passengers: syncPassengersToPeople(current.passengers, totalPeople),
    }));
  };

  const roads = useMemo(
    () => [...new Set((etcNetwork?.nodes ?? []).map((node) => node.road))],
    [etcNetwork],
  );
  const nodesForRoad = (road: string) =>
    (etcNetwork?.nodes ?? []).filter((node) => node.road === road);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2200);
  };

  const setAutomaticFuelRate = (enabled: boolean) => {
    setTrip((current) => ({
      ...current,
      autoFuelRate: enabled,
      ...(enabled ? { savedAt: undefined } : {}),
      rate: enabled ? fuelRateState.rate : 6,
      fuelReferencePrice: enabled ? fuelRateState.price : current.fuelReferencePrice,
      fuelEffectiveDate: enabled ? fuelRateState.effectiveDate : current.fuelEffectiveDate,
    }));
  };

  const applyLatestFuelRate = () => {
    const publicBase = window.location.hostname.endsWith("github.io")
      ? "/carpool-fare-calculator"
      : "";
    setFuelDataLoading(true);
    fetch(`${liveFuelPriceUrl}?v=${Date.now()}`, { cache: "no-store" })
      .then(async (response) => {
        if (response.ok) return response.json();
        const bundledResponse = await fetch(`${publicBase}/data/fuel-price.json?v=${Date.now()}`, {
          cache: "no-store",
        });
        if (!bundledResponse.ok) throw new Error("fuel price unavailable");
        return bundledResponse.json();
      })
      .then((data: FuelPriceData) => {
        if (!isValidFuelPriceData(data) || data.effectiveDate < fuelRateState.effectiveDate) throw new Error("invalid or older fuel price");
        const rate =
          fuelRateState.effectiveDate === data.effectiveDate && fuelRateState.price === data.price
            ? fuelRateState.rate
            : nextMileageRate(fuelRateState.rate, data.price);
        const nextState = { ...data, rate };
        setFuelRateState(nextState);
        localStorage.setItem("carpool-fuel-rate", JSON.stringify(nextState));
        setFuelDataStale(false);
        setTrip((current) => ({
          ...current,
          autoFuelRate: true,
          savedAt: undefined,
          ...(current.autoPureFuelPrice ? { fuelPrice: data.price } : {}),
          rate,
          fuelReferencePrice: data.price,
          fuelEffectiveDate: data.effectiveDate,
        }));
        notify(`已更新：95 無鉛 ${data.price} 元/L，費率 ${rate} 元/km`);
      })
      .catch(() => {
        setFuelDataStale(true);
        notify("更新失敗，繼續使用上次有效資料");
      })
      .finally(() => setFuelDataLoading(false));
  };

  const invalidateEtc = (failed = false) => {
    setEtcRoute(null);
    setTrip((current) => current.etcEstimateOrigin === "route" ||
      (failed && current.etcEstimateOrigin !== "manual")
      ? { ...current, etcEstimate: 0, etcEstimateOrigin: "pending" }
      : current);
  };

  const resetEtcUi = () => {
    setEtcRoute(null);
    setEtcStart("");
    setEtcEnd("");
  };

  const calculateEtc = () => {
    if (!etcNetwork || !etcStart || !etcEnd) return notify("請選擇上下交流道");
    const outbound = findEtcRoute(etcNetwork, etcStart, etcEnd);
    if (!outbound) {
      invalidateEtc(true);
      return notify("找不到這個方向的國道路線，請確認匝道方向或手動填寫");
    }
    const inbound = etcRoundTrip ? findEtcRoute(etcNetwork, etcEnd, etcStart) : null;
    if (etcRoundTrip && !inbound) {
      invalidateEtc(true);
      return notify("找不到原路回程，請改算單程或手動填寫");
    }
    const toll = estimateEtcToll(outbound, inbound, {
      sameDay: etcSameDay,
      eTagDiscount: etcPricing === "etag",
      useGross: etcPricing === "gross",
    });
    setEtcRoute({
      ...outbound, toll, distance: outbound.distance + (inbound?.distance ?? 0),
      roads: [...new Set([...outbound.roads, ...(inbound?.roads ?? [])])],
    });
    setTrip((current) => ({ ...current, etcEstimate: toll, etcEstimateOrigin: "route" }));
    notify("ETC 預估已帶入費用明細");
  };

  const shareText = (full = false) => {
    const lines = ["🚗 共乘車資分攤"];
    if (trip.name || trip.route) lines.push(`行程：${trip.name || trip.route}`);
    lines.push(`總里程：${trip.distance} 公里`, `ETC：${money(result.etc)}`, `停車：${money(trip.parking)}`,
      `付費乘客：${result.eligible} 人`);
    if (full) {
      lines.push(`其他：${money(trip.other)}`, `${trip.mode === "fuel" ? "推估油資" : "里程費"}：${money(result.mileage)}`,
        `總交通成本：${money(result.total)}`);
      if (trip.mode !== "fuel") lines.push(`適用費率：${trip.rate} 元/km`);
      if (trip.mode !== "fuel" && trip.autoFuelRate) lines.push(`95無鉛牌價：${trip.fuelReferencePrice} 元/L`);
      if (trip.mode === "fuel") lines.push(`計算油價：${trip.fuelPrice} 元/L`);
    }
    lines.push("");
    if (!result.eligible) lines.push("本趟無需向乘客收費");
    else if (full || ratesDiffer) lines.push(...result.paidShares.map(person => `${person.name}：${money(person.suggested)}`));
    else lines.push(`每位付費乘客：${fareDisplay}`);
    if (trip.mode === "everyone") lines.push(`司機分攤：${money(result.driverSuggested)}`);
    return lines.join("\n");
  };

  const copyShare = async (full = false) => {
    if (!fareReady) return notify(inputHint);
    await navigator.clipboard.writeText(shareText(full));
    notify("已複製，可直接貼到 LINE");
  };

  const saveTrip = () => {
    if (!fareReady) return notify(inputHint);
    const saved = { ...trip, id: crypto.randomUUID(), savedAt: new Date().toISOString() };
    const next = [saved, ...history].slice(0, 30);
    setHistory(next);
    localStorage.setItem("carpool-history", JSON.stringify(next));
    notify("行程已儲存");
  };

  const exportData = () => {
    const blob = new Blob([JSON.stringify({ trip, history, fuelRateState }, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `共乘車資備份-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <main>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">行</span>
          <div><strong>共乘帳本</strong><small>每趟都算得剛剛好</small></div>
        </div>
        <button className="icon-button" onClick={() => setTab("settings")} aria-label="開啟設定">⚙</button>
      </header>

      <nav className="tabs" aria-label="主要功能">
        <button className={tab === "calculator" ? "active" : ""} onClick={() => setTab("calculator")}>計算器</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>歷史紀錄</button>
        <button className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>設定</button>
      </nav>

      <button
        className={`floating-result ${showStickyResult && tab === "calculator" ? "visible" : ""}`}
        onClick={() => heroRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
        aria-label="回到完整收費結果"
        aria-hidden={!showStickyResult || tab !== "calculator"}
        tabIndex={showStickyResult && tab === "calculator" ? 0 : -1}
        data-testid="sticky-result"
      >
        <span><b>建議每位收費</b><small>{modeLabel}</small></span>
        <strong>{fareReady ? fareDisplay : "尚未計算"}</strong>
      </button>

      {tab === "calculator" && (
        <>
          <section className="hero-card" ref={heroRef} id="fare-result">
            <div className="hero-label"><span className="pulse" /> 建議每位乘客收費</div>
            <div className={`price ${fareReady ? "" : "pending"}`}>
              {fareReady ? <>{fareDisplay}{ratesDiffer && <small>起</small>}</> : "尚未計算"}
            </div>
            <div className="hero-meta">
              {fareReady ? <><span>{result.eligible} 位付費乘客</span><i />
                <span>{trip.mode === "everyone" ? `全員總分攤 ${money(result.collected + result.driverSuggested)}` : `預估收款 ${money(result.collected)}`}</span></> : <span>{inputHint}</span>}
            </div>
            <div className={`coverage ${fareReady ? (result.margin >= 0 ? "safe" : "warn") : "pending"}`}>
              {fareReady ? <>
                {result.margin >= 0 ? "✓ 已涵蓋本趟成本" : `尚差 ${money(Math.abs(result.margin))}`}
                <b>{result.margin >= 0 ? `進位餘額 ${money(result.margin)}` : (result.eligible || result.driverSuggested ? "未全額分攤" : "目前沒有分攤人員")}</b>
              </> : inputHint}
            </div>
          </section>

          <section className="card">
            <div className="section-heading"><div><small>STEP 01</small><h2>這趟去哪裡？</h2></div><span className="step-icon">⌖</span></div>
            <label className="field full"><span>行程名稱</span><input value={trip.name} onChange={(e) => update("name", e.target.value)} placeholder="例如：高雄・白河一日遊" /></label>
            <NumberField label="總公里數" value={trip.distance} onChange={(v) => update("distance", v)} suffix="km" step={0.1} />
            <div className="api-note">請先使用 Google 地圖查詢行程總公里數，再填入此處。支援小數，例如 227.5 km。</div>
          </section>

          <section className="card">
            <div className="section-heading"><div><small>ETC</small><h2>上下交流道試算</h2></div><span className="step-icon">道</span></div>
            <div className="two-col">
              <label className="field"><span>上交流道國道</span><select value={etcStartRoad} onChange={(event) => { setEtcStartRoad(event.target.value); setEtcStart(""); invalidateEtc(); }}>{roads.map((road) => <option key={road}>{road}</option>)}</select></label>
              <label className="field"><span>去程上交流道</span><select value={etcStart} onChange={(event) => { setEtcStart(event.target.value); invalidateEtc(); }}><option value="">請選擇</option>{nodesForRoad(etcStartRoad).map((node) => <option key={node.id} value={node.id}>{node.name}</option>)}</select></label>
              <label className="field"><span>下交流道國道</span><select value={etcEndRoad} onChange={(event) => { setEtcEndRoad(event.target.value); setEtcEnd(""); invalidateEtc(); }}>{roads.map((road) => <option key={road}>{road}</option>)}</select></label>
              <label className="field"><span>去程下交流道</span><select value={etcEnd} onChange={(event) => { setEtcEnd(event.target.value); invalidateEtc(); }}><option value="">請選擇</option>{nodesForRoad(etcEndRoad).map((node) => <option key={node.id} value={node.id}>{node.name}</option>)}</select></label>
            </div>
            <div className="route-tools etc-tools">
              <label><input type="checkbox" checked={etcRoundTrip} onChange={(event) => { setEtcRoundTrip(event.target.checked); invalidateEtc(); }} /> 原路來回</label>
              <span>車種：小型車</span>
            </div>
            <div className="two-col">
              <label className="field"><span>通行費估法</span>
                <select value={etcPricing} onChange={(event) => { setEtcPricing(event.target.value as typeof etcPricing); invalidateEtc(); }}>
                  <option value="etag">一般日，eTag 足額扣款</option>
                  <option value="standard">一般日，不計 eTag 九折</option>
                  <option value="gross">只看門架牌價（非連假實扣）</option>
                </select>
              </label>
              {etcRoundTrip && etcPricing !== "gross" && <label className="field"><span>來回日期</span>
                <select value={etcSameDay ? "same" : "separate"} onChange={(event) => { setEtcSameDay(event.target.value === "same"); invalidateEtc(); }}>
                  <option value="same">同一天</option>
                  <option value="separate">不同天</option>
                </select>
              </label>}
            </div>
            <button className="primary route-action" onClick={calculateEtc}>試算 ETC 並帶入</button>
            {etcRoute && <div className="etc-result">
              <span>本行程 ETC 預估</span><strong>{money(etcRoute.toll)}</strong>
              <p>{etcRoute.roads.join(" → ")} · 約 {etcRoute.distance.toFixed(1)} 公里{etcRoundTrip ? "（含來回）" : ""}</p>
            </div>}
            {etcNeedsRecalc && <p className="helper" role="status">條件已變更，舊的自動預估已清除。請重新試算，或手動輸入 ETC 金額。</p>}
            <div className="api-note">一般日試算假設同車當天沒有其他收費路程，按高公局每日 20 公里優惠、長途折扣結算。跨午夜及連假特殊費率不自動套用。若有其他路程或要確認金額，請以實際扣款覆蓋。<a href="https://www.freeway.gov.tw/etc/QADetail.aspx?QID=36" target="_blank" rel="noreferrer"> 高公局計費說明</a></div>
          </section>

          <section className="card">
            <div className="section-heading"><div><small>STEP 02</small><h2>怎麼分攤？</h2></div><span className="step-icon">◎</span></div>
            <div className="mode-grid">
              {([
                ["owner", "車主保本", "乘客分攤全部成本"],
                ["everyone", "全員平均", "駕駛也一起分攤"],
                ["fuel", "純油資", "只算油錢與雜費"],
              ] as const).map(([value, title, description]) => (
                <button key={value} className={trip.mode === value ? "selected" : ""} onClick={() => update("mode", value)}>
                  <b>{title}</b><small>{description}</small>
                </button>
              ))}
            </div>
            <div className="two-col">
              <NumberField label="車上總人數" value={trip.totalPeople} onChange={updateTotalPeople} suffix="人" min={2} />
              <NumberField label="免費乘客" value={trip.freePassengers} onChange={(v) => update("freePassengers", Math.min(trip.totalPeople - 1, Math.floor(Number(v))))} suffix="人" />
            </div>
            <div className="count-strip"><span>付費乘客</span><b>{result.eligible} 人</b></div>
          </section>

          <section className="card">
            <div className="section-heading"><div><small>STEP 03</small><h2>費用明細</h2></div><span className="step-icon">＄</span></div>
            {trip.mode !== "fuel" ? (
              <>
                <label className="auto-rate-toggle">
                  <input type="checkbox" checked={trip.autoFuelRate} onChange={(event) => setAutomaticFuelRate(event.target.checked)} />
                  <span><b>依中油 95 油價自動計算</b><small>依上一期費率及升降門檻調整</small></span>
                </label>
                <NumberField label="每公里費用" value={trip.rate} onChange={(v) => update("rate", Number(v))} suffix="元/km" step={0.1} disabled={trip.autoFuelRate} />
                <div className="fuel-rate-card">
                  <div><span>中油 95 牌價</span><b>{fuelRateState.price.toFixed(1)} 元/L</b></div>
                  <div><span>本期適用費率</span><strong>{fuelRateState.rate} 元/km</strong></div>
                  <small>生效日 {fuelRateState.effectiveDate} · {fuelDataStale ? "目前使用上次有效資料" : "中油官方資料"}</small>
                  <button className="text-button" onClick={applyLatestFuelRate} disabled={fuelDataLoading}>
                    {fuelDataLoading ? "正在查詢…" : "立即更新油價"}
                  </button>
                </div>
              </>
            ) : (
              <div className="two-col">
                <NumberField label="平均油耗" value={trip.efficiency} onChange={(v) => update("efficiency", v)} suffix="km/L" step={0.1} min={0.1} />
                <label className="auto-rate-toggle">
                  <input type="checkbox" checked={Boolean(trip.autoPureFuelPrice)} onChange={(event) => setTrip(current => ({ ...current, autoPureFuelPrice: event.target.checked,
                    ...(event.target.checked ? { fuelPrice: fuelRateState.price, savedAt: undefined } : {}),
                  }))} />
                  <span><b>使用中油 95 牌價</b><small>{fuelRateState.price.toFixed(1)} 元/L · {fuelRateState.effectiveDate}</small></span>
                </label>
                <NumberField label="每公升油價" value={trip.fuelPrice} onChange={(v) => update("fuelPrice", v)} suffix="元" step={0.1} disabled={Boolean(trip.autoPureFuelPrice)} />
              </div>
            )}
            <div className="two-col">
              <NumberField label="ETC 預估" value={trip.etcEstimate} onChange={(v) => { setEtcRoute(null); setTrip((current) => ({ ...current, etcEstimate: Number(v), etcEstimateOrigin: "manual" })); }} suffix="元" />
              <NumberField label="ETC 實際" value={trip.etcActual} onChange={(v) => update("etcActual", v)} suffix="元" />
              <NumberField label="停車費" value={trip.parking} onChange={(v) => update("parking", Number(v))} suffix="元" />
              <NumberField label="其他費用" value={trip.other} onChange={(v) => update("other", Number(v))} suffix="元" />
            </div>
            <label className="field full"><span>收費進位</span><select value={trip.roundTo} onChange={(e) => update("roundTo", Number(e.target.value) as RoundTo)}><option value={0}>不進位</option><option value={10}>進位至 10 元</option><option value={50}>進位至 50 元</option><option value={100}>進位至 100 元</option></select></label>
          </section>

          <section className="card">
            <div className="section-heading"><div><small>OPTIONAL</small><h2>個別乘客權重</h2></div><span className="passenger-count">{trip.totalPeople} 人（含司機）</span></div>
            <p className="helper">司機與乘客預設皆為 100%；兒童可填 50%，中途搭乘可依里程比例調整。</p>
            <div className="passenger-list">
              {trip.passengers.slice(0, trip.totalPeople).map((person, index) => (
                <div className="passenger" key={person.id}>
                  <span>{index + 1}</span>
                  <input value={person.name} onChange={(e) => update("passengers", trip.passengers.map((p) => p.id === person.id ? { ...p, name: e.target.value } : p))} aria-label={`${index === 0 ? "司機" : `乘客 ${index}`}姓名`} />
                  <div className="weight"><input type="number" min="0" step="any" value={person.weight} onChange={(e) => update("passengers", trip.passengers.map((p) => p.id === person.id ? { ...p, weight: Number.isFinite(Number(e.target.value)) ? Math.max(0, Number(e.target.value)) : 0 } : p))} aria-label={`${person.name} 權重`} /><em>%</em></div>
                  <b>{money(index === 0 ? (trip.mode === "everyone" ? result.driverSuggested : 0) : (result.shares[index - 1]?.suggested || 0))}</b>
                </div>
              ))}
            </div>
          </section>

          <section className="summary-card">
            <button className="summary-toggle" onClick={() => setDetail(!detail)}><span>本趟計算明細</span><b>{detail ? "收起 −" : "展開 ＋"}</b></button>
            {detail && <div className="breakdown">
              <div><span>{trip.mode === "fuel" ? "推估油資" : `里程成本（${trip.distance} × ${trip.rate}）`}</span><b>{money(result.mileage)}</b></div>
              <div><span>ETC（{trip.etcActual === "" ? "預估" : "實際"}）</span><b>{money(Number(result.etc))}</b></div>
              <div><span>停車與其他</span><b>{money(trip.parking + trip.other)}</b></div>
              <div className="total"><span>總交通成本</span><b>{money(result.total)}</b></div>
              {trip.mode === "everyone" && <div><span>{result.driver.name}（{result.driver.weight}%）</span><b>{money(result.driverSuggested)}</b></div>}
              {result.shares.map((person) => <div key={person.id}><span>{person.name}（{person.weight}%）</span><b>{money(person.suggested)}</b></div>)}
            </div>}
          </section>

          <div className="actions">
            <button className="secondary" onClick={() => { setTrip({ ...demo, fuelPrice: fuelRateState.price, rate: fuelRateState.rate, fuelReferencePrice: fuelRateState.price, fuelEffectiveDate: fuelRateState.effectiveDate }); resetEtcUi(); notify("已重設為全員平均"); }}>重設</button>
            <button className="secondary" onClick={saveTrip} disabled={!fareReady}>儲存這趟</button>
            <button className="primary" onClick={() => copyShare(false)} disabled={!fareReady}>複製 LINE 簡潔版</button>
            <button className="secondary wide" onClick={() => copyShare(true)} disabled={!fareReady}>複製明細版</button>
          </div>
        </>
      )}

      {tab === "history" && (
        <section className="card standalone">
          <div className="section-heading"><div><small>TRIPS</small><h2>歷史行程</h2></div><span className="step-icon">↻</span></div>
          {history.length === 0 ? <div className="empty"><b>還沒有儲存的行程</b><p>算完一趟後按「儲存這趟」，下次就能快速套用。</p></div> :
          <div className="history-list">{history.map((item) => <article key={item.id}><div><b>{item.name || "未命名行程"}</b><small>{item.distance} km · {item.savedAt ? new Date(item.savedAt).toLocaleDateString("zh-TW") : ""}</small></div><div><button onClick={() => { setTrip({ ...demo, ...item, autoFuelRate: false, autoPureFuelPrice: false, passengers: migrateLegacyPassengers(item.passengers ?? [], item.totalPeople ?? demo.totalPeople), id: "current" }); resetEtcUi(); setTab("calculator"); }}>載入</button><button className="danger" onClick={() => { const next = history.filter((h) => h.id !== item.id); setHistory(next); localStorage.setItem("carpool-history", JSON.stringify(next)); }}>刪除</button></div></article>)}</div>}
        </section>
      )}

      {tab === "settings" && (
        <section className="card standalone">
          <div className="section-heading"><div><small>PREFERENCES</small><h2>偏好與資料</h2></div><span className="step-icon">⚙</span></div>
          <label className="field full"><span>顯示主題</span><select value={theme} onChange={(e) => setTheme(e.target.value as typeof theme)}><option value="system">跟隨系統</option><option value="light">淺色</option><option value="dark">深色</option></select></label>
          <div className="settings-block"><h3>備份資料</h3><p>所有行程只儲存在目前裝置，不會上傳到伺服器。</p><button className="secondary" onClick={exportData}>匯出 JSON 備份</button><label className="import-button">匯入 JSON<input type="file" accept=".json,application/json" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { const data = JSON.parse(await file.text()); if (data.trip) { resetEtcUi(); setTrip({ ...demo, ...data.trip, autoPureFuelPrice: data.trip.autoPureFuelPrice ?? (!data.trip.savedAt && (data.trip.fuelPrice === undefined || data.trip.fuelPrice === demo.fuelPrice)), passengers: migrateLegacyPassengers(data.trip.passengers ?? [], data.trip.totalPeople ?? demo.totalPeople), id: "current" }); } if (Array.isArray(data.history)) { const importedHistory = data.history.map((item: Trip) => ({ ...item, passengers: migrateLegacyPassengers(item.passengers ?? [], item.totalPeople ?? demo.totalPeople) })); setHistory(importedHistory); localStorage.setItem("carpool-history", JSON.stringify(importedHistory)); } if (data.fuelRateState) { setFuelRateState(data.fuelRateState); localStorage.setItem("carpool-fuel-rate", JSON.stringify(data.fuelRateState)); } notify("備份已匯入"); } catch { notify("備份格式不正確"); } }} /></label></div>
          <div className="settings-block"><h3>ETC 官方資料</h3><p>交流道與牌價資料內建於網站，可離線使用，不需要 Google API 或任何付費服務。行程後仍可用遠通實際扣款覆蓋預估值。</p></div>
        </section>
      )}

      <footer>資料只留在你的裝置 · 行程費用由你掌握</footer>
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
