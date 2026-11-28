import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Box, Smartphone, CloudDownload } from "lucide-react";
import { importFromCloudToLocal } from "@/lib/cloud-import";

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const { signIn, cloudSession } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { error } = await signIn(email.trim(), password);
    setBusy(false);
    if (error) {
      toast.error("Kirish xatosi", { description: error });
      return;
    }
    toast.success("Sayt hisobiga ulanildi! Endi ma'lumotlarni ko'chirishingiz mumkin.");
  };

  const handleImport = async () => {
    setImporting(true);
    try {
      const res = await importFromCloudToLocal();
      toast.success("Saytdan bazaga ko'chirildi!", {
        description: `${res.customers} mijoz, ${res.products} mahsulot, ${res.sales} sotuv saqlandi`,
      });
      navigate({ to: "/pos" });
    } catch (e) {
      toast.error("Ko'chirishda xatolik", { description: (e as Error).message });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-8 relative overflow-hidden">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,_oklch(0.65_0.22_255_/_0.15),_transparent_50%)]" />
      <div className="w-full max-w-sm space-y-4">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg" style={{ background: "var(--gradient-primary)" }}>
            <Box className="h-5 w-5 text-primary-foreground" strokeWidth={2.5} />
          </div>
          <div>
            <div className="text-lg font-semibold tracking-tight">SavdoPro</div>
            <div className="text-xs text-muted-foreground">Mustaqil Oflayn & Onlayn Kassa</div>
          </div>
        </div>

        <Button
          size="lg"
          className="w-full h-12 font-semibold gap-2 shadow-lg shadow-primary/25"
          onClick={() => navigate({ to: "/pos" })}
        >
          <Smartphone className="h-4 w-4" />
          Mustaqil Oflayn Kassaga Kirish
        </Button>

        <div className="rounded-xl border bg-card p-5 shadow-2xl space-y-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Saytdagi bazani ulash (ixtiyoriy)</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Avvalgi mijozlar (masalan 343 ta mijoz) va tovarlarni 1 marta telefonga ko'chirish uchun kirish.
            </p>
          </div>

          {cloudSession ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                Ulangan: <span className="font-semibold">{cloudSession.user.email}</span>
              </div>
              <Button onClick={handleImport} disabled={importing} className="w-full gap-2" variant="secondary">
                {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
                Saytdagi barcha ma'lumotlarni ko'chirish
              </Button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="email" className="text-xs">Email</Label>
                <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="password" className="text-xs">Parol</Label>
                <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
              </div>
              <Button type="submit" variant="outline" className="w-full" disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Sayt hisobiga ulanish
              </Button>
            </form>
          )}
        </div>

        <p className="text-center text-[11px] text-muted-foreground/50">
          Dasturchi: MuzaffarZed
        </p>
      </div>
    </div>
  );
}
