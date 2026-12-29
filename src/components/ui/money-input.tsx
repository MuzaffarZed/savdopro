import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Strip thousand spaces and convert comma decimals to dots so accounting stays pure numeric.
 */
export function stripMoneySpaces(raw: string): string {
  return String(raw ?? "").replace(/[\s\u00A0\u202F]/g, "").replace(/,/g, ".");
}

/**
 * Format numeric string (e.g. "510000" -> "510 000", "-1250000.5" -> "-1 250 000.5").
 * Leaves partial math expressions (e.g. "50000+25000") cleanly editable when allowCalc=true.
 */
export function formatGroupedMoneyInput(raw: string, allowCalc = false): string {
  const clean = stripMoneySpaces(raw);
  if (!clean) return "";

  if (allowCalc && /[+*\/]|(?<=.)-/g.test(clean)) {
    return clean;
  }

  const m = clean.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m) return clean;
  const [, sign, intPart, decPart] = m;
  const groupedInt = intPart ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ") : "";
  const hasDot = clean.includes(".");
  if (hasDot) {
    return `${sign}${groupedInt || "0"}.${decPart ?? ""}`;
  }
  return `${sign}${groupedInt}`;
}

/**
 * Concise Uzbek readout for big sums so zeros are never misread:
 * 510000 -> "510 ming so'm", 1500000 -> "1 mln 500 ming so'm"
 */
export function formatUzbekMoneyWords(value: string | number): string {
  const clean = typeof value === "number" ? value : Number(stripMoneySpaces(value));
  if (!Number.isFinite(clean) || Math.abs(clean) < 1000) return "";
  const neg = clean < 0 ? "-" : "";
  const abs = Math.round(Math.abs(clean));
  const mlrd = Math.floor(abs / 1_000_000_000);
  const mln = Math.floor((abs % 1_000_000_000) / 1_000_000);
  const ming = Math.floor((abs % 1_000_000) / 1_000);
  const qoldiq = abs % 1_000;

  const parts: string[] = [];
  if (mlrd > 0) parts.push(`${mlrd} mlrd`);
  if (mln > 0) parts.push(`${mln} mln`);
  if (ming > 0) parts.push(`${ming} ming`);
  if (qoldiq > 0 && mlrd === 0 && mln === 0) parts.push(`${qoldiq}`);
  else if (qoldiq > 0) parts.push(`${qoldiq}`);
  if (parts.length === 0) return "";
  return `${neg}${parts.join(" ")} so'm`;
}

export interface MoneyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  value: string | number;
  onValueChange: (rawValue: string) => void;
  allowCalc?: boolean;
  allowNegative?: boolean;
  showWords?: boolean;
  wordsClassName?: string;
  wrapperClassName?: string;
}

/**
 * SavdoPro Mijoz va Kassa Uchun Joy Tashlab Ajratadigan Pul Maydoni (510 000)
 * Kursor sakramaydi, telefon klaviaturasida raqamlar ochiladi, kalkulyator (+ - * /) bilan ishlaydi.
 * Dasturchi: MuzaffarZed
 */
export const MoneyInput = React.forwardRef<HTMLInputElement, MoneyInputProps>(
  (
    {
      value,
      onValueChange,
      allowCalc = false,
      allowNegative = false,
      showWords = false,
      wordsClassName,
      wrapperClassName,
      className,
      onBlur,
      ...rest
    },
    ref
  ) => {
    const innerRef = React.useRef<HTMLInputElement | null>(null);
    React.useImperativeHandle(ref, () => innerRef.current as HTMLInputElement);

    const rawString = value === null || value === undefined ? "" : String(value);
    const displayValue = formatGroupedMoneyInput(rawString, allowCalc);
    const wordsText = showWords ? formatUzbekMoneyWords(rawString) : "";

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const inputEl = e.target;
      const typed = inputEl.value;
      const caret = inputEl.selectionStart ?? typed.length;
      const nonSpaceBeforeCaret = typed.slice(0, caret).replace(/[\s\u00A0\u202F]/g, "").length;

      let nextClean = stripMoneySpaces(typed);
      if (allowCalc) {
        nextClean = nextClean.replace(/[^0-9.+\-*/()]/g, "");
      } else if (allowNegative) {
        nextClean = nextClean.replace(/[^0-9.-]/g, "");
        const isNeg = nextClean.startsWith("-");
        nextClean = (isNeg ? "-" : "") + nextClean.replace(/-/g, "");
        const dotIdx = nextClean.indexOf(".");
        if (dotIdx !== -1) {
          nextClean = nextClean.slice(0, dotIdx + 1) + nextClean.slice(dotIdx + 1).replace(/\./g, "");
        }
      } else {
        nextClean = nextClean.replace(/[^0-9.]/g, "");
        const dotIdx = nextClean.indexOf(".");
        if (dotIdx !== -1) {
          nextClean = nextClean.slice(0, dotIdx + 1) + nextClean.slice(dotIdx + 1).replace(/\./g, "");
        }
      }

      onValueChange(nextClean);

      const formattedNext = formatGroupedMoneyInput(nextClean, allowCalc);
      requestAnimationFrame(() => {
        const el = innerRef.current;
        if (!el || document.activeElement !== el) return;
        let seen = 0;
        let targetPos = formattedNext.length;
        for (let i = 0; i < formattedNext.length; i++) {
          if (seen >= nonSpaceBeforeCaret) {
            targetPos = i;
            break;
          }
          if (!/[\s\u00A0\u202F]/.test(formattedNext[i])) {
            seen += 1;
          }
        }
        try {
          el.setSelectionRange(targetPos, targetPos);
        } catch {}
      });
    };

    return (
      <div className={cn(showWords ? "space-y-1 min-w-0" : "contents", wrapperClassName)}>
        <Input
          ref={innerRef}
          type="text"
          inputMode="decimal"
          value={displayValue}
          onChange={handleChange}
          onBlur={onBlur}
          className={cn("font-mono tabular-nums", className)}
          {...rest}
        />
        {wordsText && (
          <div className={cn("text-[11px] font-medium text-sky-400/90 pl-0.5 tabular-nums", wordsClassName)}>
            = {wordsText}
          </div>
        )}
      </div>
    );
  }
);
MoneyInput.displayName = "MoneyInput";
