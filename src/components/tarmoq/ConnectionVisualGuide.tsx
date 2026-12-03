import React from "react";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";

interface ConnectionVisualGuideProps {
  compact?: boolean;
}

/**
 * 100% oflayn ishlaydigan rasmli / vizual ulanish qo'llanmasi (APK va Website uchun).
 * Birinchi marta kirgan foydalanuvchi 5 soniyada Boshliq, Ishchi va Sayt qanday bog'lanishini ko'rib tushunadi.
 * Dasturchi: MuzaffarZed
 */
export const ConnectionVisualGuide: React.FC<ConnectionVisualGuideProps> = ({ compact = false }) => {
  return (
    <div className="rounded-2xl border border-border/80 bg-card/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-foreground">
            Qanday ulaniladi? (Rasmli ko'rsatma)
          </h3>
          <p className="text-xs text-muted-foreground">
            Birinchi marta kirganlar uchun 3 ta oddiy qadam — adashib ketmaysiz
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" /> Begona odam kira olmaydi
        </span>
      </div>

      <div className={`grid grid-cols-1 ${compact ? "gap-3" : "md:grid-cols-3 gap-3.5"}`}>
        {/* STEP 1 MOCKUP: BOSS PHONE */}
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-[11px] font-bold text-slate-950">
                1
              </span>
              Boshliq do'kon ochadi
            </span>
            <span className="text-[10px] font-mono text-emerald-400/80">1-TELEFON</span>
          </div>

          {/* Crisp SVG miniature phone screen */}
          <svg
            viewBox="0 0 240 132"
            className="w-full h-auto rounded-lg border border-emerald-500/20 bg-[#0b1120]"
            role="img"
            aria-label="1-qadam: Boshliq do'kon raqami va parol yaratadi"
          >
            <rect x="8" y="8" width="224" height="116" rx="10" fill="#11192c" stroke="#1e293b" />
            <text x="20" y="26" fill="#34d399" fontSize="9.5" fontWeight="700" fontFamily="sans-serif">
              Men Boshliqman
            </text>
            <rect x="20" y="34" width="200" height="20" rx="5" fill="#0b1120" stroke="#334155" />
            <text x="28" y="47" fill="#cbd5e1" fontSize="8.5" fontFamily="sans-serif">
              Ism: Muzaffar
            </text>
            <rect x="20" y="60" width="96" height="22" rx="5" fill="#0b1120" stroke="#10b981" />
            <text x="28" y="74" fill="#6ee7b7" fontSize="9.5" fontWeight="700" fontFamily="monospace">
              Raqam: 4188
            </text>
            <rect x="124" y="60" width="96" height="22" rx="5" fill="#0b1120" stroke="#334155" />
            <text x="132" y="74" fill="#e2e8f0" fontSize="9.5" fontFamily="monospace">
              Parol: 4455
            </text>
            <rect x="20" y="90" width="200" height="24" rx="6" fill="#059669" />
            <text x="120" y="105" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="700" fontFamily="sans-serif">
              + Do'konni Ochish (1 Bosish)
            </text>
          </svg>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Boshliq <strong>Ism</strong> va <strong>4 xonali oddiy parol</strong> yozadi — ilova unga masalan{" "}
            <code className="rounded bg-emerald-500/15 px-1 py-0.5 font-mono text-emerald-300">4188</code> raqamini beradi.
          </p>
        </div>

        {/* STEP 2 MOCKUP: WORKER PHONE */}
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/[0.04] p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-300">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500 text-[11px] font-bold text-slate-950">
                2
              </span>
              Ishchi shu kodga ulanadi
            </span>
            <span className="text-[10px] font-mono text-sky-400/80">2-TELEFON</span>
          </div>

          <svg
            viewBox="0 0 240 132"
            className="w-full h-auto rounded-lg border border-sky-500/20 bg-[#0b1120]"
            role="img"
            aria-label="2-qadam: Ishchi o'sha raqam va parol bilan ulanadi"
          >
            <rect x="8" y="8" width="224" height="116" rx="10" fill="#11192c" stroke="#1e293b" />
            <text x="20" y="26" fill="#38bdf8" fontSize="9.5" fontWeight="700" fontFamily="sans-serif">
              Men Ishchiman (Ulanaman)
            </text>
            <rect x="20" y="34" width="200" height="20" rx="5" fill="#0b1120" stroke="#334155" />
            <text x="28" y="47" fill="#cbd5e1" fontSize="8.5" fontFamily="sans-serif">
              Ism: Sarvar (O'z ismi!)
            </text>
            <rect x="20" y="60" width="96" height="22" rx="5" fill="#0b1120" stroke="#0ea5e9" />
            <text x="28" y="74" fill="#7dd3fc" fontSize="9.5" fontWeight="700" fontFamily="monospace">
              Kod: 4188
            </text>
            <rect x="124" y="60" width="96" height="22" rx="5" fill="#0b1120" stroke="#334155" />
            <text x="132" y="74" fill="#e2e8f0" fontSize="9.5" fontFamily="monospace">
              Parol: 4455
            </text>
            <rect x="20" y="90" width="200" height="24" rx="6" fill="#0284c7" />
            <text x="120" y="105" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="700" fontFamily="sans-serif">
              Boshliqqa Ulanish
            </text>
          </svg>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Ishchi Boshliq bergan{" "}
            <code className="rounded bg-sky-500/15 px-1 py-0.5 font-mono text-sky-300">4188</code> +{" "}
            <code className="rounded bg-sky-500/15 px-1 py-0.5 font-mono text-sky-300">4455</code> ni yozadi (yoki Telegram havolasini bosadi).
          </p>
        </div>

        {/* STEP 3 MOCKUP: WEBSITE / BOSS DASHBOARD */}
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[11px] font-bold text-slate-950">
                3
              </span>
              Saytda hammasi ko'rinadi
            </span>
            <span className="text-[10px] font-mono text-amber-400/80">SAYT / KOMPYUTER</span>
          </div>

          <svg
            viewBox="0 0 240 132"
            className="w-full h-auto rounded-lg border border-amber-500/20 bg-[#0b1120]"
            role="img"
            aria-label="3-qadam: Saytda har bir ishchining savdosi alohida ko'rinadi"
          >
            <rect x="8" y="8" width="224" height="116" rx="10" fill="#11192c" stroke="#1e293b" />
            <rect x="8" y="8" width="224" height="20" rx="6" fill="#172036" />
            <circle cx="20" cy="18" r="3" fill="#f43f5e" />
            <circle cx="30" cy="18" r="3" fill="#f59e0b" />
            <circle cx="40" cy="18" r="3" fill="#10b981" />
            <text x="52" y="21" fill="#94a3b8" fontSize="7.5" fontFamily="monospace">
              muzaffarzed.github.io/savdopro/
            </text>
            <rect x="18" y="36" width="98" height="36" rx="6" fill="#0b1120" stroke="#10b981" />
            <text x="26" y="50" fill="#6ee7b7" fontSize="8.5" fontWeight="700" fontFamily="sans-serif">
              Muzaffar (Boshliq)
            </text>
            <text x="26" y="64" fill="#cbd5e1" fontSize="8" fontFamily="monospace">
              48 ta chek · Alohida
            </text>
            <rect x="124" y="36" width="98" height="36" rx="6" fill="#0b1120" stroke="#38bdf8" />
            <text x="132" y="50" fill="#7dd3fc" fontSize="8.5" fontWeight="700" fontFamily="sans-serif">
              Sarvar (Ishchi)
            </text>
            <text x="132" y="64" fill="#cbd5e1" fontSize="8" fontFamily="monospace">
              51 ta chek · Alohida
            </text>
            <rect x="18" y="82" width="204" height="32" rx="6" fill="#0f172a" stroke="#334155" />
            <text x="28" y="101" fill="#fbbf24" fontSize="8.5" fontWeight="600" fontFamily="sans-serif">
              Parol va kirish tarixi Boshliqda ko'rinadi
            </text>
          </svg>

          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Saytga ham o'sha{" "}
            <code className="rounded bg-amber-500/15 px-1 py-0.5 font-mono text-amber-300">4188</code> + parol bilan kirasiz. Har kimniki alohida ko'rinadi.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-border/60 bg-muted/20 px-3.5 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          Har bir xodim <strong>o'z ismini</strong> yozsa — sotuvlar aralashmaydi
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ArrowRight className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          Yolg'iz ishlasangiz ulanish shart emas — oflayn ishlayveradi
        </span>
      </div>
    </div>
  );
};
