import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";
import { withCardFee } from "@shared/pricingConfig";
import type { DeliveryConfig, DeliveryZone, ZoneGeometry } from "@shared/pricingConfig";
import { formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { freehandToPolygon, geometryBounds, ringsToGeometry } from "./geoDraw";
import "./i18n.zones";

type Props = {
  cardFeePct?: number;
  delivery: DeliveryConfig;
  onChange: (next: DeliveryConfig) => void;
  canEdit: boolean;
  marker?: { lat: number; lng: number; label?: string } | null;
};

const PALETTE = ["#2563eb", "#16a34a", "#dc2626", "#d97706", "#7c3aed", "#0891b2", "#db2777", "#65a30d"];
const DEFAULT_CENTER: [number, number] = [45.7804, -74.0036];

type ZoneLayer = L.Polygon & { _zoneId?: string };

/** Leaflet polygon latlngs (polygon or multipolygon nesting) -> GeoJSON geometry. */
function layerToGeometry(layer: L.Polygon): ZoneGeometry | null {
  const ll = layer.getLatLngs() as unknown as L.LatLng[][] | L.LatLng[][][];
  const isMulti = Array.isArray(ll[0]) && Array.isArray((ll[0] as unknown[])[0]);
  return ringsToGeometry(isMulti ? (ll as L.LatLng[][][]) : [ll as L.LatLng[][]]);
}

function geometryToLatLngs(g: ZoneGeometry) {
  return L.GeoJSON.coordsToLatLngs(g.coordinates as never, g.type === "Polygon" ? 1 : 2);
}

export default function ZonesEditor({ delivery, onChange, canEdit, marker, cardFeePct }: Props) {
  const { t, i18n } = useTranslation();
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const zonesGroup = useRef<L.FeatureGroup | null>(null);
  const staticGroup = useRef<L.FeatureGroup | null>(null);
  const markerLayer = useRef<L.CircleMarker | null>(null);
  const brushLine = useRef<L.Polyline | null>(null);
  const pendingTarget = useRef<string | null>(null);
  const didFit = useRef(false);
  const onEditRef = useRef<(e: { layer?: ZoneLayer; target?: ZoneLayer }) => void>(() => {});

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [brush, setBrush] = useState(false);

  // Latest values for map event handlers.
  const live = useRef({ delivery, onChange, canEdit, selectedId, t });
  live.current = { delivery, onChange, canEdit, selectedId, t };

  const selected = delivery.zones.find((z) => z.id === selectedId) ?? null;

  const updateZones = (zones: DeliveryZone[]) => live.current.onChange({ ...live.current.delivery, zones });
  const patchZone = (id: string, patch: Partial<DeliveryZone>) =>
    updateZones(live.current.delivery.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)));

  const newZone = (geometry: ZoneGeometry | null): DeliveryZone => {
    const zs = live.current.delivery.zones;
    return {
      id: crypto.randomUUID(),
      name: live.current.t("zones.newName", { n: zs.length + 1 }),
      color: PALETTE[zs.length % PALETTE.length],
      fee: 0,
      priority: zs.reduce((m, z) => Math.max(m, z.priority), 0) + 1,
      active: true,
      notes: "",
      geometry,
    };
  };

  /** Writes a drawn geometry to the target zone (explicit, selected-without-geometry, or a brand new zone). */
  const commitGeometry = useCallback((geometry: ZoneGeometry | null) => {
    const { delivery: d, selectedId: sel } = live.current;
    let target = pendingTarget.current;
    pendingTarget.current = null;
    if (!target && sel && d.zones.find((z) => z.id === sel && !z.geometry)) target = sel;
    if (target && d.zones.some((z) => z.id === target)) {
      live.current.onChange({ ...d, zones: d.zones.map((z) => (z.id === target ? { ...z, geometry } : z)) });
      setSelectedId(target);
    } else if (geometry) {
      const z = newZone(geometry);
      live.current.onChange({ ...d, zones: [...d.zones, z] });
      setSelectedId(z.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  onEditRef.current = (e) => {
    const layer = e.layer ?? e.target;
    if (!layer?._zoneId) return;
    const g = layerToGeometry(layer);
    if (g) patchZone(layer._zoneId, { geometry: g });
  };

  const focusZone = (z: DeliveryZone) => {
    setSelectedId(z.id);
    if (z.geometry && mapRef.current) mapRef.current.fitBounds(geometryBounds(z.geometry), { padding: [30, 30] });
  };

  // --- Map creation (once; StrictMode safe) ---
  useEffect(() => {
    if (!mapEl.current) return;
    const first = live.current.delivery.depots[0];
    const map = L.map(mapEl.current, { center: first ? [first.lat, first.lng] : DEFAULT_CENTER, zoom: 8, scrollWheelZoom: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    staticGroup.current = L.featureGroup().addTo(map);
    zonesGroup.current = L.featureGroup().addTo(map);
    mapRef.current = map;

    if (live.current.canEdit) {
      map.pm.addControls({
        position: "topleft", drawMarker: false, drawCircleMarker: false, drawPolyline: false, drawRectangle: false,
        drawCircle: false, drawText: false, cutPolygon: false, rotateMode: false, drawPolygon: true,
        editMode: true, dragMode: true, removalMode: true,
      });
    }

    map.on("pm:create", (e: { layer: L.Polygon }) => {
      const g = layerToGeometry(e.layer);
      e.layer.remove();
      commitGeometry(g);
    });
    map.on("pm:remove", (e: { layer: ZoneLayer }) => {
      if (e.layer?._zoneId) patchZone(e.layer._zoneId, { geometry: null });
    });
    map.on("pm:globaldrawmodetoggled", (e: { enabled: boolean }) => {
      if (!e.enabled) pendingTarget.current = null;
    });

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(mapEl.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      zonesGroup.current = null;
      staticGroup.current = null;
      markerLayer.current = null;
      didFit.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Geoman language
  useEffect(() => {
    if (live.current.canEdit) mapRef.current?.pm.setLang(i18n.language?.startsWith("en") ? "en" : "fr");
  }, [i18n.language]);

  // Depots + service radius circles
  const depotsKey = JSON.stringify(delivery.depots) + delivery.maxRadiusKm;
  useEffect(() => {
    const g = staticGroup.current;
    if (!g) return;
    g.clearLayers();
    for (const dep of delivery.depots) {
      L.circle([dep.lat, dep.lng], {
        radius: delivery.maxRadiusKm * 1000, color: "#64748b", weight: 1.5, dashArray: "8 8", fill: false, interactive: false,
        pmIgnore: true,
      } as L.CircleOptions).addTo(g);
      L.circleMarker([dep.lat, dep.lng], { radius: 8, color: "#0f172a", weight: 2, fillColor: "#f59e0b", fillOpacity: 1, pmIgnore: true } as L.CircleMarkerOptions)
        .bindTooltip(`${t("zones.depot")}: ${dep.name}`)
        .addTo(g);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depotsKey, t]);

  // Zone polygons
  useEffect(() => {
    const map = mapRef.current, g = zonesGroup.current;
    if (!map || !g) return;
    const pm = map.pm;
    const edit = canEdit;
    const wasEdit = edit && pm.globalEditModeEnabled();
    const wasDrag = edit && pm.globalDragModeEnabled();
    const wasRemove = edit && pm.globalRemovalModeEnabled();
    if (wasEdit) pm.disableGlobalEditMode();
    if (wasDrag) pm.disableGlobalDragMode();
    if (wasRemove) pm.disableGlobalRemovalMode();
    g.clearLayers();
    const sorted = [...delivery.zones].sort((a, b) => a.priority - b.priority);
    for (const z of sorted) {
      if (!z.geometry) continue;
      const isSel = z.id === selectedId;
      const poly = L.polygon(geometryToLatLngs(z.geometry) as never, {
        color: z.active ? z.color : "#6b7280",
        fillColor: z.active ? z.color : "#9ca3af",
        fillOpacity: z.active ? 0.25 : 0.12,
        weight: isSel ? 4 : 2,
        dashArray: z.active ? undefined : "6 6",
        pmIgnore: !edit,
      } as L.PolylineOptions) as ZoneLayer;
      poly._zoneId = z.id;
      poly.bindTooltip(t("zones.tooltip", { name: z.name, fee: withCardFee(z.fee, cardFeePct) }), { sticky: true });
      poly.on("click", () => {
        if (!edit || !map.pm.globalDrawModeEnabled()) setSelectedId(z.id);
      });
      poly.on("pm:edit", (e: unknown) => onEditRef.current(e as never));
      poly.on("pm:dragend", (e: unknown) => onEditRef.current(e as never));
      poly.addTo(g);
    }
    if (wasEdit) pm.enableGlobalEditMode();
    if (wasDrag) pm.enableGlobalDragMode();
    if (wasRemove) pm.enableGlobalRemovalMode();
    if (!didFit.current) {
      didFit.current = true;
      const b = g.getBounds();
      if (b.isValid()) map.fitBounds(b, { padding: [30, 30], maxZoom: 10 });
    }
  }, [delivery.zones, selectedId, t, canEdit, cardFeePct]);

  // Simulator marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerLayer.current?.remove();
    markerLayer.current = null;
    if (!marker) return;
    const m = L.circleMarker([marker.lat, marker.lng], { radius: 9, color: "#fff", weight: 2, fillColor: "#e11d48", fillOpacity: 1, pmIgnore: true } as L.CircleMarkerOptions)
      .bindPopup(marker.label || t("zones.simulator"))
      .addTo(map);
    markerLayer.current = m;
    map.panTo([marker.lat, marker.lng]);
    if (marker.label) m.openPopup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marker?.lat, marker?.lng, marker?.label, t]);

  // Freehand brush (Pointer Events: mouse + touch)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !brush) return;
    const el = map.getContainer();
    const pts: L.LatLng[] = [];
    let drawing = false;
    const prevCursor = el.style.cursor;
    const prevTouch = el.style.touchAction;
    el.style.cursor = "crosshair";
    el.style.touchAction = "none";
    map.dragging.disable();
    if (canEdit) map.pm.disableDraw();

    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".leaflet-control")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      drawing = true;
      pts.length = 0;
      pts.push(map.mouseEventToLatLng(e));
      brushLine.current?.remove();
      brushLine.current = L.polyline([pts[0]], { color: "#e11d48", weight: 4, interactive: false, pmIgnore: true } as L.PolylineOptions).addTo(map);
      el.setPointerCapture?.(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    };
    const move = (e: PointerEvent) => {
      if (!drawing) return;
      pts.push(map.mouseEventToLatLng(e));
      brushLine.current?.setLatLngs(pts);
      e.preventDefault();
    };
    const finish = (cancel: boolean) => (e: PointerEvent) => {
      if (!drawing) return;
      drawing = false;
      el.releasePointerCapture?.(e.pointerId);
      brushLine.current?.remove();
      brushLine.current = null;
      if (cancel) return;
      const tol = Math.max(30, Math.min(1000, 150 * Math.pow(2, 10 - map.getZoom())));
      const g = freehandToPolygon(pts.map((p) => ({ lat: p.lat, lng: p.lng })), tol);
      if (g) {
        commitGeometry(g);
        setBrush(false);
      }
    };
    const up = finish(false);
    const cancel = finish(true);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        pendingTarget.current = null;
        setBrush(false);
      }
    };
    el.addEventListener("pointerdown", down, true);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      el.removeEventListener("pointerdown", down, true);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      brushLine.current?.remove();
      brushLine.current = null;
      el.style.cursor = prevCursor;
      el.style.touchAction = prevTouch;
      map.dragging.enable();
    };
  }, [brush, canEdit, commitGeometry]);

  const startBrush = (targetId: string | null) => {
    pendingTarget.current = targetId;
    setBrush(true);
  };
  const startPoints = (targetId: string | null) => {
    const map = mapRef.current;
    if (!map) return;
    setBrush(false);
    map.pm.enableDraw("Polygon");
    pendingTarget.current = targetId; // set after enableDraw (toggle event resets it)
  };

  const addZone = () => {
    const z = newZone(null);
    updateZones([...delivery.zones, z]);
    setSelectedId(z.id);
  };
  const removeZone = (z: DeliveryZone) => {
    if (!window.confirm(t("zones.confirmRemove", { name: z.name }))) return;
    updateZones(delivery.zones.filter((x) => x.id !== z.id));
    setSelectedId(null);
  };
  const num = (v: string) => (v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="relative">
        <div ref={mapEl} role="application" aria-label={t("zones.map")} className="z-0 h-[60vh] min-h-[480px] w-full overflow-hidden rounded-lg border" />
        {canEdit && (
          <div className="absolute top-2 right-2 z-[1000] flex flex-col items-end gap-2">
            <Button type="button" size="sm" variant={brush ? "default" : "secondary"} aria-pressed={brush} onClick={() => (brush ? setBrush(false) : startBrush(null))}>
              {t("zones.brushToolbar")}
            </Button>
          </div>
        )}
        {brush && (
          <div className="absolute bottom-8 left-2 z-[1000] max-w-[80%] rounded-md bg-background/90 px-3 py-1.5 text-xs shadow" role="status">{t("zones.brushHint")}</div>
        )}
        <p className="mt-1 text-xs text-muted-foreground">{t("zones.radius", { km: delivery.maxRadiusKm })}</p>
      </div>

      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">{t("zones.list")}</h3>
          {canEdit && <Button type="button" size="sm" onClick={addZone}>{t("zones.add")}</Button>}
        </div>

        {delivery.zones.length === 0 && <p className="text-sm text-muted-foreground">{t("zones.empty")}</p>}
        <ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto" aria-label={t("zones.list")}>
          {delivery.zones.map((z) => (
            <li key={z.id}>
              <button
                type="button"
                onClick={() => focusZone(z)}
                aria-label={t("zones.select", { name: z.name })}
                aria-pressed={z.id === selectedId}
                className={cn("flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-sm hover:bg-muted", z.id === selectedId && "border-primary bg-muted")}
              >
                <span className="size-4 shrink-0 rounded border" style={{ background: z.color }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{z.name}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{formatMoney(withCardFee(z.fee, cardFeePct))}</span>
                <span className="shrink-0 text-xs text-muted-foreground">P{z.priority}</span>
                {!z.geometry && <Badge variant="outline">{t("zones.toDraw")}</Badge>}
                <Badge variant={z.active ? "secondary" : "outline"}>{z.active ? t("zones.active") : t("zones.inactive")}</Badge>
              </button>
            </li>
          ))}
        </ul>

        {selected && (
          <fieldset disabled={!canEdit} className="flex flex-col gap-3 rounded-lg border p-3" aria-label={t("zones.editing")}>
            <legend className="px-1 text-sm font-semibold">{t("zones.selected")}</legend>
            <div className="grid gap-1.5">
              <Label htmlFor="zone-name">{t("zones.name")}</Label>
              <Input id="zone-name" value={selected.name} onChange={(e) => patchZone(selected.id, { name: e.target.value })} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="grid gap-1.5">
                <Label htmlFor="zone-color">{t("zones.color")}</Label>
                <Input id="zone-color" type="color" className="p-1" value={selected.color} onChange={(e) => patchZone(selected.id, { color: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="zone-fee">{t("zones.fee")}</Label>
                <Input id="zone-fee" type="number" min={0} step="0.01" value={selected.fee} onChange={(e) => patchZone(selected.id, { fee: num(e.target.value) })} />
                <p className="text-xs text-muted-foreground">{t("zones.billed", { price: formatMoney(withCardFee(selected.fee, cardFeePct)) })}</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="zone-priority">{t("zones.priority")}</Label>
                <Input id="zone-priority" type="number" step={1} value={selected.priority} onChange={(e) => patchZone(selected.id, { priority: Math.round(num(e.target.value)) })} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{t("zones.priorityHint")}</p>
            <div className="flex items-center gap-2">
              <Switch id="zone-active" checked={selected.active} onCheckedChange={(v) => patchZone(selected.id, { active: v })} />
              <Label htmlFor="zone-active">{t("zones.activeSwitch")}</Label>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="zone-notes">{t("zones.notes")}</Label>
              <Textarea id="zone-notes" rows={2} value={selected.notes} onChange={(e) => patchZone(selected.id, { notes: e.target.value })} />
            </div>
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => startBrush(selected.id)}>{t("zones.brush")}</Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => startPoints(selected.id)}>{t("zones.points")}</Button>
                <Button type="button" size="sm" variant="destructive" onClick={() => removeZone(selected)}>{t("zones.remove")}</Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t("zones.readOnly")}</p>
            )}
          </fieldset>
        )}
      </div>
    </div>
  );
}
