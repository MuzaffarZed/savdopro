import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  BookOpen,
  Search,
  ShieldCheck,
  Sparkles,
  Undo2,
  Wallet,
} from "lucide-react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const GUIDE_CARDS = [
  {
    icon: Search,
    color: "text-sky-500 bg-sky-500/12 border-sky-500/25",
    title: "1. Google/YouTube kabi tez qidiruv",
    body: 'So‘zlarni xohlagan tartibda yozing: "sitafor shukurali" desangiz ham "Shukurali aka zafar sitafor" chiqadi. Harf xatosi ("abdulajon" / "abdullajon", "xurshid" / "hurshid") yoki telefonning oxirgi 4 ta raqami bilan ham topadi.',
  },
  {
    icon: ShieldCheck,
    color: "text-emerald-500 bg-emerald-500/12 border-emerald-500/25",
    title: "2. Adashmasdan sotish (Mijoz Pasporti)",
    body: "Mijozni tanlaganingizda darhol do‘kon rasmi, telefon raqami, manzili va eski qarzi ko‘rinadi. Agar nasiya qilsangiz yoki o‘xshash ismli boshqa mijoz bo‘lsa — kassa 1 soniyali tasdiq oynasini chiqaradi.",
  },
  {
    icon: Undo2,
    color: "text-amber-500 bg-amber-500/12 border-amber-500/25",
    title: "3. Xato sotuvni 12 soniyada qaytarish",
    body: 'Agar sotuvni adashib urib yuborsangiz — ekranning pastida 12 soniya davomida "Bekor qilish" tugmasi chiqadi. Bir bossangiz, tovar savatga qaytadi va qarz o‘chadi.',
  },
  {
    icon: Wallet,
    color: "text-violet-500 bg-violet-500/12 border-violet-500/25",
    title: "4. Qarz to‘lovida ortiqcha nol himoyasi",
    body: "To‘lov qabul qilishda darhol Avvalgi -> To‘lov -> Qoldi ko‘rinadi. Agar 100 000 o‘rniga adashib 10 000 000 yozib qo‘ysangiz, tizim ogohlantirib Saqlash tugmasini to‘xtatadi.",
  },
  {
    icon: Sparkles,
    color: "text-rose-500 bg-rose-500/12 border-rose-500/25",
    title: "5. Oflayn AI va Avto-Zaxira",
    body: 'Kassadagi "Oflayn AI" ga o‘zbekcha yozsangiz ("Soli boboga 3 ta 1k paket") savatga tayyorlab beradi. Telefon xotirasidagi Download/SavdoPro_Backup papkasiga esa avtomatik zaxira yozib boriladi.',
  },
];

export function WorkerHelpDialog({ open, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <BookOpen className="h-4 w-4 text-primary" />
            Xodimlar uchun 1 daqiqalik qo&apos;llanma
          </DialogTitle>
          <DialogDescription className="text-xs">
            SavdoPro ilovasida xatosiz va tez ishlash bo&apos;yicha eng muhim 5 ta qoida
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5 py-1">
          {GUIDE_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.title}
                className="rounded-xl border border-border/80 bg-muted/30 p-3 flex items-start gap-3"
              >
                <div className={`h-8 w-8 rounded-lg border flex items-center justify-center shrink-0 ${card.color}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="text-xs sm:text-sm font-bold text-foreground">{card.title}</div>
                  <p className="text-[11px] sm:text-xs text-muted-foreground leading-relaxed">{card.body}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[10px] font-mono text-muted-foreground/60">Dasturchi: MuzaffarZed</span>
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            Tushunarli
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
