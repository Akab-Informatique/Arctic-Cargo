import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "@/lib/api";
import { formatDate, todayKey } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader, Panel, QueryBoundary } from "../inventory/shared";
import { STATUS_COLOR, type FleetMapData, type FleetUnit, type UnitStatus } from "./types";
import "./i18n";

const STATUSES: UnitStatus[] = ["rented", "delivery_today", "pickup_today", "depot"];

/** Units that share a spot (depot, same address) are spread on a small ring so each one stays clickable. */
function spread(units: FleetUnit[]): Map<string, [number, number]> {
  const groups = new Map<string, FleetUnit[]>();
  for (const u of units) if (u.located && u.lat !== null && u.lng !== null) {
    const k = `${u.lat.toFixed(4)},${u.lng.toFixed(4)}`;
    groups.set(k, [...(groups.get(k) ?? []), u]);
  }
  const out = new Map<string, [number, number]>();
  for (const g of groups.values()) g.forEach((u, i) => {
    if (g.length === 1) return out.set(u.trailerId, [u.lat!, u.lng!]);
    const a = (2 * Math.PI * i) / g.length, r = 0.0004 * Math.max(1, g.length / 4);
    out.set(u.trailerId, [u.lat! + r * Math.sin(a), u.lng! + (r * Math.cos(a)) / Math.cos((u.lat! * Math.PI) / 180)]);
  });
  return out;
}

export default function FleetMapPage() {
  const { t } = useTranslation();
  const [date, setDate] = useState(todayKey());
  const [zones, setZones] = useState(true);
  const q = useQuery({
    queryKey: ["fleet-map", date], queryFn: () => api.fleetMap.get(date),
    refetchInterval: (query) => ((query.state.data?.pendingGeocode ?? 0) > 0 ? 8_000 : false),
  });
  return (
    <>
      <PageHeader title={t("fmap.title")} subtitle={t("fmap.subtitle")} actions={
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium">{t("fmap.date")}
            <Input type="date" className="mt-1 w-40" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </label>
          <Button type="button" variant="outline" onClick={() => setDate(todayKey())} disabled={date === todayKey()}>{t("fmap.today")}</Button>
          <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={zones} onChange={(e) => setZones(e.target.checked)} />{t("fmap.zones")}</label>
        </div>
      } />
      <QueryBoundary query={q} rows={6}>{(d) => <MapBody data={d} zones={zones} />}</QueryBoundary>
    </>
  );
}

