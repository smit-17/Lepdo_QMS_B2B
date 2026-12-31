import { useEffect, useMemo, useState } from "react";
import { useDropdowns } from "@/hooks/use-dropdowns";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Percent, Eye, EyeOff, FileSearch, Loader2, Plus, RotateCcw, Save, Pencil, Trash2, Link2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { ImageUploader } from "@/components/quotation/ImageUploader";
import { CustomerPicker } from "@/components/quotation/CustomerPicker";
import { LiveGoldPanel } from "@/components/quotation/LiveGoldPanel";
import { listCustomers, saveCustomer, saveQuotation } from "@/lib/api.functions";
import { PdfOverflowError, exportQuotationToPdf, previewQuotationPdf } from "@/lib/export";
import {
  buildTotals,
  diamondLabelFor,
  convertFrom14,
  emptyDiamondRow,
  isItemFilled,
  lookupRates,
  optionRows,
  emptyItem,
  currencySymbol,
  formatCurrency,
  itemDiamondWeight,
  makingRateFor,
  metalRateFor,
  recalcItem,
  safeUrl,
  shapesFrom,
  toNumber,
  todayInputValue,
} from "@/lib/calc";
import {
  CATEGORIES,
  METAL_OPTION_FACTORS,
  CURRENCIES,
  DEFAULT_PDF_VISIBILITY,
  type Currency,
  type Customer,
  type AppliedRates,
  type PdfVisibility,
  type DiamondPrice,
  type DiamondRow,
  type DiamondType,
  type MetalOption,
  type MetalPrice,
  type Quotation,
  type QuotationItem,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const STEPS = [
  "Customer",
  "Item",
  "Metal",
  "Making",
  "Diamonds",
  "Summary",
  "Final",
] as const;

// Percent widths of the 16 diamond table columns, so each row fits on one line without scrolling.
const DIAMOND_COLUMN_WIDTHS = [2, 9, 13, 8, 7, 4.5, 6, 6, 4.5, 4, 6, 7.5, 9, 5, 3, 5.5];

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function ReadonlyAmount({ label, value }: { label: string; value: string }) {
  return (
    <Field label={label}>
      <div className="flex h-9 items-center rounded-md border border-dashed border-border bg-muted/50 px-3 text-sm font-semibold tabular-nums">
        {value}
      </div>
    </Field>
  );
}

export function QuotationForm({
  diamondPrices,
  metalPrices,
  initial,
}: {
  diamondPrices: DiamondPrice[];
  metalPrices: MetalPrice[];
  initial?: Quotation | null;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [quotationId] = useState(initial?.id ?? "");
  const [customerName, setCustomerName] = useState(initial?.customerName ?? "");
  const [customerAddress, setCustomerAddress] = useState(initial?.customerAddress ?? "");
  const [customerMobile, setCustomerMobile] = useState(initial?.customerMobile ?? "");
  const [seller, setSeller] = useState(initial?.seller ?? "");
  const [quotationDate, setQuotationDate] = useState(todayInputValue(initial?.quotationDate));
  const [customerId, setCustomerId] = useState(initial?.customerId ?? "");
  const [currency, setCurrency] = useState<Currency | "">(initial?.currency ?? "");
  const [pdfVisibility, setPdfVisibility] = useState<PdfVisibility>(
    initial?.pdfVisibility ?? DEFAULT_PDF_VISIBILITY,
  );
  const [appliedRates, setAppliedRates] = useState<AppliedRates>(initial?.appliedRates ?? {});
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const customersQuery = useQuery({
    queryKey: ["customers"],
    queryFn: () => listCustomers(),
  });
  const customers = customersQuery.data ?? [];
  const cur: Currency = currency || "INR";
  const fmt = (v: number) => formatCurrency(v, cur);
  const sym = currencySymbol(cur);
  // Margin now lives in the Diamond step (added to price per carat); the final step uses the summary as-is.
  const marginPct = "0";

  const newItem = () =>
    emptyItem({
      goldRate14: metalRateFor(metalPrices, "24KT"),
      silverRate: metalRateFor(metalPrices, "Silver"),
      platinumRate: metalRateFor(metalPrices, "Platinum"),
      goldMakingRate: makingRateFor(metalPrices, "14KT"),
      silverMakingRate: makingRateFor(metalPrices, "Silver"),
      platinumMakingRate: makingRateFor(metalPrices, "Platinum"),
    });
  const [confirmRemoveItem, setConfirmRemoveItem] = useState<number | null>(null);
  const [confirmRemoveDiamond, setConfirmRemoveDiamond] = useState<string | null>(null);
  const [items, setItems] = useState<QuotationItem[]>(
    initial?.items?.length ? initial.items.map(recalcItem) : [newItem()],
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [step, setStep] = useState(1);

  const priceShapes = useMemo(() => shapesFrom(diamondPrices), [diamondPrices]);
  const dropdowns = useDropdowns();
  const shapes = dropdowns.shapes(priceShapes).map((c) => c.value);
  const item = items[activeIndex] ?? (items[0] as QuotationItem);
  const totals = useMemo(() => buildTotals(items, toNumber(marginPct)), [items, marginPct]);

  function patchItem(patch: Partial<QuotationItem>) {
    setItems((prev) =>
      prev.map((row, index) => (index === activeIndex ? recalcItem({ ...row, ...patch }) : row)),
    );
  }

  function patchDiamond(key: string, patch: Partial<DiamondRow>) {
    setItems((prev) =>
      prev.map((row, index) =>
        index === activeIndex
          ? recalcItem({
              ...row,
              diamonds: row.diamonds.map((d) => (d.key === key ? { ...d, ...patch } : d)),
            })
          : row,
      ),
    );
  }

  /** Fills LGD/Moissanite rates from the price chart when shape + size match; never touches the typed size. */
  function autoPrice(row: DiamondRow, patch: Partial<DiamondRow>): Partial<DiamondRow> {
    const next = { ...row, ...patch };
    const rates = lookupRates(diamondPrices, next.shape, next.size);
    if (!rates.lgd && !rates.moiss) return patch;
    return { ...patch, lgdPricePerCt: rates.lgd, moissPricePerCt: rates.moiss };
  }

  function autoConvert() {
    if (!(item.baseGrams14 > 0)) {
      toast.error("Enter the 14KT weight first");
      return;
    }
    setItems((prev) =>
      prev.map((row, index) => (index === activeIndex ? convertFrom14(row, metalPrices) : row)),
    );
  }

  function patchOption(purity: string, patch: Partial<MetalOption>) {
    patchItem({
      metalOptions: item.metalOptions.map((o) => (o.purity === purity ? { ...o, ...patch } : o)),
    });
  }

  /** Clears manual overrides on one metal row; the row goes back to auto weight + rate. */
  function resetOption(purity: string) {
    const spec = METAL_OPTION_FACTORS.find((f) => f.purity === purity);
    patchOption(purity, {
      manualGrams: false,
      manualRate: false,
      grams: spec ? item.baseGrams14 * spec.factor : 0,
    });
  }

  const options = optionRows(item, toNumber(marginPct));
  const itemWeight = itemDiamondWeight(item);
  const diamondLabel = diamondLabelFor(item, dropdowns.diamondTypeLabels);

  function pickCustomer(c: Customer) {
    setCustomerId(c.id);
    setCustomerName(c.name);
    setCustomerMobile(c.mobile);
    setCustomerAddress(c.address);
    setSeller(c.seller ?? "");
  }

  const customerComplete =
    customerName.trim().length >= 2 &&
    customerMobile.replace(/\D/g, "").length >= 7 &&
    customerAddress.trim().length > 0 &&
    seller.trim().length > 0;

  /** Saves valid customer details (create or update — never duplicates). */
  async function persistCustomer() {
    // Only complete Step 1 details are ever saved as a customer.
    if (!customerComplete) {
      toast.info("Customer not saved — fill name, mobile, address and seller to save it.");
      return;
    }
    try {
      const saved = await saveCustomer({
        data: {
          id: customerId || undefined,
          name: customerName,
          mobile: customerMobile,
          address: customerAddress,
          seller,
        },
      });
      setCustomerId(saved.id);
      queryClient.invalidateQueries({ queryKey: ["customers"] });
    } catch {
      /* non-blocking; it is saved again with the quotation */
    }
  }

  function goToStep(target: number) {
    if (target > 1) {
      if (!customerName.trim()) {
        toast.error("Enter the customer name first");
        setStep(1);
        return;
      }
      if (!currency) {
        toast.error("Select USD or INR before continuing");
        setStep(1);
        return;
      }
      if (step === 1) void persistCustomer();
    }
    setStep(target);
  }

  function copyDiamond(row: DiamondRow) {
    const index = item.diamonds.findIndex((d) => d.key === row.key);
    const copy = { ...row, key: emptyDiamondRow().key };
    const next = [...item.diamonds];
    next.splice(index + 1, 0, copy);
    patchItem({ diamonds: next });
  }

  function buildDraft(): Quotation {
    const priced = items.filter(isItemFilled).map(recalcItem);
    return {
      id: quotationId || "DRAFT",
      customerId,
      currency: cur,
      pdfVisibility,
      customerName,
      customerAddress,
      customerMobile,
      seller,
      quotationDate,
      items: priced,
      showSummary: Object.values(pdfVisibility).some(Boolean),
      marginPct: toNumber(marginPct),
      totals: buildTotals(priced, toNumber(marginPct)),
      idSku: priced[0]?.idSku ?? "",
      category: priced[0]?.category ?? "",
      images: priced[0]?.images ?? [],
      appliedRates,
    };
  }

  async function handlePreview() {
    try {
      const { url, fits } = await previewQuotationPdf(buildDraft());
      if (!fits) toast.warning("One or more items do not fit legibly on their A4 page.");
      setPreviewUrl(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not build the preview");
    }
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        id: quotationId || undefined,
        customerId,
        currency: cur,
        pdfVisibility,
        customerName: customerName.trim(),
        customerAddress,
        customerMobile,
        seller,
        quotationDate,
        items: items.filter(isItemFilled).map((row) => ({
          ...recalcItem(row),
          images: row.images.map((i) => ({ path: i.path, url: i.url })),
        })),
        showSummary: Object.values(pdfVisibility).some(Boolean),
        marginPct: toNumber(marginPct),
        appliedRates,
      };
      return saveQuotation({ data: payload });
    },
    onSuccess: (saved) => {
      if (saved.customerId) setCustomerId(saved.customerId);
      queryClient.invalidateQueries({ queryKey: ["quotations"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
  });

  function validate(): string | null {
    if (!customerName.trim()) return "Enter the customer name (Step 1)";
    if (!currency) return "Select USD or INR (Step 1)";
    if (!items.some(isItemFilled)) return "Add at least one item";
    const missing = items.findIndex((row) => isItemFilled(row) && !row.idSku.trim());
    if (missing >= 0) return `Item ${missing + 1} needs an ID / SKU (Step 2)`;
    return null;
  }

  async function handleSaveAndPdf() {
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }
    try {
      // Check one-page fit before saving, and flag overflow instead of dropping content.
      const check = await previewQuotationPdf(buildDraft());
      URL.revokeObjectURL(check.url);
      let allowMultiPage = false;
      if (!check.fits) {
        allowMultiPage = window.confirm(
          `Item${check.overflowItems.length > 1 ? "s" : ""} ${check.overflowItems.join(", ")} cannot fit legibly on one A4 page. Nothing will be removed. Export with the overflow continued on an extra page?`,
        );
        if (!allowMultiPage) return;
      }
      const saved = await saveMutation.mutateAsync();
      await exportQuotationToPdf(saved, { allowMultiPage });
      toast.success(`Quotation ${saved.id} saved and exported`);
      navigate({ to: "/quotation/$id", params: { id: saved.id } });
    } catch (err) {
      if (err instanceof PdfOverflowError) {
        toast.error(err.message);
        return;
      }
      toast.error(err instanceof Error ? err.message : "Could not save the quotation");
    }
  }

  async function handleSaveOnly() {
    const error = validate();
    if (error) {
      toast.error(error);
      return;
    }
    try {
      const saved = await saveMutation.mutateAsync();
      toast.success(`Quotation ${saved.id} saved`);
      navigate({ to: "/quotation/$id", params: { id: saved.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the quotation");
    }
  }

  /** Step 7 — keeps customer, seller, date and all earlier items; restarts at Step 2. */
  function addMoreItem() {
    if (!item.idSku.trim()) {
      toast.error("Add an ID / SKU before starting a new item");
      return;
    }
    setItems((prev) => [...prev, newItem()]);
    setActiveIndex(items.length);
    setStep(2);
    toast.success(`Item ${items.length} saved to this quotation`);
  }

  function removeItem(index: number) {
    if (items.length === 1) {
      toast.error("A quotation needs at least one item");
      return;
    }
    setItems((prev) => prev.filter((_, i) => i !== index));
    setActiveIndex((prev) => Math.max(0, prev > index ? prev - 1 : Math.min(prev, items.length - 2)));
  }

  const diamondTotalPieces = item.diamonds.reduce((sum, d) => sum + toNumber(d.pieces), 0);
  const numInput = "h-8 w-28 text-right";

  return (
    <div className="space-y-5">
      {/* Step indicator */}
      <div className="flex flex-wrap gap-2">
        {STEPS.map((label, index) => {
          const value = index + 1;
          return (
            <Button
              key={label}
              type="button"
              variant="ghost"
              onClick={() => goToStep(value)}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                step === value
                  ? "border-primary bg-primary text-primary-foreground"
                  : step > value
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-accent",
              )}
            >
              <span className="flex size-4 items-center justify-center rounded-full bg-background/20 text-[10px]">
                {step > value ? <Check className="size-3" /> : value}
              </span>
              {label}
            </Button>
          );
        })}
      </div>

      {/* Item switcher */}
      {items.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Items in this quotation:</span>
          {items.map((row, index) => (
            <span key={row.key} className="flex items-center">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setActiveIndex(index);
                  if (step < 2) goToStep(2);
                }}
                className={cn(
                  "rounded-l-md border px-3 py-1 text-xs",
                  index === activeIndex
                    ? "border-primary bg-primary/10 font-semibold"
                    : "border-border bg-card",
                )}
              >
                {index + 1}. {row.idSku || "Untitled"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove item ${index + 1}`}
                onClick={() => setConfirmRemoveItem(index)}
                className="rounded-r-md border border-l-0 border-border bg-card px-2 py-1 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-3" />
              </Button>
            </span>
          ))}
        </div>
      )}

      {/* Step 1 — customer */}
      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 1 · Customer details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Field
                label="Saved customer"
                hint={
                  customerId
                    ? "Editing these details updates this saved customer (no duplicate is created)."
                    : "New customers are saved when you continue — name, mobile, address and seller are all required."
                }
              >
                <CustomerPicker
                  customers={customers}
                  selectedId={customerId}
                  onSelect={pickCustomer}
                  onNew={() => {
                    setCustomerId("");
                    setCustomerName("");
                    setCustomerMobile("");
                    setCustomerAddress("");
                    setSeller("");
                  }}
                />
              </Field>
            </div>
            <Field label="Customer name">
              <Input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Full name"
                name="customer-name"
                autoComplete="off"
              />
            </Field>
            <Field label="Mobile number">
              <Input
                value={customerMobile}
                onChange={(e) => setCustomerMobile(e.target.value)}
                placeholder="+91 ..."
                name="customer-mobile"
                autoComplete="off"
                inputMode="tel"
              />
            </Field>
            <Field label="Address">
              <Textarea
                value={customerAddress}
                onChange={(e) => setCustomerAddress(e.target.value)}
                rows={3}
                placeholder="Street, city, state, PIN"
                name="customer-address"
                autoComplete="off"
              />
            </Field>
            <div className="grid gap-4">
              <Field label="Quotation date">
                <Input
                  type="date"
                  value={quotationDate}
                  onChange={(e) => setQuotationDate(e.target.value)}
                />
              </Field>
              <Field label="Seller name">
                <Input
                  value={seller}
                  onChange={(e) => setSeller(e.target.value)}
                  placeholder="Sales person"
                  name="seller-name"
                  autoComplete="off"
                />
              </Field>
              <Field
                label="Currency (required)"
                hint="Changes only the symbol — amounts are not converted."
              >
                <div className="flex gap-2" role="radiogroup" aria-label="Currency">
                  {CURRENCIES.map((c) => (
                    <Button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={currency === c}
                      variant={currency === c ? "default" : "outline"}
                      className="flex-1"
                      onClick={() => setCurrency(c)}
                    >
                      {c === "INR" ? "₹ INR" : "$ USD"}
                    </Button>
                  ))}
                </div>
              </Field>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 2 — item */}
      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 2 · Item {activeIndex + 1} details</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <Field label="ID / SKU">
              <Input
                value={item.idSku}
                onChange={(e) => patchItem({ idSku: e.target.value })}
                placeholder="e.g. LR-1042"
              />
            </Field>
            <Field label="Category">
              <select
                className={selectClass}
                value={item.category}
                onChange={(e) => patchItem({ category: e.target.value })}
              >
                <option value="">Select category</option>
                {dropdowns.categories(item.category).map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="md:col-span-2">
              <Field label="Item images">
                <ImageUploader
                  images={item.images}
                  onChange={(images) => patchItem({ images })}
                />
              </Field>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3 — metal */}
      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 3 · Metal details</CardTitle>
            <p className="text-sm text-muted-foreground">
              Enter the 14KT weight once. Other weights: 18KT ×1.17 · 10KT ×0.88 · Silver ×0.80 ·
              Platinum ×1.66.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid items-end gap-4 md:grid-cols-5">
              <Field label="14KT weight (grams)">
                <Input
                  type="number"
                  min={0}
                  step="0.001"
                  value={item.baseGrams14 || ""}
                  onChange={(e) => patchItem({ baseGrams14: toNumber(e.target.value) })}
                />
              </Field>
              <Button type="button" onClick={autoConvert}>
                <RotateCcw className="mr-1 size-4" /> Auto-convert from 14 KT
              </Button>
              {(
                [
                  ["goldRate14", "Gold Rate per Gram — 24 KT Base"],
                  ["silverRate", "Silver Rate per Gram"],
                  ["platinumRate", "Platinum Rate per Gram"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={`${label} (${sym})`}>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={item[key] || ""}
                    onChange={(e) => patchItem({ [key]: toNumber(e.target.value) })}
                  />
                </Field>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Rates: 18KT = 24KT rate × 76% · 14KT = 24KT rate × 62% · 10KT = 24KT rate × 41%. Weights use their own
              factors and never change rates.
            </p>
            <MetalOptionsTable
              options={item.metalOptions}
              fmt={fmt}
              sym={sym}
              numInput={numInput}
              onPatch={patchOption}
              onReset={(purity) => resetOption(purity)}
            />
            <LiveGoldPanel
              currency={cur}
              onUse={(rate, snap) => {
                patchItem({ goldRate14: rate });
                setAppliedRates(snap);
                toast.success(`24 KT base set to ${fmt(rate)} per gram for this item`);
              }}
            />
          </CardContent>
        </Card>
      )}

      {/* Step 4 — making */}
      {step === 4 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 4 · Making charges</CardTitle>
            <p className="text-sm text-muted-foreground">
              Gold making applies to 18KT, 14KT and 10KT. Making charges = converted grams × making rate.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              {(
                [
                  ["goldMakingRate", "Gold making rate /g"],
                  ["silverMakingRate", "Silver making rate /g"],
                  ["platinumMakingRate", "Platinum making rate /g"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={`${label} (${sym})`}>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={item[key] || ""}
                    onChange={(e) => patchItem({ [key]: toNumber(e.target.value) })}
                  />
                </Field>
              ))}
            </div>
            <div className="max-w-full overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-muted/60 text-xs tracking-wide text-muted-foreground uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Purity</th>
                    <th className="px-3 py-2 text-right font-medium">Grams</th>
                    <th className="px-3 py-2 text-right font-medium">Making /g</th>
                    <th className="px-3 py-2 text-right font-medium">Making charges</th>
                  </tr>
                </thead>
                <tbody>
                  {item.metalOptions.map((o) => (
                    <tr key={o.purity} className="border-t border-border tabular-nums">
                      <td className="px-3 py-2 font-medium">{o.purity}</td>
                      <td className="px-3 py-2 text-right">{o.grams.toFixed(3)}</td>
                      <td className="px-3 py-2 text-right">{fmt(o.makingRatePerGram)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{fmt(o.makingCharges)}</td>
                    </tr>
                  ))}
                  {!item.metalOptions.length && (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                        Use “Auto-convert from 14 KT” in Step 3 first.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 5 — diamonds */}
      {step === 5 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle>Step 5 · Diamond details</CardTitle>
            <Button
              type="button"
              size="sm"
               onClick={() => patchItem({ diamonds: [...item.diamonds, { ...emptyDiamondRow(), type: item.diamondType }] })}
            >
              <Plus className="mr-1 size-4" /> Add diamond row
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="max-w-xs">
              <Field label="Margin % (added to price per carat)">
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={item.diamondMarginPct || ""}
                  onChange={(e) => patchItem({ diamondMarginPct: toNumber(e.target.value) })}
                />
              </Field>
              {item.diamonds.some((d) => d.rowMarginOn && d.rowMarginPct > 0) && (
                <label className="mt-2 flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={item.stackItemMargin}
                    onChange={(e) => patchItem({ stackItemMargin: e.target.checked })}
                  />
                  Also apply this item margin on rows that have their own row margin
                </label>
              )}
            </div>
             <div className="max-w-full overflow-hidden rounded-lg border border-border">
               <table className="w-full table-fixed text-xs max-lg:hidden">
                <colgroup>
                  {DIAMOND_COLUMN_WIDTHS.map((width, i) => (
                    <col key={i} style={{ width: `${width}%` }} />
                  ))}
                </colgroup>
                <thead className="bg-muted/60 text-[10px] text-muted-foreground uppercase">
                  <tr>
                    {[
                      "Sr",
                      "Description",
                      "Type",
                      "Shape",
                      "Size",
                      "Color",
                      "Clarity",
                      "Cut",
                      "Cert.",
                      "Pcs",
                      "Weight (ct)",
                      `Price /ct (${sym})`,
                      `Amount (${sym})`,
                      "Margin",
                      "Link",
                      "",
                    ].map((head, i) => (
                      <th key={i} className="px-1 py-2 text-left align-bottom font-semibold">
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {item.diamonds.map((row, index) => (
                    <tr key={row.key} className="border-t border-border align-middle">
                      <td className="px-0.5 py-1.5 text-center text-xs font-semibold">{index + 1}</td>
                      <td className="px-0.5 py-1.5">
                        <Input
                          className="h-8 px-1.5 text-xs md:text-xs"
                           aria-label={`Description row ${index + 1}`}
                          value={row.description}
                          onChange={(e) => patchDiamond(row.key, { description: e.target.value })}
                        />
                      </td>
                       <td className="px-0.5 py-1.5">
                         <select aria-label={`Diamond Type row ${index + 1}`} className={cn(selectClass, "h-8 px-0.5 text-xs")} value={row.type} onChange={(e) => patchDiamond(row.key, { type: e.target.value as DiamondType })}>
                           {dropdowns.diamondTypes(row.type).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                         </select>
                       </td>
                      <td className="px-0.5 py-1.5">
                        <select
                          className={cn(selectClass, "h-8 px-0.5 text-xs")}
                          value={row.shape}
                          onChange={(e) =>
                            patchDiamond(row.key, autoPrice(row, { shape: e.target.value }))
                          }
                        >
                          <option value="">Shape</option>
                          {withCurrent(shapes, row.shape).map((sh) => (
                            <option key={sh} value={sh}>
                              {sh}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-0.5 py-1.5">
                        <Input
                          className="h-8 px-1.5 text-xs md:text-xs"
                          aria-label={`Size row ${index + 1}`}
                          placeholder="e.g. 1.5 mm"
                          value={row.size}
                          onChange={(e) =>
                            patchDiamond(row.key, autoPrice(row, { size: e.target.value }))
                          }
                        />
                      </td>
                      {(["color", "clarity", "cut", "certificate"] as const).map((f) => (
                        <td key={f} className="px-0.5 py-1.5">
                          <Input
                            className="h-8 px-1.5 text-xs md:text-xs"
                            aria-label={`${f} row ${index + 1}`}
                            title={row[f]}
                            value={row[f]}
                            onChange={(e) => patchDiamond(row.key, { [f]: e.target.value })}
                          />
                        </td>
                      ))}
                      <td className="px-0.5 py-1.5">
                        <Input
                          className="h-8 px-1.5 text-xs md:text-xs text-right"
                          aria-label={`Pieces row ${index + 1}`}
                          type="number"
                          min={0}
                          value={row.pieces || ""}
                          onChange={(e) => patchDiamond(row.key, { pieces: toNumber(e.target.value) })}
                        />
                      </td>
                      <td className="px-0.5 py-1.5">
                        <DecimalInput
                          aria-label={`Total weight row ${index + 1}`}
                          className="h-8 px-1.5 text-xs md:text-xs text-right"
                          value={row.totalWeightCt}
                          onValue={(v) => patchDiamond(row.key, { totalWeightCt: v })}
                        />
                      </td>
                      {(() => {
                         const isMoiss = row.type === "Moissanite";
                         const isNat = row.type === "Natural";
                         const f = isMoiss ? "moissPricePerCt" : isNat ? "natPricePerCt" : "lgdPricePerCt";
                         const tag = isMoiss ? "Moiss." : isNat ? "Natural" : "LGD";
                        return <td className="px-0.5 py-1.5">
                          <Input
                            aria-label={`${tag} /ct row ${index + 1}`}
                            className="h-8 px-1.5 text-xs md:text-xs text-right"
                            type="number"
                            min={0}
                            step="0.01"
                            value={row[f] || ""}
                            onChange={(e) => patchDiamond(row.key, { [f]: toNumber(e.target.value) })}
                          />
                          {item.diamondMarginPct > 0 && (
                            <div className="mt-0.5 text-right text-[10px] text-muted-foreground tabular-nums">
                              +{item.diamondMarginPct}% = {fmt(isMoiss ? row.moissRateFinal : isNat ? row.natRateFinal : row.lgdRateFinal)}
                            </div>
                          )}
                        </td>;
                      })()}
                      <td className="px-0.5 py-1.5 text-right font-semibold tabular-nums break-words">
                         {fmt(row.amount)}
                        {row.rowMarginOn && row.rowMarginPct > 0 && (
                          <div className="text-[10px] font-normal text-muted-foreground">cost {fmt(row.baseAmount)}</div>
                        )}
                      </td>
                      <td className="px-0.5 py-1.5">
                        <RowMargin compact row={row} onPatch={(patch) => patchDiamond(row.key, patch)} />
                      </td>
                      <td className="px-0.5 py-1.5">
                        <RowLink
                          index={index}
                          link={row.link}
                          onChange={(link) => patchDiamond(row.key, { link })}
                        />
                      </td>
                      <td className="px-0.5 py-1.5 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label={`Copy diamond row ${index + 1}`}
                          onClick={() => copyDiamond(row)}
                        >
                          <Copy className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label={`Delete diamond row ${index + 1}`}
                          onClick={() => setConfirmRemoveDiamond(row.key)}
                        >
                          <Trash2 className="size-4 text-destructive" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!item.diamonds.length && (
                    <tr>
                       <td colSpan={16} className="px-3 py-6 text-center text-sm text-muted-foreground">
                        No diamonds added yet.
                      </td>
                    </tr>
                  )}
                </tbody>
                {item.diamonds.length > 0 && (
                  <tfoot className="border-t-2 border-border bg-muted/40 text-sm font-semibold">
                    <tr>
                       <td colSpan={9} className="px-1 py-2 text-right">
                        Diamond total
                      </td>
                      <td className="px-1 py-2 text-right tabular-nums">{diamondTotalPieces}</td>
                      <td className="px-1 py-2 text-right tabular-nums">{itemWeight.toFixed(3)}</td>
                      <td />
                       <td className="px-1 py-2 text-right tabular-nums">{fmt(item.diamondAmount)}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )}
              </table>
              <div className="divide-y divide-border lg:hidden">
                {item.diamonds.map((row, index) => {
                  const moiss = row.type === "Moissanite";
                  const natural = row.type === "Natural";
                  const rateField = moiss ? "moissPricePerCt" : natural ? "natPricePerCt" : "lgdPricePerCt";
                  const rateTag = moiss ? "Moiss." : natural ? "Natural" : "LGD";
                  return <div key={row.key} className="space-y-3 p-3">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                      <strong className="min-w-0 text-sm">Diamond {index + 1}</strong>
                      <div className="flex shrink-0">
                        <Button type="button" variant="ghost" size="icon" aria-label={`Copy diamond row ${index + 1}`} onClick={() => copyDiamond(row)}><Copy className="size-4" /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label={`Delete diamond row ${index + 1}`} onClick={() => setConfirmRemoveDiamond(row.key)}><Trash2 className="size-4 text-destructive" /></Button>
                      </div>
                    </div>
                    <Field label="Diamond Type"><select aria-label={`Diamond Type row ${index + 1}`} className={selectClass} value={row.type} onChange={(e) => patchDiamond(row.key, { type: e.target.value as DiamondType })}>{dropdowns.diamondTypes(row.type).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
                    <Field label="Description"><Input value={row.description} onChange={(e) => patchDiamond(row.key, { description: e.target.value })} /></Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Shape"><select className={selectClass} value={row.shape} onChange={(e) => patchDiamond(row.key, autoPrice(row, { shape: e.target.value }))}><option value="">Shape</option>{withCurrent(shapes, row.shape).map((shape) => <option key={shape} value={shape}>{shape}</option>)}</select></Field>
                      <Field label="Size"><Input aria-label={`Size row ${index + 1}`} value={row.size} placeholder="e.g. 1.5 mm" onChange={(e) => patchDiamond(row.key, autoPrice(row, { size: e.target.value }))} /></Field>
                      {(["color", "clarity", "cut", "certificate"] as const).map((field) => <Field key={field} label={field}><Input value={row[field]} onChange={(e) => patchDiamond(row.key, { [field]: e.target.value })} /></Field>)}
                      <Field label="Pieces"><Input type="number" min={0} value={row.pieces || ""} onChange={(e) => patchDiamond(row.key, { pieces: toNumber(e.target.value) })} /></Field>
                      <Field label="Total weight (ct)"><DecimalInput aria-label={`Total weight mobile row ${index + 1}`} value={row.totalWeightCt} onValue={(v) => patchDiamond(row.key, { totalWeightCt: v })} /></Field>
                      <Field label={`${rateTag} /ct (${sym})`}><Input aria-label={`${rateTag} /ct row ${index + 1}`} type="number" min={0} step="0.01" value={row[rateField] || ""} onChange={(e) => patchDiamond(row.key, { [rateField]: toNumber(e.target.value) })} />{item.diamondMarginPct > 0 && <span className="text-xs text-muted-foreground">+{item.diamondMarginPct}% = {fmt(row.pricePerCt)}</span>}</Field>
                      <ReadonlyAmount label="Amount" value={fmt(row.amount)} />
                    </div>
                    <RowMargin row={row} onPatch={(patch) => patchDiamond(row.key, patch)} />
                    <Field label="Link"><div className="flex items-center gap-1"><Input value={row.link} placeholder="https://" onChange={(e) => patchDiamond(row.key, { link: e.target.value })} /><DiamondLinkIcon link={row.link} /></div></Field>
                  </div>;
                })}
                {!item.diamonds.length && <p className="p-4 text-center text-sm text-muted-foreground">No diamonds added yet.</p>}
                {!!item.diamonds.length && <p className="p-3 text-right text-sm font-semibold">Diamond total · {diamondTotalPieces} pcs · {itemWeight.toFixed(3)} ct · {fmt(item.diamondAmount)}</p>}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Size is free text. Rates fill from the price list when shape and size match a list entry
              and stay editable. Amount = total weight (ct) × (rate + margin %). Row margin (markup on cost):
              base = weight × base rate; selling = base + base × row % ÷ 100. Row margins never print in the PDF.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Step 6 — summary */}
      {step === 6 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 6 · Summary — Item {activeIndex + 1}</CardTitle>
            <p className="text-sm text-muted-foreground">
              Each row is an alternative option. Hiding an option removes it from the PDF only.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
             <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["Total diamond weight (ct)", itemWeight.toFixed(3)],
                 [`Total ${diamondLabel} amount`, fmt(item.diamondAmount)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-border bg-muted/40 px-4 py-3">
                  <div className="text-xs tracking-wide text-muted-foreground uppercase">{label}</div>
                  <div className="text-lg font-bold tabular-nums">{value}</div>
                </div>
              ))}
            </div>
            <OptionSummaryTable
              rows={options}
              fmt={fmt}
               diamondLabel={diamondLabel}
              onToggle={(purity, visible) => patchOption(purity, { visible })}
            />
          </CardContent>
        </Card>
      )}

      {/* Step 7 — final */}
      {step === 7 && (
        <Card>
          <CardHeader>
            <CardTitle>Step 7 · Final amount</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {items.filter(isItemFilled).map((row, index) => (
              <div key={row.key} className="space-y-2">
                <div className="text-sm font-semibold">
                  Item {index + 1} · {row.idSku || "Untitled"}
                </div>
                 <FinalOptionsTable rows={optionRows(row, toNumber(marginPct))} fmt={fmt} diamondLabel={diamondLabelFor(row, dropdowns.diamondTypeLabels)} />
              </div>
            ))}

            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={handleSaveAndPdf} disabled={saveMutation.isPending}>
                {saveMutation.isPending ? (
                  <Loader2 className="mr-1 size-4 animate-spin" />
                ) : (
                  <Save className="mr-1 size-4" />
                )}
                Save PDF
              </Button>
              <Button type="button" variant="outline" onClick={handlePreview}>
                <FileSearch className="mr-1 size-4" /> Preview PDF
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={addMoreItem}
                disabled={saveMutation.isPending}
              >
                <Plus className="mr-1 size-4" /> Add more item
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleSaveOnly}
                disabled={saveMutation.isPending}
              >
                Save without PDF
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Final amounts come straight from the summary (diamond margin already included). Each item gets its own A4
              page in the PDF.
            </p>
            {previewUrl && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">PDF preview (identical to the download)</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      URL.revokeObjectURL(previewUrl);
                      setPreviewUrl(null);
                    }}
                  >
                    Close preview
                  </Button>
                </div>
                <iframe
                  title="Quotation PDF preview"
                  src={previewUrl}
                  className="h-[640px] w-full rounded-lg border border-border"
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Wizard navigation */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={step === 1}
          onClick={() => goToStep(Math.max(1, step - 1))}
        >
          Back
        </Button>
        <div className="min-w-0 text-center text-xs text-muted-foreground sm:text-sm">
          Items in quotation:{" "}
          <span className="font-semibold text-foreground">{items.filter(isItemFilled).length}</span>
        </div>
        <Button
          type="button"
          disabled={step === STEPS.length}
          onClick={() => goToStep(Math.min(STEPS.length, step + 1))}
        >
          Next
        </Button>
      </div>

      {/* Confirm remove item */}
      <AlertDialog open={confirmRemoveItem !== null} onOpenChange={(open) => !open && setConfirmRemoveItem(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove item {confirmRemoveItem !== null ? confirmRemoveItem + 1 : ""}?</AlertDialogTitle>
            <AlertDialogDescription>This item and all its data will be removed from the quotation.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirmRemoveItem !== null) { removeItem(confirmRemoveItem); setConfirmRemoveItem(null); } }}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm remove diamond row */}
      <AlertDialog open={confirmRemoveDiamond !== null} onOpenChange={(open) => !open && setConfirmRemoveDiamond(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove diamond row?</AlertDialogTitle>
            <AlertDialogDescription>This diamond row will be deleted from the item.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirmRemoveDiamond !== null) { patchItem({ diamonds: item.diamonds.filter((d) => d.key !== confirmRemoveDiamond) }); setConfirmRemoveDiamond(null); } }}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function MetalOptionsTable({
  options,
  fmt,
  sym,
  numInput,
  onPatch,
  onReset,
}: {
  options: MetalOption[];
  fmt: (v: number) => string;
  sym: string;
  numInput: string;
  onPatch: (purity: string, patch: Partial<MetalOption>) => void;
  onReset: (purity: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
     <div className="max-w-full overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[1100px] text-sm">
        <thead className="bg-muted/60 text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Purity</th>
            <th className="px-3 py-2 text-right font-medium">Grams</th>
            <th className="px-3 py-2 text-right font-medium">Rate /g ({sym})</th>
            <th className="px-3 py-2 text-right font-medium">Metal amount</th>
            <th className="px-3 py-2 text-right font-medium">Making /g</th>
            <th className="px-3 py-2 text-right font-medium">Making charges</th>
            <th className="px-3 py-2 text-right font-medium">Metal + making</th>
            <th className="px-3 py-2 text-center font-medium">PDF / Edit</th>
          </tr>
        </thead>
        <tbody>
          {options.map((o) => (
            <tr key={o.purity} className={cn("border-t border-border tabular-nums", !o.visible && "text-muted-foreground")}>
              <td className="px-3 py-1.5 font-medium">
                <div className="flex flex-wrap items-center gap-1.5">
                  {o.purity}
                  {(o.manualGrams || o.manualRate) && (
                    <span className="rounded bg-accent/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-accent-foreground">Manual</span>
                  )}
                </div>
              </td>
              <td className={cn("px-3 py-1.5 text-right", o.manualGrams && "font-semibold text-primary")}>
                {editing === o.purity ? (
                  <DecimalInput aria-label={`${o.purity} grams`} className={cn(numInput, "ml-auto")} value={o.grams} onValue={(v) => onPatch(o.purity, { grams: v, manualGrams: true })} />
                ) : (
                  o.grams.toFixed(3)
                )}
              </td>
              <td className={cn("px-3 py-1.5 text-right", o.manualRate && "font-semibold text-primary")}>
                {editing === o.purity ? (
                  <DecimalInput aria-label={`${o.purity} rate per gram`} decimals={2} className={cn(numInput, "ml-auto")} value={o.ratePerGram} onValue={(v) => onPatch(o.purity, { ratePerGram: v, manualRate: true })} />
                ) : (
                  fmt(o.ratePerGram)
                )}
              </td>
              <td className="px-3 py-1.5 text-right">{fmt(o.metalAmount)}</td>
              <td className="px-3 py-1.5 text-right">{fmt(o.makingRatePerGram)}</td>
              <td className="px-3 py-1.5 text-right">{fmt(o.makingCharges)}</td>
              <td className="px-3 py-1.5 text-right font-semibold">{fmt(o.total)}</td>
              <td className="px-3 py-1.5 text-center">
                <div className="flex items-center justify-center gap-1">
                  <VisibilityButton visible={o.visible} onClick={() => onPatch(o.purity, { visible: !o.visible })} />
                  <Button type="button" size="sm" variant={editing === o.purity ? "default" : "outline"} onClick={() => setEditing(editing === o.purity ? null : o.purity)}>
                    {editing === o.purity ? <><Check className="mr-1 size-3" />Done</> : <><Pencil className="mr-1 size-3" />Manual Edit</>}
                  </Button>
                  {(o.manualGrams || o.manualRate) && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => { onReset(o.purity); setEditing(null); }}>
                      <RotateCcw className="mr-1 size-3" />Reset to Auto
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {!options.length && (
            <tr>
              <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                Enter the 14KT weight and press “Auto-convert from 14 KT”.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function VisibilityButton({ visible, onClick }: { visible: boolean; onClick: () => void }) {
  return (
    <Button type="button" size="sm" variant={visible ? "outline" : "secondary"} onClick={onClick}>
      {visible ? (
        <>
          <Eye className="mr-1 size-3" /> Show
        </>
      ) : (
        <>
          <EyeOff className="mr-1 size-3" /> Hidden
        </>
      )}
    </Button>
  );
}

function OptionSummaryTable({
  rows,
  fmt,
  diamondLabel,
  onToggle,
}: {
  rows: ReturnType<typeof optionRows>;
  fmt: (v: number) => string;
  diamondLabel: string;
  onToggle: (purity: string, visible: boolean) => void;
}) {
  return (
    <div className="max-w-full overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[820px] text-sm max-sm:hidden">
        <thead className="bg-muted/60 text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            {["Purity", "Grams", "Metal total", `${diamondLabel} amount`, `Total (${diamondLabel})`, "PDF"].map(
              (h, i) => (
                <th key={h} className={cn("px-3 py-2 font-medium", i === 0 ? "text-left" : i === 5 ? "text-center" : "text-right")}>
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.purity} className={cn("border-t border-border tabular-nums", !r.visible && "text-muted-foreground")}>
              <td className="px-3 py-2 font-medium">{r.purity}</td>
              <td className="px-3 py-2 text-right">{r.grams.toFixed(3)}</td>
              <td className="px-3 py-2 text-right">{fmt(r.total)}</td>
               <td className="px-3 py-2 text-right">{fmt(r.selectedAmount)}</td>
               <td className="px-3 py-2 text-right font-semibold">{fmt(r.selectedTotal)}</td>
              <td className="px-3 py-2 text-center">
                <VisibilityButton visible={r.visible} onClick={() => onToggle(r.purity, !r.visible)} />
              </td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                No metal options yet — use Auto-convert in Step 3.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="divide-y divide-border sm:hidden">
        {rows.map((r) => <div key={r.purity} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-3 text-sm">
          <div className="min-w-0"><strong>{r.purity}</strong><span className="ml-2 text-muted-foreground">{r.grams.toFixed(3)} g</span><div className="text-xs text-muted-foreground">Metal {fmt(r.total)} · Diamonds {fmt(r.selectedAmount)}</div><div className="font-semibold">Total {fmt(r.selectedTotal)}</div></div>
          <VisibilityButton visible={r.visible} onClick={() => onToggle(r.purity, !r.visible)} />
        </div>)}
        {!rows.length && <p className="p-4 text-center text-sm text-muted-foreground">No metal options yet — use Auto-convert in Step 3.</p>}
      </div>
    </div>
  );
}

function FinalOptionsTable({
  rows,
  fmt,
  diamondLabel,
}: {
  rows: ReturnType<typeof optionRows>;
  fmt: (v: number) => string;
  diamondLabel: string;
}) {
  return (
    <div className="max-w-full overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[640px] text-sm max-sm:hidden">
        <thead className="bg-muted/60 text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Purity</th>
            <th className="px-3 py-2 text-right font-medium">Total ({diamondLabel})</th>
            <th className="px-3 py-2 text-right font-medium">Final ({diamondLabel})</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.purity} className={cn("border-t border-border tabular-nums", !r.visible && "text-muted-foreground line-through")}>
              <td className="px-3 py-2 font-medium">{r.purity}</td>
               <td className="px-3 py-2 text-right">{fmt(r.selectedTotal)}</td>
               <td className="px-3 py-2 text-right font-bold">{fmt(r.selectedFinal)}</td>
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={3} className="px-3 py-4 text-center text-muted-foreground">
                No metal options for this item.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="divide-y divide-border sm:hidden">
        {rows.map((r) => <div key={r.purity} className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-3 p-3 text-sm", !r.visible && "text-muted-foreground line-through")}>
          <strong>{r.purity}</strong><div className="min-w-0 text-right tabular-nums"><div>Total {fmt(r.selectedTotal)}</div><div className="font-bold">Final {fmt(r.selectedFinal)}</div></div>
        </div>)}
        {!rows.length && <p className="p-4 text-center text-sm text-muted-foreground">No metal options for this item.</p>}
      </div>
    </div>
  );
}

/** Blue external-link arrow that opens a valid diamond URL in a new tab; hidden when no valid URL. */
export function DiamondLinkIcon({ link }: { link: string }) {
  const url = safeUrl(link);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="Open Diamond Link"
      aria-label="Open Diamond Link"
      className="inline-flex size-7 shrink-0 items-center justify-center rounded text-primary hover:bg-accent"
    >
      <ExternalLink className="size-4" />
    </a>
  );
}

/** Link cell for the one-line diamond table: an icon that opens the URL box. */
function RowLink({ index, link, onChange }: { index: number; link: string; onChange: (link: string) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={link ? "secondary" : "ghost"}
          size="icon"
          className="size-6"
          title={link || "Add link"}
          aria-label={`Link row ${index + 1}`}
        >
          <Link2 className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex items-center gap-1 p-2">
        <Input value={link} placeholder="https://" onChange={(e) => onChange(e.target.value)} />
        <DiamondLinkIcon link={link} />
      </PopoverContent>
    </Popover>
  );
}

function RowMargin({
  row,
  onPatch,
  compact = false,
}: {
  row: DiamondRow;
  onPatch: (p: Partial<DiamondRow>) => void;
  compact?: boolean;
}) {
  if (!row.rowMarginOn) {
    if (compact) {
      return (
        <Button type="button" variant="outline" size="sm" className="h-8 w-full px-0" title="Add Margin" aria-label="Add Margin" onClick={() => onPatch({ rowMarginOn: true })}>
          <Percent className="size-3" />
        </Button>
      );
    }
    return (
      <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => onPatch({ rowMarginOn: true })}>
        <Percent className="mr-1 size-3" /> Add Margin
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Input
        aria-label="Row margin %"
        className={compact ? "h-8 min-w-0 flex-1 px-1 text-right text-xs md:text-xs" : "h-8 w-20 text-right"}
        type="number"
        min={0}
        step="0.01"
        value={row.rowMarginPct || ""}
        placeholder="0"
        onChange={(e) => onPatch({ rowMarginPct: Math.max(0, toNumber(e.target.value)) })}
      />
      {!compact && <span className="text-xs">%</span>}
      <Button type="button" variant="ghost" size="icon" className={compact ? "size-5 shrink-0" : "size-8"} aria-label="Remove row margin" onClick={() => onPatch({ rowMarginOn: false, rowMarginPct: 0 })}>
        {compact ? (
          <X className="size-3.5 text-muted-foreground" />
        ) : (
          <Trash2 className="size-3.5 text-destructive" />
        )}
      </Button>
    </div>
  );
}

function withCurrent(list: string[], current: string): string[] {
  return current && !list.includes(current) ? [...list, current] : list;
}

/**
 * Number box that keeps what the user typed ("0.", "0.00", "") while editing,
 * allows up to `decimals` digits after the point, and never rounds while typing.
 */
function DecimalInput({
  value,
  onValue,
  decimals = 3,
  className,
  ...rest
}: {
  value: number;
  onValue: (v: number) => void;
  decimals?: number;
  className?: string;
  "aria-label"?: string;
}) {
  const [text, setText] = useState(value ? String(value) : "");
  useEffect(() => {
    const parsed = text === "" || text === "." ? 0 : Number(text);
    if (parsed !== value) setText(value ? String(value) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const pattern = new RegExp(`^\\d*(\\.\\d{0,${decimals}})?$`);
  return (
    <Input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      placeholder={decimals === 3 ? "0.000" : "0.00"}
      className={className}
      value={text}
      onChange={(e) => {
        const next = e.target.value.replace(",", ".");
        if (!pattern.test(next)) return;
        setText(next);
        const n = next === "" || next === "." ? 0 : Number(next);
        if (Number.isFinite(n)) onValue(n);
      }}
    />
  );
}
