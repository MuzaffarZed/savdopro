import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, Crown, ShieldCheck, Smartphone, Users, Wifi } from "lucide-react";
import { fmtDate, fmtMoney } from "@/lib/format";
import { getSyncNetworkConfig } from "@/lib/local-db";
import { fetchNetworkOverview } from "@/lib/network-sync";

export const Route = createFileRoute("/_app/users")({ component: UsersPage });

function UsersPage() {
  const { data: cfg } = useQuery({
    queryKey: ["sync-config"],
    queryFn: getSyncNetworkConfig,
  });

  const { data: overview } = useQuery({
    queryKey: ["users-network-workers"],
    queryFn: () => fetchNetworkOverview({ date: "all", workerId: "all" }),
  });

  const workers = overview?.workers ?? [];

  return (
    <>
      <PageHeader
        title="Ishchilar va Qurilmalar"
        description="Har bir ishchining telefoni (APK) va Boshliq kompyuteridagi bo'linishi"
        action={
          <div className="flex gap-2">
            <Link to="/tarmoq">
              <Button size="sm" variant="outline" className="gap-1.5">
                <Wifi className="h-4 w-4" /> Ulanish / Sozlash
              </Button>
            </Link>
            <Link to="/boss">
              <Button size="sm" className="gap-1.5">
                <Crown className="h-4 w-4" /> Boshliq nazorati
              </Button>
            </Link>
          </div>
        }
      />

      <div className="p-3 lg:p-6 pb-24 lg:pb-8 space-y-4">
        <div className="rounded-xl border bg-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-semibold flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-primary" />
              Joriy qurilma: {cfg?.workerName || "Muzaffar"} ({cfg?.branchLabel || "Asosiy"})
            </div>
            <div className="text-xs text-muted-foreground">
              Manba: {overview?.source === "server" ? "Yagona Tarmoq Serveri" : overview?.source === "supabase" ? "Supabase Buluti" : "Mahalliy qurilma (oflayn)"}
            </div>
          </div>
          <Link to="/tarmoq">
            <Button size="sm" variant="secondary" className="gap-1.5">
              Ism / Rol o'zgartirish <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>

        <div className="rounded-xl border bg-card overflow-hidden">
          <div className="border-b px-4 py-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" /> Tarmoqdagi barcha ishchilar ({workers.length})
            </h2>
          </div>
          <div className="divide-y">
            {workers.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">Hali ishchi ro'yxatdan o'tmagan</div>
            ) : (
              workers.map((w) => (
                <div key={w.workerId} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{w.workerName}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {w.workerRole === "boss" ? "Boshliq" : "Ishchi"}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">{w.branchLabel || "Asosiy"}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      APK v{w.appVersion || "2.5.0"} · Oxirgi aloqa: {w.lastSeenAt ? fmtDate(w.lastSeenAt) : "Hali yo'q"}
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="text-sm font-bold">{fmtMoney(w.allTimeTotal)}</div>
                    <div className="text-[11px] text-muted-foreground">{w.allTimeSalesCount} ta chek</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          Har bir ishchi o'z telefoni orqali savdo qiladi, internet chiqqanda avtomatik yagona bazaga tushadi va Boshliq nazorat panelida alohida ko'rinadi.
        </div>
      </div>
    </>
  );
}