function MapBody({ data, zones }: { data: FleetMapData; zones: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layers = useRef<{ units: L.FeatureGroup; zones: L.FeatureGroup } | null>(null);
  const fitted = useRef(false);
  const positions = useMemo(() => spread(data.units), [data.units]);

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { center: [data.depot.lat, data.depot.lng], zoom: 8, scrollWheelZoom: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    layers.current = { zones: L.featureGroup().addTo(map), units: L.featureGroup().addTo(map) };
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); map.remove(); mapRef.current = null; layers.current = null; fitted.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Delivery zones: polygons, plus the service radius circle around each depot when the pricing mode uses kilometres.
  useEffect(() => {
    const g = layers.current?.zones;
    if (!g) return;
    g.clearLayers();
    if (!zones) return;
    for (const z of data.zones.list) {
      L.geoJSON({ type: "Feature", properties: {}, geometry: z.geometry } as GeoJSON.Feature, { style: { color: z.color, weight: 2, fillColor: z.color, fillOpacity: 0.12 } })
        .bindTooltip(z.name, { sticky: true }).addTo(g);
    }
    if (data.zones.mode !== "zone") {
      for (const dep of data.zones.depots) {
        L.circle([dep.lat, dep.lng], { radius: data.zones.radiusKm * 1000, color: "#64748b", weight: 1.5, dashArray: "8 8", fill: false, interactive: false } as L.CircleOptions)
          .bindTooltip(t("fmap.radius", { km: data.zones.radiusKm }), { sticky: true }).addTo(g);
      }
    }
  }, [data.zones, zones, t]);

  const tooltipText = (u: FleetUnit) => {
    const word = t(u.kind === "box" ? "fmap.box" : "fmap.trailer");
    if (!u.rental) return `${word} ${u.unitNumber} — ${t("fmap.depot")}`;
    const parts = [`${word} ${u.unitNumber}`, t("fmap.rentedFromTo", { from: formatDate(u.rental.startAt), to: formatDate(u.rental.endAt) }), u.rental.company];
    if (u.rental.city) parts.push(u.rental.city);
    return parts.join(" — ");
  };

  useEffect(() => {
    const g = layers.current?.units, map = mapRef.current;
    if (!g || !map) return;
    g.clearLayers();
    L.marker([data.depot.lat, data.depot.lng], {
      icon: L.divIcon({ className: "", html: `<div style="width:14px;height:14px;background:${STATUS_COLOR.depot};border:2px solid #fff;box-shadow:0 0 0 1.5px #0f172a"></div>`, iconSize: [14, 14] }),
      interactive: true, keyboard: false,
    }).bindTooltip(`${t("fmap.depotLabel")} — ${data.depot.label}`).addTo(g);
    for (const u of data.units) {
      const pos = positions.get(u.trailerId);
      if (!pos) continue;
      const m = L.circleMarker(pos, { radius: 11, color: "#fff", weight: 2.5, fillColor: STATUS_COLOR[u.status], fillOpacity: 1 });
      const tip = document.createElement("div");
      tip.style.cssText = "white-space:normal;width:220px";
      tip.textContent = tooltipText(u);
      m.bindTooltip(tip, { direction: "auto", offset: [8, 0] });
      const box = document.createElement("div");
      const p = document.createElement("p");
      p.className = "text-sm";
      p.textContent = tooltipText(u);
      box.appendChild(p);
      if (u.rental) {
        const a = document.createElement("a");
        a.href = `/rentals/${u.rental.id}`;
        a.textContent = t("fmap.openRental");
        a.style.cssText = "display:inline-block;margin-top:6px;font-weight:600;text-decoration:underline";
        a.addEventListener("click", (e) => { e.preventDefault(); navigate(`/rentals/${u.rental!.id}`); });
        box.appendChild(a);
      }
      m.bindPopup(box);
      m.addTo(g);
    }
    if (!fitted.current) {
      fitted.current = true;
      const pts = [...positions.values(), [data.depot.lat, data.depot.lng] as [number, number]];
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 12 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, positions]);

  const lost = data.units.filter((u) => !u.located);
  const count = (s: UnitStatus) => data.units.filter((u) => u.status === s).length;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div>
        <div ref={el} role="region" aria-label={t("fmap.mapLabel")} className="z-0 h-[60vh] min-h-[22rem] w-full rounded-lg border" />
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm" aria-label={t("fmap.legend")}>
          {STATUSES.map((s) => (
            <li key={s} className="flex items-center gap-1.5"><span className="inline-block size-3 rounded-full border border-white shadow-[0_0_0_1px_#94a3b8]" style={{ background: STATUS_COLOR[s] }} />{t(`fmap.${s}`)} <span className="text-muted-foreground">({count(s)})</span></li>
          ))}
        </ul>
        {data.pendingGeocode > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("fmap.pending", { count: data.pendingGeocode })}</p>}
      </div>
      <Panel title={t("fmap.units")}>
        {data.units.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{t("fmap.empty")}</p> : (
          <ul className="divide-y">
            {data.units.map((u) => (
              <li key={u.trailerId} className="flex items-start gap-2 px-4 py-2 text-sm">
                <span className="mt-1 inline-block size-3 shrink-0 rounded-full" style={{ background: STATUS_COLOR[u.status] }} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="font-medium">{t(u.kind === "box" ? "fmap.box" : "fmap.trailer")} {u.unitNumber}</span>
                  <span className="block text-muted-foreground">{t(`fmap.${u.status}`)}{u.overdue ? ` · ${t("fmap.overdue")}` : ""}{u.rental ? ` · ${u.rental.company}${u.rental.city ? `, ${u.rental.city}` : ""}` : ""}</span>
                  {!u.located && <span className="block text-xs text-warning">{t("fmap.notLocated")}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {lost.length > 0 && <p className="border-t px-4 py-2 text-xs text-muted-foreground">{t("fmap.notLocatedHelp")}</p>}
      </Panel>
    </div>
  );
}
