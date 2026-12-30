import { useEffect, useMemo, useState } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LocateFixed, MapPin, Navigation, Phone, Wallet } from "lucide-react";
import { fmtMoney, localDateISO } from "@/lib/format";
import type { LocalCustomer } from "@/lib/local-db";
import { cn } from "@/lib/utils";

function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function fmtDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

function Recenter({ pos }: { pos: { lat: number; lng: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (pos) {
      map.setView([pos.lat, pos.lng], 13);
    }
  }, [map, pos]);
  return null;
}

export function CustomersMapPanel({
  customers,
  visitedTodayIds,
  onSelectCustomer,
  onPayCustomer,
}: {
  customers: LocalCustomer[];
  visitedTodayIds?: Set<string>;
  onSelectCustomer: (id: string) => void;
  onPayCustomer: (c: LocalCustomer) => void;
}) {
  const [myPos, setMyPos] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [focusPos, setFocusPos] = useState<{ lat: number; lng: number } | null>(null);
  const [routeMode, setRouteMode] = useState<"all" | "unvisited" | "due_today">("all");
  const todayIso = localDateISO();

  const geoCustomers = useMemo(() => {
    const withCoords = customers.filter(
      (c) =>
        typeof c.latitude === "number" &&
        typeof c.longitude === "number" &&
        Number.isFinite(c.latitude) &&
        Number.isFinite(c.longitude)
    );
    return withCoords
      .map((c) => {
        const dist =
          myPos && c.latitude != null && c.longitude != null
            ? haversineMeters(myPos.lat, myPos.lng, c.latitude, c.longitude)
            : null;
        const bal = Number(c.balance || 0);
        const visited = visitedTodayIds ? visitedTodayIds.has(c.id) : false;
        const overdue =
          bal > 0 &&
          ((Number(c.credit_limit || 0) > 0 && bal > Number(c.credit_limit)) ||
            Boolean(c.debt_promise_date && c.debt_promise_date <= todayIso));
        return { c, dist, bal, visited, overdue };
      })
      .filter((x) => {
        if (routeMode === "unvisited") return !x.visited;
        if (routeMode === "due_today") return x.overdue || x.bal > 0;
        return true;
      })
      .sort((a, b) => {
        if (a.dist !== null && b.dist !== null) return a.dist - b.dist;
        return b.bal - a.bal;
      });
  }, [customers, myPos, todayIso, visitedTodayIds, routeMode]);

  const initialCenter = useMemo<[number, number]>(() => {
    if (geoCustomers.length > 0) {
      return [geoCustomers[0].c.latitude!, geoCustomers[0].c.longitude!];
    }
    return [41.3111, 69.2797];
  }, [geoCustomers]);

  const locateMe = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error("Bu qurilmada GPS joylashuv mavjud emas");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const next = { lat: p.coords.latitude, lng: p.coords.longitude };
        setMyPos(next);
        setFocusPos(next);
        setLocating(false);
      },
      () => {
        setLocating(false);
        toast.error("GPS joylashuv aniqlanmadi — ruxsat yoki lokatsiyani yoqing");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border/70 bg-card p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            <span className="font-semibold">Dastafka Xaritasi ({geoCustomers.length} ta do'kon)</span>
            <span className="text-[11px] text-rose-400">● Bugun undirish</span>
            <span className="text-[11px] text-sky-400">● Kirilmagan</span>
            <span className="text-[11px] text-emerald-400">● Kirilgan</span>
          </div>
          <Button size="sm" variant="outline" onClick={locateMe} disabled={locating} className="h-8 text-xs gap-1.5">
            <LocateFixed className="h-3.5 w-3.5 text-sky-400" />
            {locating ? "Aniqlanmoqda..." : myPos ? "Eng yaqinlarini yangilash" : "Mening joylashuvim"}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: "all" as const, label: "Hammasi" },
            { id: "unvisited" as const, label: "Bugun kirilmaganlar" },
            { id: "due_today" as const, label: "Bugun pul undirish" },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setRouteMode(m.id)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                routeMode === m.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {geoCustomers.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card/50 p-10 text-center space-y-2">
          <MapPin className="h-8 w-8 mx-auto text-muted-foreground opacity-50" />
          <div className="text-sm font-medium">Hali birorta mijozga GPS lokatsiya belgilanmagan</div>
          <div className="text-xs text-muted-foreground">
            Mijoz qo'shish yoki tahrirlash oynasida do'kon lokatsiyasini belgilang — barcha do'konlar shu xaritada chiqadi.
          </div>
        </div>
      ) : (
        <>
          <div className="rounded-xl border overflow-hidden h-[340px] sm:h-[420px] relative z-0">
            <MapContainer center={initialCenter} zoom={12} style={{ width: "100%", height: "100%" }}>
              <TileLayer
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                attribution="&copy; OpenStreetMap"
              />
              {focusPos && <Recenter pos={focusPos} />}
              {myPos && (
                <CircleMarker
                  center={[myPos.lat, myPos.lng]}
                  radius={9}
                  pathOptions={{ color: "#38bdf8", fillColor: "#0284c7", fillOpacity: 0.9 }}
                >
                  <Popup>Sizning hozirgi joylashuvingiz</Popup>
                </CircleMarker>
              )}
              {geoCustomers.map(({ c, bal, visited, overdue }) => {
                const color = overdue ? "#f43f5e" : !visited ? "#0ea5e9" : bal > 0 ? "#f59e0b" : "#10b981";
                return (
                  <CircleMarker
                    key={c.id}
                    center={[c.latitude!, c.longitude!]}
                    radius={9}
                    pathOptions={{ color, fillColor: color, fillOpacity: 0.85, weight: 2 }}
                  >
                    <Popup>
                      <div className="space-y-1.5 min-w-[170px] text-xs text-slate-900">
                        {c.image_url && (
                          <img
                            src={c.image_url}
                            alt={c.name}
                            className="w-full h-24 object-cover rounded border"
                          />
                        )}
                        <div className="font-bold text-sm">{c.name}</div>
                        <div className="font-mono font-semibold">
                          Balans: {fmtMoney(bal)}
                        </div>
                        {c.debt_promise_date && bal > 0 && (
                          <div className="text-[11px] text-rose-700">Va'da: {c.debt_promise_date}</div>
                        )}
                        <div className="flex flex-wrap gap-1 pt-1">
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&destination=${c.latitude},${c.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-1 text-[11px] text-white"
                          >
                            Google Maps
                          </a>
                          <a
                            href={`https://yandex.uz/maps/?rtext=~${c.latitude},${c.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded bg-amber-500 px-2 py-1 text-[11px] text-black font-semibold"
                          >
                            Yandex
                          </a>
                          <button
                            type="button"
                            onClick={() => onSelectCustomer(c.id)}
                            className="rounded border px-2 py-1 text-[11px]"
                          >
                            Profil
                          </button>
                        </div>
                      </div>
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MapContainer>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {geoCustomers.slice(0, 30).map(({ c, dist, bal, overdue }) => (
              <div
                key={c.id}
                className={cn(
                  "rounded-xl border bg-card p-3 flex items-center justify-between gap-2",
                  overdue ? "border-rose-500/40" : bal > 0 ? "border-amber-500/30" : "border-border/70"
                )}
              >
                <button
                  type="button"
                  onClick={() => setFocusPos({ lat: c.latitude!, lng: c.longitude! })}
                  className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                >
                  {c.image_url ? (
                    <img src={c.image_url} alt={c.name} className="h-10 w-10 rounded-lg object-cover shrink-0 border" />
                  ) : (
                    <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center shrink-0">
                      <MapPin className="h-4 w-4 text-primary" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate">{c.name}</div>
                    <div className="text-xs font-mono flex items-center gap-2 flex-wrap">
                      <span className={overdue ? "text-rose-400" : bal > 0 ? "text-amber-400" : "text-emerald-400"}>
                        {fmtMoney(bal)}
                      </span>
                      {dist !== null && (
                        <Badge variant="outline" className="text-[10px] border-sky-500/30 text-sky-400">
                          {fmtDistance(dist)}
                        </Badge>
                      )}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {c.phone && (
                    <a
                      href={`tel:${c.phone.replace(/[^+\d]/g, "")}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border bg-background hover:bg-accent"
                      title="Qo'ng'iroq"
                    >
                      <Phone className="h-3.5 w-3.5 text-emerald-400" />
                    </a>
                  )}
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${c.latitude},${c.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400 hover:bg-sky-500/20"
                    title="Google Maps Navigator"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                  </a>
                  <a
                    href={`https://yandex.uz/maps/?rtext=~${c.latitude},${c.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 px-1.5 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 text-[10px] font-bold"
                    title="Yandex Navigator"
                  >
                    Ya
                  </a>
                  <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => onPayCustomer(c)} title="To'lov">
                    <Wallet className="h-3.5 w-3.5 text-primary" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
